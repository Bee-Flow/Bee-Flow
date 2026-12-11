// "Start from a row of the app": the picked row goes to the test with its table's fields, the
// picker says the values are stored in the test, and a few words narrow a long list.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { RowPicker, rowsMatching } from './RowPicker';
import type { RowsApi } from './RowPicker';

const api: RowsApi = {
    tables: async () => [{ id: 'tbl_1', name: 'Orders', fields: [{ key: 'title' }, { key: 'amount' }] }],
    rows: async () => [{ id: 'rec_1', title: 'Big deal', amount: 10, created_at: '2026-12-01' }],
};

it('hands the row over with the keys of its table, and says the values are stored in the test', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<RowPicker appId="a1" onPick={onPick} api={api} />, { wrapper: queryWrapper() });
    await user.click(screen.getByText('Start from a row of the app'));
    await user.selectOptions(await screen.findByLabelText('Table'), await screen.findByRole('option', { name: 'Orders' }));
    await user.selectOptions(screen.getByLabelText('Row'), await screen.findByRole('option', { name: 'Big deal · 10' }));
    const use = screen.getByRole('button', { name: 'Use this row' });
    expect(use).toHaveAccessibleDescription(/stored in the test.*an export, a template or a Solution leaves them out/);
    await user.click(use);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'rec_1' }), ['title', 'amount']);
});

it('a few words narrow the rows, in any case', () => {
    const rows = [{ id: 'a', title: 'Big deal' }, { id: 'b', title: 'Small order' }];
    expect(rowsMatching(rows, 'big').map((r) => r.index)).toEqual([0]);
    expect(rowsMatching(rows, '  ').map((r) => r.index)).toEqual([0, 1]);
});
