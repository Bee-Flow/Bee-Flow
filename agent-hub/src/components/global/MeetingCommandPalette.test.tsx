/**
 * The Ctrl+Shift+M palette answers to the same gate as the Meetings row:
 * licence, the organisation's access and the person's `use_meeting_notes`.
 */
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));
vi.mock('@/components/licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: (f: string) => f === 'meeting_notes' }),
}));
vi.mock('@/pages/meeting-notes/capture/CaptureContext', () => ({ useCapture: () => ({ openCapture: vi.fn() }) }));
vi.mock('@/api/transcriptionsApi', () => ({ listTranscriptions: vi.fn(async () => []) }));

import MeetingCommandPalette from './MeetingCommandPalette';

function pressShortcut() {
    act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'M', ctrlKey: true, shiftKey: true, bubbles: true }));
    });
}

function renderPalette(user: Parameters<typeof MeetingCommandPalette>[0]['user']) {
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><MeetingCommandPalette user={user} /></QueryClientProvider>);
}

describe('meeting palette gate', () => {
    it('does not open for a member without use_meeting_notes, even with the beta', () => {
        renderPalette({ canUseFeature: { meeting_notes: true }, betaFeatures: ['meeting_notes'], permissions: ['use_agents'] });
        pressShortcut();
        expect(screen.queryByText('Start recording')).toBeNull();
    });

    it('opens for a member whose organisation has access and whose role allows it', () => {
        renderPalette({ canUseFeature: { meeting_notes: true }, permissions: ['use_meeting_notes'] });
        pressShortcut();
        expect(screen.getByText('Start recording')).toBeInTheDocument();
    });

    it('does not open when the organisation has no access', () => {
        renderPalette({ canUseFeature: { meeting_notes: false }, permissions: ['all'] });
        pressShortcut();
        expect(screen.queryByText('Start recording')).toBeNull();
    });
});
