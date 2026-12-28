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
  const mean = (from, to) => {
    const part = power.slice(Math.ceil(from / width), Math.floor(to / width))
    return 10 * Math.log10(part.reduce((a, b) => a + b, 0) / part.length)
  }
  return { db: 10 * Math.log10(sum), hz: power.indexOf(Math.max(...power)) * width, drop: mean(200, 400) - mean(3200, 6400) }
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
      if (file === '/sw.js') body = String(body).replace(/(VERSION = '\w+)/, `$1${version}`)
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
    await page.waitForTimeout(3500)
    await shot('barrido')
    await page.selectOption('#seconds', '1')
    await page.uncheck('#repeat')
    await playing(page, 'Iniciar')
    assert.equal(await page.locator('#status').innerText(), 'Barrido terminado.')
    await page.click('#play')
    await playing(page, 'Detener')
    await page.click('#play')
    await page.waitForFunction(() => window.analyser.context.state === 'suspended')
    await page.selectOption('#theme', 'light')
    await shot('claro')
    await page.reload()
    assert.ok(await page.isChecked('input[value=sweep]'), 'recuerda la señal')
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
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
  const page = await browser.newPage({ viewport: sizes[size] })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  await page.addInitScript(spy)
  await page.goto(server.resolvedUrls.local[0])
  await scenarios[name](page, (what) => (shots ? page.screenshot({ path: `${shots}/${size}-${what}.png` }) : null))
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
