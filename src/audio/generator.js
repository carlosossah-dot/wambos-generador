// Se ejecuta en el AudioWorklet y se publica tal cual: sin importaciones, y sin reservar memoria al generar.

/** Constante de tiempo de los fundidos, en segundos: evita chasquidos al empezar, parar o cambiar. */
const FADE = 0.005
/** Por debajo de este nivel (−100 dB) el fundido se da por terminado. */
const SILENCE = 1e-5

/** Ruido blanco → rosa (−3 dB por octava). Filtro de Paul Kellet, con potencia de salida 1 para ruido uniforme de amplitud 1. */
export class PinkFilter {
  constructor() {
    this.scale = 1
    this.reset()
    let energy = 0
    for (let i = 0; i < 20000; i++) energy += this.next(i === 0 ? 1 : 0) ** 2
    this.scale = Math.sqrt(3 / energy)
    this.reset()
  }

  reset() {
    this.b0 = this.b1 = this.b2 = this.b3 = this.b4 = this.b5 = this.b6 = 0
  }

  next(white) {
    this.b0 = 0.99886 * this.b0 + white * 0.0555179
    this.b1 = 0.99332 * this.b1 + white * 0.0750759
    this.b2 = 0.969 * this.b2 + white * 0.153852
    this.b3 = 0.8665 * this.b3 + white * 0.3104856
    this.b4 = 0.55 * this.b4 + white * 0.5329522
    this.b5 = -0.7616 * this.b5 - white * 0.016898
    const sum = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + white * 0.5362
    this.b6 = white * 0.115926
    return sum * this.scale
  }
}

/**
 * Frecuencia de un barrido según su avance, de 0 a 1. Logarítmico: el mismo tiempo en cada
 * octava; lineal: el mismo en cada hercio; escalonado: el mismo en cada paso de `steps`.
 */
export function sweepHz({ shape, down, from, to, steps }, progress) {
  const position = down ? 1 - progress : progress
  if (shape === 'steps') return steps[Math.min(steps.length - 1, Math.floor(position * steps.length))]
  if (shape === 'linear') return from + (to - from) * position
  return from * (to / from) ** position
}

/**
 * Genera las cuatro señales. `gain` es la amplitud de un seno: los ruidos salen
 * con el mismo valor eficaz que ese seno, así que cambiar de señal no cambia el nivel.
 */
export class Generator {
  constructor(sampleRate) {
    this.sampleRate = sampleRate
    this.fade = 1 - Math.exp(-1 / (FADE * sampleRate))
    this.pink = new PinkFilter()
    this.settings = { signal: 'pink', gain: 0, hz: 1000, shape: 'log', down: false, from: 20, to: 20000, steps: [], seconds: 10, repeat: true, playing: false }
    this.signal = 'pink'
    this.level = 0
    this.phase = 0
    /** Avance del barrido, de 0 a 1. */
    this.progress = 0
    this.ended = false
  }

  /** Un barrido sin repetición ha llegado al final y ya no suena. */
  get done() {
    return this.ended && this.level === 0
  }

  set(settings) {
    const { playing, shape, down } = this.settings
    // Al iniciar, y al cambiar de tipo o de dirección, el barrido empieza de nuevo.
    if ((settings.playing && !playing) || settings.shape !== shape || settings.down !== down) {
      this.progress = 0
      this.ended = false
    }
    this.settings = settings
  }

  render(out) {
    const { signal, gain, playing } = this.settings
    for (let i = 0; i < out.length; i++) {
      if (signal !== this.signal && this.level === 0) {
        this.signal = signal
        this.progress = 0
        this.ended = false
      }
      const target = playing && !this.ended && signal === this.signal ? gain : 0
      this.level += (target - this.level) * this.fade
      if (target === 0 && this.level < SILENCE) this.level = 0
      out[i] = this.level === 0 ? 0 : Math.max(-1, Math.min(1, this.sample() * this.level))
    }
  }

  sample() {
    // El ruido uniforme tiene potencia 1/3; el seno, 1/2.
    if (this.signal === 'white') return (Math.random() * 2 - 1) * Math.sqrt(1.5)
    if (this.signal === 'pink') return this.pink.next(Math.random() * 2 - 1) * Math.SQRT1_2
    const hz = this.signal === 'sweep' ? this.sweep() : this.settings.hz
    this.phase += hz / this.sampleRate
    if (this.phase >= 1) this.phase -= 1
    return Math.sin(2 * Math.PI * this.phase)
  }

  sweep() {
    const { seconds, repeat } = this.settings
    const hz = sweepHz(this.settings, this.progress)
    if (!this.ended) this.progress += 1 / (seconds * this.sampleRate)
    if (this.progress >= 1) {
      if (repeat) {
        this.progress = 0
      } else {
        this.progress = 1
        this.ended = true
      }
    }
    return hz
  }
}

if (typeof registerProcessor === 'function') {
  registerProcessor('generator', class extends AudioWorkletProcessor {
    constructor() {
      super()
      this.generator = new Generator(sampleRate)
      this.blocks = 0
      this.wasDone = false
      this.port.onmessage = ({ data }) => this.generator.set(data)
    }

    process(_, [output]) {
      const { generator } = this
      generator.render(output[0])
      for (let c = 1; c < output.length; c++) output[c].set(output[0])
      // Avance del barrido, unas 47 veces por segundo; −1 avisa de que ha terminado.
      if (generator.done !== this.wasDone) {
        this.wasDone = generator.done
        if (generator.done) this.port.postMessage(-1)
      } else if (generator.signal === 'sweep' && !generator.ended && ++this.blocks % 8 === 0) {
        this.port.postMessage(generator.progress)
      }
      return true
    }
  })
}
