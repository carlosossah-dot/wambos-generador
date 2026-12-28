import { type SweepShape, sweepSteps } from '../frequency'
import type { Channel, Settings, Signal } from '../settings'
import { type BandFilter, pinkBand } from './band-filter'

/** Fija, para que 20 kHz quepa siempre y los filtros sean exactos. El navegador convierte a la de la salida. */
export const SAMPLE_RATE = 48000

/** Lo que necesita el generador (generator.js) para sonar. */
export interface GeneratorSettings {
  signal: Signal
  /** Amplitud de un seno. */
  gain: number
  band: BandFilter | null
  hz: number
  shape: SweepShape
  down: boolean
  from: number
  to: number
  steps: number[]
  /** Duración del barrido entero. */
  seconds: number
  repeat: boolean
  playing: boolean
}

let band: BandFilter | null = null

export function toGenerator(settings: Settings, playing: boolean): GeneratorSettings {
  const { signal, db, pinkWidth, pinkHz, hz, shape, down, from, to, seconds, stepSeconds, repeat } = settings
  if (signal !== 'pink' || pinkWidth === 0) band = null
  // Calcularlo cuesta alrededor de 1 ms: solo si cambia.
  else if (band?.id !== `${pinkHz}/${pinkWidth}`) band = pinkBand(pinkHz, pinkWidth, SAMPLE_RATE)
  const steps = sweepSteps(from, to)
  return {
    signal, gain: 10 ** (db / 20), band, hz, shape, down, from, to, steps,
    seconds: shape === 'steps' ? steps.length * stepSeconds : seconds, repeat, playing,
  }
}

/** Ganancia de los canales izquierdo y derecho. */
export const CHANNEL_GAINS: Record<Channel, [number, number]> = { both: [1, 1], left: [1, 0], right: [0, 1], inverted: [1, -1] }
