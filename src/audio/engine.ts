import { sweepSteps } from '../frequency'

export type Signal = 'white' | 'pink' | 'tone' | 'sweep'
export type SweepShape = 'log' | 'linear' | 'steps'

export interface Settings {
  signal: Signal
  /** Nivel en dBFS: un seno de amplitud máxima es 0. */
  db: number
  hz: number
  shape: SweepShape
  /** Descendente: de `to` a `from`. */
  down: boolean
  /** Extremos del barrido; `from` es siempre el más grave. */
  from: number
  to: number
  seconds: number
  repeat: boolean
}

/** Lo más alto que puede sonar cada señal sin recortar: los picos del ruido superan su valor eficaz. */
export const MAX_LEVEL: Record<Signal, number> = { white: -2, pink: -12, tone: 0, sweep: 0 }

/** Fija, para que 20 kHz quepa siempre y el filtro del ruido rosa sea exacto. El navegador convierte a la de la salida. */
const SAMPLE_RATE = 48000
/** Lo que tarda en apagarse el sonido antes de suspender el audio, en ms. */
const FADE_OUT = 200

export class Engine {
  playing = false
  analyser: AnalyserNode | null = null
  private context: AudioContext | null = null
  private node: AudioWorkletNode | null = null
  private suspendTimer = 0
  private settings: Settings
  private readonly onProgress: (progress: number) => void
  private readonly onStop: () => void

  /** `onStop` avisa de las paradas que no pide la página: fin del barrido o audio interrumpido. */
  constructor(settings: Settings, onProgress: (progress: number) => void, onStop: () => void) {
    this.settings = settings
    this.onProgress = onProgress
    this.onStop = onStop
  }

  update(settings: Settings): void {
    this.settings = settings
    this.send()
  }

  async start(): Promise<void> {
    clearTimeout(this.suspendTimer)
    // En iPhone, que suene aunque el interruptor de silencio esté puesto.
    const session = (navigator as { audioSession?: { type: string } }).audioSession
    if (session) session.type = 'playback'
    const context = (this.context ??= new AudioContext({ sampleRate: SAMPLE_RATE }))
    // Dentro del clic: después de una espera, Safari ya no lo permitiría.
    const resumed = context.resume()
    if (!this.node) {
      await context.audioWorklet.addModule(new URL('./generator.js', import.meta.url))
      this.connect(context)
    }
    await resumed
    this.playing = true
    this.send()
  }

  stop(): void {
    this.playing = false
    this.send()
    clearTimeout(this.suspendTimer)
    this.suspendTimer = window.setTimeout(() => void this.context?.suspend(), FADE_OUT)
  }

  private connect(context: AudioContext): void {
    const node = new AudioWorkletNode(context, 'generator', { numberOfInputs: 0, outputChannelCount: [1] })
    node.port.onmessage = ({ data }: MessageEvent<number>) => {
      if (!this.playing) return
      if (data >= 0) this.onProgress(data)
      else this.interrupt()
    }
    const analyser = new AnalyserNode(context, { fftSize: 8192, smoothingTimeConstant: 0.92 })
    node.connect(analyser).connect(context.destination)
    context.addEventListener('statechange', () => {
      if (this.playing && context.state !== 'running') this.interrupt()
    })
    this.node = node
    this.analyser = analyser
  }

  private interrupt(): void {
    this.stop()
    this.onStop()
  }

  private send(): void {
    const { db, ...rest } = this.settings
    this.node?.port.postMessage({ ...rest, steps: sweepSteps(rest.from, rest.to), gain: 10 ** (db / 20), playing: this.playing })
  }
}
