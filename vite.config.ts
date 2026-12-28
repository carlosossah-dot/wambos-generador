import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, minifySync, type Plugin } from 'vite'

/** El sistema guarda los iconos al instalar, y la licencia no hace falta para usar la app. */
const ONLINE_ONLY = /\.png$|\.txt$/

const minifyJs = (name: string, code: string): string => {
  const { code: result, errors } = minifySync(name, code, { module: true })
  if (errors.length > 0) throw new Error(`No se pudo compactar ${name}: ${errors[0].message}`)
  return result.trim()
}

/** Compacta la página y le mete el CSS: así se pinta sin esperar a otra descarga. */
function compactPage(outDir: string): void {
  const page = join(outDir, 'index.html')
  const html = readFileSync(page, 'utf8')
    .replace(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"[^>]*>/, (_, file) => {
      const css = readFileSync(join(outDir, file), 'utf8').trim()
      rmSync(join(outDir, file))
      // Las fuentes están junto al CSS, en assets/.
      return `<style>${css.replaceAll('url(./', 'url(./assets/')}</style>`
    })
    .replace(/<!--[^]*?-->/g, '')
    .replace(/(<script>)([^]*?)(<\/script>)/g, (_, open, code, close) => open + minifyJs('inline.js', code) + close)
    // Un salto de línea vale lo mismo que la sangría: no cambia el espacio entre elementos.
    .replace(/\s*\n\s*/g, '\n')
  if (!html.includes('<style>')) throw new Error('No se encontró el CSS de la página')
  writeFileSync(page, html)
}

/** Genera dist/sw.js con la lista de archivos y una versión que cambia con el contenido. */
function offline(): Plugin {
  let outDir = ''
  return {
    name: 'generador-offline',
    apply: 'build',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir)
    },
    closeBundle() {
      compactPage(outDir)
      const manifest = join(outDir, 'manifest.webmanifest')
      writeFileSync(manifest, JSON.stringify(JSON.parse(readFileSync(manifest, 'utf8'))))
      const template = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8')
      const hash = createHash('sha256').update(template)
      const files = readdirSync(outDir, { recursive: true, encoding: 'utf8' })
        .filter((file) => statSync(join(outDir, file)).isFile())
        .map((file) => file.replaceAll('\\', '/'))
        .filter((file) => file !== 'sw.js')
        .sort()
      for (const file of files) hash.update(file).update(readFileSync(join(outDir, file)))
      const urls = files.filter((file) => !ONLINE_ONLY.test(file)).map((file) => (file === 'index.html' ? './' : `./${file}`))
      writeFileSync(
        join(outDir, 'sw.js'),
        minifyJs(
          'sw.js',
          template.replace("'__VERSION__'", `'${hash.digest('hex').slice(0, 12)}'`).replace("['__FILES__']", JSON.stringify(urls)),
        ),
      )
    },
  }
}

export default defineConfig({
  // Rutas relativas: funciona en la raíz de un dominio o en una subcarpeta.
  base: './',
  // Se muestra al pie, para saber qué versión tiene cada dispositivo.
  define: { __BUILD_TIME__: Date.now() },
  // El código del hilo de audio tiene que ser un archivo aparte, no una dirección data:.
  build: { assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  worker: { format: 'es' },
  plugins: [offline()],
})
