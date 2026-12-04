import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { openPdf } from './pdfEngine';
import { releasePageRendering } from './pageRendering';
import type { PdfDocHandle } from './pdfTypes';

export interface DocState {
    status: 'idle' | 'loading' | 'ready' | 'error';
    doc: PdfDocHandle | null;
    error: string | null;
    /** The document of the previous blob, still shown while the new one opens (`holdPrevious`). */
    stale?: boolean;
}

/** What opens a PDF: the lazy pdf.js engine, or a stand-in (a test, a page without a worker). */
export type OpenPdf = (data: ArrayBuffer) => Promise<PdfDocHandle>;

export interface PdfDocumentOptions {
    /**
     * While a new blob opens, keep answering with the document of the previous one (`stale`), so its pages stay on
     * screen and each is drawn over in place, instead of every page going and coming back (a new version of the
     * same file).
     */
    holdPrevious?: boolean;
}

/** Closing a document also frees the pages drawn from it (ViewerPage's cache) and drops its queued renders. */
function close(doc: PdfDocHandle): void {
    releasePageRendering(doc);
    doc.destroy();
}

/** Open a PDF blob with pdf.js (lazy). An engine failure is a state, never a throw. */
export function usePdfDocument(blob: Blob | null, open: OpenPdf = openPdf, { holdPrevious = false }: PdfDocumentOptions = {}): DocState {
    // The result is stored with the blob it belongs to; anything else is "loading" (or the previous one, held).
    const [result, setResult] = useState<{ blob: Blob; doc: PdfDocHandle | null; error: string | null } | null>(null);
    const opener = useEffectEvent((data: ArrayBuffer) => open(data));
    useEffect(() => {
        if (!blob) return undefined;
        let alive = true;
        (async () => {
            try {
                const doc = await opener(await blob.arrayBuffer());
                if (!alive) { doc.destroy(); return; }
                setResult({ blob, doc, error: null });
            } catch (err) {
                if (alive) setResult({ blob, doc: null, error: err instanceof Error ? err.message : 'error' });
            }
        })();
        return () => { alive = false; };
    }, [blob]);
    // The document on screen is closed once another result takes its place, and when the hook goes.
    const shown = useRef<PdfDocHandle | null>(null);
    useEffect(() => {
        const before = shown.current;
        shown.current = result?.doc ?? null;
        if (before && before !== shown.current) close(before);
    }, [result]);
    useEffect(() => () => {
        if (shown.current) close(shown.current);
        shown.current = null;
    }, []);
    if (!blob) return { status: 'idle', doc: null, error: null };
    if (!result || result.blob !== blob) {
        return holdPrevious && result?.doc ? { status: 'ready', doc: result.doc, error: null, stale: true } : { status: 'loading', doc: null, error: null };
    }
    return result.doc ? { status: 'ready', doc: result.doc, error: null } : { status: 'error', doc: null, error: result.error };
}
