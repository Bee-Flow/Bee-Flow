import { describe, expect, it } from 'vitest';
import { objectAt, objectAtTouch, type HitPage } from './fileSelection';
import { lineNear } from './textSelection';
import { clampZoom, doubleTapZoom, scrollAfterZoom } from './usePinchZoom';

/**
 * On a phone the page is small and a finger is wide (user test: tapping a line was fiddly). A finger takes a thin
 * object or a line of text from a little beside it too: each counts as at least 32 px high. Pinching zooms the pages
 * only, a double tap goes to 2× and back, and the point between the fingers stays where it was.
 */
const PAGE: HitPage = {
    page: 1, slide: 1, hidden: false, aspect: 1.7778,
    objects: [
        { ref: 's1/bg', kind: 'background', role: 'background', label: 'Slide 1', box: [0, 0, 1, 1], z: 0 },
        { ref: 's1/2', kind: 'text', role: 'body', label: 'Line', box: [0.1, 0.5, 0.6, 0.02], z: 1 },
        { ref: 's1/3', kind: 'text', role: 'body', label: 'Other', box: [0.1, 0.7, 0.6, 0.02], z: 1 },
    ],
};
// A page drawn 400 x 225 px: 32 px is 0.142 of its height, 0.08 of its width.
const MIN = { w: 32 / 400, h: 32 / 225 };

describe('a finger takes a thin object from beside it', () => {
    it('a tap 10 px under a 4 px line takes the line; a mouse there takes the slide', () => {
        const y = 0.5 + 0.01 + 10 / 225;
        expect(objectAt(PAGE, 0.3, y)?.ref).toBe('s1/bg');
        expect(objectAtTouch(PAGE, 0.3, y, MIN)?.ref).toBe('s1/2');
    });
    it('the nearest of two wins, and far from both it is the slide', () => {
        expect(objectAtTouch(PAGE, 0.3, 0.69, MIN)?.ref).toBe('s1/3');
        expect(objectAtTouch(PAGE, 0.3, 0.6, MIN)?.ref).toBe('s1/bg');
    });
});

function textLayer(lines: Array<{ text: string; top: number; height: number }>): HTMLElement {
    const page = document.createElement('div');
    const layer = document.createElement('div');
    layer.setAttribute('data-pdf-text-layer', '');
    for (const l of lines) {
        const span = document.createElement('span');
        span.textContent = l.text;
        span.getBoundingClientRect = () => ({ left: 20, right: 300, top: l.top, bottom: l.top + l.height, width: 280, height: l.height, x: 20, y: l.top, toJSON: () => ({}) });
        layer.appendChild(span);
    }
    page.appendChild(layer);
    document.body.appendChild(page);
    return page;
}

describe('a finger takes a line of text from beside it', () => {
    it('within 16 px of its middle, the nearest line; further away none', () => {
        const page = textLayer([{ text: 'Totaal', top: 100, height: 10 }, { text: 'Btw', top: 140, height: 10 }]);
        expect(lineNear(page, 50, 118)?.textContent).toBe('Totaal');
        expect(lineNear(page, 50, 130)?.textContent).toBe('Btw');
        expect(lineNear(page, 50, 125)).toBeNull();
        expect(lineNear(page, 50, 170)).toBeNull();
        expect(lineNear(page, 400, 105)).toBeNull();
    });
});

describe('pinch and double tap zoom the pages', () => {
    it('stays between its own size and 4×', () => {
        expect(clampZoom(0.4)).toBe(1);
        expect(clampZoom(9)).toBe(4);
        expect(clampZoom(Number.NaN)).toBe(1);
    });
    it('a double tap goes to 2× and back', () => {
        expect(doubleTapZoom(1)).toBe(2);
        expect(doubleTapZoom(2.6)).toBe(1);
    });
    it('keeps the point between the fingers in place', () => {
        // Scrolled 100 px, fingers 50 px into the view: that point (150) is at 300 after 2×, so scroll to 250.
        expect(scrollAfterZoom(100, 50, 1, 2)).toBe(250);
        expect(scrollAfterZoom(0, 10, 2, 1)).toBe(0);
    });
});
