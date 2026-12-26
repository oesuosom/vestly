import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import type { Connect, Plugin } from 'vite'
import type { Impit } from 'impit'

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

/**
 * `/api/yahoo/*` → `https://query1.finance.yahoo.com/*`, fetched the way
 * Chrome connects. Yahoo answers 429 to anything that doesn't connect like a
 * browser, whatever its headers (#126): Node's own fetch and curl both get
 * it, so a plain proxy can't reach Yahoo. impit copies Chrome's TLS handshake
 * and headers. It's loaded on the first Yahoo request, so builds and tests
 * never load it. Only GET; the browser's own headers and cookies aren't sent.
 */
function yahooProxy(): Plugin {
  let impit: Promise<Impit> | null = null
  const handler: Connect.NextHandleFunction = async (req, res) => {
    if (req.method !== 'GET') {
      res.statusCode = 405
      res.end()
      return
    }
    try {
      impit ??= import('impit').then(({ Impit }) => new Impit({ browser: 'chrome', timeout: 20_000 }))
      const answer = await (await impit).fetch(`https://query1.finance.yahoo.com${req.url ?? '/'}`)
      res.statusCode = answer.status
      const type = answer.headers.get('content-type')
      if (type) res.setHeader('Content-Type', type)
      res.end(Buffer.from(await answer.arrayBuffer()))
    } catch (err) {
      res.statusCode = 502
      res.end(`Couldn't reach Yahoo Finance: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return {
    name: 'vestly-yahoo-proxy',
    configureServer: (server) => void server.middlewares.use('/api/yahoo', handler),
    configurePreviewServer: (server) => void server.middlewares.use('/api/yahoo', handler),
  }
}

/**
 * Test files that need a process of their own. The rest share worker threads,
 * which makes the whole suite over three times faster. These set the time zone,
 * replace `window.location`, or put a fetched Blob in a jsdom File
 * (contributionLimits; it also needs Node 24), and none of that works there.
 */
const ISOLATED_TESTS = [
  'src/**/*.{warsaw,newYork}.test.{ts,tsx}',
  'src/components/layout/RecoveryScreen.test.tsx',
  'src/features/settings/DataManagementSettingsPage.test.tsx',
  'src/services/contributionLimits.test.ts',
]

// https://vite.dev/config/
export default defineConfig({
  plugins: [tailwindcss(), react(), yahooProxy()],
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
      // Yahoo Finance (/api/yahoo) isn't here: see yahooProxy() above.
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
      // The Polish parliament's legal acts API: official IKE/IKZE limits (#232).
      '/api/sejm': {
        target: 'https://api.sejm.gov.pl',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/sejm/, ''),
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
    // Vitest empties stylesheets by default; tokens.test.ts reads this one to check the theme colours.
    css: { include: /index\.css\?raw/ },
    environment: 'node',
    projects: [
      { extends: true, test: { name: 'shared', pool: 'vmThreads', include: ['src/**/*.test.{ts,tsx}'], exclude: ISOLATED_TESTS } },
      { extends: true, test: { name: 'isolated', pool: 'forks', include: ISOLATED_TESTS } },
    ],
    alias: [
      // pdf.js's default build targets browsers and touches DOMMatrix at import
      // time; tests run in Node, so point them at the legacy build instead.
      // Only the package itself: its worker is imported by path in tests.
      { find: /^pdfjs-dist$/, replacement: path.resolve(import.meta.dirname, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs') },
    ],
  },
})
