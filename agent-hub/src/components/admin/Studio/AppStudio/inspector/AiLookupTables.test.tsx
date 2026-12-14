import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TableOptions } from './AiLookupTables';

const tables = Array.from({ length: 10 }, (_, i) => ({
    id: 'table' + i, key: 'key' + i, name: 'Sales ' + i,
    aiLookupEligible: i > 0,
}));

function Harness({ disabled = false, change }: { disabled?: boolean; change: (ids: string[] | undefined) => void }) {
    const [selected, set] = useState<string[] | undefined>(['retired', 'table1', 'table3', 'table5']);
    return <TableOptions tables={tables} disabled={disabled} selected={selected}
        onChange={(ids) => { set(ids); change(ids); }} />;
}

describe('AI table choices', () => {
    it('does not drop old references on load and limits choices to four even across searches', async () => {
        const user = userEvent.setup();
        const change = vi.fn();
        render(<Harness change={change} />);
        const row = (name: string) => screen.getByRole('checkbox', { name });
        expect(screen.queryByText('Sales 0')).toBeNull();
        expect(row('Sales 2')).toBeDisabled();
        await user.type(screen.getByLabelText('Find an app table'), 'key9');
        expect(row('Sales 3')).toBeChecked();
        expect(screen.queryByText('Sales 2')).toBeNull();
        expect(change).not.toHaveBeenCalled();
        await user.click(screen.getByRole('checkbox', { name: /retired/ }));
        expect(row('Sales 9')).toBeEnabled();
        await user.click(row('Sales 9'));
        expect(change).toHaveBeenLastCalledWith(['table1', 'table3', 'table5', 'table9']);
        expect(screen.getByRole('status')).toHaveTextContent('4 of 4 tables selected');
    });

    it('keeps both saved and unavailable ids read-only when disabled', () => {
        render(<Harness change={vi.fn()} disabled />);
        for (const control of screen.getAllByRole('checkbox')) expect(control).toBeDisabled();
    });
});
