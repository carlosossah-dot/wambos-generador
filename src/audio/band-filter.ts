import { bandEdges } from '../frequency'
import type { PinkWidth } from '../settings'
import { pinkPower } from './pink'

/** Paso banda en tres secciones con numerador 1 − z⁻². */
export interface BandFilter {
  id: string
  /** a1 y a2 de cada sección. */
  sections: number[]
  gain: number
}

/**
 * Butterworth de orden 6, el mismo diseño que usa Wambos RTA para medir por bandas.
 * La ganancia deja el ruido rosa filtrado con la misma potencia que el completo.
 */
export function pinkBand(center: number, width: Exclude<PinkWidth, 0>, sampleRate: number): BandFilter {
  const [low, high] = bandEdges(center, width)
  // Ya compensadas para la transformada bilineal, con 2·fs = 1.
  const w1 = Math.tan((Math.PI * low) / sampleRate)
  const w2 = Math.tan((Math.PI * high) / sampleRate)
  const half = (w2 - w1) / 2
  const w0 = w1 * w2
  const sections: number[] = []
  const addPole = (re: number, im: number) => {
    // z = (1 + s) / (1 − s)
    const d = (1 - re) ** 2 + im ** 2
    const zr = (1 - re * re - im * im) / d
    const zi = (2 * im) / d
    sections.push(-2 * zr, zr * zr + zi * zi)
  }
  // Polo real del prototipo: un par conjugado, o dos reales si la banda es muy ancha.
  if (w0 >= half * half) {
    addPole(-half, Math.sqrt(w0 - half * half))
  } else {
    const root = Math.sqrt(half * half - w0)
    const z1 = (1 - half + root) / (1 + half - root)
    const z2 = (1 - half - root) / (1 + half + root)
    sections.push(-(z1 + z2), z1 * z2)
  }
  // Polo complejo del prototipo: s = p·B/2 ± √((p·B/2)² − w0²).
  const pr = half * Math.cos((2 * Math.PI) / 3)
  const pi = half * Math.sin((2 * Math.PI) / 3)
  const qr = pr * pr - pi * pi - w0
  const qi = 2 * pr * pi
  const mod = Math.hypot(qr, qi)
  const rootR = Math.sqrt((mod + qr) / 2)
  const rootI = Math.sign(qi) * Math.sqrt((mod - qr) / 2)
  addPole(pr + rootR, pi + rootI)
  addPole(pr - rootR, pi - rootI)

  // Potencia con y sin filtro, sumada en pasos iguales del eje logarítmico.
  let full = 0
  let filtered = 0
  for (let w = 1e-5; w < Math.PI; w *= 1.002) {
    const power = pinkPower(w) * w
    full += power
    filtered += power * response(sections, w)
  }
  return { id: `${center}/${width}`, sections, gain: Math.sqrt(full / filtered) }
}

function response(sections: number[], w: number): number {
  let power = 1
  for (let s = 0; s < sections.length; s += 2) {
    const re = 1 + sections[s] * Math.cos(w) + sections[s + 1] * Math.cos(2 * w)
    const im = sections[s] * Math.sin(w) + sections[s + 1] * Math.sin(2 * w)
    power *= (2 * Math.sin(w)) ** 2 / (re * re + im * im)
  }
  return power
}
