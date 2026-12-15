import type { Block, Worker } from 'tesseract.js';
import type { Language, Word } from './types';
import { LocalFileError } from './types';
import { assets } from './pdf';
import { rectangle } from './regions';

function wordsOf(blocks: Block[], width: number, height: number) {
    const words: Word[] = [];
    for (const block of blocks) {
        const lines = block.paragraphs.flatMap(p => p.lines);
        for (const item of lines.flatMap(line => line.words)) {
            const { x0, y0, x1, y1 } = item.bbox;
            const box = rectangle(x0 / width, y0 / height, x1 / width, y1 / height);
            if (box && item.text.trim()) words.push({ ...box, text: item.text.trim() });
        }
    }
    return words;
}

/** One worker per active queue. Never let the library choose a remote URL or
 * persist its language cache. Cancel also interrupts a stalled recognition. */
export class LocalOcr {
    private worker?: Promise<Worker>;
    private language?: Language;
    private notify?: (fraction: number) => void;

    private async create(language: Language) {
        const { createWorker, OEM, PSM } = await import('tesseract.js');
        const root = assets();
        const worker = await createWorker(language.split('+'), OEM.LSTM_ONLY, {
            workerPath: root + 'ocr.worker.js', corePath: root + 'core.wasm.js', langPath: root,
            workerBlobURL: false, cacheMethod: 'none',
            logger: e => { if (e.status === 'recognizing text') this.notify?.(e.progress); },
            // The job promise reports the error. Never log document fragments.
            errorHandler: () => undefined,
        });
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: '300' });
        return worker;
    }

    private async recognize(canvas: HTMLCanvasElement, language: Language, signal: AbortSignal) {
        if (this.language !== language) this.dispose();
        this.language = language;
        const worker = await (this.worker ??= this.create(language));
        signal.throwIfAborted();
        const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
        return wordsOf(data.blocks || [], canvas.width, canvas.height);
    }

    async read(canvas: HTMLCanvasElement, language: Language, signal: AbortSignal, progress: (fraction: number) => void) {
        signal.throwIfAborted();
        this.notify = progress;
        const deadline = AbortSignal.timeout(90_000);
        const guard = AbortSignal.any([signal, deadline]);
        let stop: () => void;
        const interrupted = new Promise<never>((_, reject) => {
            stop = () => reject(new LocalFileError('ocr'));
            guard.addEventListener('abort', stop, { once: true });
        });
        try {
            return await Promise.race([this.recognize(canvas, language, guard), interrupted]);
        } catch {
            this.dispose();
            signal.throwIfAborted();
            throw new LocalFileError('ocr');
        } finally {
            guard.removeEventListener('abort', stop!);
            this.notify = undefined;
        }
    }

    dispose() {
        const pending = this.worker;
        this.worker = undefined;
        if (pending) void pending.then(w => w.terminate()).catch(() => undefined);
    }
}
