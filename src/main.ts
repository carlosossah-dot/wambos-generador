import { Engine } from './audio/engine'
import { exportSeconds, renderFile, saveFile } from './export'
import { MAX_HZ, MIN_HZ, type SweepShape, bandCenters, bandEdges, clampHz, hzToUnit, nearestBand, nextBand, parseHz, roundHz, sweepHz, sweepSteps, unitToHz } from './frequency'
import { formatDate, formatDb, formatField, formatHz, formatSeconds, formatSize, formatTime, setText } from './format'
import { setupPresets } from './presets'
import { setupPwa } from './pwa'
import { type Channel, MAX_LEVEL, NAMES, type PinkWidth, type Settings, type Signal, readSettings } from './settings'
import { setupSettingsWindow } from './settings-window'
import { setupShortcuts } from './shortcuts'
import { setupSplash } from './splash'
import { SpectrumView } from './spectrum-view'
import { keepAwake } from './wake-lock'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

setupSplash($('splash'))

const CHANNELS: Record<Channel, string> = { both: '', left: ', solo canal izquierdo', right: ', solo canal derecho', inverted: ', con el derecho invertido' }

const play = $<HTMLButtonElement>('play')
const status = $('status')
const level = $<HTMLInputElement>('level')
const hzSlider = $<HTMLInputElement>('hz-slider')
const shape = $<HTMLSelectElement>('shape')
const direction = $<HTMLSelectElement>('direction')
const seconds = $<HTMLSelectElement>('seconds')
const stepSeconds = $<HTMLSelectElement>('step-seconds')
const channel = $<HTMLSelectElement>('channel')
const pinkWidth = $<HTMLSelectElement>('pink-width')
const pinkHz = $<HTMLSelectElement>('pink-hz')
const timer = $<HTMLSelectElement>('timer')
const exportButton = $<HTMLButtonElement>('export')
const exportLength = $<HTMLSelectElement>('export-seconds')
const repeat = $<HTMLInputElement>('repeat')
const theme = $<HTMLSelectElement>('theme')
const canvas = $<HTMLCanvasElement>('plot')
const signals = [...document.querySelectorAll<HTMLInputElement>('input[name=signal]')]

const settings = stored()

let progress = 0
/** Pasos del barrido escalonado con los extremos actuales. */
let steps = sweepSteps(settings.from, settings.to)
const engine = new Engine(settings, (value) => (progress = value), () => {
  progress = 0
  schedule()
  refresh()
  setText(status, settings.signal === 'sweep' ? 'Barrido terminado.' : 'El navegador ha detenido el audio.')
})
const view = new SpectrumView(canvas, draw)

function stored(): Settings {
  try {
    return readSettings(JSON.parse(localStorage.getItem('generator') ?? 'null'))
  } catch {
    return readSettings(null) // almacenamiento bloqueado o dañado
  }
}

/** Momento en que se detendrá sola, o null. */
let stopAt: number | null = null
let stopTimer = 0

/** Pone en marcha el temporizador, o lo quita si está parada o es «Nunca». */
function schedule(): void {
  clearTimeout(stopTimer)
  stopAt = null
  if (!engine.playing || settings.timer === 0) return
  const wait = settings.timer * 60000
  stopAt = Date.now() + wait
  stopTimer = window.setTimeout(() => {
    engine.stop()
    progress = 0
    schedule()
    refresh()
    setText(status, 'Detenido por el temporizador.')
  }, wait)
}

/** Aplica un cambio al sonido, a la página y a lo guardado. */
function change(next: Partial<Settings>): void {
  Object.assign(settings, next)
  settings.db = Math.min(settings.db, MAX_LEVEL[settings.signal])
  steps = sweepSteps(settings.from, settings.to)
  engine.update(settings)
  try {
    localStorage.setItem('generator', JSON.stringify(settings))
  } catch {
    // Sin almacenamiento, los ajustes duran hasta recargar.
  }
  refresh()
}

