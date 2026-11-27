/**
 * The meeting page's shape (redesign 5.6, increment 6): "Meetings / <title>",
 * three tabs (Notes, Transcript, Recording), the transcript one click away, and
 * a Notes tab that never opens with statistics or an audio warning.
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));
vi.mock('@/hooks/useUsage', () => ({
    default: () => ({ usage: [], unchecked: [], error: null, loading: false, refetch: () => {}, setUsage: () => {} }),
    USAGE_KIND_PATH: {},
}));

const state: { meeting: Record<string, unknown> | null } = { meeting: null };
vi.mock('../hooks/useTranscription', () => ({
    default: () => ({ data: state.meeting, loading: false, error: null, refresh: () => {}, setLocal: () => {} }),
}));
vi.mock('@/api/transcriptionsApi', () => ({
    deleteTranscription: vi.fn(async () => ({ success: true })),
    patchTranscription: vi.fn(async () => ({})),
    reprocessTranscription: vi.fn(async () => ({})),
    regenerateSummary: vi.fn(async () => ({})),
    exportTranscription: vi.fn(async () => new Blob()),
    listSummaryTemplates: vi.fn(async () => []),
    getSeriesPrevious: vi.fn(async () => null),
    audioUrl: () => '', audioDownloadUrl: () => '',
}));
vi.mock('./WaveformPlayer', () => ({ default: () => <div data-testid="player" /> }));
vi.mock('./AssistantSidebar', () => ({ default: () => <div data-testid="ask-bee-panel" /> }));
vi.mock('./SpeakerEditor', () => ({ default: () => null }));
vi.mock('./TemplateEditor', () => ({ default: () => null }));
vi.mock('./MeetingVisibility', () => ({ default: () => null }));
vi.mock('./SummaryActionsLayout', () => ({ default: ({ tab }: { tab: string }) => <div data-testid="body" data-tab={tab} /> }));
vi.mock('@/components/shared/Toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { renderWithClient } from '@/test/render';
import MeetingDetail from './MeetingDetail';

const props = { onBack: undefined, onChanged: () => {}, onDeleted: () => {}, onOpenNote: () => {} };

const base = {
    id: 'm-1', title: 'Overleg kantoorverhuizing', status: 'completed', isOwner: true,
    tags: [], segments: [], speakers: [], actionItems: [], decisions: [], questions: [],
    audio: { available: true }, summary: 'Samenvatting', durationSeconds: 2340, createdAt: '2026-11-27T09:00:00.000Z',
};

beforeEach(() => { state.meeting = { ...base }; });

describe('the meeting page', () => {
    it('says where it is: "Meetings" goes back to the list', async () => {
        const user = userEvent.setup();
        const onBack = vi.fn();
        renderWithClient(<MeetingDetail {...props} id="m-1" currentUserId="me" currentUserName="Me" onBack={onBack} />);
        expect(screen.getByRole('heading', { level: 1, name: 'Overleg kantoorverhuizing' })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Meetings' }));
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('has three tabs, opens on Notes, and the transcript is one click away', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail {...props} id="m-1" currentUserId="me" currentUserName="Me" />);
        const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
        expect(tabs).toEqual(['Notes', 'Transcript', 'Recording']);
        expect(screen.getByTestId('body').dataset.tab).toBe('notes');
        await user.click(screen.getByRole('tab', { name: 'Transcript' }));
        expect(screen.getByTestId('body').dataset.tab).toBe('transcript');
    });

    it('never opens the Notes tab with an audio warning: that is on the Recording tab', async () => {
        const user = userEvent.setup();
        state.meeting = { ...base, audio: { available: false, recoverable: false } };
        renderWithClient(<MeetingDetail {...props} id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.queryByText(/no longer available/i)).toBeNull();
        expect(screen.queryByTestId('player')).toBeNull();
        await user.click(screen.getByRole('tab', { name: 'Recording' }));
        expect(screen.getByText(/no longer available/i)).toBeTruthy();
    });

    it('plays from the Recording tab, with the player kept for the transcript', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail {...props} id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.queryByTestId('player')).toBeNull();
        await user.click(screen.getByRole('tab', { name: 'Recording' }));
        expect(screen.getByTestId('player')).toBeTruthy();
        await user.click(screen.getByRole('tab', { name: 'Transcript' }));
        expect(screen.getByTestId('player')).toBeTruthy();
    });

    it('Ask Bee opens the side panel with this meeting', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail {...props} id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.queryByTestId('ask-bee-panel')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Ask Bee' }));
        expect(screen.getByTestId('ask-bee-panel')).toBeTruthy();
    });

    it('shows where the meeting lives in the home chip', () => {
        state.meeting = { ...base, isPublished: true, sharedGroups: [] };
        renderWithClient(<MeetingDetail {...props} id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.getByTestId('home-chip').textContent).toContain('Whole organisation');
    });
});
