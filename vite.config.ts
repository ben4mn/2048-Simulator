import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vitejs.dev/config/
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  server: {
    proxy: {
      // Backend API (server/) during development
      '/api': 'http://localhost:3000',
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['icon.svg'],
      manifest: {
        name: '2048 Simulator',
        short_name: '2048 Sim',
        description: 'Test, compare, and evolve 2048 strategies.',
        theme_color: '#090d14',
        background_color: '#090d14',
        display: 'standalone',
        start_url: '.',
        icons: [
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        // The fleet-auth sign-in callback must reach the server, not the cached SPA shell.
        navigateFallbackDenylist: [/^\/__fleet-auth\//],
      },
    }),
  ],
  worker: {
    format: 'es'
  }
})