function pinkByBands(): boolean {
  return settings.signal === 'pink' && settings.pinkWidth > 0
}

function pinkRange(): [number, number] {
  const [low, high] = bandEdges(settings.pinkHz, settings.pinkWidth)
  return [clampHz(low), clampHz(high)]
}

function currentHz(): number {
  return settings.signal === 'sweep' ? sweepHz({ ...settings, steps }, progress) : settings.hz
}

function refresh(): void {
  const { signal, db, hz, from, to } = settings
  for (const input of signals) input.checked = input.value === signal
  $('tone-controls').hidden = signal !== 'tone'
  $('sweep-controls').hidden = signal !== 'sweep'
  $('pink-controls').hidden = signal !== 'pink'
  $('pulse-help').hidden = signal !== 'pulse'
  $('elapsed-box').hidden = signal !== 'sweep' && !pinkByBands()

  const centers = bandCenters(settings.pinkWidth)
  if (pinkHz.options.length !== centers.length) pinkHz.replaceChildren(...centers.map((center) => new Option(`${formatField(center)}\u00a0Hz`, String(center))))
  pinkWidth.value = String(settings.pinkWidth)
  pinkHz.value = String(settings.pinkHz)
  for (const element of document.querySelectorAll<HTMLElement>('.pink-band')) element.hidden = settings.pinkWidth === 0
  $<HTMLButtonElement>('pink-down').disabled = settings.pinkHz === centers[0]
  $<HTMLButtonElement>('pink-up').disabled = settings.pinkHz === centers.at(-1)
  timer.value = String(settings.timer)
  exportLength.disabled = signal === 'sweep'
  showExport()
  canvas.classList.toggle('selectable', signal === 'tone')

  level.max = String(MAX_LEVEL[signal])
  level.value = String(db)
  level.setAttribute('aria-valuetext', formatDb(db))
  setText($('level-value'), formatDb(db))
  setText($('level-readout'), formatDb(db))

  hzSlider.value = String(Math.round(hzToUnit(hz) * 1000))
  hzSlider.setAttribute('aria-valuetext', formatHz(hz))
  $<HTMLInputElement>('hz').value = formatField(hz)
  $<HTMLInputElement>('from').value = formatField(from)
  $<HTMLInputElement>('to').value = formatField(to)
  $<HTMLButtonElement>('band-down').disabled = hz <= MIN_HZ
  $<HTMLButtonElement>('band-up').disabled = hz >= MAX_HZ
  shape.value = settings.shape
  direction.value = settings.down ? 'down' : 'up'
  $('seconds-box').hidden = settings.shape === 'steps'
  $('step-box').hidden = settings.shape !== 'steps'
  seconds.value = String(settings.seconds)
  stepSeconds.value = String(settings.stepSeconds)
  channel.value = settings.channel
  repeat.checked = settings.repeat

  setText(play, engine.playing ? 'Detener' : 'Iniciar')
  play.classList.toggle('stop', engine.playing)
  keepAwake(engine.playing)
  status.classList.remove('error')
  setText(status, engine.playing ? `Sonando: ${NAMES[signal].toLowerCase()}${CHANNELS[settings.channel]}.${stopAt === null ? '' : ` Se detiene a las ${formatTime(stopAt)}.`}` : 'Detenido. Baja el volumen del equipo antes de iniciar.')
  draw()
}

