import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ChooseOrgNotice from './ChooseOrgNotice';

describe('ChooseOrgNotice', () => {
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('asks for an organisation, with the page sentence when given, and offers no action', () => {
        render(<ChooseOrgNotice noOrgs={false} text="Pick one for its access" />);
        const notice = screen.getByTestId('admin-choose-org');
        expect(notice).toHaveAttribute('role', 'status');
        expect(notice).toHaveTextContent('Pick one for its access');
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('falls back to the general sentence', () => {
        render(<ChooseOrgNotice noOrgs={false} />);
        expect(screen.getByTestId('admin-choose-org')).toHaveTextContent('Choose an organisation above to manage it');
    });

    it('with no organisation on the server, leads to where one is created', async () => {
        render(<ChooseOrgNotice noOrgs />);
        expect(screen.getByTestId('admin-choose-org')).toHaveTextContent('There is no organisation on this server yet');
        await userEvent.click(screen.getByRole('button', { name: 'Create an organisation' }));
        expect(window.location.pathname).toBe('/app/admin/organisations');
    });
});
