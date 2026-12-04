// Admin → Appearance shows the one tab its address names (the frame draws the page title and the tabs):
// Look or Icon packs, with no section column of its own. The panels' reads never answer here, so only
// which panel opens is under test (LookSettings.test.tsx and PackEditor.test.tsx test the panels).
import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setDemoTransport } from '@/utils/helpers';
import AppearancePanel from './AppearancePanel';
import { renderWithClient } from '@/test/render';

beforeEach(() => { setDemoTransport(() => new Promise<Response>(() => {})); });
afterEach(() => { setDemoTransport(null); });

describe('AppearancePanel', () => {
    it('shows Icon packs without a section nav', () => {
        renderWithClient(<AppearancePanel section="icon-packs" />);
        expect(screen.queryByRole('navigation', { name: 'Appearance sections' })).not.toBeInTheDocument();
        expect(screen.getByText('Loading icon packs...')).toBeInTheDocument();
    });

    it('shows Look, not the icon packs', () => {
        renderWithClient(<AppearancePanel section="look" />);
        expect(screen.queryByText('Loading icon packs...')).not.toBeInTheDocument();
        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    });
});
