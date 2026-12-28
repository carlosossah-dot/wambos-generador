// Verifica la app compilada en Edge real (o CHANNEL=chrome). Uso: npm run build && npm run e2e
// Con JOBS=<número> cambia cuántas páginas prueba a la vez.
// Con ONLY=<texto> ejecuta solo los escenarios cuyo nombre lo contiene.
// Con SHOTS=<carpeta> guarda capturas de pantalla.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { availableParallelism } from 'node:os'
import { extname } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const shots = process.env.SHOTS
const server = await preview({ preview: { port: 0 } })
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'msedge', args: ['--mute-audio'] })

/** Guarda el último analizador creado para medir lo que sale de verdad. */
function spy() {
  const Original = window.AnalyserNode
  window.AnalyserNode = class extends Original {
    constructor(...args) {
      super(...args)
      window.analyser = this
    }
  }
  // Escucha aparte lo que llega a cada canal de la salida.
  const connect = AudioNode.prototype.connect
  AudioNode.prototype.connect = function (target, ...rest) {
    if (target instanceof AudioDestinationNode) {
      const splitter = new ChannelSplitterNode(this.context, { numberOfOutputs: 2 })
      connect.call(this, splitter)
      window.sides = [0, 1].map((side) => {
        const tap = new Original(this.context, { fftSize: 8192 })
        connect.call(splitter, tap, side)
        return tap
      })
    }
    return connect.call(this, target, ...rest)
  }
}
/** Nivel eficaz (dBFS de un seno), frecuencia del bin más alto y caída entre 200–400 Hz y 3200–6400 Hz. */
const measure = (page) => page.evaluate(async () => {
  const { analyser } = window
  const smoothing = analyser.smoothingTimeConstant
  analyser.smoothingTimeConstant = 0
  // Con el reloj del audio: con el equipo cargado puede ir por detrás del de la página.
  const audio = async (seconds) => {
    const end = analyser.context.currentTime + seconds
    while (analyser.context.currentTime < end) await new Promise((resolve) => setTimeout(resolve, 5))
  }
  await audio(0.4)
  const samples = new Float32Array(analyser.fftSize)
  const bins = new Float32Array(analyser.frequencyBinCount)
  const width = analyser.context.sampleRate / analyser.fftSize
  const power = new Float64Array(bins.length)
  let sum = 0
  for (let i = 0; i < 10; i++) {
    await audio(0.18)
    analyser.getFloatTimeDomainData(samples)
    analyser.getFloatFrequencyData(bins)
    for (const v of samples) sum += (2 * v * v) / samples.length / 10
    bins.forEach((db, k) => (power[k] += 10 ** (db / 10)))
  }
  analyser.smoothingTimeConstant = smoothing
  const mean = (from, to) => {
    const part = power.slice(Math.ceil(from / width), Math.floor(to / width))
    return 10 * Math.log10(part.reduce((a, b) => a + b, 0) / part.length)
  }
  return { db: 10 * Math.log10(sum), hz: power.indexOf(Math.max(...power)) * width, drop: mean(200, 400) - mean(3200, 6400) }
})
/** Centro del pico dibujado (en Hz) y su ancho en píxeles, a partir de los píxeles del color de la curva. */
const drawnPeak = (page) => page.locator('#plot').evaluate((canvas) => {
  const { width, height } = canvas
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height)
  const ratio = width / canvas.clientWidth
  let [low, high] = [Infinity, -Infinity]
  for (let y = 0; y < height - 32 * ratio; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x)
      if (Math.abs(data[i] - 63) + Math.abs(data[i + 1] - 211) + Math.abs(data[i + 2] - 186) < 40) [low, high] = [Math.min(low, x), Math.max(high, x)]
    }
  }
  const unit = ((low + high + 1) / 2 / ratio - 42) / (canvas.clientWidth - 56)
  return { hz: 20 * 1000 ** unit, width: (high - low) / ratio }
})
const near = (value, expected, tolerance, what) =>
  assert.ok(Math.abs(value - expected) <= tolerance, `${what}: ${value}, se esperaba ${expected} ± ${tolerance}`)

