import { Engine, MAX_LEVEL, type Settings, type Signal } from './audio/engine'
import { MAX_HZ, MIN_HZ, type SweepShape, clampHz, hzToUnit, nextBand, parseHz, roundHz, sweepHz, sweepSteps, unitToHz } from './frequency'
import { formatDate, formatDb, formatField, formatHz, formatSeconds, setText } from './format'
import { setupPwa } from './pwa'
import { setupSplash } from './splash'
import { SpectrumView } from './spectrum-view'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

setupSplash($('splash'))

const NAMES: Record<Signal, string> = { white: 'Ruido blanco', pink: 'Ruido rosa', tone: 'Tono puro', sweep: 'Barrido' }

const play = $<HTMLButtonElement>('play')
const status = $('status')
const level = $<HTMLInputElement>('level')
const hzSlider = $<HTMLInputElement>('hz-slider')
const shape = $<HTMLSelectElement>('shape')
const direction = $<HTMLSelectElement>('direction')
const seconds = $<HTMLSelectElement>('seconds')
const repeat = $<HTMLInputElement>('repeat')
const theme = $<HTMLSelectElement>('theme')
const canvas = $<HTMLCanvasElement>('plot')
const signals = [...document.querySelectorAll<HTMLInputElement>('input[name=signal]')]

const settings: Settings = { signal: 'pink', db: -30, hz: 1000, shape: 'log', down: false, from: MIN_HZ, to: MAX_HZ, seconds: 10, repeat: true }
restore()

let progress = 0
/** Pasos del barrido escalonado con los extremos actuales. */
let steps = sweepSteps(settings.from, settings.to)
const engine = new Engine(settings, (value) => (progress = value), () => {
  progress = 0
  refresh()
  setText(status, settings.signal === 'sweep' ? 'Barrido terminado.' : 'El navegador ha detenido el audio.')
})
const view = new SpectrumView(canvas, draw)

/** Ajustes guardados; lo que falte o esté dañado se queda como estaba. */
function restore(): void {
  try {
    const saved = JSON.parse(localStorage.getItem('generator') ?? '{}')
    const inRange = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && value >= min && value <= max
    if (Object.hasOwn(NAMES, saved.signal)) settings.signal = saved.signal
    if (inRange(saved.db, Number(level.min), MAX_LEVEL[settings.signal])) settings.db = saved.db
    for (const key of ['hz', 'from', 'to'] as const) if (inRange(saved[key], MIN_HZ, MAX_HZ)) settings[key] = saved[key]
    if ([...shape.options].some((option) => option.value === saved.shape)) settings.shape = saved.shape
    if (typeof saved.down === 'boolean') settings.down = saved.down
    // Antes, un barrido descendente se guardaba con los extremos al revés.
    if (settings.from > settings.to) {
      [settings.from, settings.to] = [settings.to, settings.from]
      settings.down = true
    }
    if ([...seconds.options].some((option) => Number(option.value) === saved.seconds)) settings.seconds = saved.seconds
    if (typeof saved.repeat === 'boolean') settings.repeat = saved.repeat
  } catch {
    // Almacenamiento bloqueado o dañado.
  }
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

function currentHz(): number {
  return settings.signal === 'sweep' ? sweepHz({ ...settings, steps }, progress) : settings.hz
}

function refresh(): void {
  const { signal, db, hz, from, to } = settings
  for (const input of signals) input.checked = input.value === signal
  $('tone-controls').hidden = signal !== 'tone'
  $('sweep-controls').hidden = signal !== 'sweep'
  $('elapsed-box').hidden = signal !== 'sweep'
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
  seconds.value = String(settings.seconds)
  repeat.checked = settings.repeat

  setText(play, engine.playing ? 'Detener' : 'Iniciar')
  play.classList.toggle('stop', engine.playing)
  status.classList.remove('error')
  setText(status, engine.playing ? `Sonando: ${NAMES[signal].toLowerCase()}.` : 'Detenido. Baja el volumen del equipo antes de iniciar.')
  draw()
}

function draw(): void {
  const { signal } = settings
  const noise = signal === 'white' || signal === 'pink'
  const hz = currentHz()
  setText($('main-label'), noise ? 'Señal' : signal === 'tone' ? 'Frecuencia del tono' : 'Frecuencia del barrido')
  setText($('main-value'), noise ? NAMES[signal] : formatHz(hz))
  if (settings.shape === 'steps') {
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
    range: signal === 'sweep' ? [settings.from, settings.to] : null,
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
    refresh()
    return
  }
  play.disabled = true
  try {
    await engine.start()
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
  theme.value = localStorage.getItem('theme') ?? 'dark'
} catch {
  // Queda el oscuro.
}
if (!theme.value) theme.value = 'dark'
theme.addEventListener('change', () => {
  try {
    localStorage.setItem('theme', theme.value)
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
