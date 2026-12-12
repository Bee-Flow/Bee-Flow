import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ViewAsAnswer, ViewAsTable } from '@/api/studioWarehousePrivacy';
import RoleReadPreview from './RoleReadPreview';

const contact: ViewAsTable = {
    tableId: 'company', name: 'Companies', kind: 'model', readable: true,
    rows: 4, total: 17, hidden: ['Address'], personal: false, note: null,
};
const result: ViewAsAnswer = {
    role: 'sales', member: false,
    tables: [contact, { ...contact, tableId: 'self', name: 'Self', personal: true }, { ...contact, tableId: 'raw', name: 'Import', kind: 'raw', readable: false, hidden: ['Blocked field'] }],
};
const props = { role: 'sales', name: 'Regional sales', onAccess: vi.fn() };

describe('Role data check', () => {
    it('never counts on render and shows saved restrictions without disclosing inaccessible columns', async () => {
        const viewAs = vi.fn(async () => result);
        const user = userEvent.setup();
        render(<RoleReadPreview {...props} app={{ id: 'report' }} api={{ viewAs }} />);
        expect(viewAs).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Check data access' }));
        expect(viewAs).toHaveBeenCalledWith('report', { role: 'sales' });
        const modal = within(screen.getByRole('dialog', { name: 'Data access for Regional sales' }));
        expect(modal.getByText('4 of 17 rows')).toBeInTheDocument();
        expect(modal.getAllByText('Hidden columns · Address')).toHaveLength(2);
        expect(modal.getByText('No access')).toBeInTheDocument();
        expect(modal.queryByText(/Blocked field/)).toBeNull();
        expect(modal.getByText('Depends on the person')).toBeInTheDocument();
        await user.click(modal.getByRole('button', { name: 'Access and privacy' }));
        expect(props.onAccess).toHaveBeenCalledOnce();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each([{ buildRole: 'builder' as const }, { rights: { sources: false } }])('does not offer owners’ controls to %j', (user) => {
        render(<RoleReadPreview {...props} app={{ id: 'report', ...user }} />);
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('refuses mismatched answers and discards a late result on reopen', async () => {
        const user = userEvent.setup();
        let finish!: (answer: ViewAsAnswer) => void;
        const late = new Promise<ViewAsAnswer>((resolve) => { finish = resolve; });
        const viewAs = vi.fn().mockReturnValueOnce(late).mockResolvedValueOnce({ ...result, role: 'admin' });
        render(<RoleReadPreview {...props} app={{ id: 'app' }} api={{ viewAs }} />);
        const button = screen.getByRole('button');
        await user.click(button);
        expect(screen.getByRole('status')).toBeInTheDocument();
        await user.keyboard('{Escape}');
        await user.click(button);
        finish(result);
        expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
        expect(screen.queryByText('Companies')).toBeNull();
    });
});
