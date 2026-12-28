import { Generator } from './generator.js'

registerProcessor('generator', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.generator = new Generator(sampleRate)
    this.blocks = 0
    this.wasDone = false
    this.port.onmessage = ({ data }) => this.generator.set(data)
  }

  process(_, [output]) {
    const { generator } = this
    generator.render(output[0])
    for (let c = 1; c < output.length; c++) output[c].set(output[0])
    // Avance del barrido, unas 47 veces por segundo; −1 avisa de que ha terminado.
    if (generator.done !== this.wasDone) {
      this.wasDone = generator.done
      if (generator.done) this.port.postMessage(-1)
    } else if (generator.signal === 'sweep' && !generator.ended && ++this.blocks % 8 === 0) {
      this.port.postMessage(generator.progress)
    }
    return true
  }
})
