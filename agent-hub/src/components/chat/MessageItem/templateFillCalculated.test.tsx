import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import TemplateFillFields from './TemplateFillFields';
import { calculatedValue, localProgress } from './templateFillModel';
import type { TemplateFillField } from './templateFillTypes';

const lines: TemplateFillField = {
    key: 'lines', label: 'Line items', type: 'list', required: true,
    fields: [
        { key: 'description', label: 'Description', type: 'text', required: true },
        { key: 'amount', label: 'Amount', type: 'number', required: true },
    ],
};
const total: TemplateFillField = {
    key: 'total', label: 'Total', type: 'number', required: false, help: 'Added up from the line items.',
    calculate: { op: 'sum', list: 'lines', field: 'amount' },
};
const values = { lines: [{ description: 'Work', amount: 10 }, { description: 'Travel', amount: '2,5' }, { description: '', amount: '' }] };

describe('a calculated field in the fill-in form', () => {
    it('is the sum of its column, never an input', () => {
        render(<TemplateFillFields fields={[lines, total]} values={values} issues={{}} onChange={vi.fn()} />);
        const row = screen.getByTestId('template-fill-calculated-total');
        expect(within(row).getByText('12.5')).toBeInTheDocument();
        expect(within(row).getByText('Added up from the line items.')).toBeInTheDocument();
        expect(within(row).queryByRole('textbox')).not.toBeInTheDocument();
        expect(screen.queryByTestId('template-fill-field-total')).not.toBeInTheDocument();
    });

    it('is left out of the count of fields to fill in', () => {
        expect(calculatedValue(total, values)).toBe(12.5);
        expect(calculatedValue(total, { lines: [] })).toBeNull();
        const progress = localProgress([lines, total], values);
        expect(progress.total).toBe(1);
        expect(progress.filled).toBe(1);
    });
});
