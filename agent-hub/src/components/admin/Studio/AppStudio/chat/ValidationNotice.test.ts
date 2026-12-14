import { describe, expect, it } from 'vitest';
import { groupIssues } from './ValidationNotice';

describe('groupIssues', () => {
    it('collapses records with the same hint and detail into one line with a count; the first record is the one to fix', () => {
        const same = (nodeId: string) => ({ code: 'node.unknown_table', nodeId, message: `input_relation references table "tbl_suppliers_01" which does not exist in the app's data model.`, hint: 'The app has no data tables yet — create the table first.' });
        const groups = groupIssues([same('cmp_1'), same('cmp_2'), { message: 'Button missing label' }, same('cmp_3'), same('cmp_4')]);
        expect(groups.map((g) => [g.text, g.count])).toEqual([
            ['The app has no data tables yet — create the table first.', 4],
            ['Button missing label', 1],
        ]);
        expect(groups[0].rec).toMatchObject({ nodeId: 'cmp_1' });
        expect(groups[0].detail).toMatch(/input_relation references table/);
        expect(groupIssues(null)).toEqual([]);
    });
});
