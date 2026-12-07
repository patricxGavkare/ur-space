import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const DEV_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: file:; font-src 'self' data:; connect-src 'self' https://generativelanguage.googleapis.com ws://localhost:* ws://127.0.0.1:*"

function devCspPlugin(): Plugin {
  return {
    name: 'ur-space-dev-csp',
    transformIndexHtml(html, ctx) {
      if (!ctx.server) return html
      return html.replace(
        /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")[^"]*(")/i,
        `$1${DEV_CSP}$2`
      )
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    devCspPlugin(),
  ],
})
