import type { PdfDocHandle, PdfPageHandle, RenderJob } from './pdfTypes';

/**
 * pdf.js behind a three-method facade, loaded on first use so it stays out of
 * the main bundle. Everything pdf.js-shaped stays in this file; the component
 * and its tests only see ./pdfTypes. The headless screenshot bundle aliases
 * this module to pdfEngine.stub.ts (vite.runtime.config.js).
 */

type PdfJs = typeof import('pdfjs-dist');
let engine: Promise<PdfJs> | null = null;

export function loadEngine(): Promise<PdfJs> {
    if (!engine) {
        engine = (async () => {
            const [pdfjs, worker] = await Promise.all([
                import('pdfjs-dist'),
                // `?worker`, not `?url`: Vite then emits the worker as a .js
                // chunk. A `?url` asset keeps its .mjs name, which nginx serves
                // as application/octet-stream; with nosniff the browser refuses
                // it as a module worker and every document fails to open.
                import('pdfjs-dist/build/pdf.worker.min.mjs?worker'),
            ]);
            // One port for every document: pdf.js reuses it across getDocument calls.
            if (!pdfjs.GlobalWorkerOptions.workerPort) {
                pdfjs.GlobalWorkerOptions.workerPort = new worker.default();
            }
            return pdfjs;
        })();
        // A failed load (offline chunk) must be retryable.
        engine.catch(() => { engine = null; });
    }
    return engine;
}

export async function openPdf(data: ArrayBuffer): Promise<PdfDocHandle> {
    const pdfjs = await loadEngine();
    // pdf.js transfers the buffer to its worker; hand it a copy so a retry or a second view still has bytes.
    const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) });
    const doc = await task.promise;
    return {
        numPages: doc.numPages,
        async getPage(n: number): Promise<PdfPageHandle> {
            const page = await doc.getPage(n);
            const base = page.getViewport({ scale: 1 });
            // The viewport that makes the page `cssWidth` wide after turning it `rotation` degrees more.
            const turned = (cssWidth: number, rotation: number) => {
                const quarter = rotation % 180 !== 0;
                const turnedWidth = quarter ? base.height : base.width;
                return page.getViewport({ scale: cssWidth / turnedWidth, rotation: (page.rotate + rotation) % 360 });
            };
            return {
                width: base.width,
                height: base.height,
                render(canvas, { cssWidth, dpr, rotation = 0 }): RenderJob {
                    const viewport = turned(cssWidth * dpr, rotation);
                    canvas.width = Math.max(1, Math.floor(viewport.width));
                    canvas.height = Math.max(1, Math.floor(viewport.height));
                    canvas.style.width = `${cssWidth}px`;
                    canvas.style.height = `${Math.round(turned(cssWidth, rotation).height)}px`;
                    const job = page.render({ canvas, viewport });
                    return {
                        promise: job.promise.then(() => undefined),
                        cancel: () => job.cancel(),
                    };
                },
                renderText(container, { cssWidth, rotation = 0 }): RenderJob {
                    const viewport = turned(cssWidth, rotation);
                    // pdf.js sizes the text spans from this factor (CSS px per PDF point).
                    container.style.setProperty('--total-scale-factor', String(viewport.scale));
                    container.style.setProperty('--scale-round-x', '1px');
                    container.style.setProperty('--scale-round-y', '1px');
                    // Defaults of the variables each span sets for itself (ViewerPage sizes the spans from them).
                    container.style.setProperty('--min-font-size', '1');
                    container.style.setProperty('--font-height', '0px');
                    container.style.setProperty('--scale-x', '1');
                    container.style.setProperty('--rotate', '0deg');
                    container.replaceChildren();
                    const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container, viewport });
                    return {
                        promise: layer.render().then(() => undefined),
                        cancel: () => layer.cancel(),
                    };
                },
            };
        },
        destroy() { void task.destroy(); },
    };
}

export const isRenderCancelled = (err: unknown): boolean =>
    !!err && typeof err === 'object' && (err as { name?: string }).name === 'RenderingCancelledException';
