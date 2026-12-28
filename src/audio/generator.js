// Se ejecuta en el AudioWorklet: sin reservar memoria al generar.
import { sweepHz } from '../frequency'
import { PinkFilter } from './pink'

/** Constante de tiempo de los fundidos, en segundos: evita chasquidos al empezar, parar o cambiar. */
const FADE = 0.005
/** Por debajo de este nivel (−100 dB) el fundido se da por terminado. */
const SILENCE = 1e-5

/** El pulso: una subida y bajada suaves, siempre hacia arriba, una vez por segundo. */
const PULSE_SECONDS = 0.005
/** Silencio antes del primero, para que el fundido de entrada no lo deforme. */
const PULSE_DELAY = 0.25

/**
 * Genera las señales. `gain` es la amplitud de un seno: los ruidos salen con el mismo
 * valor eficaz que ese seno, así que cambiar de señal no cambia el nivel. En el pulso es su pico.
 */
export class Generator {
  constructor(sampleRate) {
    this.sampleRate = sampleRate
    this.fade = 1 - Math.exp(-1 / (FADE * sampleRate))
    this.pink = new PinkFilter()
    this.settings = { signal: 'pink', band: null, gain: 0, hz: 1000, shape: 'log', down: false, from: 20, to: 20000, steps: [], seconds: 10, repeat: true, playing: false }
    /** Lo que suena ahora; para cambiarlo, antes se apaga. */
    this.signal = 'pink'
    this.band = null
    this.bandState = new Float64Array(6)
    /** Muestras desde que empezó el pulso. */
    this.clock = 0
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
      this.clock = 0
    }
    this.settings = settings
  }

  render(out) {
    const { signal, band, gain, playing } = this.settings
    let same = signal === this.signal && band?.id === this.band?.id
    for (let i = 0; i < out.length; i++) {
      if (!same && this.level === 0) {
        same = true
        this.signal = signal
        this.band = band
        this.bandState.fill(0)
        this.clock = 0
        this.progress = 0
        this.ended = false
      }
      const target = playing && !this.ended && same ? gain : 0
      this.level += (target - this.level) * this.fade
      if (target === 0 && this.level < SILENCE) this.level = 0
      out[i] = this.level === 0 ? 0 : Math.max(-1, Math.min(1, this.sample() * this.level))
    }
  }

  sample() {
    // El ruido uniforme tiene potencia 1/3; el seno, 1/2.
    if (this.signal === 'white') return (Math.random() * 2 - 1) * Math.sqrt(1.5)
    if (this.signal === 'pink') {
      const pink = this.pink.next(Math.random() * 2 - 1) * Math.SQRT1_2
      return this.band ? this.filter(pink) : pink
    }
    if (this.signal === 'pulse') return this.pulse()
    const hz = this.signal === 'sweep' ? this.sweep() : this.settings.hz
    this.phase += hz / this.sampleRate
    if (this.phase >= 1) this.phase -= 1
    return Math.sin(2 * Math.PI * this.phase)
  }

  filter(sample) {
    const { sections, gain } = this.band
    const state = this.bandState
    let value = sample * gain
    for (let s = 0; s < 6; s += 2) {
      const out = value + state[s]
      state[s] = state[s + 1] - sections[s] * out
      state[s + 1] = -value - sections[s + 1] * out
      value = out
    }
    return value
  }

  pulse() {
    const time = this.clock / this.sampleRate - PULSE_DELAY
    this.clock = (this.clock + 1) % this.sampleRate
    return time >= 0 && time < PULSE_SECONDS ? (1 - Math.cos((2 * Math.PI * time) / PULSE_SECONDS)) / 2 : 0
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
