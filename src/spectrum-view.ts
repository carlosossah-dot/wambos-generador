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

/** Convierte dB en el exponente natural de su potencia. */
const DB_TO_LOG = Math.LN10 / 10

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

interface Plot {
  left: number
  top: number
  width: number
  height: number
}

/** Lo que solo cambia con el tamaño o el tema. */
interface Look {
  plot: Plot
  muted: string
  text: string
  trace: string
  mark: string
  fill: CanvasGradient
  /** Rejilla y etiquetas ya dibujadas. */
  grid: HTMLCanvasElement
}

/** Reparto de los bins de la FFT entre las columnas de la gráfica. */
interface Columns {
  key: string
  first: Uint16Array
  end: Uint16Array
  /** Posición en bins del centro de cada columna, para interpolar. */
  center: Float32Array
}

/** Curva del espectro de lo que sale del generador, con el eje de frecuencia logarítmico. */
export class SpectrumView {
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private data = new Float32Array(0)
  private samples = new Float32Array(0)
  private ratio = 1
  private look: Look | null = null
  private columns: Columns | null = null

  constructor(canvas: HTMLCanvasElement, onResize: () => void) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    new ResizeObserver(() => {
      this.ratio = devicePixelRatio
      canvas.width = Math.round(canvas.clientWidth * this.ratio)
      canvas.height = Math.round(canvas.clientHeight * this.ratio)
      this.refresh()
      onResize()
    }).observe(canvas)
  }

  /** Frecuencia bajo un punto de la ventana. */
  hzAt(clientX: number): number {
    const box = this.canvas.getBoundingClientRect()
    const unit = (clientX - box.left - MARGIN.left) / (box.width - MARGIN.left - MARGIN.right)
    return unitToHz(Math.min(1, Math.max(0, unit)))
  }

  /** Hay que llamarla si cambian los colores o la letra. */
  refresh(): void {
    this.look = null
  }

  private prepare(): Look {
    const style = getComputedStyle(this.canvas)
    const color = (name: string) => style.getPropertyValue(name).trim()
    const plot = {
      left: MARGIN.left,
      top: MARGIN.top,
      width: this.canvas.width / this.ratio - MARGIN.left - MARGIN.right,
      height: this.canvas.height / this.ratio - MARGIN.top - MARGIN.bottom,
    }
    const fill = this.ctx.createLinearGradient(0, plot.top, 0, plot.top + plot.height)
    fill.addColorStop(0, color('--fill-top'))
    fill.addColorStop(1, color('--fill-bottom'))
    const grid = document.createElement('canvas')
    grid.width = this.canvas.width
    grid.height = this.canvas.height
    if (plot.width > 0 && plot.height > 0) {
      const ctx = grid.getContext('2d')!
      ctx.scale(this.ratio, this.ratio)
      drawGrid(ctx, plot, color('--grid'), color('--grid-minor'), color('--muted'), style.fontFamily)
    }
    return { plot, muted: color('--muted'), text: color('--text'), trace: color('--trace'), mark: color('--mark'), fill, grid }
  }

  draw({ analyser, marker, range, steps }: Scene): void {
    const { ctx, ratio } = this
    const look = (this.look ??= this.prepare())
    const { plot } = look
    if (plot.width <= 0 || plot.height <= 0) return
    const x = (hz: number) => xAt(plot, hz)
    const y = (db: number) => yAt(plot, db)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    ctx.drawImage(look.grid, 0, 0)
    // Se dibuja en píxeles CSS; la escala da la nitidez.
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)

    if (range && !steps) {
      // Fuera del recorrido del barrido, la pantalla se atenúa.
      const low = x(Math.min(...range))
      const high = x(Math.max(...range))
      ctx.globalAlpha = 0.16
      ctx.fillStyle = look.muted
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
      ctx.fillStyle = look.text
      for (const hz of new Map(steps.map((step) => [bandEdges(step)[0], step])).values()) bar(hz, plot.top)
      ctx.globalAlpha = 1
      ctx.fillStyle = look.trace
      if (analyser) bar(marker, y(this.level(analyser, marker)))
    } else if (analyser) {
      const line = marker === null ? this.noise(analyser, plot, y) : this.peak(analyser, marker, x(marker), plot, y)
      const shape = new Path2D(line)
      shape.lineTo(plot.left + plot.width, plot.top + plot.height)
      shape.lineTo(plot.left, plot.top + plot.height)
      ctx.fillStyle = look.fill
      ctx.fill(shape)
      ctx.strokeStyle = look.trace
      ctx.lineWidth = 1.5
      ctx.lineJoin = 'round'
      ctx.stroke(line)
    }

    if (marker !== null) {
      const at = x(marker)
      ctx.fillStyle = look.mark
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

  private noise(analyser: AnalyserNode, plot: Plot, y: (db: number) => number): Path2D {
    if (this.data.length !== analyser.frequencyBinCount) this.data = new Float32Array(analyser.frequencyBinCount)
    const { data } = this
    analyser.getFloatFrequencyData(data)
    const { first, end, center } = this.columnsFor(plot.width, analyser.fftSize / analyser.context.sampleRate)
    const columns = first.length
    const path = new Path2D()
    for (let c = 0; c < columns; c++) {
      let db: number
      if (end[c] > first[c]) {
        let power = 0
        for (let k = first[c]; k < end[c]; k++) power += Math.exp(data[k] * DB_TO_LOG)
        db = 10 * Math.log10(power / (end[c] - first[c]))
      } else {
        // En graves hay más columnas que bins: se interpola.
        const k = Math.floor(center[c])
        const low = Math.max(-200, data[k])
        db = low + (Math.max(-200, data[k + 1]) - low) * (center[c] - k)
      }
      path.lineTo(plot.left + ((c + 0.5) * plot.width) / columns, y(db + SINE_OFFSET))
    }
    return path
  }

  private columnsFor(width: number, toBin: number): Columns {
    const key = `${width} ${toBin}`
    if (this.columns?.key === key) return this.columns
    const count = Math.ceil(width)
    const bin = (column: number) => unitToHz(column / count) * toBin
    return (this.columns = {
      key,
      first: Uint16Array.from({ length: count }, (_, c) => Math.ceil(bin(c))),
      end: Uint16Array.from({ length: count }, (_, c) => Math.ceil(bin(c + 1))),
      center: Float32Array.from({ length: count }, (_, c) => bin(c + 0.5)),
    })
  }
}

function xAt(plot: Plot, hz: number): number {
  return plot.left + hzToUnit(hz) * plot.width
}

function yAt(plot: Plot, db: number): number {
  return plot.top + ((MAX_DB - Math.min(MAX_DB, Math.max(MIN_DB, db))) / (MAX_DB - MIN_DB)) * plot.height
}

function drawGrid(ctx: CanvasRenderingContext2D, plot: Plot, major: string, minor: string, text: string, font: string): void {
  const x = (hz: number) => xAt(plot, hz)
  const y = (db: number) => yAt(plot, db)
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