/** Espera a que el botón diga «Detener» (suena) o «Iniciar». Si no llega, cuenta cómo está la página. */
const playing = (page, label) =>
  page.waitForFunction((label) => document.querySelector('#play').textContent === label, label, { timeout: 15000 }).catch(async () => {
    const state = await page.evaluate(() => ({
      boton: document.querySelector('#play').textContent,
      desactivado: document.querySelector('#play').disabled,
      estado: document.querySelector('#status').textContent,
      audio: window.analyser?.context.state,
      foco: document.activeElement.id || document.activeElement.tagName,
    }))
    throw new Error(`se esperaba «${label}»: ${JSON.stringify(state)}`)
  })

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
/** Servidor propio de dist/, que se puede apagar de verdad y publicar una versión nueva. */
async function serveDist() {
  let version = ''
  const http = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname
    const file = path === '/' ? '/index.html' : path
    try {
      let body = await readFile(`dist${file}`)
      if (file === '/sw.js') body = String(body).replace(/[0-9a-f]{12}/, (hash) => hash + version)
      response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'text/plain' }).end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise((resolve) => http.listen(0, 'localhost', resolve))
  return {
    url: `http://localhost:${http.address().port}/`,
    publish: () => (version = 'x'),
    stop: () => new Promise((resolve) => {
      http.close(resolve)
      http.closeAllConnections()
    }),
  }
}

