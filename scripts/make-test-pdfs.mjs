/**
 * Writes the made-up XTB confirmation PDFs in src/test/pdfs from
 * src/test/pdfs/xtbConfirmationPdf.ts. Run after changing that file:
 *
 *   npm run test-pdfs
 *
 * Plain JavaScript run by tsx, which loads the TypeScript builder: as a .ts
 * file it would join the scripts' type check, which doesn't cover app code.
 */
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { TEST_PDF_NAMES, xtbConfirmationPdf } from '../src/test/pdfs/xtbConfirmationPdf.ts'

const dir = path.resolve(import.meta.dirname, '../src/test/pdfs')
for (const orientation of Object.keys(TEST_PDF_NAMES)) {
  const file = path.join(dir, TEST_PDF_NAMES[orientation])
  writeFileSync(file, xtbConfirmationPdf(orientation))
  console.log(`Wrote ${path.relative(process.cwd(), file)}`)
}
