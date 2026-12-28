import { Generator } from './generator.js'

/** Lo que tarda en apagarse la señal al final, en segundos. */
const TAIL = 0.06
const HEADER = 44
/** 2 canales de 24 bits. */
const FRAME = 6

/**
 * Archivo WAV estéreo de 24 bits con la señal. Un barrido se exporta entero, una sola
 * vez, y `seconds` no cuenta. `gains` son las ganancias de los dos canales.
 */
export function renderWav(settings, seconds, gains, sampleRate) {
  const sweep = settings.signal === 'sweep'
  const tail = Math.round(TAIL * sampleRate)
  const frames = sweep ? Math.round(settings.seconds * sampleRate) + tail : Math.round(seconds * sampleRate)
  const buffer = new ArrayBuffer(HEADER + frames * FRAME)
  writeHeader(new DataView(buffer), frames, sampleRate)
  const bytes = new Uint8Array(buffer, HEADER)
  const generator = new Generator(sampleRate)
  generator.set({ ...settings, repeat: false, playing: true })
  let at = 0
  const write = (count) => {
    const block = new Float32Array(4096)
    for (let left = count; left > 0; left -= block.length) {
      const part = left < block.length ? block.subarray(0, left) : block
      generator.render(part)
      for (const sample of part) {
        for (const gain of gains) {
          const value = Math.round(sample * gain * 0x7fffff)
          bytes[at++] = value
          bytes[at++] = value >> 8
          bytes[at++] = value >> 16
        }
      }
    }
  }
  write(frames - tail)
  // El barrido se apaga solo al terminar; los demás hay que pararlos.
  if (!sweep) generator.set({ ...settings, repeat: false, playing: false })
  write(tail)
  return buffer
}

function writeHeader(view, frames, sampleRate) {
  const text = (at, value) => [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)))
  const size = frames * FRAME
  text(0, 'RIFF')
  view.setUint32(4, HEADER - 8 + size, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 2, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * FRAME, true)
  view.setUint16(32, FRAME, true)
  view.setUint16(34, 24, true)
  text(36, 'data')
  view.setUint32(40, size, true)
}
