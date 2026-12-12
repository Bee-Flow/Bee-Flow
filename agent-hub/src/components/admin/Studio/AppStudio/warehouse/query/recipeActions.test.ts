import { describe, expect, it } from 'vitest';
import { TABLE, LIST } from '../models/modelTables.testkit';
import { actionsFor, columnAction } from './recipeActions';
import { stepOf } from './stepModel';

describe('column commands', () => {
    const { columns } = TABLE();
    const inputs = LIST().rawTables;

    it('selects a matching key and preserves the other columns when dropping one', () => {
        expect(columnAction('join', 'amount', columns, inputs)).toMatchObject({ on: [['amount', 'amount']] });
        expect(columnAction('drop', 'amount', columns, inputs)).toEqual({ kind: 'keep', columns: ['email'] });
    });

    it('makes distinct formula names and avoids replacing existing data', () => {
        const list = [...columns, { ...columns[0], key: 'email_part1' }];
        const draft = columnAction('split', 'email', list, inputs);
        expect(stepOf(draft, list)).toEqual({ derive: {
            email_part1_2: "split_part(email, ' ', 1)",
            email_part2: "split_part(email, ' ', 2)",
        } });
    });

    it('offers text, calendar and numerical shortcuts only for appropriate types', () => {
        expect(actionsFor('text')).toContain('trim');
        expect(actionsFor('number')).not.toContain('trim');
        expect(actionsFor('number')).toContain('round');
        expect(actionsFor('datetime')).toContain('year');
        expect(actionsFor('date')).toContain('month');
    });
});
