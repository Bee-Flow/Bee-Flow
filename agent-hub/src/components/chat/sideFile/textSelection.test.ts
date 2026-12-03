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

describe('a click on a line of a Word page', () => {
    function placed(page: HTMLElement, rects: Array<[number, number, number, number]>): HTMLElement[] {
        page.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 800, width: 600, height: 800, x: 0, y: 0, toJSON: () => ({}) });
        const spans = [...page.querySelectorAll<HTMLElement>('span')];
        spans.forEach((span, i) => {
            const [left, top, width, height] = rects[i] as [number, number, number, number];
            span.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
        });
        return spans;
    }

    it('takes the whole heading drawn in several runs: one quote, one box around it', () => {
        const page = pageWithText(1, ['Specificat', 'ie', 'Omschrijving', 'Aantal']);
        const spans = placed(page, [[100, 100, 80, 20], [180, 100, 15, 20], [100, 140, 90, 12], [300, 140, 40, 12]]);
        const item = quoteOfLine(spans[0] as HTMLElement, false);
        expect(item).toMatchObject({ quote: 'Specificatie' });
        expect(item?.box?.[2]).toBeCloseTo(95 / 600);
    });

    it('keeps words with a space between runs, and stops at a wide gap (a table cell beside it)', () => {
        const page = pageWithText(1, ['Voltaris', 'Installatietechniek B.V.', 'Omschrijving', 'Aantal']);
        const spans = placed(page, [[100, 100, 90, 24], [196, 100, 200, 24], [100, 140, 90, 12], [300, 140, 40, 12]]);
        expect(quoteOfLine(spans[1] as HTMLElement, false)).toMatchObject({ quote: 'Voltaris Installatietechniek B.V.' });
        expect(quoteOfLine(spans[2] as HTMLElement, false)).toMatchObject({ quote: 'Omschrijving' });
    });

    it('on a PDF a click takes its own run only', () => {
        const page = pageWithText(1, ['Specificat', 'ie']);
        const spans = placed(page, [[100, 100, 80, 20], [180, 100, 15, 20]]);
        expect(quoteOfLine(spans[0] as HTMLElement, true)).toMatchObject({ quote: 'Specificat' });
    });
});