/** Independientes entre sí: cada uno corre en su propia página, con su propio audio. */
const scenarios = {
  async ruido(page, shot) {
    await page.click('#play')
    await playing(page, 'Detener')
    await page.waitForTimeout(1500)
    await shot('rosa')
    let result = await measure(page)
    near(result.db, -30, 1.5, 'nivel del ruido rosa')
    near(result.drop, 12, 1.5, 'caída del ruido rosa')
    await page.check('input[value=white]')
    await page.waitForTimeout(1500)
    await shot('blanco')
    result = await measure(page)
    near(result.db, -30, 1, 'nivel del ruido blanco')
    near(result.drop, 0, 1, 'caída del ruido blanco')
  },

  async tono(page, shot) {
    await page.check('input[value=tone]')
    await page.click('#play')
    await playing(page, 'Detener')
    for (const [typed, hz] of [['20', 20], ['20k', 20000], ['5', 20], ['99999', 20000], ['1000', 1000]]) {
      await page.fill('#hz', typed)
      await page.press('#hz', 'Enter')
      const result = await measure(page)
      near(result.hz, hz, 6, `tono «${typed}»`)
      near(result.db, -30, 0.5, `nivel del tono «${typed}»`)
    }
    for (const hz of [31.5, 60, 1000, 10000]) {
      await page.fill('#hz', String(hz))
      await page.press('#hz', 'Enter')
      await page.waitForTimeout(300)
      const peak = await drawnPeak(page)
      near(peak.hz / hz, 1, 0.04, `centro del pico dibujado a ${hz} Hz`)
      assert.ok(peak.width > 4 && peak.width < 30, `ancho del pico a ${hz} Hz: ${peak.width}`)
      if (hz === 60) await shot('tono-60')
    }
    await page.fill('#hz', '1000')
    await page.press('#hz', 'Enter')
    await page.fill('#hz', 'abc')
    await page.press('#hz', 'Enter')
    assert.equal(await page.inputValue('#hz'), '1000')
    await page.click('#band-up')
    assert.equal(await page.inputValue('#hz'), '1250')
    await page.waitForTimeout(400)
    await shot('tono')
    const box = await page.locator('#plot').boundingBox()
    await page.mouse.click(box.x + 42 + (box.width - 56) / 3, box.y + 100)
    near(Number((await page.inputValue('#hz')).replace(',', '.')), 200, 10, 'clic en la gráfica')
    await page.locator('#level').fill('0')
    await page.check('input[value=pink]')
    assert.match(await page.locator('#level-value').innerText(), /−12/)
  },

  async barrido(page, shot) {
    await page.check('input[value=sweep]')
    await page.click('#play')
    await playing(page, 'Detener')
    await page.waitForTimeout(1200)
    const peak = await drawnPeak(page)
    assert.ok(peak.width > 4 && peak.width < 30, `ancho del pico del barrido en graves: ${peak.width}`)
    await shot('barrido-graves')
    await page.waitForTimeout(2300)
    await shot('barrido')
    await page.selectOption('#seconds', '1')
    await page.uncheck('#repeat')
    await playing(page, 'Iniciar')
    assert.equal(await page.locator('#status').innerText(), 'Barrido terminado.')
    await page.click('#play')
    await playing(page, 'Detener')
    await page.click('#play')
    await page.waitForFunction(() => window.analyser.context.state === 'suspended')
    const barColor = () => page.locator('meta[name="theme-color"]').getAttribute('content')
    assert.equal(await barColor(), '#25282b')
    await page.click('#settings-toggle')
    await page.selectOption('#theme', 'light')
    await page.click('#settings-close')
    assert.equal(await barColor(), '#d6d9db')
    await shot('claro')
    await page.reload()
    assert.ok(await page.isChecked('input[value=sweep]'), 'recuerda la señal')
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
  },

  async tipos(page, shot) {
    const readout = async () => Number((await page.locator('#main-value').innerText()).replace(/[^\d,]/g, '').replace(',', '.'))
    /** Frecuencia que suena de verdad, por sus cruces por cero. */
    const heard = () => page.evaluate(() => {
      const { analyser } = window
      const samples = new Float32Array(analyser.fftSize)
      analyser.getFloatTimeDomainData(samples)
      const ups = []
      for (let i = 1; i < samples.length; i++) if (samples[i - 1] < 0 && samples[i] >= 0) ups.push(i)
      return ((ups.length - 1) * analyser.context.sampleRate) / (ups.at(-1) - ups[0])
    })
    /** Espera con el reloj del audio, que puede arrancar tarde. */
    const sounding = async (seconds) => {
      const end = await page.evaluate((seconds) => window.analyser.context.currentTime + seconds, seconds)
      await page.waitForFunction((end) => window.analyser.context.currentTime >= end, end)
    }
    await page.check('input[value=sweep]')
    // La mínima por encima de la máxima: se intercambian.
    await page.fill('#to', '500')
    await page.press('#to', 'Enter')
    await page.fill('#from', '1000')
    await page.press('#from', 'Enter')
    assert.deepEqual([await page.inputValue('#from'), await page.inputValue('#to')], ['500', '1000'])
    await page.selectOption('#seconds', '5')
    assert.ok(await page.locator('#step-seconds').isHidden())
    await page.click('#play')
    await playing(page, 'Detener')
    for (const shape of ['log', 'linear', 'steps']) {
      await page.selectOption('#shape', shape)
      if (shape === 'steps') {
        assert.ok(await page.locator('#seconds').isHidden())
        await page.selectOption('#step-seconds', '1')
      }
      for (const direction of ['up', 'down']) {
        await page.selectOption('#direction', direction)
        await sounding(0.5)
        const [first, sound] = [await readout(), await heard()]
        near(sound / first, 1, 0.3, `${shape} ${direction}: lo que suena frente a lo que pone`)
        await sounding(1.8)
        const second = await readout()
        assert.ok(direction === 'up' ? second > first : second < first, `${shape} ${direction}: ${first} → ${second}`)
        if (shape === 'steps') {
          assert.ok([500, 630, 800, 1000].includes(second), `paso: ${second}`)
          assert.match(await page.locator('#elapsed').innerText(), /^[34] de 4$/) // a los 2,3 s, con pasos de 1 s
        }
      }
    }
    // La barra ocupa la banda que suena. Se repite si cambia de paso mientras se mira.
    let bar
    let hz
    do {
      hz = await readout()
      bar = await drawnPeak(page)
    } while (hz !== await readout())
    near(bar.hz / hz, 1, 0.06, `centro de la barra de ${hz} Hz`)
    const band = (await page.locator('#plot').evaluate((canvas) => canvas.clientWidth - 56)) / 30
    near(bar.width, band, 3, 'ancho de la barra')
    await shot('escalonado')
    await page.fill('#from', '20')
    await page.press('#from', 'Enter')
    await page.fill('#to', '20000')
    await page.press('#to', 'Enter')
    await sounding(0.3)
    await shot('escalonado-completo')
    await page.reload()
    assert.deepEqual([await page.inputValue('#shape'), await page.inputValue('#direction')], ['steps', 'down'])
    // Lo guardado por la versión anterior: descendente era «desde» mayor que «hasta».
    await page.evaluate(() => localStorage.setItem('generator', JSON.stringify({ signal: 'sweep', from: 800, to: 100 })))
    await page.reload()
    assert.deepEqual([await page.inputValue('#from'), await page.inputValue('#to'), await page.inputValue('#direction')], ['100', '800', 'down'])
  },

  async salida(page, shot) {
    await page.addInitScript(() => {
      window.locks = 0
      Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => {
        window.locks++
        const lock = { released: false, release: async () => {
          if (!lock.released) window.locks--
          lock.released = true
        } }
        return lock
      } } })
    })
    await page.reload()
    const locks = () => page.evaluate(() => window.locks)
    await page.check('input[value=tone]')
    await page.click('#play')
    await playing(page, 'Detener')
    await page.waitForFunction(() => window.locks === 1)
    for (const [channel, left, right, status] of [
      ['both', -30, -30, 'Sonando: tono puro.'],
      ['left', -30, -Infinity, 'Sonando: tono puro, solo canal izquierdo.'],
      ['inverted', -30, -30, 'Sonando: tono puro, con el derecho invertido.'],
      ['right', -Infinity, -30, 'Sonando: tono puro, solo canal derecho.'],
    ]) {
      await page.selectOption('#channel', channel)
      const shown = await measure(page) // espera a que el audio avance
      near(shown.db, -30, 0.5, `nivel mostrado con ${channel}`)
      const levels = await page.evaluate(() => window.sides.map((tap) => {
        const samples = new Float32Array(tap.fftSize)
        tap.getFloatTimeDomainData(samples)
        return 10 * Math.log10(samples.reduce((sum, v) => sum + 2 * v * v, 0) / samples.length)
      }))
      for (const [side, expected] of [left, right].entries()) {
        if (expected === -Infinity) assert.ok(levels[side] < -100, `${channel}: el otro canal suena a ${levels[side]}`)
        else near(levels[side], expected, 0.5, `${channel}, canal ${side}`)
      }
      assert.equal(await page.locator('#status').innerText(), status)
      if (channel === 'both' || channel === 'inverted') {
        // Relación entre los dos canales en el mismo instante: 1 iguales, −1 opuestos.
        const relation = await page.evaluate(() => {
          const [a, b] = window.sides.map((tap) => {
            const samples = new Float32Array(tap.fftSize)
            tap.getFloatTimeDomainData(samples)
            return samples
          })
          return a.reduce((sum, v, i) => sum + v * b[i], 0) / a.reduce((sum, v) => sum + v * v, 0)
        })
        near(relation, channel === 'both' ? 1 : -1, 0.01, `polaridad con ${channel}`)
      }
    }
    await shot('salida')
    assert.equal(await locks(), 1, 'una sola petición de pantalla encendida')
    await page.click('#play')
    await playing(page, 'Iniciar')
    assert.equal(await locks(), 0, 'al detener se libera la pantalla')
    await page.reload()
    assert.equal(await page.inputValue('#channel'), 'right')
  },

  async bandas(page, shot) {
    await page.click('#play')
    await playing(page, 'Detener')
    assert.ok(await page.locator('#pink-hz').isHidden())
    await page.selectOption('#pink-width', '3')
    assert.equal(await page.inputValue('#pink-hz'), '1000')
    let result = await measure(page)
    near(result.hz, 1000, 130, 'centro de la banda de 1/3 de octava')
    near(result.db, -30, 1.5, 'nivel de la banda')
    await shot('rosa-tercio')
    await page.click('#pink-up')
    assert.equal(await page.inputValue('#pink-hz'), '1250')
    await page.selectOption('#pink-width', '1')
    assert.equal(await page.inputValue('#pink-hz'), '1000')
    await page.selectOption('#pink-hz', '63')
    await page.waitForTimeout(1500)
    await shot('rosa-octava')
    result = await measure(page)
    near(result.hz, 63, 30, 'centro de la banda de una octava')
    assert.match(await page.locator('#elapsed').innerText(), /63/)
    await page.reload()
    assert.deepEqual([await page.inputValue('#pink-width'), await page.inputValue('#pink-hz')], ['1', '63'])
  },

  async pulso(page, shot) {
    await page.check('input[value=pulse]')
    await page.locator('#level').fill('-6')
    await page.click('#play')
    await playing(page, 'Detener')
    // Extremos de lo que sale durante algo más de un segundo.
    const [low, high] = await page.evaluate(async () => {
      const { analyser } = window
      const samples = new Float32Array(analyser.fftSize)
      const end = analyser.context.currentTime + 1.5
      let [low, high] = [0, 0]
      while (analyser.context.currentTime < end) {
        analyser.getFloatTimeDomainData(samples)
        for (const v of samples) [low, high] = [Math.min(low, v), Math.max(high, v)]
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
      return [low, high]
    })
    near(20 * Math.log10(high), -6, 0.1, 'pico del pulso')
    assert.equal(low, 0, 'el pulso no baja de cero')
    await shot('pulso')
  },

  async archivo(page, shot) {
    await page.addInitScript(() => (navigator.canShare = () => false))
    await page.reload()
    await page.click('#settings-toggle')
    const save = async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')])
      const wav = await readFile(await download.path())
      const frames = wav.readUInt32LE(40) / 6
      let power = 0
      for (let i = 0; i < frames; i++) power += (wav.readIntLE(44 + 6 * i, 3) / 2 ** 23) ** 2
      return { name: download.suggestedFilename(), wav, frames, db: 10 * Math.log10((2 * power) / frames) }
    }
    const pink = await save()
    assert.equal(pink.name, 'ruido-rosa_-30dBFS_10s.wav')
    assert.equal(pink.wav.toString('latin1', 0, 4), 'RIFF')
    assert.equal(pink.frames, 480000)
    near(pink.db, -30, 0.7, 'nivel del WAV')
    await shot('configuracion')
    await page.click('#settings-close')
    await page.check('input[value=sweep]')
    await page.selectOption('#seconds', '3')
    await page.click('#settings-toggle')
    assert.ok(await page.locator('#export-seconds').isDisabled())
    const sweep = await save()
    assert.equal(sweep.name, 'barrido_20-20000Hz_-30dBFS_3s.wav')
    assert.equal(sweep.frames, 3.06 * 48000)
  },

  async ajustes(page, shot) {
    // Los minutos del temporizador pasan 60 veces más deprisa. RTA guarda su propio tema en el mismo dominio.
    await page.addInitScript(() => {
      const original = window.setTimeout
      window.setTimeout = (task, delay, ...rest) => original(task, delay >= 60000 ? delay / 60 : delay, ...rest)
    })
    await page.evaluate(() => {
      localStorage.clear()
      localStorage.setItem('theme', 'light')
    })
    await page.reload()
    const theme = () => page.locator('html').getAttribute('data-theme')
    assert.equal(await theme(), 'light', 'parte del tema que ya había')
    await page.evaluate(() => localStorage.setItem('theme', 'dark'))
    await page.reload()
    assert.equal(await theme(), 'light', 'cambiarlo en RTA ya no lo cambia aquí')

    // Guardar, cambiar y recuperar.
    await page.check('input[value=tone]')
    await page.fill('#hz', '63')
    await page.press('#hz', 'Enter')
    await page.click('#settings-toggle')
    await page.fill('#preset-name', 'Sub <b>63</b>')
    await page.press('#preset-name', 'Enter')
    await page.fill('#preset-name', 'Otro')
    await page.press('#preset-name', 'Enter')
    await page.click('#settings-close')
    await page.check('input[value=white]')
    await page.reload()
    await page.click('#settings-toggle')
    assert.deepEqual(await page.locator('#presets .use').allInnerTexts(), ['Sub <b>63</b>', 'Otro'])
    await shot('guardados')
    await page.locator('#presets .use').first().click()
    assert.ok(await page.isChecked('input[value=tone]'))
    assert.equal(await page.inputValue('#hz'), '63')
    page.once('dialog', (dialog) => dialog.accept())
    await page.click('[aria-label="Quitar Otro"]')
    assert.equal(await page.locator('#presets li').count(), 1)

    // Escape cierra la ventana y devuelve el foco al botón.
    await page.keyboard.press('Escape')
    assert.ok(await page.locator('#settings').isHidden())
    await page.waitForFunction(() => document.activeElement.id === 'settings-toggle', null, { timeout: 3000 })

    // Atajos.
    await page.evaluate(() => document.activeElement.blur())
    await page.keyboard.press('Space')
    await playing(page, 'Detener')
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.inputValue('#hz'), '80')
    await page.keyboard.press('ArrowLeft')
    assert.equal(await page.inputValue('#hz'), '63')
    await page.keyboard.press('Space')
    await playing(page, 'Iniciar')
    await page.focus('#hz')
    await page.keyboard.press('Space')
    await page.waitForTimeout(200)
    assert.equal(await page.locator('#play').innerText(), 'Iniciar', 'escribiendo, el espacio no inicia')
    // Tras elegir la señal con el ratón, las flechas no cambian de señal.
    await page.locator('.signals label', { hasText: 'Tono puro' }).click()
    await page.keyboard.press('ArrowRight')
    assert.ok(await page.isChecked('input[value=tone]'))

    // Temporizador.
    await page.click('#settings-toggle')
    await page.selectOption('#timer', '1')
    await page.click('#settings-close')
    await page.click('#play')
    await page.waitForFunction(() => /Se detiene a las \d/.test(document.querySelector('#status').textContent))
    await playing(page, 'Iniciar')
    assert.equal(await page.locator('#status').innerText(), 'Detenido por el temporizador.')
  },

  async inicio(page, shot) {
    const splash = page.locator('#splash')
    // Se para la animación en varios momentos: no depende de lo que tarde la prueba.
    const at = (ms) => splash.evaluate((element, ms) => {
      for (const animation of element.getAnimations({ subtree: true })) {
        animation.pause()
        animation.currentTime = ms
      }
      return [element, element.firstElementChild].map((node) => Number(getComputedStyle(node).opacity))
    }, ms)
    assert.deepEqual(await at(0), [1, 0])
    const [, entering] = await at(250)
    assert.ok(entering > 0.2 && entering < 0.95, `entrada: ${entering}`)
    assert.deepEqual(await at(1250), [1, 1])
    await shot('inicio')
    const [leaving] = await at(2250)
    assert.ok(leaving > 0.2 && leaving < 0.95, `salida: ${leaving}`)
    await splash.evaluate((element) => element.getAnimations({ subtree: true }).forEach((animation) => animation.play()))
    await splash.waitFor({ state: 'detached' })
    await page.reload()
    assert.equal(await splash.count(), 0, 'no se repite al recargar')
    // Al abrirla de nuevo sale otra vez, y un toque la adelanta al desvanecimiento.
    await page.evaluate(() => sessionStorage.clear())
    await page.reload()
    const time = await splash.evaluate((element) => {
      element.dispatchEvent(new PointerEvent('pointerdown'))
      return element.getAnimations()[0].currentTime
    })
    assert.ok(time >= 2000, `un toque debe adelantar el final: ${time}`)
    await splash.waitFor({ state: 'detached' })
    await page.click('#play')
    await playing(page, 'Detener')
  },

  async instalacion(page, shot) {
    const own = await serveDist()
    await page.goto(own.url)
    await page.locator('#offline-ready').waitFor()
    assert.ok(await page.locator('#update').isHidden(), 'la primera instalación no es una actualización')
    const cdp = await page.context().newCDPSession(page)
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
    assert.deepEqual(installabilityErrors.map((error) => error.errorId).filter((id) => id !== 'in-incognito'), [])

    // Versión nueva con el sonido en marcha: avisa sin cortarlo.
    await page.click('#play')
    await playing(page, 'Detener')
    own.publish()
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.locator('#update').waitFor()
    assert.equal(await page.locator('#play').innerText(), 'Detener')
    await shot('actualizar')
    await Promise.all([page.waitForEvent('load'), page.click('#update-apply')])
    await page.locator('#offline-ready').waitFor()
    assert.ok(await page.locator('#update').isHidden())
    const caches = await page.evaluate(() => window.caches.keys())
    assert.ok(caches.length === 1 && caches[0].endsWith('x'), `cachés: ${caches}`)

    // Con el servidor apagado, abre y suena.
    await own.stop()
    await page.reload()
    assert.ok(await page.evaluate(() => document.fonts.load('12px B612').then((fonts) => fonts.length === 1)), 'letra sin conexión')
    await page.click('#play')
    await playing(page, 'Detener')
    await page.waitForTimeout(500)
    near((await measure(page)).db, -30, 1.5, 'nivel sin conexión')
  },
}

