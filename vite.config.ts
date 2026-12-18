import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

/**
 * Content-Security-Policy: the browser runs only Vestly's own scripts and
 * talks only to the hosts below, so a bad script couldn't send the API keys
 * in localStorage anywhere. Every other API goes through the /api proxies
 * below, which count as 'self'. See docs/technical-architecture.md for why
 * each host is allowed; a new provider called from the browser needs adding.
 *
 * The dev server also needs inline scripts and styles (Vite's React refresh
 * script and injected CSS); `vite preview` serves the built app without them.
 */
function contentSecurityPolicy(dev: boolean): string {
  const inline = dev ? " 'unsafe-inline'" : ''
  return [
    "default-src 'self'",
    `script-src 'self'${inline}`,
    `style-src 'self' https://fonts.googleapis.com${inline}`,
    "font-src 'self' https://fonts.gstatic.com",
    // data: for the profile photo, small inlined assets and the dithered logo,
    // which draws itself from an in-memory SVG.
    "img-src 'self' data:",
    // NBP is called directly; it allows cross-origin requests.
    "connect-src 'self' https://api.nbp.pl",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  preview: {
    headers: { 'Content-Security-Policy': contentSecurityPolicy(false) },
  },
  server: {
    port: 5175,
    headers: { 'Content-Security-Policy': contentSecurityPolicy(true) },
    proxy: {
      // Proxy EODHD API requests to avoid CORS restrictions in the browser.
      // Usage: fetch('/api/eodhd/real-time/AAPL.US?api_token=...&fmt=json')
      '/api/eodhd': {
        target: 'https://eodhd.com/api',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/eodhd/, ''),
      },
      // Proxy Yahoo Finance chart requests to avoid CORS restrictions.
      // Usage: fetch('/api/yahoo/v8/finance/chart/USDPLN=X')
      '/api/yahoo': {
        target: 'https://query1.finance.yahoo.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/yahoo/, ''),
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36')
            proxyReq.setHeader('Accept', 'application/json, text/plain, */*')
            proxyReq.setHeader('Accept-Language', 'en-US,en;q=0.9')
          })
        },
      },
      // Proxy CoinGecko free/demo API (x_cg_demo_api_key).
      '/api/coingecko': {
        target: 'https://api.coingecko.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/coingecko/, ''),
      },
      // Proxy CoinGecko Pro API (x_cg_pro_api_key, paid plans).
      '/api/coingeckopro': {
        target: 'https://pro-api.coingecko.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/coingeckopro/, ''),
      },
      '/api/anthropic': {
        target: 'https://api.anthropic.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/anthropic/, ''),
      },
      '/api/bankier': {
        target: 'https://www.bankier.pl',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/bankier/, ''),
      },
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // Stable third-party code in its own chunks, so an app-only change
        // doesn't make returning visitors re-download it. Each group pulls its
        // packages' dependencies in with it (recharts → d3, redux toolkit…),
        // except those already claimed by a higher-priority group (react).
        // web3icons-meta isn't loaded at start-up: only with the first crypto icon (#205).
        codeSplitting: {
          includeDependenciesRecursively: true,
          groups: [
            { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom)[\\/]/, priority: 40 },
            { name: 'charts', test: /[\\/]node_modules[\\/]recharts[\\/]/, priority: 30 },
            { name: 'motion', test: /[\\/]node_modules[\\/]framer-motion[\\/]/, priority: 20 },
            { name: 'web3icons-meta', test: /[\\/]node_modules[\\/]@web3icons[\\/]common[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
  test: {
    environment: 'node',
    alias: [
      // pdf.js's default build targets browsers and touches DOMMatrix at import
      // time; tests run in Node, so point them at the legacy build instead.
      // Only the package itself: its worker is imported by path in tests.
      { find: /^pdfjs-dist$/, replacement: path.resolve(import.meta.dirname, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs') },
    ],
  },
})
