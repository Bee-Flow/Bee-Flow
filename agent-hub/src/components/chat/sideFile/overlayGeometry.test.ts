import { describe, expect, it } from 'vitest';
import { askPlacement, stepObject, unionBox } from './overlayGeometry';
import { drawOrder, objectAt, type HitObject, type HitPage } from './fileSelection';
import type { Box } from '@/api/queries/filePreviews';

/**
 * Where things go on a page: "Ask about this" outside the selection (above it, else below, else pinned to the
 * top, never over a selected object), the arrow keys in reading order, and overlapping objects: the smallest topmost
 * one is hit and its outline is drawn last.
 */
const SIZE = { w: 0.25, h: 0.05 };
const obj = (ref: string, box: Box, z: number, kind = 'text'): HitObject => ({ ref, kind, role: 'body', label: ref, box, z });

const overlaps = (a: Box, b: Box) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

describe('ask placement', () => {
    it('goes above-right of the selection when there is room, so the text under a title stays visible', () => {
        const title: Box = [0.05, 0.2, 0.6, 0.1];
        const at = askPlacement([title], SIZE);
        expect(at?.where).toBe('above');
        expect(at?.x).toBeCloseTo(0.4);
        expect((at?.y ?? 0) + SIZE.h).toBeLessThanOrEqual(0.2);
    });

    it('goes below when the selection touches the top, and is pinned to the top when neither fits', () => {
        expect(askPlacement([[0.05, 0.01, 0.6, 0.1]], SIZE)?.where).toBe('below');
        const tall: Box = [0.0, 0.02, 0.5, 0.96];
        const pinned = askPlacement([tall], SIZE);
        expect(pinned?.where).toBe('top');
    });

    it('never sits over another selected object', () => {
        const a: Box = [0.5, 0.3, 0.4, 0.1];
        const b: Box = [0.6, 0.22, 0.3, 0.07];
        const at = askPlacement([a, b], SIZE);
        expect(at).not.toBeNull();
        const button: Box = [at?.x ?? 0, at?.y ?? 0, SIZE.w, SIZE.h];
        expect([a, b].some((s) => overlaps(button, s))).toBe(false);
        expect(unionBox([])).toBeNull();
    });

    it('covers no text of the page: beside a short heading when the lines above and below are text', () => {
        const heading: Box = [0.1, 0.5, 0.15, 0.03];
        const text: Box[] = [[0.1, 0.44, 0.8, 0.05], [0.1, 0.54, 0.8, 0.1]];
        const at = askPlacement([heading], SIZE, 0.01, text);
        expect(at?.where).toBe('right');
        const button: Box = [at?.x ?? 0, at?.y ?? 0, SIZE.w, SIZE.h];
        expect([heading, ...text].some((s) => overlaps(button, s))).toBe(false);
    });

    it('with text all around it falls back to above, as without text to avoid', () => {
        const line: Box = [0.05, 0.5, 0.9, 0.03];
        const text: Box[] = [[0, 0, 1, 0.49], [0, 0.54, 1, 0.46]];
        expect(askPlacement([line], SIZE, 0.01, text)?.where).toBe('above');
    });
});

describe('objects on a page', () => {
    const page: HitPage = {
        page: 1, slide: 1, hidden: false, aspect: 1.7778,
        objects: [
            obj('s1/bg', [0, 0, 1, 1], 0, 'background'),
            obj('s1/2', [0.05, 0.05, 0.9, 0.15], 1),
            obj('s1/9', [0.8, 0.04, 0.1, 0.05], 1),
            obj('s1/3', [0.05, 0.3, 0.4, 0.4], 2),
        ],
    };

    it('the pointer over a small badge on a title box picks the badge (z first, then the smaller)', () => {
        expect(objectAt(page, 0.85, 0.07)?.ref).toBe('s1/9');
        expect(objectAt(page, 0.3, 0.1)?.ref).toBe('s1/2');
    });

    it('outlines are drawn bottom first, the smaller of equal height last', () => {
        expect(drawOrder(page.objects).map((o) => o.ref)).toEqual(['s1/bg', 's1/2', 's1/9', 's1/3']);
    });

    it('the arrow keys go through the objects in reading order and wrap', () => {
        expect(stepObject(page.objects, null, true)?.ref).toBe('s1/9');
        expect(stepObject(page.objects, 's1/9', true)?.ref).toBe('s1/2');
        expect(stepObject(page.objects, 's1/3', true)?.ref).toBe('s1/9');
        expect(stepObject(page.objects, 's1/9', false)?.ref).toBe('s1/3');
    });
});
