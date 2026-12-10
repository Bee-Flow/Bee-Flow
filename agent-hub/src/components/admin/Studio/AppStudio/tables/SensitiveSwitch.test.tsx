import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import SensitiveSwitch from './SensitiveSwitch';
import { SENSITIVE_FILTER_OPS, filterOpsFor, statusOfField } from './sensitiveColumns';
import { opsForColumn } from '../../Datatables/datatableDisplay';
import { HeadCell } from '../../Datatables/rowBrowser/RowCells';

/** The "sensitive" switch of a column: offered for sealable types, reports its conversion, and closes sort and range filters. */

const t = (_key: string | undefined, fallback?: unknown) => String(fallback ?? '');

describe('SensitiveSwitch', () => {
    it('writes the switch and explains what it costs', async () => {
        const onChange = vi.fn();
        render(<SensitiveSwitch type="text" sensitive={false} onChange={onChange} />);
        await userEvent.setup().click(screen.getByRole('switch'));
        expect(onChange).toHaveBeenCalledWith(true);
        expect(screen.getByText(/Exact filters still work/)).toBeTruthy();
        expect(screen.getByText(/only if automations are allowed/)).toBeTruthy();
    });

    it('is not offered for a type the server cannot seal, unless the column is already sensitive', () => {
        const { container, rerender } = render(<SensitiveSwitch type="number" sensitive={false} onChange={() => {}} />);
        expect(container.querySelector('[data-sensitive-switch]')).toBeNull();
        rerender(<SensitiveSwitch type="number" sensitive onChange={() => {}} />);
        expect(container.querySelector('[data-sensitive-switch]')).not.toBeNull();
    });

    it('shows the conversion progress the server returns, in the direction it runs', () => {
        const { rerender } = render(<SensitiveSwitch type="text" sensitive onChange={() => {}} status={{ fieldId: 'f1', remaining: 12, sensitive: true }} />);
        expect(screen.getByRole('status').textContent).toContain('Encrypting: 12 values left');
        rerender(<SensitiveSwitch type="text" sensitive={false} onChange={() => {}} status={{ fieldId: 'f1', remaining: 3, sensitive: false }} />);
        expect(screen.getByRole('status').textContent).toContain('Decrypting: 3 values left');
        rerender(<SensitiveSwitch type="text" sensitive onChange={() => {}} status={{ fieldId: 'f1', remaining: 0, sensitive: true }} />);
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('finds the status of a field by id', () => {
        const list = [{ fieldId: 'a', remaining: 1 }, { fieldId: 'b', remaining: 0 }];
        expect(statusOfField(list, 'b')?.remaining).toBe(0);
        expect(statusOfField(list, 'x')).toBeNull();
        expect(statusOfField(undefined, 'a')).toBeNull();
    });
});

describe('a sensitive column in the row browser', () => {
    it('offers only the exact filter operators', () => {
        const ops = filterOpsFor({ sensitive: true }, opsForColumn({ type: 'text' }));
        expect(ops.length).toBeGreaterThan(0);
        expect(ops.every((o) => SENSITIVE_FILTER_OPS.includes(o))).toBe(true);
        expect(filterOpsFor({}, opsForColumn({ type: 'text' }))).toContain('contains');
    });

    it('cannot be sorted, and the heading says why', () => {
        const onSort = vi.fn();
        render(<table><thead><tr><HeadCell t={t} label="Note" kind="text" field="note" sort={{ field: null, dir: 'desc' }} onSort={onSort} sensitive /></tr></thead></table>);
        const button = screen.getByRole('button');
        expect((button as HTMLButtonElement).disabled).toBe(true);
        expect(button.closest('th')?.getAttribute('title')).toMatch(/cannot be sorted/);
    });
});
