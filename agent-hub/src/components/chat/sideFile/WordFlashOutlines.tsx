// The changed paragraphs of a Word file, outlined on one page of the file panel for a moment after a
// new version arrives: the page's text layer is read once it is drawn (and again when it changes),
// each paragraph found by its text (./wordFlash.ts) and outlined like a changed object of a slide.
import { useEffect, useRef, useState } from 'react';
import type { Box, WordParagraph } from '@/api/queries/filePreviews';
import { Outline } from './overlayParts';
import { paragraphBoxes, type TextRun } from './wordFlash';

/** The runs of a page's text layer, with their boxes as fractions of the page element. */
export function textRunsOf(pageEl: Element): TextRun[] {
    const r = pageEl.getBoundingClientRect();
    if (!r.width || !r.height) return [];
    const spans = [...pageEl.querySelectorAll('[data-pdf-text-layer] span')];
    return spans.flatMap((span) => {
        const text = span.textContent ?? '';
        const b = span.getBoundingClientRect();
        if (!text.trim() || (!b.width && !b.height)) return [];
        const box: Box = [(b.left - r.left) / r.width, (b.top - r.top) / r.height, b.width / r.width, b.height / r.height];
        return [{ text, box }];
    });
}

export default function WordFlashOutlines({ paragraphs }: { paragraphs: readonly WordParagraph[] }) {
    const ref = useRef<HTMLDivElement | null>(null);
    const [found, setFound] = useState<Array<{ ref: string; box: Box }>>([]);

    useEffect(() => {
        const pageEl = ref.current?.closest('[data-pdf-viewer-page]');
        if (!pageEl || !paragraphs.length) return undefined;
        const measure = () => {
            const next = paragraphBoxes(textRunsOf(pageEl), paragraphs);
            setFound((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        };
        measure();
        // The text layer is drawn after the page: measure again when its runs arrive (not for these outlines).
        const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver((records) => {
            if (records.some((m) => !ref.current?.contains(m.target))) measure();
        });
        observer?.observe(pageEl, { childList: true, subtree: true });
        return () => observer?.disconnect();
    }, [paragraphs]);

    return (
        <div ref={ref} className="pointer-events-none absolute inset-0" data-word-flash>
            {paragraphs.length ? found.map((f) => <Outline key={f.ref} box={f.box} kind="flash" refName={f.ref} />) : null}
        </div>
    );
}
