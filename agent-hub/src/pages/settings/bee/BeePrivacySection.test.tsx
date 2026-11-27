import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

// The blocks around it have their own tests.
vi.mock('../AiParticipationSection', () => ({ default: () => null }));
vi.mock('../VoiceprintSection', () => ({ default: () => null }));
vi.mock('../TokenVaultSection', () => ({ default: () => <div data-testid="token-vault-stub" /> }));

import BeePrivacySection from './BeePrivacySection';

/**
 * Settings → Bee and privacy holds the Privacy Shield placeholder list
 * (LOSS-AUDIT 2.15): where people look for it, folded under a title that says
 * what it is, and loaded only when opened.
 */
describe('BeePrivacySection', () => {
    it('offers the placeholder list under its own title, loaded when opened', async () => {
        render(<BeePrivacySection memory={null} projectsOn />);
        expect(screen.getByText('Hidden details (placeholders)')).toBeInTheDocument();
        expect(screen.getByText('Which real detail each Privacy Shield placeholder stands for.')).toBeInTheDocument();
        expect(screen.queryByTestId('token-vault-stub')).toBeNull();
        await userEvent.setup().click(screen.getByText('Hidden details (placeholders)'));
        expect(screen.getByTestId('token-vault-stub')).toBeInTheDocument();
    });
});
