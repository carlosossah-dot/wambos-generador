import { expect, it } from 'vitest'
import { DEFAULTS, readSettings } from './settings'

it('conserva unos ajustes válidos', () => {
  const settings = { ...DEFAULTS, signal: 'pink' as const, pinkWidth: 1 as const, pinkHz: 63, db: -20, channel: 'inverted' as const, timer: 5 }
  expect(readSettings(JSON.parse(JSON.stringify(settings)))).toEqual(settings)
})

it('descarta lo dañado, lo desconocido y lo que recortaría', () => {
  expect(readSettings(null)).toEqual(DEFAULTS)
  expect(readSettings({ signal: 'x', db: 5, hz: 1, seconds: 7, repeat: 'sí', channel: 3, extra: 1 })).toEqual(DEFAULTS)
  expect(readSettings({ signal: 'pink', db: -3 }).db).toBe(DEFAULTS.db)
  // 20 Hz no es el centro de ninguna banda de una octava.
  expect(readSettings({ pinkWidth: 1, pinkHz: 20 }).pinkHz).toBe(1000)
})

it('entiende el barrido descendente de la primera versión', () => {
  expect(readSettings({ from: 800, to: 100 })).toMatchObject({ from: 100, to: 800, down: true })
})
