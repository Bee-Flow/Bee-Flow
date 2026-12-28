import { createReadStream, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// Versioned, same-origin dependencies. Only a file operation requests these.
// Resolve the installed packages during the build so a missing language or
// core fails the build, instead of failing silently on the first scan.
const require = createRequire(import.meta.url)
const prefix = 'studio-documents/'
const barcodeReader = require.resolve('zxing-wasm/reader/zxing_reader.wasm')
const staticFiles = new Map([
    ['zxing_reader.wasm', barcodeReader],
    ['licenses/zxing-wasm.txt', join(dirname(barcodeReader), '../../LICENSE')],
    ['ocr.worker.js', require.resolve('tesseract.js/dist/worker.min.js')],
    ['ocr.worker.js.LICENSE.txt', require.resolve('tesseract.js/dist/worker.min.js.LICENSE.txt')],
    ['licenses/tesseract.txt', require.resolve('tesseract.js/LICENSE.md')],
    ['licenses/tesseract-core.txt', require.resolve('tesseract.js-core/LICENSE')],
    ['licenses/pdfjs.txt', require.resolve('pdfjs-dist/LICENSE')],
    ['core.wasm.js', require.resolve('tesseract.js-core/tesseract-core-lstm.wasm.js')],
    ['eng.traineddata.gz', require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')],
    ['nld.traineddata.gz', require.resolve('@tesseract.js-data/nld/4.0.0_best_int/nld.traineddata.gz')],
    ['deu.traineddata.gz', require.resolve('@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz')],
    ['fra.traineddata.gz', require.resolve('@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz')],
])
const pdf = dirname(require.resolve('pdfjs-dist/package.json'))
for (const name of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    const dir = join(pdf, name)
    for (const file of readdirSync(dir, { withFileTypes: true })) {
        if (file.isFile()) staticFiles.set(name + '/' + file.name, join(dir, file.name))
    }
}

export function localDocuments() {
    return {
        name: 'studio-local-documents',
        configureServer(server) {
            server.middlewares.use(server.config.base + prefix, (req, res, next) => {
                const name = req.url.split('?')[0].slice(1)
                const path = staticFiles.get(name)
                if (!path) return next()
                const type = name.endsWith('.js') ? 'application/javascript' : name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'
                res.setHeader('Content-Type', type)
                createReadStream(path).on('error', next).pipe(res)
            })
        },
        generateBundle() {
            for (const [name, path] of staticFiles) {
                this.emitFile({ type: 'asset', fileName: prefix + name, source: readFileSync(path) })
            }
        },
    }
}
