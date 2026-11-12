import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import { armarPagina } from './api/_estatico.js'

/* La home para quien no corre JavaScript (api/_estatico.js).

   Al compilar se escribe el bloque en el index.html (sin autos: el stock lo
   pone api/inicio.js en cada visita) y después el archivo se renombra a
   `plantilla.html`. Sin un index.html en la salida, Vercel no tiene un archivo
   estático que gane en la raíz y manda `/` a esa función (ver vercel.json). */
function htmlEstatico() {
  let salida
  return {
    name: 'html-estatico',
    apply: 'build',
    configResolved(config) {
      salida = join(config.root, config.build.outDir)
    },
    transformIndexHtml: { order: 'post', handler: (html) => armarPagina(html, []) },
    async writeBundle() {
      await rename(join(salida, 'index.html'), join(salida, 'plantilla.html'))
    },
  }
}

/* Sólo para la demo local del panel (VITE_PANEL_DEMO=1, `npm run dev`): sirve
   /api/reconocer sin pasar por la base ni la sesión y con la ANTHROPIC_API_KEY del entorno
   (`key usar antrophic=ANTHROPIC_API_KEY -- npm run dev`). En producción esto no
   existe: ahí responde la función de Vercel, que exige sesión. */
function reconocerLocal(env) {
  return {
    name: 'reconocer-local',
    apply: 'serve',
    configureServer(server) {
      if (env.VITE_PANEL_DEMO !== '1') return
      server.middlewares.use('/api/reconocer', async (req, res) => {
        const responder = (estado, cuerpo) => {
          res.statusCode = estado
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(cuerpo))
        }
        if (req.method !== 'POST') return responder(405, { error: 'Usá POST' })
        let texto = ''
        for await (const trozo of req) texto += trozo
        try {
          const { reconocerAuto } = await server.ssrLoadModule('/api/_reconocer.js')
          responder(200, await reconocerAuto(JSON.parse(texto).imagen, process.env.ANTHROPIC_API_KEY))
        } catch (e) {
          responder(e.status ?? 502, { error: e.message })
        }
      })
      /* Igual para /api/lista (la lista de stock en PDF). */
      server.middlewares.use('/api/lista', async (req, res) => {
        res.setHeader('Content-Type', 'application/json')
        if (req.method !== 'POST') {
          res.statusCode = 405
          return res.end(JSON.stringify({ error: 'Usá POST' }))
        }
        let texto = ''
        for await (const trozo of req) texto += trozo
        try {
          const { leerListaConIA } = await server.ssrLoadModule('/api/_lista.js')
          res.end(JSON.stringify(await leerListaConIA(JSON.parse(texto), process.env.ANTHROPIC_API_KEY)))
        } catch (e) {
          res.statusCode = e.status ?? 502
          res.end(JSON.stringify({ error: e.message }))
        }
      })
      /* Igual para /api/asistente (el asistente de posts). */
      server.middlewares.use('/api/asistente', async (req, res) => {
        res.setHeader('Content-Type', 'application/json')
        if (req.method !== 'POST') {
          res.statusCode = 405
          return res.end(JSON.stringify({ error: 'Usá POST' }))
        }
        let texto = ''
        for await (const trozo of req) texto += trozo
        try {
          const { pedirPiezas } = await server.ssrLoadModule('/api/_asistente.js')
          res.end(JSON.stringify(await pedirPiezas(JSON.parse(texto), process.env.ANTHROPIC_API_KEY)))
        } catch (e) {
          res.statusCode = e.status ?? 502
          res.end(JSON.stringify({ error: e.message }))
        }
      })
      /* Igual para la clasificación de las fotos extra (api/_clasificar.js). */
      server.middlewares.use('/api/clasificar', async (req, res) => {
        res.setHeader('Content-Type', 'application/json')
        let texto = ''
        for await (const trozo of req) texto += trozo
        try {
          const { clasificarFoto } = await server.ssrLoadModule('/api/_clasificar.js')
          res.end(JSON.stringify({ tipo: await clasificarFoto(JSON.parse(texto).foto, process.env.ANTHROPIC_API_KEY) }))
        } catch (e) {
          res.statusCode = e.status ?? 502
          res.end(JSON.stringify({ error: e.message }))
        }
      })
      /* Las fotos de demo-datos/fotos, para la demo con stock
         (VITE_PANEL_DEMO_STOCK=1 npm run demo). */
      server.middlewares.use('/demo-fotos', (req, res, siguiente) => {
        const nombre = decodeURIComponent(req.url.slice(1).split('?')[0])
        /* demo-datos/fotos/<patente>.jpg y demo-datos/fotos-redes/<auto>-<tipo>.jpg */
        const redes = nombre.match(/^redes\/([a-z0-9-]+\.jpg)$/)
        if (!redes && !/^[a-z0-9]+\.jpg$/.test(nombre)) return siguiente()
        const ruta = redes
          ? path.join(process.cwd(), 'demo-datos/fotos-redes', redes[1])
          : path.join(process.cwd(), 'demo-datos/fotos', nombre)
        if (!fs.existsSync(ruta)) return siguiente()
        res.setHeader('Content-Type', 'image/jpeg')
        fs.createReadStream(ruta).pipe(res)
      })
    },
  }
}

// El sitio se publica en Vercel, en la raíz de https://paoliniautomotores.com/.
export default defineConfig(({ mode }) => ({
  plugins: [react(), htmlEstatico(), reconocerLocal(loadEnv(mode, process.cwd(), ''))],
  /* Con API_LOCAL=http://localhost:3001 el servidor de desarrollo manda /api a
     otro proceso que corre las funciones (en Vercel no hace falta). */
  server: process.env.API_LOCAL ? { proxy: { '/api': process.env.API_LOCAL } } : undefined,
}))
