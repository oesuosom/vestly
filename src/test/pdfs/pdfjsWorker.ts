/**
 * Lets the tests run pdf.js on a real PDF.
 *
 * In Node, pdf.js runs its worker in the same thread and loads it from the
 * worker address the app sets. In the app Vite turns that address into a file;
 * in the tests it points nowhere. pdf.js uses `globalThis.pdfjsWorker` first if
 * it is set, so set it to the worker module. Import this file before reading a
 * PDF in a test.
 */
// @ts-expect-error pdf.js ships no types for its worker module.
import * as worker from 'pdfjs-dist/legacy/build/pdf.worker.mjs'

;(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker
