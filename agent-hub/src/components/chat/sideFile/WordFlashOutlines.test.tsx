import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import WordFlashOutlines from './WordFlashOutlines';

/** Boxes in px per element: the page 1000 × 1000 at 0,0, each text run as given by its data-y. */
function stubRects() {
    return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
        if (this.hasAttribute('data-pdf-viewer-page')) return { left: 0, top: 0, width: 1000, height: 1000, right: 1000, bottom: 1000, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
        const y = Number(this.getAttribute('data-y') ?? 0);
        return { left: 100, top: y, width: 600, height: 20, right: 700, bottom: y + 20, x: 100, y, toJSON: () => ({}) } as DOMRect;
    });
}

afterEach(() => vi.restoreAllMocks());

describe('WordFlashOutlines', () => {
    it('outlines a changed paragraph where its text is on the page, also when the text layer arrives later', async () => {
        stubRects();
        const page = (spans: Array<[string, number]>) => (
            <div data-pdf-viewer-page="1">
                <div data-pdf-text-layer>{spans.map(([text, y]) => <span key={text} data-y={y}>{text}</span>)}</div>
                <WordFlashOutlines paragraphs={[{ ref: 'p:A', text: 'Betaling binnen 30 dagen na de factuurdatum.' }]} />
            </div>
        );
        const { container, rerender } = render(page([]));
        expect(container.querySelector('[data-outline="flash"]')).toBeNull();
        rerender(page([['Intro', 100], ['Betaling binnen 30 dagen na de factuur-', 200], ['datum.', 220]]));
        await waitFor(() => expect(container.querySelector('[data-outline="flash"][data-ref="p:A"]')).toBeTruthy());
        const outline = container.querySelector<HTMLElement>('[data-outline="flash"]');
        expect(parseFloat(outline?.style.top ?? '')).toBeCloseTo(20);
        expect(parseFloat(outline?.style.height ?? '')).toBeCloseTo(4);
    });
});
