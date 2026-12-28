// Entre número y unidad va un espacio duro (\u00a0), para que no queden en líneas distintas.
const one = new Intl.NumberFormat('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const plain = new Intl.NumberFormat('es', { maximumFractionDigits: 1, useGrouping: false })

/** Escribe solo si cambia: aunque el texto sea el mismo, el navegador recalcularía la página. */
export function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text
}

export function formatHz(hz: number): string {
  return `${one.format(hz)}\u00a0Hz`
}

/** Sin unidad ni puntos de millar, para los campos de texto. */
export function formatField(hz: number): string {
  return plain.format(hz)
}

export function formatDb(db: number): string {
  return `${String(db).replace('-', '−')}\u00a0dBFS`
}

export function formatDate(time: number): string {
  return new Date(time).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' })
}

export function formatSeconds(seconds: number): string {
  return `${one.format(seconds)}\u00a0s`
}

export function formatTime(time: number): string {
  return new Date(time).toLocaleTimeString('es', { timeStyle: 'short' })
}

export function formatSize(bytes: number): string {
  return `${one.format(bytes / 1e6)}\u00a0MB`
}