const sizes = { escritorio: { width: 1280, height: 800 }, movil: { width: 375, height: 760 } }

async function run(name, size) {
  const page = await browser.newPage({ viewport: sizes[size], hasTouch: size === 'movil', isMobile: size === 'movil' })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  await page.addInitScript(spy)
  if (name !== 'inicio') await page.addInitScript(() => sessionStorage.setItem('splash-generador', 'seen'))
  await page.goto(server.resolvedUrls.local[0])
  await scenarios[name](page, (what) => (shots ? page.screenshot({ path: `${shots}/${size}-${what}.png` }) : null))
  // Franja opaca que evita el desenfoque de iOS: solo en pantallas táctiles, a todo el ancho y sin tapar el logo.
  const edge = await page.evaluate(() => {
    const strip = document.querySelector('#top-edge')
    const { position, backgroundColor } = getComputedStyle(strip)
    const box = strip.getBoundingClientRect()
    return { height: box.height, full: box.width === innerWidth, position, opaque: backgroundColor === getComputedStyle(document.body).backgroundColor }
  })
  if (size === 'movil') assert.deepEqual(edge, { height: 12, full: true, position: 'fixed', opaque: true })
  else assert.equal(edge.height, 0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sin desplazamiento lateral')
  assert.deepEqual(errors, [])
  console.log(`bien: ${name}, ${size}`)
}

try {
  const queue = Object.keys(scenarios).filter((name) => name.includes(process.env.ONLY ?? '')).flatMap((name) => Object.keys(sizes).map((size) => [name, size]))
  // Tantas páginas a la vez como núcleos: con más, el audio se entrecorta y las medidas fallan.
  await Promise.all(Array.from({ length: Number(process.env.JOBS) || availableParallelism() }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await run(...next)
  }))
} finally {
  await browser.close()
  await server.close()
}
