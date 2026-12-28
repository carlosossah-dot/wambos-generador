import type { Settings } from '../settings'
import { CHANNEL_GAINS, SAMPLE_RATE, toGenerator } from './message'
import processorUrl from './processor.js?worker&url'

/** Constante de tiempo al encender o apagar un canal, en segundos: evita chasquidos. */
const CHANNEL_FADE = 0.005
/** Lo que tarda en apagarse el sonido antes de suspender el audio, en ms. */
const FADE_OUT = 200

export class Engine {
  playing = false
  analyser: AnalyserNode | null = null
  private context: AudioContext | null = null
  private node: AudioWorkletNode | null = null
  /** Izquierdo y derecho. */
  private outputs: GainNode[] = []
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
      await context.audioWorklet.addModule(processorUrl)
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
    node.connect(analyser)
    // El analizador va antes del reparto: el nivel que muestra no depende de los canales elegidos.
    const merger = new ChannelMergerNode(context, { numberOfInputs: 2 })
    this.outputs = CHANNEL_GAINS[this.settings.channel].map((gain, side) => {
      const output = new GainNode(context, { gain })
      analyser.connect(output).connect(merger, 0, side)
      return output
    })
    merger.connect(context.destination)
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
    if (!this.node || !this.analyser) return
    const message = toGenerator(this.settings, this.playing)
    // Una banda estrecha pide más detalle en graves, y con ruido no importa que tarde más en actualizarse.
    const size = message.band ? 32768 : 8192
    if (this.analyser.fftSize !== size) this.analyser.fftSize = size
    CHANNEL_GAINS[this.settings.channel].forEach((gain, side) => this.outputs[side].gain.setTargetAtTime(gain, 0, CHANNEL_FADE))
    this.node.port.postMessage(message)
  }
}
