/** Espacio inicia o detiene; izquierda y derecha cambian de banda. No actúan donde la tecla ya sirve para otra cosa. */
export function setupShortcuts(toggle: () => void, step: (direction: 1 | -1) => void): void {
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || document.getElementById('splash')) return
    const on = (selector: string) => event.target instanceof Element && event.target.closest(selector) !== null
    if (event.key === ' ') {
      if (event.repeat || on('button, select, a, dialog, input[type=text], input[type=checkbox]')) return
      event.preventDefault()
      toggle()
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (on('input, select, dialog')) return
      event.preventDefault()
      step(event.key === 'ArrowRight' ? 1 : -1)
    }
  })
}
