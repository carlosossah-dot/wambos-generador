// Verifica la app compilada en Edge real (o CHANNEL=chrome). Uso: npm run build && npm run e2e
// Con SHOTS=<carpeta> guarda capturas de pantalla.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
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

const playing = (page, label) => page.waitForFunction((label) => document.querySelector('#play').textContent === label, label)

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
    await page.selectOption('#theme', 'light')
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
    await page.click('#play')
    await playing(page, 'Detener')
    for (const shape of ['log', 'linear', 'steps']) {
      await page.selectOption('#shape', shape)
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
          assert.match(await page.locator('#elapsed').innerText(), /^[1-4] de 4$/)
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
  await Promise.all(Object.keys(scenarios).flatMap((name) => Object.keys(sizes).map((size) => run(name, size))))
} finally {
  await browser.close()
  await server.close()
}
