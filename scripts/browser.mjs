/**
 * Opens Vestly in a browser with made-up data, for checking a change by eye or
 * by clicking through it. Starts its own dev server on a free port, so it never
 * clashes with `npm run dev`.
 *
 * Screenshots:
 *
 *   npm run shot -- /portfolio /accounts/example-ike --theme light,dark --width 1440,1024
 *
 * A click-through, in a script of your own:
 *
 *   import { browse } from '/path/to/vestly/scripts/browser.mjs'
 *   await browse({ path: '/activity', theme: 'dark' }, async ({ page, shot }) => {
 *     await page.getByRole('button', { name: 'Filter' }).click()
 *     await shot('filter-open')
 *   })
 *
 * A step that can't find its element fails after 3 seconds, not Playwright's
 * 30, and saves a screenshot of the page as it was. Give a slow step its own
 * limit: `click({ timeout: 20_000 })`.
 */
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'

const ROOT = path.resolve(import.meta.dirname, '..')
const STEP_TIMEOUT_MS = 3_000
const LOAD_TIMEOUT_MS = 20_000
/** The app's font, so screenshots look right. Everything else off this machine is blocked. */
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com']

/** The Add button's border never stops turning; held still, two shots of the same page match. */
const HOLD_STILL = '[style*="--gb-angle"] { --gb-angle: 135deg !important; }'

/** Playwright isn't a dependency: cloud sessions have it, and a laptop needs it only for this. */
function loadPlaywright() {
  const require = createRequire(import.meta.url)
  for (const name of ['playwright', 'playwright-core']) {
    try {
      return require(name)
    } catch (err) {
      if (err.code !== 'MODULE_NOT_FOUND') throw err
    }
  }
  throw new Error('Playwright is missing. Run: npm install --no-save playwright-core (it uses your installed Chrome)')
}

/** Playwright's own Chromium, or the installed Chrome when there is none. */
async function launch() {
  const { chromium } = loadPlaywright()
  try {
    return await chromium.launch()
  } catch (err) {
    if (!/Executable doesn't exist/.test(err.message)) throw err
    return chromium.launch({ channel: 'chrome' })
  }
}

/**
 * Opens Vestly, runs `steps`, then closes everything, also when a step fails.
 *
 * @param {object} [options]
 * @param {string} [options.path] page to open, e.g. '/accounts/example-broker'
 * @param {'light' | 'dark'} [options.theme]
 * @param {number} [options.width]
 * @param {number} [options.height]
 * @param {string} [options.timezone] e.g. 'America/New_York'
 * @param {string} [options.out] folder for screenshots
 * @param {(portfolio: import('../src/test/samplePortfolio').SamplePortfolio, make: typeof import('../src/test/builders')) => void} [options.edit]
 *   changes the sample portfolio before it's saved
 * @param {boolean} [options.empty] start with no data, as a new user does
 * @param {(tools: { page: import('playwright-core').Page, shot: (name: string) => Promise<string>, open: (path: string) => Promise<void>, errors: string[] }) => Promise<void>} steps
 *   `errors` collects the page's console errors and crashes
 */
export async function browse(options, steps) {
  const vite = await startVite()
  let browser
  try {
    browser = await launch()
    await visit(vite, browser, options, steps)
  } finally {
    await Promise.all([browser?.close(), vite.close()])
  }
}

async function startVite() {
  const vite = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    logLevel: 'error',
    // Port 0 is any free one. No reloading: an edit mid-check would restart the page.
    server: { port: 0, hmr: false, watch: null },
  })
  await vite.listen()
  return vite
}

async function visit(vite, browser, options, steps) {
  const {
    path: firstPath = '/', theme = 'light', width = 1440, height = 900, timezone = 'Europe/Warsaw',
    out = path.join(ROOT, 'node_modules/.cache/screenshots'), edit, empty = false,
  } = options
  const base = `http://localhost:${vite.httpServer.address().port}`
  const context = await browser.newContext({
    viewport: { width, height }, colorScheme: theme, timezoneId: timezone, deviceScaleFactor: 2, reducedMotion: 'reduce',
  })
  try {
    context.setDefaultTimeout(STEP_TIMEOUT_MS)
    context.setDefaultNavigationTimeout(LOAD_TIMEOUT_MS)
    await context.route(
      (url) => !FONT_HOSTS.includes(url.hostname) && (url.origin !== base || url.pathname.startsWith('/api/')),
      (route) => route.abort(),
    )
    if (!empty) {
      const { sampleStorage } = await vite.ssrLoadModule('/src/test/samplePortfolio.ts')
      // Only on the first load, so what the steps change survives a reload.
      await context.addInitScript((storage) => {
        if (sessionStorage.getItem('seeded')) return
        sessionStorage.setItem('seeded', '1')
        for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value)
      }, sampleStorage(theme, edit))
    }

    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))

    const open = async (to) => {
      await page.goto(base + to)
      await page.locator('#root > *').first().waitFor({ timeout: LOAD_TIMEOUT_MS })
      await page.evaluate(() => document.fonts.ready.then(() => {}))
    }
    const shot = async (name) => {
      await settle(page)
      mkdirSync(out, { recursive: true })
      const file = path.join(out, `${name}.png`)
      await page.screenshot({ path: file, animations: 'disabled', style: HOLD_STILL, timeout: LOAD_TIMEOUT_MS })
      return file
    }

    try {
      await open(firstPath)
      await steps({ page, shot, open, errors })
    } catch (err) {
      const file = await shot('failed').catch(() => null)
      if (file) console.error(`The page when it failed: ${file}`)
      if (errors.length > 0) console.error(`Errors in the page:\n${errors.join('\n')}`)
      throw err
    }
  } finally {
    await context.close()
  }
}

/** Waits until three shots in a row match, as charts and panels draw themselves in. Gives up after 3 seconds. */
async function settle(page) {
  const until = Date.now() + STEP_TIMEOUT_MS
  let last
  let same = 1
  while (same < 3 && Date.now() < until) {
    const now = await page.screenshot({ scale: 'css', style: HOLD_STILL, timeout: LOAD_TIMEOUT_MS })
    same = last?.equals(now) ? same + 1 : 1
    last = now
    if (same < 3) await page.waitForTimeout(100)
  }
}

/** `npm run shot`: each page in each theme at each width, from one server and browser. */
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      theme: { type: 'string', default: 'light' },
      width: { type: 'string', default: '1440' },
      out: { type: 'string' },
      empty: { type: 'boolean' },
    },
  })
  const paths = positionals.length > 0 ? positionals : ['/']
  const looks = values.theme.split(',').flatMap((theme) => values.width.split(',').map((width) => ({ theme, width: Number(width) })))
  const vite = await startVite()
  let browser
  try {
    browser = await launch()
    await Promise.all(looks.map((look) => visit(vite, browser, {
      ...look, path: paths[0], out: values.out && path.resolve(values.out), empty: values.empty,
    }, async ({ shot, open, errors }) => {
      for (const [i, to] of paths.entries()) {
        if (i > 0) await open(to)
        const name = to.replace(/^\/|\/$/g, '').replaceAll('/', '-') || 'overview'
        console.log(await shot(`${name}-${look.theme}-${look.width}`))
      }
      for (const error of errors) console.log(`  page error (${look.theme}, ${look.width}): ${error}`)
    })))
  } finally {
    await Promise.all([browser?.close(), vite.close()])
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
