import { describe, expect, it } from 'vitest';

import { MAX_FIELDS_PER_TABLE } from '@/components/admin/Studio/Datatables/datatableDisplay';
import { previewFieldsOf } from './previewFields';

describe('previewFieldsOf', () => {
    it('sends the plain fields with a key, and leaves out a blank key, a relation and a computed field', () => {
        const fields = previewFieldsOf({
            id: 'tbl_a', key: 'a', name: 'A',
            fields: [
                { key: 'description', type: 'text', name: 'Description' },
                { key: '  ', type: 'text', name: 'Unnamed' },
                { key: '', type: 'number' },
                { key: 'customer', type: 'relation' },
                { key: 'full', type: 'computed', computed: { expr: 'a' } },
                { key: 'speeds', type: 'number' },
            ],
        });
        expect(fields).toEqual([
            { key: 'description', type: 'text', name: 'Description' },
            { key: 'speeds', type: 'number', name: 'speeds' },
        ]);
    });

    it('never sends more fields than a table can hold', () => {
        const wide = Array.from({ length: MAX_FIELDS_PER_TABLE + 5 }, (_, i) => ({ key: `c${i}`, type: 'text' }));
        expect(previewFieldsOf({ id: 'tbl_w', key: 'w', name: 'W', fields: wide })).toHaveLength(MAX_FIELDS_PER_TABLE);
    });

    it('is empty without a table', () => {
        expect(previewFieldsOf(undefined)).toEqual([]);
    });
});
