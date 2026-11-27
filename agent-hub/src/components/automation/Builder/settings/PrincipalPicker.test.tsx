import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';

const { people } = vi.hoisted(() => ({ people: { count: 20 } }));

vi.mock('@/utils/helpers', () => ({
    API_BASE: '',
    authFetch: vi.fn(async () => ({
        ok: true, status: 200,
        json: async () => ({ users: Array.from({ length: people.count }, (_, i) => ({ id: `u${i}`, name: `Colleague ${i}` })), groups: [] }),
    })),
}));

import PrincipalPicker from './PrincipalPicker';

describe('PrincipalPicker', () => {
    it('lists more than eight people without typing, and invites typing', async () => {
        people.count = 20;
        const user = userEvent.setup();
        render(withQueryClient(<PrincipalPicker automationId="a1" onPick={vi.fn()} />));
        await user.click(screen.getByRole('combobox', { name: 'Add a person or group' }));
        expect(await screen.findAllByRole('option')).toHaveLength(20);
        expect(screen.getByTestId('principal-type-hint')).toHaveTextContent('Type a name to find someone');
    });

    it('asks for more letters when the list is cut off, and pressing on the list keeps it open', async () => {
        people.count = 70;
        const user = userEvent.setup();
        render(withQueryClient(<PrincipalPicker automationId="a2" onPick={vi.fn()} />));
        await user.click(screen.getByRole('combobox', { name: 'Add a person or group' }));
        expect(await screen.findAllByRole('option')).toHaveLength(50);
        expect(screen.getByTestId('principal-type-hint')).toHaveTextContent('Type more of a name to see the others');
        await user.pointer({ keys: '[MouseLeft>]', target: screen.getByRole('listbox') });
        expect(screen.getByRole('listbox')).toBeInTheDocument();
    });
});
