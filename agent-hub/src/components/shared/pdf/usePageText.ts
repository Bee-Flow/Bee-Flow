import { useEffect, useEffectEvent, useRef } from 'react';
import { isRenderCancelled } from './pdfEngine';
import type { PdfDocHandle, RenderJob } from './pdfTypes';

interface PageTextArgs {
    doc: PdfDocHandle;
    pageNumber: number;
    /** The settled CSS width the page is drawn at. */
    width: number;
    rotation: number;
    /** The layer exists (a text layer is wanted and the page is near the view). */
    enabled: boolean;
    inView: boolean;
    onError: (message: string) => void;
}

/**
 * The text layer of one page: built when the page comes into view (not merely near it: thousands of spans for
 * pages nobody looks at cost layout on every scroll), then kept while the layer exists. It is built again only
 * for another width or turn, or after the page was far enough away for the layer to go.
 */
export function usePageText({ doc, pageNumber, width, rotation, enabled, inView, onError }: PageTextArgs) {
    const textRef = useRef<HTMLDivElement>(null);
    const builtFor = useRef<{ doc: PdfDocHandle; id: string } | null>(null);
    const reportError = useEffectEvent(onError);

    useEffect(() => { if (!enabled) builtFor.current = null; }, [enabled]);

    useEffect(() => {
        const container = textRef.current;
        if (!enabled || !inView || width < 1 || !container) return undefined;
        const id = `${pageNumber}|${width}|${rotation}`;
        if (builtFor.current?.doc === doc && builtFor.current.id === id) return undefined;
        let alive = true;
        let job: RenderJob | null = null;
        (async () => {
            try {
                const page = await doc.getPage(pageNumber);
                if (!alive || !page.renderText) return;
                job = page.renderText(container, { cssWidth: width, rotation });
                await job.promise;
                // Built: leaving the view no longer cancels it.
                job = null;
                if (alive) builtFor.current = { doc, id };
            } catch (err) {
                if (alive && !isRenderCancelled(err)) reportError(err instanceof Error ? err.message : 'text');
            }
        })();
        return () => { alive = false; job?.cancel(); };
    }, [doc, pageNumber, width, rotation, enabled, inView]);

    return textRef;
}
