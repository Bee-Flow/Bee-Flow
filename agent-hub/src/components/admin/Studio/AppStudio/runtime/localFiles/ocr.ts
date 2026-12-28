import type { Block, Worker } from 'tesseract.js';
import type { Language, Word } from './types';
import { drawingText, type TextBox } from './drawing/model';
import { LocalFileError } from './types';
import { assets } from './pdf';
import { rectangle } from './regions';

function wordsOf(blocks: Block[], width: number, height: number, details?: TextBox[]) {
    const words: Word[] = [];
    for (const block of blocks) {
        const lines = block.paragraphs.flatMap(p => p.lines);
        for (const line of lines) {
            const { x0, y0, x1, y1 } = line.bbox;
            if (line.text.trim()) details?.push({ text: drawingText(line.text), x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
        }
        for (const item of lines.flatMap(line => line.words)) {
            const { x0, y0, x1, y1 } = item.bbox;
            const box = rectangle(x0 / width, y0 / height, x1 / width, y1 / height);
            if (!box || !item.text.trim()) continue;
            words.push({ ...box, text: item.text.trim() });
            details?.push({ text: drawingText(item.text), x: x0, y: y0, w: x1 - x0, h: y1 - y0, word: true });
        }
    }
    return words;
}

/** One worker per active queue. Never let the library choose a remote URL or
 * persist its language cache. Cancel also interrupts a stalled recognition. */
export class LocalOcr {
    private worker?: Promise<Worker>;
    private profile?: string;
    private notify?: (fraction: number) => void;

    constructor(private readonly load = () => import('tesseract.js')) {}

    private async create(language: Language, drawing: boolean) {
        const { createWorker, OEM, PSM } = await this.load();
        const root = assets();
        const worker = await createWorker(language.split('+'), OEM.LSTM_ONLY, {
            workerPath: root + 'ocr.worker.js', corePath: root + 'core.wasm.js', langPath: root,
            workerBlobURL: false, cacheMethod: 'none',
            logger: e => { if (e.status === 'recognizing text') this.notify?.(e.progress); },
            // The job promise reports the error. Never log document fragments.
            errorHandler: () => undefined,
        });
        // Drawings are scaled to pixel and side limits. Let the engine infer
        // their effective resolution so small captions survive segmentation.
        await worker.setParameters({
            tessedit_pageseg_mode: PSM.SPARSE_TEXT,
            ...(drawing ? {} : { user_defined_dpi: '300' }),
        });
        return worker;
    }

    private async recognize(canvas: HTMLCanvasElement, language: Language, signal: AbortSignal, details?: TextBox[]) {
        const profile = language + (details ? '-drawing' : '');
        if (this.profile !== profile) this.dispose();
        this.profile = profile;
        const worker = await (this.worker ??= this.create(language, !!details));
        signal.throwIfAborted();
        const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
        return wordsOf(data.blocks || [], canvas.width, canvas.height, details);
    }

    async read(canvas: HTMLCanvasElement, language: Language, signal: AbortSignal, progress: (fraction: number) => void, details?: TextBox[]) {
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
            return await Promise.race([this.recognize(canvas, language, guard, details), interrupted]);
        } catch (error) {
            this.dispose();
            signal.throwIfAborted();
            if (error instanceof LocalFileError) throw error;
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
