import { describe, expect, it } from 'vitest';
import { newWindowDraft, windowDraftOf, windowDraftReady, windowStepOf } from '../query/windowStepModel';
import { draftOf, stepOf } from '../query/stepModel';
import { bridgeChoice, historyAfter, historyChoice, pictureOf } from './timeModel';
import { timeStepText } from './timeStepText';
import { LIST, TABLE, THINGS } from './modelTables.testkit';

/**
 * What the screens of time decide: which column can keep history and what a switch saves, a picture
 * in time, a table in between; the step over rows as a draft and as a sentence.
 */

const t = (_key: string, fallback: string, values: Record<string, string | number> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(values[k] ?? ''));


describe('historyChoice', () => {
    it('lets a column of a table of things keep history, never its key, and offers its dates as a change date', () => {
        expect(historyChoice(THINGS(), 'region')).toEqual({ can: true, on: false, changedOn: null, dates: ['since'] });
        expect(historyChoice(THINGS(), 'code')).toEqual({ can: false, why: 'key' });
        expect(historyChoice(TABLE(), 'email')).toEqual({ can: false, why: 'not_things' });
        expect(historyChoice(THINGS({ history: { columns: ['region'], changedOn: 'since' } }), 'region')).toMatchObject({ on: true, changedOn: 'since' });
    });

    it('a switch keeps the other tracked columns, and drops the change date with the last one', () => {
        const table = THINGS({ history: { columns: ['since'], changedOn: null } });
        expect(historyAfter(table, 'region', true, 'since')).toEqual({ columns: ['since', 'region'], changedOn: 'since' });
        expect(historyAfter(THINGS({ history: { columns: ['region'], changedOn: 'since' } }), 'region', false, 'since')).toEqual({ columns: [], changedOn: null });
    });
});

describe('pictures and tables in between', () => {
    it('knows a picture in time by its last step', () => {
        expect(pictureOf(TABLE({ steps: [{ kind: 'from', body: 'x' }, { kind: 'picture', body: { every: 'week' } }] }))).toBe('week');
        expect(pictureOf(TABLE())).toBeNull();
    });

    it('a table with exactly two links to two other tables can be a table in between', () => {
        const pairs = TABLE({ id: 'tbl_pair', fields: [{ key: 'customer', name: 'Customer', type: 'relation', link: { table: 'tbl_c', on: 'code' } }, { key: 'segment', name: 'Segment', type: 'relation', link: { table: 'tbl_s', on: 'code' } }], bridge: true });
        const view = LIST({ tables: [pairs, TABLE({ id: 'tbl_c', name: 'Customers' }), TABLE({ id: 'tbl_s', name: 'Segments' })] });
        expect(bridgeChoice(view, pairs)).toEqual({ can: true, on: true, names: ['Customers', 'Segments'] });
        expect(bridgeChoice(view, TABLE())).toEqual({ can: false });
    });
});

describe('a step over rows', () => {
    const columns = TABLE().columns.concat([{ key: 'day', type: 'date', reads: [], how: 'pass' }]);

    it('round-trips through the form: a draft, the step, the draft again', () => {
        const draft = { ...newWindowDraft(columns), name: 'So far', partition: ['email'] };
        expect(draft).toMatchObject({ fn: 'running_total', column: 'amount', order: 'day' });
        expect(windowDraftReady(draft, columns)).toBe(true);
        const step = stepOf(draft, columns);
        expect(step).toEqual({ window: { fn: 'running_total', name: 'so_far', column: 'amount', partition: ['email'], order: [{ column: 'day' }] } });
        expect(draftOf(step)).toEqual({ ...draft, name: 'so_far' });
    });

    it('a rank has no column, a share no order; a taken name or a richer step is not for the form', () => {
        expect(windowStepOf({ kind: 'window', fn: 'rank', name: 'place', column: 'amount', partition: [], order: 'amount', desc: true })).toEqual({ window: { fn: 'rank', name: 'place', order: [{ column: 'amount', desc: true }] } });
        expect(windowStepOf({ kind: 'window', fn: 'share', name: 'part', column: 'amount', partition: [], order: 'day', desc: false })).toEqual({ window: { fn: 'share', name: 'part', column: 'amount' } });
        expect(windowDraftReady({ kind: 'window', fn: 'share', name: 'amount', column: 'amount', partition: [], order: '', desc: false }, columns)).toBe(false);
        expect(windowDraftOf({ fn: 'rank', name: 'x', order: [{ column: 'a' }, { column: 'b' }] })).toBeNull();
    });

    it('reads as a sentence, and a picture says its period', () => {
        expect(timeStepText('window', { fn: 'running_total', name: 'so_far', column: 'amount', partition: ['email'], order: [{ column: 'day' }] }, t))
            .toBe('New column so_far: the running total of amount by day, per email');
        expect(timeStepText('window', { fn: 'rank', name: 'place', order: [{ column: 'amount', desc: true }] }, t)).toBe('New column place: the rank by amount, highest first');
        expect(timeStepText('picture', { every: 'month' }, t)).toBe('A picture every month');
    });
});
