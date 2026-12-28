import { expect, it } from 'vitest'
import { BANDS, bandCenters, bandEdges, hzToUnit, nearestBand, nextBand, parseHz, roundHz, sweepSteps, unitToHz } from './frequency'

it.each([
  ['1000', 1000], ['31,5', 31.5], ['31.5', 31.5], ['1.000', 1000], ['12.500,5 Hz', 12500.5],
  ['1,5k', 1500], ['1.125 kHz', 1125], ['2 kHz', 2000],
])('lee «%s»', (text, hz) => expect(parseHz(text)).toBeCloseTo(hz, 6))

it.each(['', 'abc', '-50', '1,2,3', 'k'])('rechaza «%s»', (text) => expect(parseHz(text)).toBeNull())

it('el eje va de 20 Hz a 20 kHz y vuelve', () => {
  expect(hzToUnit(20)).toBe(0)
  expect(hzToUnit(20000)).toBe(1)
  expect(unitToHz(hzToUnit(440))).toBeCloseTo(440)
  expect(roundHz(unitToHz(1))).toBe(20000)
  expect(roundHz(unitToHz(0))).toBe(20)
})

it('salta a la banda contigua sin salirse', () => {
  expect(nextBand(1000, 1)).toBe(1250)
  expect(nextBand(1100, -1)).toBe(1000)
  expect(nextBand(20000, 1)).toBe(20000)
  expect(nextBand(20, -1)).toBe(20)
})

it('los pasos incluyen los extremos y las bandas intermedias', () => {
  expect(sweepSteps(20, 20000)).toHaveLength(31)
  expect(sweepSteps(90, 200)).toEqual([90, 100, 125, 160, 200])
  expect(sweepSteps(440, 440)).toEqual([440])
})

it('cada banda contiene su centro y empieza donde acaba la anterior', () => {
  BANDS.forEach((band, i) => {
    const [low, high] = bandEdges(band)
    expect(low < band && band < high).toBe(true)
    if (i > 0) expect(bandEdges(BANDS[i - 1])[1]).toBeCloseTo(low, 6)
  })
})

it('las bandas de una octava son contiguas', () => {
  const octaves = bandCenters(1)
  expect(octaves).toEqual([31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000])
  octaves.slice(1).forEach((hz, i) => expect(bandEdges(octaves[i], 1)[1]).toBeCloseTo(bandEdges(hz, 1)[0], 6))
  expect(nearestBand(20, octaves)).toBe(31.5)
  expect(nearestBand(800, octaves)).toBe(1000)
})
