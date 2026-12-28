import { describe, expect, it } from 'vitest'
import { Generator, PinkFilter } from './generator.js'

const RATE = 48000
const base = { signal: 'tone', gain: 0.25, hz: 1000, from: 20, to: 20000, seconds: 1, repeat: false, playing: true }

function render(generator, seconds) {
  const out = new Float32Array(Math.round(seconds * RATE))
  generator.render(out)
  return out
}
const start = (settings) => {
  const generator = new Generator(RATE)
  generator.set({ ...base, ...settings })
  return generator
}
const rmsDb = (x) => 10 * Math.log10((2 * x.reduce((sum, v) => sum + v * v, 0)) / x.length)
const crossings = (x) => x.reduce((n, v, i) => n + (i > 0 && x[i - 1] < 0 && v >= 0 ? 1 : 0), 0)

describe('nivel', () => {
  it.each(['white', 'pink', 'tone'])('%s tiene el valor eficaz pedido', (signal) => {
    const generator = start({ signal })
    render(generator, 0.5)
    expect(Math.abs(rmsDb(render(generator, 20)) - 20 * Math.log10(0.25))).toBeLessThan(0.4)
  })

  it('los ruidos no recortan en su nivel máximo', () => {
    for (const [signal, db] of [['white', -2], ['pink', -12]]) {
      const out = render(start({ signal, gain: 10 ** (db / 20) }), 20)
      expect(out.every((v) => Math.abs(v) < 1)).toBe(true)
    }
  })
})

it('el ruido rosa cae 3 dB por octava de 20 Hz a 20 kHz', () => {
  const filter = new PinkFilter()
  const impulse = Array.from({ length: 48000 }, (_, i) => filter.next(i === 0 ? 1 : 0))
  const errors = []
  for (let hz = 20; hz <= 20000; hz *= 2 ** (1 / 3)) {
    let re = 0
    let im = 0
    impulse.forEach((v, n) => {
      re += v * Math.cos((2 * Math.PI * hz * n) / RATE)
      im += v * Math.sin((2 * Math.PI * hz * n) / RATE)
    })
    errors.push(10 * Math.log10((re * re + im * im) * hz))
  }
  expect(Math.max(...errors) - Math.min(...errors)).toBeLessThan(1)
})

it.each([20, 1000, 20000])('el tono de %d Hz tiene esa frecuencia', (hz) => {
  expect(Math.abs(crossings(render(start({ hz }), 2)) / 2 - hz)).toBeLessThanOrEqual(1)
})

describe('barrido', () => {
  it('pasa por la media geométrica a mitad de camino y termina en silencio', () => {
    const generator = start({ signal: 'sweep' })
    // Antes de cambiar de señal no hay nada que apagar: empieza enseguida.
    render(generator, 0.5)
    expect(generator.progress).toBeCloseTo(0.5, 2)
    expect(generator.sweep()).toBeCloseTo(Math.sqrt(20 * 20000), -1)
    render(generator, 0.7)
    expect(generator.done).toBe(true)
    expect(render(generator, 0.1).every((v) => v === 0)).toBe(true)
  })

  it('repite si se le pide', () => {
    const generator = start({ signal: 'sweep', repeat: true })
    render(generator, 1.25)
    expect(generator.done).toBe(false)
    expect(generator.progress).toBeCloseTo(0.25, 2)
  })

  it('puede ser descendente', () => {
    const generator = start({ signal: 'sweep', from: 1000, to: 100 })
    const first = crossings(render(generator, 0.3))
    expect(crossings(render(generator, 0.3))).toBeLessThan(first)
  })
})

it('no hay saltos al empezar, cambiar de frecuencia, de señal o parar', () => {
  const generator = start({ signal: 'tone', hz: 100, gain: 1 })
  const parts = [render(generator, 0.1)]
  for (const change of [{ hz: 150 }, { signal: 'sweep', from: 100, to: 150 }, { signal: 'tone', playing: false }]) {
    generator.set({ ...base, gain: 1, hz: 100, ...change })
    parts.push(render(generator, 0.2))
  }
  const all = parts.flatMap((part) => [...part])
  const jump = Math.max(...all.slice(1).map((v, i) => Math.abs(v - all[i])))
  expect(jump).toBeLessThan(0.03)
  expect(all.at(-1)).toBe(0)
})
