export const MIN_HZ = 20
export const MAX_HZ = 20000

const LOG_SPAN = Math.log(MAX_HZ / MIN_HZ)

/** Centros nominales de las bandas de 1/3 de octava. */
export const BANDS = [
  20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600,
  2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
]

/** Centros nominales de las bandas de una octava. */
const OCTAVES = BANDS.filter((_, i) => i % 3 === 2 && i < 30)

/** Centros según las bandas por octava: 1 o, si no, 3. */
export function bandCenters(perOctave: number): number[] {
  return perOctave === 1 ? OCTAVES : BANDS
}

/** Frecuencia → posición de 0 a 1 en el eje logarítmico. */
export function hzToUnit(hz: number): number {
  return Math.log(hz / MIN_HZ) / LOG_SPAN
}

export function unitToHz(unit: number): number {
  return MIN_HZ * Math.exp(unit * LOG_SPAN)
}

export function clampHz(hz: number): number {
  return Math.min(MAX_HZ, Math.max(MIN_HZ, hz))
}

/** Redondea lo elegido a mano alzada a un número fácil de leer. */
export function roundHz(hz: number): number {
  const step = hz < 100 ? 0.1 : hz < 1000 ? 1 : 10
  return clampHz(Number((Math.round(hz / step) * step).toFixed(1)))
}

/** Banda siguiente (+1) o anterior (−1) a una frecuencia; en los extremos, la última. */
export function nextBand(hz: number, direction: 1 | -1, bands = BANDS): number {
  return direction > 0 ? (bands.find((band) => band > hz) ?? bands.at(-1)!) : (bands.findLast((band) => band < hz) ?? bands[0])
}

/** Centro más próximo a una frecuencia, en octavas. */
export function nearestBand(hz: number, bands: number[]): number {
  return bands.reduce((best, band) => (Math.abs(Math.log(band / hz)) < Math.abs(Math.log(best / hz)) ? band : best))
}

/** Límites de la banda de 1/3 de octava (o de una octava) centrada en la banda de una frecuencia, con centros exactos en base 10. */
export function bandEdges(hz: number, perOctave = 3): [number, number] {
  const band = Math.round(10 * Math.log10(hz))
  const half = perOctave === 1 ? 1.5 : 0.5
  return [10 ** ((band - half) / 10), 10 ** ((band + half) / 10)]
}

/** Pasos del barrido escalonado: los dos extremos y las bandas de 1/3 de octava que hay entre ellos. */
export function sweepSteps(from: number, to: number): number[] {
  return from === to ? [from] : [from, ...BANDS.filter((band) => band > from && band < to), to]
}

/** Lee «1000», «31,5», «31.5», «1.000», «1,5k» o «2 kHz»; null si no es un número. */
export function parseHz(text: string): number | null {
  const match = /^(\d[\d.,]*)(k?)(?:hz)?$/.exec(text.toLowerCase().replace(/\s/g, ''))
  if (!match) return null
  let digits = match[1]
  if (digits.includes(',') || (!match[2] && /^\d{1,3}(\.\d{3})+$/.test(digits))) digits = digits.replaceAll('.', '')
  const value = Number(digits.replace(',', '.')) * (match[2] ? 1000 : 1)
  return Number.isFinite(value) ? value : null
}

export type SweepShape = 'log' | 'linear' | 'steps'

interface Sweep {
  shape: SweepShape
  down: boolean
  from: number
  to: number
  steps: number[]
}

/**
 * Frecuencia de un barrido según su avance, de 0 a 1. Logarítmico: el mismo tiempo en cada
 * octava; lineal: el mismo en cada hercio; escalonado: el mismo en cada paso de `steps`.
 */
export function sweepHz({ shape, down, from, to, steps }: Sweep, progress: number): number {
  const position = down ? 1 - progress : progress
  if (shape === 'steps') return steps[Math.min(steps.length - 1, Math.floor(position * steps.length))]
  if (shape === 'linear') return from + (to - from) * position
  return from * (to / from) ** position
}
