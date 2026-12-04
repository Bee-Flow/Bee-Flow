import { useEffect, useEffectEvent, useState } from 'react';
import { openPdf } from './pdfEngine';
import { releasePageRendering } from './pageRendering';
import type { PdfDocHandle } from './pdfTypes';

export interface DocState { status: 'idle' | 'loading' | 'ready' | 'error'; doc: PdfDocHandle | null; error: string | null }

/** What opens a PDF: the lazy pdf.js engine, or a stand-in (a test, a page without a worker). */
export type OpenPdf = (data: ArrayBuffer) => Promise<PdfDocHandle>;

/** Open a PDF blob with pdf.js (lazy). An engine failure is a state, never a throw. */
export function usePdfDocument(blob: Blob | null, open: OpenPdf = openPdf): DocState {
    // The result is stored with the blob it belongs to; anything else is "loading".
    const [result, setResult] = useState<{ blob: Blob; doc: PdfDocHandle | null; error: string | null } | null>(null);
    const opener = useEffectEvent((data: ArrayBuffer) => open(data));
    useEffect(() => {
        if (!blob) return undefined;
        let alive = true;
        let opened: PdfDocHandle | null = null;
        (async () => {
            try {
                const doc = await opener(await blob.arrayBuffer());
                if (!alive) { doc.destroy(); return; }
                opened = doc;
                setResult({ blob, doc, error: null });
            } catch (err) {
                if (alive) setResult({ blob, doc: null, error: err instanceof Error ? err.message : 'error' });
            }
        })();
        // Closing the document also frees the pages drawn from it (ViewerPage's cache) and drops its queued renders.
        return () => { alive = false; if (opened) { releasePageRendering(opened); opened.destroy(); } };
    }, [blob]);
    if (!blob) return { status: 'idle', doc: null, error: null };
    if (!result || result.blob !== blob) return { status: 'loading', doc: null, error: null };
    return result.doc ? { status: 'ready', doc: result.doc, error: null } : { status: 'error', doc: null, error: result.error };
}
