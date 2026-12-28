import { CHANNEL_GAINS, SAMPLE_RATE, toGenerator } from './audio/message'
import { NAMES, type Settings } from './settings'

/** Crea el WAV en otro hilo, para no parar la página ni el sonido. */
export function renderFile(settings: Settings, seconds: number): Promise<File> {
  const worker = new Worker(new URL('./audio/wav-worker.js', import.meta.url), { type: 'module' })
  return new Promise<File>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => resolve(new File([data], fileName(settings, seconds), { type: 'audio/wav' }))
    worker.onerror = () => reject(new Error('No se pudo crear el WAV'))
    worker.postMessage({ settings: toGenerator(settings, true), seconds, gains: CHANNEL_GAINS[settings.channel], sampleRate: SAMPLE_RATE })
  }).finally(() => worker.terminate())
}

/** Duración de lo que se exporta: un barrido va entero, una vez. */
export function exportSeconds(settings: Settings, seconds: number): number {
  return settings.signal === 'sweep' ? toGenerator(settings, true).seconds : seconds
}

function fileName(settings: Settings, seconds: number): string {
  const { signal, pinkWidth, pinkHz, hz, from, to, db } = settings
  const detail = signal === 'tone' ? [`${hz}Hz`] : signal === 'sweep' ? [`${from}-${to}Hz`] : signal === 'pink' && pinkWidth > 0 ? [`${pinkHz}Hz`] : []
  return [NAMES[signal].toLowerCase().replace(' ', '-'), ...detail, `${db}dBFS`, `${exportSeconds(settings, seconds)}s`].join('_') + '.wav'
}

/** En el móvil abre el menú de compartir; en el ordenador descarga el archivo. */
export async function saveFile(file: File): Promise<void> {
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return // se canceló
    }
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}
