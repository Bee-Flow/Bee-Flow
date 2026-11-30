import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import NotAvailable from './NotAvailable';

describe('NotAvailable', () => {
    it('says the page is not switched on for the person, who to ask, and offers the way back', async () => {
        const onBack = vi.fn();
        render(<NotAvailable feature="Meetings" onBack={onBack} />);
        expect(screen.getByRole('heading', { name: 'Meetings is not available to you' })).toBeInTheDocument();
        expect(screen.getByText(/Ask your administrator/)).toBeInTheDocument();
        expect(screen.queryByText('Access Denied')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Back to chat' }));
        expect(onBack).toHaveBeenCalled();
    });

    it('has no button when there is nowhere to go back to', () => {
        render(<NotAvailable feature="Apps" />);
        expect(screen.queryByRole('button')).toBeNull();
    });
});
