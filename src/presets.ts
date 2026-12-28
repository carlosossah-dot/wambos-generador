import { type Settings, readSettings } from './settings'

const KEY = 'generator-presets'

export interface Preset {
  name: string
  settings: Settings
}

function load(): Preset[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(saved)) return []
    return saved.filter((item) => typeof item?.name === 'string').map((item) => ({ name: item.name, settings: readSettings(item.settings) }))
  } catch {
    return [] // almacenamiento bloqueado o dañado
  }
}

/** Lista de ajustes con nombre. `current` da los que se guardan y `apply` usa los elegidos. */
export function setupPresets(form: HTMLFormElement, list: HTMLElement, current: () => Settings, apply: (preset: Preset) => void): void {
  const name = form.querySelector('input')!
  let presets = load()

  const store = (next: Preset[]) => {
    presets = next
    try {
      localStorage.setItem(KEY, JSON.stringify(presets))
    } catch {
      // Sin almacenamiento, la lista dura hasta recargar.
    }
    render()
  }
  const render = () => {
    list.replaceChildren(...presets.map((preset) => {
      const use = document.createElement('button')
      use.type = 'button'
      use.className = 'use'
      use.textContent = preset.name
      use.addEventListener('click', () => apply(preset))
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.textContent = 'Quitar'
      remove.setAttribute('aria-label', `Quitar ${preset.name}`)
      remove.addEventListener('click', () => {
        if (!confirm(`¿Quitar «${preset.name}»?`)) return
        store(presets.filter((other) => other !== preset))
        name.focus()
      })
      const item = document.createElement('li')
      item.append(use, remove)
      return item
    }))
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const text = name.value.trim()
    if (!text) return name.focus()
    // Con un nombre ya usado, sustituye al anterior.
    const added = { name: text, settings: { ...current() } }
    store(presets.some((preset) => preset.name === text) ? presets.map((preset) => (preset.name === text ? added : preset)) : [...presets, added])
    name.value = ''
  })
  render()
}
