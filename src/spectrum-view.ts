import { MAX_HZ, MIN_HZ, bandEdges, clampHz, hzToUnit, unitToHz } from './frequency'

const MIN_DB = -120
const MAX_DB = 0
/** Márgenes en píxeles CSS, los mismos que en Wambos RTA. */
const MARGIN = { left: 42, right: 14, top: 22, bottom: 26 }
/** Un seno de amplitud 1 sale del AnalyserNode a −13,56 dB: mitad de la amplitud, por la ganancia (0,42) de su ventana Blackman. */
const SINE_OFFSET = -20 * Math.log10(0.5 * 0.42)

/** Medio ancho del pico de un tono, en píxeles, y su caída en dB a una distancia del centro. */
const PEAK_WIDTH = 14
const peakDrop = (distance: number) => (MAX_DB - MIN_DB) * (Math.abs(distance) / PEAK_WIDTH) ** 0.7

const X_LABELS: [number, string][] = [
  [20, '20 Hz'], [50, '50'], [100, '100'], [200, '200'], [500, '500'],
  [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k'], [20000, '20k'],
]

export interface Scene {
  analyser: AnalyserNode | null
  /** Frecuencia que suena o que va a sonar; null con ruido. */
  marker: number | null
  range: [number, number] | null
  /** Pasos del barrido escalonado: se dibuja en barras de 1/3 de octava. */
  steps: number[] | null
}

/** Curva del espectro de lo que sale del generador, con el eje de frecuencia logarítmico. */
export class SpectrumView {
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private data = new Float32Array(0)
  private samples = new Float32Array(0)
  private ratio = 1

  constructor(canvas: HTMLCanvasElement, onResize: () => void) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    new ResizeObserver(() => {
      this.ratio = devicePixelRatio
      canvas.width = Math.round(canvas.clientWidth * this.ratio)
      canvas.height = Math.round(canvas.clientHeight * this.ratio)
      onResize()
    }).observe(canvas)
  }

  /** Frecuencia bajo un punto de la ventana. */
  hzAt(clientX: number): number {
    const box = this.canvas.getBoundingClientRect()
    const unit = (clientX - box.left - MARGIN.left) / (box.width - MARGIN.left - MARGIN.right)
    return unitToHz(Math.min(1, Math.max(0, unit)))
  }

  draw({ analyser, marker, range, steps }: Scene): void {
    const { ctx, ratio } = this
    const style = getComputedStyle(this.canvas)
    const color = (name: string) => style.getPropertyValue(name).trim()
    // Se dibuja en píxeles CSS; la escala da la nitidez.
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    const width = this.canvas.width / ratio
    const height = this.canvas.height / ratio
    const plot = { left: MARGIN.left, top: MARGIN.top, width: width - MARGIN.left - MARGIN.right, height: height - MARGIN.top - MARGIN.bottom }
    ctx.clearRect(0, 0, width, height)
    if (plot.width <= 0 || plot.height <= 0) return
    const x = (hz: number) => plot.left + hzToUnit(hz) * plot.width
    const y = (db: number) => plot.top + ((MAX_DB - Math.min(MAX_DB, Math.max(MIN_DB, db))) / (MAX_DB - MIN_DB)) * plot.height

    this.drawGrid(plot, x, y, color('--grid'), color('--grid-minor'), color('--muted'), style.fontFamily)

    if (range && !steps) {
      // Fuera del recorrido del barrido, la pantalla se atenúa.
      const low = x(Math.min(...range))
      const high = x(Math.max(...range))
      ctx.globalAlpha = 0.16
      ctx.fillStyle = color('--muted')
      ctx.fillRect(plot.left, plot.top, low - plot.left, plot.height)
      ctx.fillRect(high, plot.top, plot.left + plot.width - high, plot.height)
      ctx.globalAlpha = 1
    }

    if (steps && marker !== null) {
      const bar = (hz: number, top: number) => {
        const [low, high] = bandEdges(hz).map((edge) => Math.round(x(clampHz(edge))))
        ctx.fillRect(low + 1, top, Math.max(1, high - low - 1), plot.top + plot.height - top)
      }
      // Hueco de cada banda del recorrido; dos pasos pueden caer en la misma.
      ctx.globalAlpha = 0.1
      ctx.fillStyle = color('--text')
      for (const hz of new Map(steps.map((step) => [bandEdges(step)[0], step])).values()) bar(hz, plot.top)
      ctx.globalAlpha = 1
      ctx.fillStyle = color('--trace')
      if (analyser) bar(marker, y(this.level(analyser, marker)))
    } else if (analyser) {
      const line = marker === null ? this.noise(analyser, plot, y) : this.peak(analyser, marker, x(marker), plot, y)
      const shape = new Path2D(line)
      shape.lineTo(plot.left + plot.width, plot.top + plot.height)
      shape.lineTo(plot.left, plot.top + plot.height)
      const fill = ctx.createLinearGradient(0, plot.top, 0, plot.top + plot.height)
      fill.addColorStop(0, color('--fill-top'))
      fill.addColorStop(1, color('--fill-bottom'))
      ctx.fillStyle = fill
      ctx.fill(shape)
      ctx.strokeStyle = color('--trace')
      ctx.lineWidth = 1.5
      ctx.lineJoin = 'round'
      ctx.stroke(line)
    }

    if (marker !== null) {
      const at = x(marker)
      ctx.fillStyle = color('--mark')
      if (!steps) ctx.fillRect(at - 0.5, plot.top - 4, 1, plot.height + 4)
      ctx.beginPath()
      ctx.moveTo(at - 7, 6)
      ctx.lineTo(at + 7, 6)
      ctx.lineTo(at, plot.top - 2)
      ctx.fill()
    }
  }

  /** Nivel eficaz de lo que sale, en dBFS de un seno. */
  private level(analyser: AnalyserNode, hz: number): number {
    if (this.samples.length !== analyser.fftSize) this.samples = new Float32Array(analyser.fftSize)
    const { samples } = this
    analyser.getFloatTimeDomainData(samples)
    // Ciclos enteros: con uno a medias, el nivel de los graves oscilaría.
    const cycle = analyser.context.sampleRate / hz
    const count = Math.round(Math.floor(samples.length / cycle) * cycle)
    let power = 0
    for (let i = samples.length - count; i < samples.length; i++) power += samples[i] * samples[i]
    return 10 * Math.log10((2 * power) / count)
  }

  /**
   * Pico de un tono o un barrido. La FFT tiene un punto cada 5,9 Hz: en graves saldría
   * ancho, desplazado y con retraso. La frecuencia exacta ya se sabe, así que solo se
   * mide el nivel de la salida; el ancho del pico es fijo y no indica nada.
   */
  private peak(analyser: AnalyserNode, hz: number, center: number, plot: { left: number; width: number }, y: (db: number) => number): Path2D {
    const level = this.level(analyser, hz)
    const right = plot.left + plot.width
    const path = new Path2D()
    path.moveTo(plot.left, y(center - plot.left < PEAK_WIDTH ? level - peakDrop(center - plot.left) : MIN_DB))
    for (let d = -PEAK_WIDTH; d <= PEAK_WIDTH; d += 0.5) {
      const at = center + d
      if (at > plot.left && at < right) path.lineTo(at, y(level - peakDrop(d)))
    }
    path.lineTo(right, y(right - center < PEAK_WIDTH ? level - peakDrop(right - center) : MIN_DB))
    return path
  }

  private noise(analyser: AnalyserNode, plot: { left: number; width: number }, y: (db: number) => number): Path2D {
    if (this.data.length !== analyser.frequencyBinCount) this.data = new Float32Array(analyser.frequencyBinCount)
    const { data } = this
    analyser.getFloatFrequencyData(data)
    const toBin = analyser.fftSize / analyser.context.sampleRate
    const columns = Math.ceil(plot.width)
    const path = new Path2D()
    for (let c = 0; c < columns; c++) {
      const first = Math.ceil(unitToHz(c / columns) * toBin)
      const end = Math.ceil(unitToHz((c + 1) / columns) * toBin)
      let db: number
      if (end > first) {
        let power = 0
        for (let k = first; k < end; k++) {
          power += 10 ** (data[k] / 10) / (end - first)
        }
        db = 10 * Math.log10(power)
      } else {
        // En graves hay más columnas que bins: se interpola.
        const bin = unitToHz((c + 0.5) / columns) * toBin
        const k = Math.floor(bin)
        const low = Math.max(-200, data[k])
        db = low + (Math.max(-200, data[k + 1]) - low) * (bin - k)
      }
      path.lineTo(plot.left + ((c + 0.5) * plot.width) / columns, y(db + SINE_OFFSET))
    }
    return path
  }

  private drawGrid(
    plot: { left: number; top: number; width: number; height: number },
    x: (hz: number) => number, y: (db: number) => number,
    major: string, minor: string, text: string, font: string,
  ): void {
    const { ctx } = this
    const vertical = (hz: number) => ctx.fillRect(Math.round(x(hz)), plot.top, 1, plot.height)
    ctx.fillStyle = minor
    for (let decade = 10; decade < MAX_HZ; decade *= 10) {
      for (let n = 1; n < 10; n++) if (n * decade > MIN_HZ && n * decade < MAX_HZ) vertical(n * decade)
    }
    ctx.fillStyle = major
    for (const [hz] of X_LABELS) vertical(hz)
    ctx.font = `12px ${font}`
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'right'
    const step = plot.height < 200 ? 40 : 20
    for (let db = MAX_DB; db >= MIN_DB; db -= step) {
      ctx.fillStyle = major
      ctx.fillRect(plot.left, Math.round(y(db)), plot.width, 1)
      ctx.fillStyle = text
      ctx.fillText(String(db).replace('-', '−'), plot.left - 6, y(db))
    }
    ctx.fillText('dBFS', plot.left - 9, 9)
    ctx.textAlign = 'center'
    let used = -Infinity
    for (const [hz, label] of X_LABELS) {
      const half = ctx.measureText(label).width / 2
      const at = Math.min(plot.left + plot.width + MARGIN.right - half - 1, x(hz))
      if (at - half < used + 8) continue
      ctx.fillText(label, at, plot.top + plot.height + 14)
      used = at + half
    }
  }
}
