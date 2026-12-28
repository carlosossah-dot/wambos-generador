# Wambos Generador

Generador de señales de audio para el navegador, con la estética de [Wambos RTA](https://github.com/carlosossah-dot/wambos-rta).

- **Ruido blanco:** la misma energía en cada hercio.
- **Ruido rosa:** la misma energía en cada octava (−3 dB por octava). Completo o limitado a una banda de una octava o de 1/3 de octava (Butterworth de orden 6), con el mismo valor eficaz.
- **Tono puro:** seno de 20 Hz a 20 kHz. Se elige con el deslizador, escribiendo el valor (`1000`, `31,5`, `2k`), por bandas de 1/3 de octava o arrastrando en la gráfica.
- **Barrido:** seno entre dos frecuencias, ascendente o descendente, de 1 a 60 s, una vez o repetido.
  - *Logarítmico:* tarda lo mismo en cada octava.
  - *Lineal:* tarda lo mismo en cada hercio.
  - *Escalonado:* se detiene en cada banda de 1/3 de octava; se elige cuánto dura cada paso. La gráfica pasa a barras, una por banda.

App: https://carlosossah-dot.github.io/wambos-generador/
- **Pulso:** uno positivo por segundo, de 5 ms, para comprobar la polaridad. La gráfica muestra su forma de onda.

## Configuración

- **Ajustes guardados:** guarda con un nombre todos los controles como están, y los recupera al pulsarlo. Un nombre repetido sustituye al anterior.
- **Exportar WAV:** crea un archivo estéreo de 48 kHz y 24 bits con la señal, el nivel y el canal elegidos. Un barrido se exporta entero, una vez.
- **Detener sola:** para el sonido pasado el tiempo elegido.
- **Tema:** es independiente del de Wambos RTA.

Con teclado, Espacio inicia o detiene, y las flechas izquierda y derecha cambian de banda en el tono y en el ruido rosa por bandas.

## Instalarla y usarla sin conexión

Ábrela una vez con internet hasta que abajo ponga «Lista para usarse sin conexión».

- **iPhone y iPad:** en Safari, Compartir > Añadir a pantalla de inicio.
- **Android y ordenador:** botón **Instalar app**, o la opción de instalar del menú del navegador.

Las versiones nuevas se descargan solas, pero no se activan hasta pulsar **Actualizar** o cerrar y volver a abrir la app. Mientras suena, la pantalla se mantiene encendida si el navegador lo permite; con el móvil bloqueado, el sistema puede detener el sonido.

## Desarrollo

```bash
npm install
npm run dev      # abre http://localhost:5173
npm test         # pruebas de las señales
npm run build    # compila en dist/
npm run e2e      # revisa dist/ en Edge (CHANNEL=chrome para usar Chrome)
```

`dist/` es un sitio estático con rutas relativas. Tiene que servirse por HTTPS (o en localhost): sin él, el navegador no permite AudioWorklet ni instalar la app.

Cada cambio en `main` se publica solo en GitHub Pages si pasan las pruebas de las señales y las de navegador.

## Canal

**Canal** elige si suena por los dos canales o solo por el izquierdo o el derecho. **Derecho invertido** cambia la polaridad de ese canal: con los altavoces bien conectados, el sonido pierde graves y deja de oírse centrado. En un equipo mono, un solo canal suena más bajo. La gráfica muestra la señal antes de repartirla.

## Nivel

- 0 dBFS es un seno de amplitud máxima. Todas las señales tienen el mismo valor eficaz con el mismo nivel, salvo el pulso, que indica su pico.
- Para no recortar, el ruido blanco llega a −2 dBFS y el rosa a −12 dBFS. Al pasar a ellos, un nivel mayor se reduce.
- El audio se genera a 48 kHz en un AudioWorklet (`src/audio/generator.js`), sin bucles. Los cambios llevan un fundido breve para evitar chasquidos.

## Letra

B612 va recortada a los caracteres del español y los signos que usa la app (`src/fonts`). Si un texto nuevo necesita otro carácter, hay que rehacerla con `pyftsubset` (fonttools) a partir de la [original](https://github.com/polarsys/b612).

## Icono

`design/icono.svg` es el original; los PNG de `public/` salen de él. `favicon.svg` lleva solo el símbolo.
