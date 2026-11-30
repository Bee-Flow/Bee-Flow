import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useGrouping } from './templateFillGrouping';
import { isEmptyValue as isEmpty, localProgress } from './templateFillModel';
import type { TemplateFillField } from './templateFillTypes';

const lineItems: TemplateFillField = {
    key: 'lines', label: 'Line items', type: 'list', required: true,
    fields: [
        { key: 'description', label: 'Description', type: 'text', required: true },
        { key: 'amount', label: 'Amount', type: 'number', required: true },
    ],
};
const customer: TemplateFillField = { key: 'customer', label: 'Customer', type: 'text', required: true };

describe('template fill grouping', () => {
    it('keeps a required list with only a blank row under "Still needed"', () => {
        const values = { customer: 'Acme', lines: [{ description: '', amount: '' }] };
        const { result } = renderHook(() => useGrouping([customer, lineItems], values, {}));
        const byId = Object.fromEntries(result.current.groups.map((g) => [g.id, g.fields.map((f) => f.key)]));
        expect(byId.missing).toEqual(['lines']);
        expect(byId.filled).toEqual(['customer']);
    });

    it('agrees with the progress count about blank rows and blank text', () => {
        expect(isEmpty([{ description: '', amount: '' }])).toBe(true);
        expect(isEmpty('   ')).toBe(true);
        expect(isEmpty([{ description: 'Work', amount: '' }])).toBe(false);
        expect(isEmpty(0)).toBe(false);
        expect(isEmpty(false)).toBe(false);
        const progress = localProgress([customer, lineItems], { customer: 'Acme', lines: [{ description: '', amount: '' }] });
        expect(progress.missingRequired.map((m) => m.key)).toEqual(['lines']);
        expect(progress.filled).toBe(1);
    });
});
