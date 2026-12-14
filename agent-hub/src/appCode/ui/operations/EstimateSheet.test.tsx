import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { estimate, estimateFormat, lineTotals, parseNumber } from './estimateModel';
import { EstimateSheet } from './EstimateSheet';

const line = { id: 'a', title: 'Portaal', group: 'Werk', subgroup: 'Montage', quantity: 2, unitCost: 1.005, hoursPerUnit: 0.25, hourlyRate: 60 };
const other = { ...line, id: 'b', title: 'Frame', quantity: 1 };
const lines = [line, other];

describe('EstimateSheet', () => {
    it('sums rounded monetary components at each level, with the currency precision', () => {
        expect(estimateFormat('nl-NL', 'JPY').digits).toBe(0);
        const result = estimate(lines);
        expect(result.totals).toEqual({ material: 302, labour: 4500, hours: 0.75, total: 4802 });
        expect(result.groups.get('Werk')?.groups.get('Montage')?.totals).toEqual(result.totals);
        expect(lineTotals({ quantity: 1, unitCost: 1.005 }).total).toBe(101);
        expect(lineTotals({ quantity: 3, unitCost: 0.335 }, 3).total).toBe(1005);
        expect(lineTotals({ quantity: 1000, unitCost: Number.MAX_SAFE_INTEGER }).total).toBeNull();
    });
    it('propagates unavailable values instead of displaying invented estimates', () => {
        const { totals } = estimate([line, { ...other, hourlyRate: null }]);
        expect(totals).toMatchObject({ material: 302, hours: 0.75, labour: null, total: null });
        render(<EstimateSheet lines={[{ ...line, unitCost: null }]} onChange={vi.fn()} partial />);
        expect(screen.getByText('Subtotal')).toBeVisible();
        expect(screen.getByText(/unavailable/)).toBeVisible();
        expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
    });
    it('accepts local decimal input, rejects blanks, negative and ambiguous numbers', () => {
        expect(parseNumber('0,35', 'nl-NL')).toBe(0.35);
        for (const bad of ['', 'NaN', '-1', '1e8', '1.000,00', '2,5,0']) expect(parseNumber(bad, 'nl-NL')).toBeNull();
    });
    it('collapses groups, previews an edit and sends it only on enter', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<EstimateSheet lines={lines} locale="nl-NL" onChange={onChange} />);
        const group = screen.getByRole('button', { name: /Montage/ });
        await user.click(group);
        expect(screen.queryByText('Frame')).toBeNull();
        await user.click(group);
        await user.click(screen.getByRole('button', { name: /Edit · Frame/ }));
        const quantity = screen.getByRole('textbox', { name: /Quantity/ });
        await user.clear(quantity);
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
        await user.type(quantity, '1,5');
        expect(within(screen.getByRole('row', { name: /Frame/ })).getByText(/24,01/)).toBeVisible();
        expect(screen.getAllByText(/56,02/)).toHaveLength(3);
        expect(screen.getByRole('status')).toHaveTextContent('unsaved changes');
        expect(onChange).not.toHaveBeenCalled();
        await user.keyboard('{Enter}');
        expect(onChange).toHaveBeenCalledWith({ id: 'b', quantity: 1.5, unitCost: 1.005, hoursPerUnit: 0.25, hourlyRate: 60 });
    });
    it('abandons stale edits after a refresh, preserves refused drafts', async () => {
        const user = userEvent.setup();
        const change = vi.fn().mockResolvedValue(false);
        const { rerender } = render(<EstimateSheet lines={lines} onChange={change} />);
        await user.click(screen.getByRole('button', { name: /Edit · Frame/ }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
        rerender(<EstimateSheet lines={[{ ...other, quantity: 6 }]} onChange={change} />);
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
        expect(screen.getByRole('alert')).toHaveTextContent('has changed');
    });
});
