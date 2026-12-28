import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

/**
 * The built app loads nothing from the network. Left out in dev, where hot reload needs inline scripts. `blob:` and `data:` are
 * what is inside a 3D model.
 */
const contentSecurityPolicy: Plugin = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: "default-src 'self'; connect-src higgsflow-media: blob: data:; img-src 'self' higgsflow-media: blob:; media-src higgsflow-media: blob:; style-src 'self' 'unsafe-inline'",
      },
      injectTo: 'head-prepend',
    },
  ],
}

export default defineConfig({
  main: {},
  // A sandboxed preload script has to be CommonJS.
  preload: { build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: {
    plugins: [react(), contentSecurityPolicy],
    // The window, and the page in which Agents see the files of Results.
    build: { rollupOptions: { input: ['index', 'looks'].map((page) => join(import.meta.dirname, `src/renderer/${page}.html`)) } },
  },
})
