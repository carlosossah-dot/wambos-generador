import { renderWav } from './wav.js'

onmessage = ({ data }) => {
  const buffer = renderWav(data.settings, data.seconds, data.gains, data.sampleRate)
  postMessage(buffer, [buffer])
}