function draw(): void {
  const { signal } = settings
  const noise = signal !== 'tone' && signal !== 'sweep'
  const hz = currentHz()
  setText($('main-label'), noise ? 'Señal' : signal === 'tone' ? 'Frecuencia del tono' : 'Frecuencia del barrido')
  setText($('main-value'), noise ? NAMES[signal] : formatHz(hz))
  if (signal === 'pink') {
    setText($('elapsed-label'), 'Banda')
    setText($('elapsed'), `${formatField(settings.pinkHz)}\u00a0Hz`)
  } else if (settings.shape === 'steps') {
    const step = steps.indexOf(hz) + 1
    setText($('elapsed-label'), 'Paso')
    setText($('elapsed'), `${settings.down ? steps.length + 1 - step : step} de ${steps.length}`)
  } else {
    setText($('elapsed-label'), 'Avance')
    setText($('elapsed'), `${formatSeconds(progress * settings.seconds)} de ${settings.seconds}\u00a0s`)
  }
  view.draw({
    analyser: engine.playing ? engine.analyser : null,
    marker: noise ? null : hz,
    range: signal === 'sweep' ? [settings.from, settings.to] : pinkByBands() ? pinkRange() : null,
    pulse: signal === 'pulse',
    steps: signal === 'sweep' && settings.shape === 'steps' ? steps : null,
  })
}

/** Tiempo mínimo entre dibujos, en ms: en pantallas de 120 o 144 Hz se dibuja uno de cada dos fotogramas. */
const FRAME = 11
let drawnAt = 0
let frame = 0

function animate(time: number): void {
  if (!engine.playing) return
  if (time - drawnAt >= FRAME) {
    drawnAt = time
    draw()
  }
  frame = requestAnimationFrame(animate)
}

play.addEventListener('click', async () => {
  progress = 0
  if (engine.playing) {
    engine.stop()
    schedule()
    refresh()
    return
  }
  play.disabled = true
  try {
    await engine.start()
    schedule()
    refresh()
    // Al parar y reiniciar deprisa puede quedar uno pendiente.
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(animate)
  } catch (error) {
    console.error(error)
    refresh()
    status.classList.add('error')
    setText(status, isSecureContext ? 'No se pudo iniciar el audio. Revisa la salida de sonido y vuelve a intentarlo.' : 'El navegador solo permite el generador en una página HTTPS.')
  }
  play.disabled = false
})

for (const input of signals) {
  input.addEventListener('change', () => {
    progress = 0
    change({ signal: input.value as Signal })
  })
  // Tras elegir con el ratón, las flechas quedan para cambiar de banda (con el teclado, «detail» es 0).
  input.addEventListener('click', (event) => event.detail > 0 && input.blur())
}
level.addEventListener('input', () => change({ db: Number(level.value) }))
hzSlider.addEventListener('input', () => change({ hz: roundHz(unitToHz(Number(hzSlider.value) / 1000)) }))
$('band-down').addEventListener('click', () => change({ hz: nextBand(settings.hz, -1) }))
$('band-up').addEventListener('click', () => change({ hz: nextBand(settings.hz, 1) }))
shape.addEventListener('change', () => {
  progress = 0
  change({ shape: shape.value as SweepShape })
})
direction.addEventListener('change', () => {
  progress = 0
  change({ down: direction.value === 'down' })
})
seconds.addEventListener('change', () => change({ seconds: Number(seconds.value) }))
stepSeconds.addEventListener('change', () => change({ stepSeconds: Number(stepSeconds.value) }))
channel.addEventListener('change', () => change({ channel: channel.value as Channel }))
pinkWidth.addEventListener('change', () => {
  const width = Number(pinkWidth.value) as PinkWidth
  change({ pinkWidth: width, pinkHz: nearestBand(settings.pinkHz, bandCenters(width)) })
})
pinkHz.addEventListener('change', () => change({ pinkHz: Number(pinkHz.value) }))
const stepPink = (direction: 1 | -1) => change({ pinkHz: nextBand(settings.pinkHz, direction, bandCenters(settings.pinkWidth)) })
$('pink-down').addEventListener('click', () => stepPink(-1))
$('pink-up').addEventListener('click', () => stepPink(1))
timer.addEventListener('change', () => {
  settings.timer = Number(timer.value)
  schedule()
  change({})
})
setupShortcuts(() => play.click(), (direction) => {
  if (settings.signal === 'tone') change({ hz: nextBand(settings.hz, direction) })
  else if (pinkByBands()) stepPink(direction)
})

