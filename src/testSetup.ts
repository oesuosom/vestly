/**
 * Runs before every test file (vite.config.ts → test.setupFiles).
 *
 * jsdom gives canvases a real 2D context whenever the optional
 * `@napi-rs/canvas` package is installed, and pdf.js 6 installs it. The
 * tests are written for jsdom without one, where `getContext` returns null
 * and canvas drawing (the dithered logo) is skipped. Keep it that way, so
 * the tests don't depend on what another package happens to install.
 *
 * It also avoids a Vitest 4 bug: with jsdom 28 or newer,
 * `URL.createObjectURL(blob)` throws inside Vitest, and the logo calls it
 * once it has a canvas. Vitest 5 fixes that.
 */
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = () => null
}
