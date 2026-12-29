/**
 * Runs lint, types, build and tests side by side, then prints each result.
 *
 *   npm run check        everything, before a push; CI runs this too
 *   npm run check:quick  while working: no build, and only the tests that the
 *                        changes since main can affect
 */
import { execFileSync, spawn } from 'node:child_process'
import { stripVTControlCharacters } from 'node:util'

const quick = process.argv.includes('--quick')

/** Where this branch left main, so committed work counts as changed too. */
function changedSince() {
  try {
    return execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8', stdio: 'pipe' }).trim()
  } catch {
    return 'HEAD'
  }
}

const checks = [
  ['lint', 'npm run --silent lint'],
  ['types', 'npm run --silent typecheck'],
  ...(quick ? [] : [['build', 'npx vite build']]),
  ['tests', quick ? `npx vitest run --passWithNoTests --changed ${changedSince()}` : 'npx vitest run'],
]

/** @param {string} name @param {string} command */
function run(name, command) {
  const start = performance.now()
  return new Promise((resolve) => {
    const child = spawn(command, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    child.on('close', (code) => {
      const seconds = ((performance.now() - start) / 1000).toFixed(1)
      // Output is held back until the check ends, so the checks' lines don't mix.
      if (code !== 0) console.log(`\n── ${name} ──\n${output.trim()}\n`)
      console.log(`${code === 0 ? '✓' : '✗'} ${name} (${seconds}s)${name === 'tests' ? summary(output) : ''}`)
      resolve(code === 0)
    })
  })
}

/** @param {string} output */
function summary(output) {
  const line = stripVTControlCharacters(output).split('\n').find((l) => /^\s*Tests\s/.test(l))
  return line ? ` — ${line.replace(/^\s*Tests\s+/, '').trim()}` : ''
}

const passed = await Promise.all(checks.map(([name, command]) => run(name, command)))
process.exitCode = passed.every(Boolean) ? 0 : 1
