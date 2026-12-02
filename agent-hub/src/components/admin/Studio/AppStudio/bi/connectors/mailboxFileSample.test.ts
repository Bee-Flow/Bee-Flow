// The field a file sample's key proposal lands in (mailboxFileSample.ts proposedKeyField).
import { describe, expect, it } from 'vitest';
import { proposedKeyField } from './mailboxFileSample';

const table = { fields: [{ key: 'order_no', name: 'Order number' }, { key: 'price', name: 'Price' }] };

describe('proposedKeyField', () => {
    it('follows the fit, then the import\'s own column names, then a field named like the column', () => {
        const proposedKey = { field: 'x', column: 'Order number' };
        expect(proposedKeyField({ proposedKey, fit: [{ column: 'Order number', field: 'order_no', fieldName: null, misfits: 0 }] }, table, {})).toBe('order_no');
        expect(proposedKeyField({ proposedKey: { field: 'x', column: 'Nr' } }, table, { order_no: 'Nr' })).toBe('order_no');
        expect(proposedKeyField({ proposedKey }, table, undefined)).toBe('order_no');
    });

    it('has nothing to propose without a proposal, a table or a field for the column', () => {
        expect(proposedKeyField({}, table, {})).toBeNull();
        expect(proposedKeyField({ proposedKey: { field: 'x', column: 'Order number' } }, null, {})).toBeNull();
        expect(proposedKeyField({ proposedKey: { field: 'x', column: 'Colour' } }, table, {})).toBeNull();
    });
});
