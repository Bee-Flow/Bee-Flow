import { describe, expect, it } from 'vitest';
import {
    clickSelect, objectAt, objectsInRect, pageOf, rectBetween, rectSelect,
    type HitMap, type HitPage, type SelectedItem,
} from './fileSelection';
import { selectionChips, selectionPayload, storedItems } from './selectionChips';

/**
 * Selecting in the file panel: a click picks the topmost object (empty slide space: the slide), Shift/Ctrl adds or
 * removes, a dragged rectangle takes what is wholly inside it, and the chips collapse past three.
 */
const PAGE: HitPage = {
    page: 2, slide: 3, hidden: false, aspect: 1.7778,
    objects: [
        { ref: 's3/bg', kind: 'background', role: 'background', label: 'Slide 3 · background', box: [0, 0, 1, 1], z: 0 },
        { ref: 's3/2', kind: 'text', role: 'title', label: 'Title “X”', box: [0.05, 0.05, 0.6, 0.15], z: 1 },
        { ref: 's3/4', kind: 'picture', role: 'picture', label: 'Picture', box: [0.5, 0.3, 0.4, 0.5], z: 2 },
        { ref: 's3/5', kind: 'text', role: 'body', label: 'Text “y”', box: [0.55, 0.35, 0.2, 0.1], z: 3 },
    ],
};
const MAP: HitMap = { selectable: true, pages: [{ ...PAGE, page: null, slide: 2, hidden: true, objects: [] }, PAGE] };
const t = (_key: string, fallback: string, params: Record<string, unknown> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(params[k]));
const item = (ref: string, slide = 3, role = 'title'): SelectedItem => ({ ref, slide, role });

describe('file selection', () => {
    it('maps a rendered page to its slide, skipping hidden slides', () => {
        expect(pageOf(MAP, 2)?.slide).toBe(3);
        expect(pageOf(MAP, 1)).toBeNull();
    });

    it('a click picks the topmost object under the point, and empty space picks the slide', () => {
        expect(objectAt(PAGE, 0.6, 0.4)?.ref).toBe('s3/5');
        expect(objectAt(PAGE, 0.85, 0.7)?.ref).toBe('s3/4');
        expect(objectAt(PAGE, 0.1, 0.9)?.ref).toBe('s3/bg');
    });

    it('a plain click replaces the selection; Shift/Ctrl adds and removes', () => {
        const one = clickSelect([], item('s3/2'), false);
        expect(one.map((i) => i.ref)).toEqual(['s3/2']);
        const two = clickSelect(one, item('s3/4', 3, 'picture'), true);
        expect(two.map((i) => i.ref)).toEqual(['s3/2', 's3/4']);
        expect(clickSelect(two, item('s3/2'), true).map((i) => i.ref)).toEqual(['s3/4']);
        expect(clickSelect(two, item('s3/5'), false).map((i) => i.ref)).toEqual(['s3/5']);
    });

    it('a rectangle takes only what is wholly inside it, never the slide; Shift adds to what was there', () => {
        const found = objectsInRect(PAGE, rectBetween({ x: 0.9, y: 0.85 }, { x: 0.45, y: 0.25 }));
        expect(found.map((i) => i.ref)).toEqual(['s3/4', 's3/5']);
        expect(rectSelect([item('s3/2')], found, false).map((i) => i.ref)).toEqual(['s3/4', 's3/5']);
        expect(rectSelect([item('s3/2')], found, true).map((i) => i.ref)).toEqual(['s3/2', 's3/4', 's3/5']);
        expect(objectsInRect(PAGE, [0, 0, 0.3, 0.3])).toEqual([]);
    });

    it('chips say slide and role; more than three collapse into one', () => {
        expect(selectionChips([item('s3/2'), item('s4/bg', 4, 'slide')], t).map((c) => c.label)).toEqual(['Slide 3 · Title', 'Slide 4']);
        const five = [item('s2/2', 2), item('s3/2'), item('s3/4', 3, 'picture'), item('s4/2', 4), item('s4/3', 4, 'body')];
        expect(selectionChips(five, t)).toEqual([{ refs: ['s2/2', 's3/2', 's3/4', 's4/2', 's4/3'], label: '5 items on slides 2–4' }]);
        expect(selectionChips([item('s3/2'), item('s3/4'), item('s3/5'), item('s3/6')], t)[0].label).toBe('4 items on slide 3');
    });

    it('a turn sends the file, the version and the refs only; nothing when nothing is selected', () => {
        expect(selectionPayload({ name: 'Deck.pptx', version: 3, items: [item('s3/2'), item('s4/bg', 4, 'slide')] }))
            .toEqual({ name: 'Deck.pptx', version: 3, items: ['s3/2', 's4/bg'] });
        expect(selectionPayload({ name: 'Deck.pptx', version: 3, items: [] })).toBeNull();
        expect(selectionPayload(null)).toBeNull();
    });

    it('a stored message gives its chips back from refs and roles', () => {
        expect(storedItems({ items: ['s2/2', 's5/bg', 7], roles: { 's2/2': 'title' } })).toEqual([
            { ref: 's2/2', slide: 2, role: 'title' }, { ref: 's5/bg', slide: 5, role: 'slide' },
        ]);
        expect(storedItems(undefined)).toEqual([]);
    });
});
