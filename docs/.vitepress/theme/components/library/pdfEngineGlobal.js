// pdf_viewer.mjs reads PDF.js from globalThis while it is being evaluated, so this module must come
// first in pdfEngineModules.js.
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'

globalThis.pdfjsLib = pdfjsLib
export { pdfjsLib }