setupSettingsWindow($<HTMLDialogElement>('settings'), $('settings-toggle'), $('settings-close'), [...document.querySelectorAll<HTMLElement>('header, #update, main, footer')])
setupPresets($<HTMLFormElement>('preset-form'), $('presets'), () => settings, (preset) => {
  progress = 0
  settings.timer = preset.settings.timer
  schedule()
  change(preset.settings)
})

/** Qué se va a exportar y cuánto ocupará. */
function showExport(): void {
  const length = exportSeconds(settings, Number(exportLength.value))
  const what = settings.signal === 'sweep' ? 'El barrido entero, una vez' : NAMES[settings.signal]
  setText($('export-info'), `${what}, a ${formatDb(settings.db)}: ${formatSeconds(length)}, ${formatSize(length * 288000)}. Estéreo, 48\u00a0kHz y 24\u00a0bits.`)
}
exportLength.addEventListener('change', showExport)
exportButton.addEventListener('click', async () => {
  exportButton.disabled = true
  setText($('export-info'), 'Creando el archivo…')
  try {
    await saveFile(await renderFile({ ...settings }, Number(exportLength.value)))
    showExport()
  } catch (error) {
    console.error(error)
    setText($('export-info'), 'No se pudo crear el archivo. Prueba con una duración menor.')
  }
  exportButton.disabled = false
})

repeat.addEventListener('change', () => change({ repeat: repeat.checked }))

for (const key of ['hz', 'from', 'to'] as const) {
  const field = $<HTMLInputElement>(key)
  field.addEventListener('focus', () => field.select())
  // Entrar también dispara «change». Si no es un número, vuelve el valor anterior.
  field.addEventListener('change', () => {
    const hz = parseHz(field.value)
    const next = { ...settings, ...(hz === null ? {} : { [key]: Number(clampHz(hz).toFixed(1)) }) }
    // Si la mínima supera a la máxima, se intercambian.
    change({ hz: next.hz, from: Math.min(next.from, next.to), to: Math.max(next.from, next.to) })
  })
}

// La gráfica también elige la frecuencia del tono.
const pick = (event: PointerEvent) => change({ hz: roundHz(view.hzAt(event.clientX)) })
canvas.addEventListener('pointerdown', (event) => {
  if (settings.signal !== 'tone' || event.button !== 0) return
  canvas.setPointerCapture(event.pointerId)
  pick(event)
})
canvas.addEventListener('pointermove', (event) => {
  if (settings.signal === 'tone' && canvas.hasPointerCapture(event.pointerId)) pick(event)
})

const dark = matchMedia('(prefers-color-scheme: dark)')
function applyTheme(): void {
  document.documentElement.dataset.theme = theme.value === 'auto' ? (dark.matches ? 'dark' : 'light') : theme.value
  // En la app instalada, la barra del sistema toma este color.
  document
    .querySelector('meta[name="theme-color"]')!
    .setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())
  view.refresh()
  draw()
}
try {
  theme.value = localStorage.getItem('theme-generador') ?? 'dark'
} catch {
  // Queda el oscuro.
}
if (!theme.value) theme.value = 'dark'
theme.addEventListener('change', () => {
  try {
    localStorage.setItem('theme-generador', theme.value)
  } catch {
    // Dura hasta recargar.
  }
  applyTheme()
})
dark.addEventListener('change', applyTheme)

refresh()
applyTheme()
// El texto de la gráfica se rehace cuando llega la letra.
void document.fonts.load('12px B612').then(() => {
  view.refresh()
  draw()
})

setText($('version'), `Versión del ${formatDate(__BUILD_TIME__)}.`)
setupPwa({
  onOfflineReady: () => ($('offline-ready').hidden = false),
  onUpdate: (apply) => {
    $('update').hidden = false
    $('update-apply').onclick = apply
  },
  onInstallable: (install) => {
    $(install ? 'install' : 'install-ios').hidden = false
    if (install) $('install').onclick = () => void install()
  },
  onInstalled: () => ($('install').hidden = true),
})
