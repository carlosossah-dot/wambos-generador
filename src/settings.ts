import { MAX_HZ, MIN_HZ, type SweepShape, bandCenters } from './frequency'

export type Signal = 'white' | 'pink' | 'tone' | 'sweep' | 'pulse'
/** `inverted`: los dos canales, con la polaridad del derecho invertida. */
export type Channel = 'both' | 'left' | 'right' | 'inverted'
/** Bandas por octava del ruido rosa; 0 es el ruido completo. */
export type PinkWidth = 0 | 1 | 3

export interface Settings {
  signal: Signal
  /** Nivel en dBFS: un seno de amplitud máxima es 0. En el pulso, el de su pico. */
  db: number
  pinkWidth: PinkWidth
  /** Centro nominal de la banda de ruido rosa. */
  pinkHz: number
  hz: number
  shape: SweepShape
  /** Descendente: de `to` a `from`. */
  down: boolean
  /** Extremos del barrido; `from` es siempre el más grave. */
  from: number
  to: number
  /** Duración del barrido logarítmico o lineal. */
  seconds: number
  /** Duración de cada paso del escalonado. */
  stepSeconds: number
  repeat: boolean
  channel: Channel
  /** Minutos hasta detenerse sola; 0 es nunca. */
  timer: number
}

export const NAMES: Record<Signal, string> = { white: 'Ruido blanco', pink: 'Ruido rosa', tone: 'Tono puro', sweep: 'Barrido', pulse: 'Pulso' }

export const MIN_LEVEL = -80
/** Lo más alto que puede sonar cada señal sin recortar: los picos del ruido superan su valor eficaz. */
export const MAX_LEVEL: Record<Signal, number> = { white: -2, pink: -12, tone: 0, sweep: 0, pulse: 0 }

export const DEFAULTS: Readonly<Settings> = {
  signal: 'pink', db: -30, pinkWidth: 0, pinkHz: 1000, hz: 1000, shape: 'log', down: false, from: MIN_HZ, to: MAX_HZ,
  seconds: 10, stepSeconds: 1, repeat: true, channel: 'both', timer: 0,
}

/** Valores que ofrecen las listas de index.html. */
const CHOICES = {
  signal: Object.keys(NAMES),
  pinkWidth: [0, 1, 3],
  shape: ['log', 'linear', 'steps'],
  seconds: [1, 3, 5, 10, 20, 30, 60],
  stepSeconds: [0.5, 1, 2, 3, 5, 10],
  channel: ['both', 'left', 'right', 'inverted'],
  timer: [0, 1, 5, 10, 30, 60],
}

/** Lee unos ajustes guardados; lo que falte o esté dañado toma el valor inicial. */
export function readSettings(saved: unknown): Settings {
  const settings: Settings = { ...DEFAULTS }
  if (typeof saved !== 'object' || saved === null) return settings
  const source = saved as Record<string, unknown>
  const take = (key: string, valid: boolean) => {
    if (valid) (settings as unknown as Record<string, unknown>)[key] = source[key]
  }
  const inRange = (value: unknown, min: number, max: number) => typeof value === 'number' && value >= min && value <= max
  for (const [key, values] of Object.entries(CHOICES)) take(key, (values as unknown[]).includes(source[key]))
  for (const key of ['hz', 'from', 'to']) take(key, inRange(source[key], MIN_HZ, MAX_HZ))
  for (const key of ['down', 'repeat']) take(key, typeof source[key] === 'boolean')
  take('db', inRange(source.db, MIN_LEVEL, MAX_LEVEL[settings.signal]))
  take('pinkHz', bandCenters(settings.pinkWidth).includes(source.pinkHz as number))
  // La primera versión guardaba el barrido descendente con los extremos al revés.
  if (settings.from > settings.to) {
    [settings.from, settings.to] = [settings.to, settings.from]
    settings.down = true
  }
  return settings
}
