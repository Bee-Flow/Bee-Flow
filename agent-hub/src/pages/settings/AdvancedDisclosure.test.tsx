import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import AdvancedDisclosure from './AdvancedDisclosure';

/**
 * The "Advanced" block of a settings page (LOSS-AUDIT 2.13, 2.14): it says
 * what is behind it, and a link that names it lands on it open.
 */
function renderBlock() {
    return render(
        <AdvancedDisclosure testId="adv" openOn={['named-connections']} hint="Logins and HTTP credentials">
            <p>inside</p>
        </AdvancedDisclosure>,
    );
}

describe('AdvancedDisclosure', () => {
    afterEach(() => { window.history.replaceState(null, '', '/'); });

    it('shows its hint while folded, and renders the content only once opened', async () => {
        renderBlock();
        expect(screen.getByText('Logins and HTTP credentials')).toBeInTheDocument();
        expect(screen.queryByText('inside')).toBeNull();
        await userEvent.setup().click(screen.getByText('Advanced'));
        expect(screen.getByText('inside')).toBeInTheDocument();
    });

    it('opens by itself when the address names it', () => {
        window.history.replaceState(null, '', '/app/settings/integrations#named-connections');
        renderBlock();
        expect(screen.getByTestId('adv')).toHaveAttribute('open');
        expect(screen.getByTestId('adv')).toHaveAttribute('id', 'named-connections');
        expect(screen.getByText('inside')).toBeInTheDocument();
    });

    it('stays folded for another fragment', () => {
        window.history.replaceState(null, '', '/app/settings/integrations#other');
        renderBlock();
        expect(screen.queryByText('inside')).toBeNull();
    });
});
