/** Ruido blanco → rosa (−3 dB por octava), de Paul Kellet: polo y ganancia de cada filtro. */
const POLES = [0.99886, 0.99332, 0.969, 0.8665, 0.55, -0.7616]
const GAINS = [0.0555179, 0.0750759, 0.153852, 0.3104856, 0.5329522, -0.016898]
const DIRECT = 0.5362
const DELAYED = 0.115926

/** Con potencia de salida 1 para ruido uniforme de amplitud 1. */
export class PinkFilter {
  private readonly state = new Float64Array(POLES.length)
  private delayed = 0
  private scale = 1

  constructor() {
    let energy = 0
    for (let i = 0; i < 20000; i++) energy += this.next(i === 0 ? 1 : 0) ** 2
    this.scale = Math.sqrt(3 / energy)
    this.state.fill(0)
  }

  next(white: number): number {
    const { state } = this
    let sum = this.delayed + white * DIRECT
    for (let i = 0; i < POLES.length; i++) sum += state[i] = POLES[i] * state[i] + white * GAINS[i]
    this.delayed = white * DELAYED
    return sum * this.scale
  }
}

/** Potencia del filtro, sin escalar, a `w` radianes por muestra. */
export function pinkPower(w: number): number {
  const cos = Math.cos(w)
  const sin = Math.sin(w)
  let re = DIRECT + DELAYED * cos
  let im = -DELAYED * sin
  for (let i = 0; i < POLES.length; i++) {
    const a = 1 - POLES[i] * cos
    const b = POLES[i] * sin
    const scale = GAINS[i] / (a * a + b * b)
    re += a * scale
    im -= b * scale
  }
  return re * re + im * im
}
