import { describe, expect, it } from 'vitest';
import { mergeScreen, nodeName, screenChanges } from './screenMerge';

const text = (id: string, label: string) => ({ id, type: 'Text', props: { label } });
const screenOf = (...children: object[]) => ({ id: 'home', name: 'Home', sections: [{ id: 's1', children }] });
const twoSections = (a: object[], b: object[]) => ({ id: 'home', name: 'Home', sections: [{ id: 's1', children: a }, { id: 's2', children: b }] });

describe('mergeScreen', () => {
    it('merges two changes to one screen that touch different components, without asking', () => {
        const base = screenOf(text('n1', 'Hello'), text('n2', 'Total'));
        const theirs = screenOf(text('n1', 'Hi there'), text('n2', 'Total'));
        const mine = screenOf(text('n1', 'Hello'), text('n2', 'Sum'), text('n3', 'New'));
        expect(mergeScreen(theirs, base, mine)).toEqual(screenOf(text('n1', 'Hi there'), text('n2', 'Sum'), text('n3', 'New')));
    });

    it('keeps both additions to one section: one person adds a heading, the other a button', () => {
        const base = screenOf(text('n1', 'Hello'));
        const theirs = screenOf(text('h1', 'Heading'), text('n1', 'Hello'));
        const mine = screenOf(text('n1', 'Hello'), { id: 'b1', type: 'Button', props: { label: 'Send' } });
        expect(mergeScreen(theirs, base, mine)).toEqual(screenOf(text('h1', 'Heading'), text('n1', 'Hello'), { id: 'b1', type: 'Button', props: { label: 'Send' } }));
    });

    it('keeps additions to a section that was empty', () => {
        const base = { id: 'home', name: 'Home', sections: [{ id: 's1', children: [] }] };
        const merged = mergeScreen(screenOf(text('n1', 'A')), base, screenOf(text('n2', 'B'))) as { sections: Array<{ children: Array<{ id: string }> }> };
        expect(merged.sections[0].children.map((c) => c.id).sort()).toEqual(['n1', 'n2']);
    });

    it('gives up when both changed the same component', () => {
        const base = screenOf(text('n1', 'Hello'));
        expect(mergeScreen(screenOf(text('n1', 'A')), base, screenOf(text('n1', 'B')))).toBeUndefined();
    });

    it('gives up when both moved one component to two places, instead of showing it twice', () => {
        const base = twoSections([text('x', 'X'), text('y', 'Y')], []);
        const theirs = { ...twoSections([text('y', 'Y')], [text('x', 'X')]) };
        const mine = { id: 'home', name: 'Home', sections: [{ id: 's1', children: [text('y', 'Y')] }, { id: 's2', children: [] }, { id: 's3', children: [text('x', 'X')] }] };
        expect(mergeScreen(theirs, base, mine)).toBeUndefined();
    });

    it('takes a move on one side together with an edit of the moved component on the other', () => {
        const base = twoSections([text('x', 'X'), text('y', 'Y')], []);
        const theirs = twoSections([text('y', 'Y')], [text('x', 'X')]);
        const mine = twoSections([text('x', 'Changed'), text('y', 'Y')], []);
        expect(mergeScreen(theirs, base, mine)).toEqual(twoSections([text('y', 'Y')], [text('x', 'Changed')]));
    });

    it('gives up on a removal against a change of the same component', () => {
        const base = screenOf(text('n1', 'Hello'), text('n2', 'Total'));
        expect(mergeScreen(screenOf(text('n1', 'Hello')), base, screenOf(text('n1', 'Hello'), text('n2', 'Sum')))).toBeUndefined();
    });

    it('takes a removal on one side when the other side did not touch that component', () => {
        const base = screenOf(text('n1', 'Hello'), text('n2', 'Total'));
        const theirs = screenOf(text('n1', 'Hi'), text('n2', 'Total'));
        const mine = screenOf(text('n1', 'Hello'));
        expect(mergeScreen(theirs, base, mine)).toEqual(screenOf(text('n1', 'Hi')));
    });
});

describe('screenChanges', () => {
    it('says what one side added, removed and changed, by the names a person reads', () => {
        const base = screenOf(text('n1', 'Hello'), text('n2', 'Total'));
        const side = screenOf(text('n1', 'Welcome'), { id: 'n3', type: 'Button', props: { label: 'Send' } });
        expect(screenChanges(base, side)).toEqual({ added: ['Send'], removed: ['Total'], changed: ['Welcome'] });
    });

    it('names a component without a label by its kind, never by its id', () => {
        expect(nodeName({ id: 'cmp_83kd', type: 'DataTable' }, 'cmp_83kd')).toBe('Data table');
    });
});
