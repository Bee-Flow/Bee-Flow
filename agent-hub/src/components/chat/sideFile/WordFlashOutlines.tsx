// Paragraphs of a Word file outlined on one page of the file panel, found by their text in the page's
// text layer (./wordFlash.ts), read once it is drawn and again when it changes:
//   - kind "flash": the paragraphs a new version changed, for a moment, like a changed object of a slide;
//   - kind "quote": the paragraphs a selected quote lies in (the server's lookup), every line of them,
//     where the text layer only gave the line the person pointed at (`fallback`, shown until they are found).
import { useEffect, useRef, useState } from 'react';
import type { Box, WordParagraph } from '@/api/queries/filePreviews';
import { Outline, type OutlineKind } from './overlayParts';
import { paragraphBoxes, type TextRun } from './wordFlash';

/** The runs of a page's text layer, with their boxes as fractions of the page element. */
function textRunsOf(pageEl: Element): TextRun[] {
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

export default function WordFlashOutlines({ paragraphs, kind = 'flash', refName, fallback }: {
    paragraphs: readonly WordParagraph[];
    kind?: Extract<OutlineKind, 'flash' | 'quote'>;
    /** The data-ref of every outline (a selected quote's ref); each paragraph's own ref without it. */
    refName?: string;
    /** Shown while none of the paragraphs is found on the page. */
    fallback?: Box;
}) {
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
            {paragraphs.length ? found.map((f) => <Outline key={f.ref} box={f.box} kind={kind} refName={refName ?? f.ref} />) : null}
            {fallback && !(paragraphs.length && found.length) ? <Outline box={fallback} kind={kind} refName={refName} /> : null}
        </div>
    );
}
