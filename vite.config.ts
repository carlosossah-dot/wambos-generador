import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

/** El sistema guarda los iconos al instalar, y la licencia no hace falta para usar la app. */
const ONLINE_ONLY = /\.png$|\.txt$/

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
        template.replace("'__VERSION__'", `'${hash.digest('hex').slice(0, 12)}'`).replace("['__FILES__']", JSON.stringify(urls)),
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
  build: { assetsInlineLimit: 0 },
  plugins: [offline()],
})
