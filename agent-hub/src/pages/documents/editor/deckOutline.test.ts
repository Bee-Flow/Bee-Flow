import { describe, expect, it } from 'vitest';
import { addSlide, coverTitle, moveSlide, parseOutline, removeSlide, serializeOutline, setCoverTitle, setPoints, setSlideTitle, slideCaret } from './deckOutline';
import { slideAt } from './useDeckDraft';

const DECK = [
    '# Plan 2027', '', 'For the board', '',
    '## Where we are', '- Growth', '  - in the north', '', 'Notes: keep it short', '',
    '## Numbers', '```chart', 'type: bar', '## not a slide', 'Revenue: 1, 2', '```', '',
    '## Next', '<!-- layout: timeline -->', '- January', '- March', '',
].join('\n');

const titles = (text: string) => parseOutline(text).blocks.map((b) => b.title);

describe('deckOutline', () => {
    it('reads the slides, and writes back exactly what it read', () => {
        const o = parseOutline(DECK);
        expect(coverTitle(o)).toBe('Plan 2027');
        expect(o.blocks.map((b) => [b.title, b.rich])).toEqual([['Where we are', false], ['Numbers', true], ['Next', false]]);
        expect(o.blocks[0].points).toEqual([{ text: 'Growth', level: 0 }, { text: 'in the north', level: 1 }]);
        expect(serializeOutline(o)).toBe(DECK);
        for (const text of ['', '\n', 'just text', '---\n\n## A', '# T\n\n---\n- a\n\n---\n\n## B', '## A\n- one\n# Second\n* two', '##\n- a', '~~~\n## x']) {
            expect(serializeOutline(parseOutline(text))).toBe(text);
        }
    });

    it('a rule starts a slide only when something follows it', () => {
        expect(titles('# T\n\n---\n- a point')).toEqual(['']);
        expect(titles('## A\n- one\n\n---\n\n## B\n- two')).toEqual(['A', 'B']);
        expect(parseOutline('## A\n- one\n\n---\n\n## B').blocks[0].points).toEqual([{ text: 'one', level: 0 }]);
    });

    it('changes one heading or one slide\'s points and leaves every other line alone', () => {
        const renamed = serializeOutline(setSlideTitle(parseOutline(DECK), 1, 'Figures'));
        expect(renamed).toBe(DECK.replace('## Numbers', '## Figures'));
        const pointed = serializeOutline(setPoints(parseOutline(DECK), 0, [{ text: 'Growth', level: 0 }, { text: 'Costs', level: 0 }]));
        expect(pointed).toBe(DECK.replace('  - in the north', '- Costs'));
        // The timeline's layout stays above its points.
        expect(serializeOutline(setPoints(parseOutline(DECK), 2, [{ text: 'May', level: 0 }]))).toContain('<!-- layout: timeline -->\n- May\n');
    });

    it('never rewrites the content of a slide with more than points', () => {
        const o = parseOutline(DECK);
        expect(setPoints(o, 1, [{ text: 'x', level: 0 }])).toBe(o);
        for (const body of ['1. one', 'running text', '| a | b |', '![x](y)', 'Notes: a\n- in the notes', '<!-- notes: a\n- b\n-->']) {
            expect(parseOutline(`## A\n${body}`).blocks[0].rich).toBe(true);
        }
    });

    it('adds, moves and removes slides, also in an empty outline', () => {
        const first = addSlide(setCoverTitle(parseOutline(''), 'New'), -1);
        expect(serializeOutline(first)).toBe('# New\n\n## \n- \n');
        expect(first.blocks[0]).toMatchObject({ title: '', points: [{ text: '', level: 0 }], rich: false });
        const more = addSlide(parseOutline(DECK), 0);
        expect(more.blocks.map((b) => b.title)).toEqual(['Where we are', '', 'Numbers', 'Next']);
        expect(titles(serializeOutline(moveSlide(parseOutline(DECK), 2, -1)))).toEqual(['Where we are', 'Next', 'Numbers']);
        expect(moveSlide(more, 0, -1)).toBe(more);
        expect(titles(serializeOutline(removeSlide(parseOutline(DECK), 1)))).toEqual(['Where we are', 'Next']);
        // Two slides never run together when the last one has no line end.
        expect(serializeOutline(moveSlide(parseOutline('## A\n- a\n\n## B\n- b'), 1, -1))).toBe('## B\n- b\n\n## A\n- a\n');
    });

    it('an emptied title stays a title line, and the caret names the slide', () => {
        expect(serializeOutline(setCoverTitle(parseOutline('# T\n\n## A'), ''))).toBe('# \n\n## A');
        expect(titles(serializeOutline(setSlideTitle(parseOutline('## A\n- a'), 0, '')))).toEqual(['']);
        const o = parseOutline(DECK);
        expect(slideAt(DECK, slideCaret(o, 2))).toBe(slideAt(DECK, DECK.indexOf('## Next') + 4));
    });
});
