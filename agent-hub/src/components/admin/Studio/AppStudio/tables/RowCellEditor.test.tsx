import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import RowCellEditor from './RowCellEditor';
import type { ComponentProps } from 'react';
import { stub } from '@/test/mocks';
import { dictionaryTranslation } from '@/test/i18n';
import { TranslationContext } from '@/hooks/useTranslation';

/**
 * The cell editor is where a column's declared type has to survive contact with
 * typing. These tests pin the three behaviours that make it safe to edit a live
 * row: a date offers a date picker, ticking a second choice does not end the
 * edit after the first, and Escape leaves the value alone.
 */

function renderCell(field: ComponentProps<typeof RowCellEditor>['field'], value: unknown, props = {}) {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const utils = render(
        <RowCellEditor field={field} value={stub<ComponentProps<typeof RowCellEditor>['value']>(value)} onCommit={onCommit} onCancel={onCancel} {...props} />,
    );
    return { onCommit, onCancel, ...utils };
}

describe('RowCellEditor', () => {
    it('offers a date picker for a date column, seeded with the stored day', () => {
        renderCell({ key: 'due', name: 'Due date', type: 'date' }, '2026-03-14T00:00:00');
        const input = screen.getByLabelText('Due date');
        expect((input as HTMLInputElement).type).toBe('date');
        expect((input as HTMLInputElement).value).toBe('2026-03-14');
    });

    it('commits a typed number as a number on blur, and not at all on Escape', async () => {
        const user = userEvent.setup();
        const { onCommit, onCancel } = renderCell({ key: 'amount', name: 'Amount', type: 'number' }, 12);
        const input = screen.getByLabelText('Amount');

        await user.clear(input);
        await user.type(input, '18.5');
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(onCancel).toHaveBeenCalled();
        expect(onCommit).not.toHaveBeenCalled();

        fireEvent.blur(input);
        expect(onCommit).toHaveBeenCalledWith(18.5);
    });

    it('lets a multi-select collect several choices before it hands them over', async () => {
        const user = userEvent.setup();
        const field = { key: 'tags', name: 'Tags', type: 'multiselect', options: ['Open', 'Urgent', 'Late'] };
        const { onCommit } = renderCell(field, '["Open"]');

        await user.click(screen.getByRole('checkbox', { name: 'Urgent' }));
        expect(onCommit).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Done' }));
        expect(onCommit).toHaveBeenCalledWith(['Open', 'Urgent']);
    });

    it('keeps a choice the column no longer offers instead of blanking it', () => {
        const field = { key: 'status', name: 'Status', type: 'select', options: ['Open'] };
        renderCell(field, 'Retired');
        expect([...(screen.getByLabelText('Status') as HTMLSelectElement).options].map((o) => o.value)).toEqual(['', 'Open', 'Retired']);
        expect((screen.getByLabelText('Status') as HTMLInputElement).value).toBe('Retired');
    });

    it('in a Dutch session reads 12,5 and 12.5 as twelve and a half, and refuses another language\'s signs with a sentence', async () => {
        const user = userEvent.setup();
        const onCommit = vi.fn();
        const onProblem = vi.fn();
        render(
            <TranslationContext.Provider value={dictionaryTranslation({}, 'nl')}>
                <RowCellEditor field={{ key: 'jaaromzet', name: 'Jaaromzet', type: 'number' }} value={1250.5} onCommit={onCommit} onProblem={onProblem} />
            </TranslationContext.Provider>,
        );
        const input = screen.getByLabelText('Jaaromzet') as HTMLInputElement;
        expect(input.value).toBe('1250,5');
        await user.clear(input);
        await user.type(input, '12,5');
        fireEvent.blur(input);
        expect(onCommit).toHaveBeenLastCalledWith(12.5);

        await user.clear(input);
        await user.type(input, '12.5');
        fireEvent.blur(input);
        expect(onCommit).toHaveBeenLastCalledWith(12.5);
        await user.clear(input);
        await user.type(input, '1,250.5');
        fireEvent.blur(input);
        expect(onCommit).toHaveBeenCalledTimes(2);
        expect(screen.getByRole('alert').textContent).toContain('“1,250.5” is written with the signs of another language');
        expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining('1.234,5'));
        // A field that may go below zero gets the keyboard with a minus key; a screen reader hears a number box.
        expect([input.getAttribute('role'), input.getAttribute('inputmode')]).toEqual(['spinbutton', 'text']);
    });

    it('refuses decimals in a whole-number field, naming the field', async () => {
        const user = userEvent.setup();
        const { onCommit } = renderCell({ key: 'amount', name: 'Amount', type: 'number', subtype: 'integer' }, 12);
        const input = screen.getByLabelText('Amount');
        await user.clear(input);
        await user.type(input, '9999.5');
        fireEvent.blur(input);
        expect(onCommit).not.toHaveBeenCalled();
        expect(screen.getByRole('alert').textContent).toBe('“Amount” takes whole numbers only, without decimals.');
    });

    it('in the new-row line holds the problem back until the cell is left', async () => {
        const user = userEvent.setup();
        const onProblem = vi.fn();
        renderCell({ key: 'qty', name: 'Quantity', type: 'number', validation: { min: 0 } }, null, { live: true, onProblem });
        const input = screen.getByLabelText('Quantity');
        expect(input.getAttribute('inputmode')).toBe('decimal');
        await user.type(input, '3x');
        expect(onProblem).toHaveBeenLastCalledWith('“3x” is not a number');
        expect(screen.queryByRole('alert')).toBeNull();
        fireEvent.blur(input);
        expect(screen.getByRole('alert').textContent).toBe('“3x” is not a number');
    });
});
