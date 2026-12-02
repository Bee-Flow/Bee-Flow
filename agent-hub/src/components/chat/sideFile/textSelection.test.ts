import { afterEach, describe, expect, it } from 'vitest';
import { addTextItem, areaItem, cleanQuote, quoteItem, quoteOfLine, quoteOfSelection } from './textSelection';

/**
 * Text and areas on the pages of a Word file or a PDF: a quote keeps its words (spacing cleaned), the same text on
 * the same page is the same item, an area too small to be meant is no area, Shift/Ctrl adds or takes out, and a
 * selection or a clicked line in a page's text layer becomes a quote with its page.
 */
afterEach(() => { document.body.innerHTML = ''; window.getSelection()?.removeAllRanges(); });

function pageWithText(page: number, lines: string[]): HTMLElement {
    const box = document.createElement('div');
    box.setAttribute('data-pdf-viewer-page', String(page));
    const layer = document.createElement('div');
    layer.setAttribute('data-pdf-text-layer', '');
    for (const line of lines) {
        const span = document.createElement('span');
        span.textContent = line;
        layer.appendChild(span);
    }
    box.appendChild(layer);
    document.body.appendChild(box);
    return box;
}

describe('text selection', () => {
    it('cleans a quote and keys it by page and text', () => {
        expect(cleanQuote('  Betaling\n binnen   30 ')).toBe('Betaling binnen 30');
        const a = quoteItem(2, 'Betaling binnen 30', false);
        expect(a).toMatchObject({ ref: 'page:2/quote:Betaling binnen 30', slide: 2, role: 'quote', quote: 'Betaling binnen 30' });
        expect(quoteItem(2, ' \n ', false)).toBeNull();
        expect(quoteItem(1, 'Totaal', true)?.onPage).toBe(true);
    });

    it('an area too small is a click; a real one is rounded and kept within the page', () => {
        expect(areaItem(1, [0.1, 0.1, 0.005, 0.2])).toBeNull();
        expect(areaItem(1, [0.12345, 0.2, 0.3, 1.2])).toMatchObject({ role: 'area', area: [0.123, 0.2, 0.3, 1], onPage: true });
    });

    it('Shift or Ctrl adds, and takes the same item out again', () => {
        const a = quoteItem(1, 'one', false)!;
        const b = quoteItem(1, 'two', false)!;
        expect(addTextItem([a], b, false)).toEqual([b]);
        expect(addTextItem([a], b, true)).toEqual([a, b]);
        expect(addTextItem([a, b], a, true)).toEqual([b]);
    });

    it('a selection in a page\'s text layer is a quote on that page', () => {
        const page = pageWithText(3, ['Payment within 30 days', 'of the invoice date.']);
        const [first, second] = [...page.querySelectorAll('span')];
        const range = document.createRange();
        range.setStart(first!.firstChild!, 8);
        range.setEnd(second!.firstChild!, 6);
        const sel = window.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);
        expect(quoteOfSelection(sel, true)).toMatchObject({ slide: 3, role: 'quote', quote: 'within 30 daysof the', onPage: true });
    });

    it('a click on a line is that line; outside a text layer nothing', () => {
        const page = pageWithText(2, ['Delivery in week 12']);
        expect(quoteOfLine(page.querySelector('span'), false)).toMatchObject({ slide: 2, quote: 'Delivery in week 12' });
        expect(quoteOfLine(page, false)).toBeNull();
        expect(quoteOfSelection(window.getSelection(), false)).toBeNull();
    });
});
