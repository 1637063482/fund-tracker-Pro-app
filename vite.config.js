// Vite build configuration: React plugin, path aliases, proxy rules, PWA and mobile build optimization
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const PWA_ASSETS = new Map([
  ['/manifest.json', { file: 'manifest.json', contentType: 'application/manifest+json; charset=utf-8' }],
  ['/sw.js', { file: 'sw.js', contentType: 'text/javascript; charset=utf-8' }],
])

export const createPwaAssetMiddleware = rootDir => (request, response, next) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') return next()

  const pathname = new URL(request.url, 'http://localhost').pathname
  const asset = PWA_ASSETS.get(pathname)
  if (!asset) return next()

  try {
    const body = readFileSync(resolve(rootDir, 'public', asset.file))
    response.statusCode = 200
    response.setHeader('Content-Type', asset.contentType)
    response.setHeader('Content-Length', String(body.byteLength))
    response.setHeader('Cache-Control', 'no-cache')
    response.end(request.method === 'HEAD' ? undefined : body)
  } catch (error) {
    next(error)
  }
}

const exactPwaAssetLengthPlugin = {
  name: 'exact-pwa-asset-content-length',
  configureServer(server) {
    server.middlewares.use(createPwaAssetMiddleware(process.cwd()))
  },
  configurePreviewServer(server) {
    server.middlewares.use(createPwaAssetMiddleware(process.cwd()))
  },
}

export default defineConfig({
  base: './',
  plugins: [exactPwaAssetLengthPlugin, react()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['src/test/setup.js'],
    include: ['src/test/**/*.test.{js,jsx}']
  }
})
