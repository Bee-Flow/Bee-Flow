// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { clearDeckSelection, deckSelectionLabel, deckSelectionOf, outlinePlace, publishDeckSelection } from './deckSelection';

const t = (_key: string, fallback: string, params: Record<string, unknown> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(params[k]));
const OUTLINE = '# Deck\n\n## One\n- a\n\n## Two\n- bee line';

afterEach(() => clearDeckSelection());

describe('deckSelection', () => {
    it('a place in the outline text is on its slide and line; before the first slide it is slide 0', () => {
        expect(outlinePlace(OUTLINE, OUTLINE.indexOf('bee'))).toEqual({ slide: 2, line: '- bee line' });
        expect(outlinePlace(OUTLINE, OUTLINE.indexOf('One'))).toEqual({ slide: 1, line: '## One' });
        expect(outlinePlace(OUTLINE, 2)).toEqual({ slide: 0, line: '# Deck' });
    });

    it('is held for one document; clearing another document leaves it', () => {
        publishDeckSelection('p1', { slide: 2, field: 'point', point: 1, text: 'bee' });
        expect(deckSelectionOf('p2')).toBeNull();
        clearDeckSelection('p2');
        expect(deckSelectionOf('p1')).toMatchObject({ text: 'bee' });
        clearDeckSelection('p1');
        expect(deckSelectionOf('p1')).toBeNull();
    });

    it('labels a slide\'s text by its slide, the cover title by its words', () => {
        expect(deckSelectionLabel({ slide: 3, field: 'title', text: 'Payment within thirty days' }, t)).toBe('Slide 3 · “Payment within thirty…”');
        expect(deckSelectionLabel({ slide: 0, field: 'cover', text: 'Deck' }, t)).toBe('“Deck”');
    });
});
