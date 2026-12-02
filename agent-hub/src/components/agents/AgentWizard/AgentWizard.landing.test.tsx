// The first screen of "Create a new agent" (./index.tsx), which the intro tour points at: its sample sentence and
// its templates promise nothing this person does not have. The network is the seam: the settings read answers which
// suites are in use.
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import AgentWizard from './index';

function open(settings: Record<string, unknown>) {
    stubRecordingFetch(({ url }) => (url.includes('/ai/user-settings') ? jsonResponse(settings) : jsonResponse({})));
    renderWithClient(<AgentWizard onClose={() => {}} onPublished={async () => {}} onSwitchToManual={() => {}} />);
}

const PROVIDER_WORDS = /Slack|Teams|Google|Gmail|Outlook|Microsoft|Nextcloud|team chat|team tracker/i;

afterEach(() => { vi.unstubAllGlobals(); });

describe('the Create-an-agent landing', () => {
    it('names no chat app or tracker in its sample sentence or its templates', async () => {
        open({ isMicrosoftUser: true, orgEnabledIntegrations: null });
        const box = await screen.findByRole('textbox');
        expect(box.getAttribute('placeholder')).not.toMatch(PROVIDER_WORDS);
        await waitFor(() => expect(screen.getByText('Morning Planner')).toBeTruthy());
        for (const button of screen.getAllByRole('button')) expect(button.textContent).not.toMatch(PROVIDER_WORDS);
    });

    it('offers the day planner, which reads a calendar and mail, only to someone who has them', async () => {
        open({ orgEnabledIntegrations: null });
        await screen.findByText('Bug Triage');
        expect(screen.queryByText('Morning Planner')).toBeNull();
    });
});
