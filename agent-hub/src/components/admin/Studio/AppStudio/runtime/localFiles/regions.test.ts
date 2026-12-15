import { expect, it } from 'vitest';
import { rectangle, readPlan, readTemplates, suggest, templateRegions } from './regions';

const rect = { x: .1, y: .2, width: .2, height: .1 };
const words = ['Form', 'Ref.', '123-45', 'person@example.test', '42.50'].map((text, i) => ({ ...rect, y: i / 6, text }));

it('clips drags, rejects invalid coordinates and does not widen empty regions', () => {
    expect(rectangle(2, 1, -.4, 0)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(rectangle(.1, .2, .1, .7)).toBeNull();
    for (const bad of [{ x: NaN }, { x: -.2 }, { width: .95 }, { height: Infinity }, { page: 0 }, { page: .1 }, { anchor: '' }]) {
        expect(() => readTemplates([{ ...rect, ...bad }])).toThrow();
    }
    expect(() => readTemplates([rect, null])).toThrow();
    expect(() => readPlan({ terms: [1] })).toThrow();
});
it('matches normalized literals across words while retaining technical numbers and punctuation', () => {
    const plan = readPlan({ process: 'review', terms: ['REF. 123-45', '.*'] });
    const suggestions = suggest(words, 1, plan);
    expect(suggestions.map(r => r.kind)).toEqual(['term', 'term', 'contact']);
    expect(suggestions.map(r => r.y)).toEqual([1, 2, 3].map(i => i / 6 - .0015));
    expect(JSON.stringify(suggestions)).not.toContain('example');
    expect(suggest(words, 1, { ...plan, process: 'ocr' })).toEqual([]);
});
it('honors anchor and page constraints, independent of document layout and filename', () => {
    const templates = readTemplates([{ ...rect, page: 2, anchor: 'FORM ref.' }]);
    expect(templateRegions(templates, 2, words)).toMatchObject([{ kind: 'template', x: rect.x }]);
    expect(templateRegions(templates, 1, words)).toHaveLength(0);
    expect(templateRegions(templates, 2, words.slice(1))).toHaveLength(0);
});

it('groups contact tokens on a line without carrying into a new row or column', () => {
    const plan = readPlan({ process: 'review' });
    const tokens = (values: string[], y: number) => values.map((text, i) => ({ text, x: .1 + i * .08, y, width: .07, height: .02 }));
    const group = [
        ...tokens(['Tel:', '+1', '(202)', '555', '0147'], .10),
        { text: '20260909', x: .82, y: .10, width: .08, height: .02 },
        ...tokens(['10405', 'mail', '@', 'example', '.', 'test'], .20),
        ...tokens(['www', '.', 'example.test'], .30),
        ...tokens(['12345678', '2.30', '+0.001', '300000000'], .40),
    ];
    const result = suggest(group, 1, plan);
    expect(result).toHaveLength(13);
    expect(result.every(r => r.kind === 'contact' && r.x < .8 && r.y < .35)).toBe(true);
    expect(suggest(group, 1, { ...plan, contacts: false })).toEqual([]);
});
