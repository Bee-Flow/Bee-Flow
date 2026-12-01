/**
 * The meeting page: its delete, end to end through the shared danger zone
 * (M2), and its shape (tabs, header, home chip) at the end of the file.
 *
 * ── THE TRAP THIS FILE EXISTS FOR ───────────────────────────────────
 * The server treats a kind it could not CHECK as in-use, which is the right
 * way round: an unanswerable scan must not become permission to delete. But
 * `DangerZone` decides whether to send the confirmation by counting ROWS, and
 * a kind that could not be checked has no row. Wired naively, the request
 * goes out unconfirmed, comes back 409 with an EMPTY list, and pressing again
 * sends exactly the same unconfirmed request — a meeting nobody can ever
 * delete, with a dialog that says nothing depends on it.
 *
 * So MeetingDetail ORs `unchecked` into the confirmation, and pays for it by
 * SHOWING what could not be checked and demanding the meeting's title first.
 * Both halves are pinned here: skip the notice and the confirmation becomes a
 * lie; skip the OR and the delete deadlocks.
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// BOTH exports: `useRelativeTime` imports the NAMED `useTranslation`, so a
// default-only mock takes the whole Used-by table down inside a `waitFor` and
// reads as a missing element rather than as a broken mock. The factory is
// hoisted above every `const` in this file, so it defines its own translator.
vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));

const usageState = { usage: [], unchecked: [], error: null, loading: false };
vi.mock('@/hooks/useUsage', () => ({
    default: () => ({ ...usageState, refetch: () => {}, setUsage: () => {} }),
    USAGE_KIND_PATH: {},
}));

const meeting = {
    id: 'm-1', title: 'Weekly sync', status: 'completed', isOwner: true,
    tags: ['sales'], segments: [], speakers: [], actionItems: [], decisions: [], questions: [],
    audio: { available: true }, summary: 'Notes', durationSeconds: 60,
};
vi.mock('../hooks/useTranscription', () => ({
    default: () => ({ data: meeting, loading: false, error: null, refresh: () => {}, setLocal: () => {} }),
}));

const deleteTranscription = vi.fn(async () => ({ success: true }));
vi.mock('@/api/transcriptionsApi', () => ({
    deleteTranscription: (...a) => deleteTranscription(...a),
    patchTranscription: vi.fn(async () => ({})),
    reprocessTranscription: vi.fn(async () => ({})),
    regenerateSummary: vi.fn(async () => ({})),
    exportTranscription: vi.fn(async () => new Blob()),
    listSummaryTemplates: vi.fn(async () => []),
    getSeriesPrevious: vi.fn(async () => null),
    audioUrl: () => '', audioDownloadUrl: () => '',
}));

// Heavy leaves that have nothing to do with deleting.
vi.mock('./WaveformPlayer', () => ({ default: () => <div data-testid="player" /> }));
vi.mock('./AssistantSidebar', () => ({ default: () => <div data-testid="ask-bee-panel" /> }));
vi.mock('./SpeakerEditor', () => ({ default: () => null }));
vi.mock('./TemplateEditor', () => ({ default: () => null }));
vi.mock('./SummaryActionsLayout', () => ({
    default: ({ tab, onSeek, side }) => <div data-testid="body" data-tab={tab}><button type="button" onClick={() => onSeek('00:42')}>at 00:42</button>{side}</div>,
}));
vi.mock('@/components/shared/Toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { renderWithClient } from '@/test/render';
import MeetingDetail from './MeetingDetail';

async function open() {
    const user = userEvent.setup();
    renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" onDeleted={() => {}} />);
    // Delete lives in the meeting's menu (never a red link in the content) and asks in a dialog.
    await user.click(screen.getByRole('button', { name: 'More for this meeting' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete meeting' }));
}

async function press() {
    const user = userEvent.setup();
    await user.click(screen.getByText('Delete for good'));
}

describe('MeetingDetail — delete', () => {
    beforeEach(() => {
        deleteTranscription.mockClear();
        deleteTranscription.mockResolvedValue({ success: true });
        Object.assign(usageState, { usage: [], unchecked: [], error: null, loading: false });
    });

    it('nothing uses it and nothing was unanswered → an unconfirmed delete, and the server checks', async () => {
        await open();
        expect(screen.getByTestId('danger-unused')).toBeTruthy();
        expect(screen.queryByTestId('meeting-delete-unchecked')).toBeNull();
        await press();
        await waitFor(() => expect(deleteTranscription).toHaveBeenCalledWith('m-1', { confirmedBreaking: false }));
    });

    it('AN UNCHECKED KIND IS SHOWN, THE TITLE IS ASKED FOR, AND ONLY THEN IS IT CONFIRMED', async () => {
        const user = userEvent.setup();
        usageState.unchecked = ['notebook'];
        await open();
        // 1. said out loud, inside the armed card, before anything is typed
        expect(screen.getByTestId('meeting-delete-unchecked').textContent).toMatch(/could not be checked/i);
        // 2. the name is demanded even though the list is empty
        const field = screen.getByLabelText('Type the name to confirm.');
        await press();
        expect(deleteTranscription).not.toHaveBeenCalled();
        // 3. and the request that finally goes out is CONFIRMED, so the guard
        //    cannot bounce the same unconfirmed request for ever
        await user.clear(field);
        await user.type(field, 'Weekly sync');
        await press();
        await waitFor(() => expect(deleteTranscription).toHaveBeenCalledWith('m-1', { confirmedBreaking: true }));
    });

    it('a listed dependent confirms the way it always did', async () => {
        const user = userEvent.setup();
        usageState.usage = [{ kind: 'kb', id: 'kb-1', title: 'Sales', role: 'contains', ownerId: 'me' }];
        await open();
        expect(screen.getByTestId('danger-dependents')).toBeTruthy();
        await user.clear(screen.getByLabelText('Type the name to confirm.'));
        await user.type(screen.getByLabelText('Type the name to confirm.'), 'Weekly sync');
        await press();
        await waitFor(() => expect(deleteTranscription).toHaveBeenCalledWith('m-1', { confirmedBreaking: true }));
    });

    it('a 409 from the server re-shows its list instead of deleting', async () => {
        const err = new Error('This meeting is still in use');
        err.status = 409;
        err.code = 'in_use';
        err.body = { code: 'in_use', usage: [{ kind: 'automation', id: 'a-1', title: 'Nightly digest', role: 'read', ownerId: 'me' }], unchecked: [] };
        deleteTranscription.mockRejectedValueOnce(err);
        await open();
        await press();
        await waitFor(() => expect(screen.getByText('Nightly digest')).toBeTruthy());
        expect(screen.getByText(/type the name again/i)).toBeTruthy();
        expect(deleteTranscription).toHaveBeenCalledTimes(1);
    });

    it('"Used by" beside the notes renders the same list with its count, and says when part of it could not be read', async () => {
        usageState.usage = [{ kind: 'kb', id: 'kb-1', title: 'Sales', role: 'contains', ownerId: 'me' }];
        usageState.unchecked = ['notebook'];
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(await screen.findByTestId('meeting-outputs-unchecked')).toBeTruthy();
        expect(screen.getAllByTestId('meeting-output-chip')).toHaveLength(1);
        expect(screen.getByTestId('meeting-used-by').textContent).toMatch(/Used by\s*1/);
    });

    it('a meeting nothing uses shows no outputs line at all', async () => {
        usageState.usage = [];
        usageState.unchecked = ['notebook'];
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(await screen.findByTestId('body')).toBeTruthy();
        expect(screen.queryByTestId('meeting-outputs')).toBeNull();
        expect(screen.queryByTestId('meeting-used-by')).toBeNull();
        expect(screen.queryByTestId('meeting-outputs-unchecked')).toBeNull();
    });
});

// ── THE PAGE'S SHAPE (redesign 5.6, increment 6) ───────────────────
// "Meetings / <title>", three tabs (Notes, Transcript, Recording), the
// transcript one click away, and a Notes tab that never opens with
// statistics or an audio warning.

const pristine = { ...meeting };
beforeEach(() => {
    // The open tab lives in the address: a tab left open by the last test must not open the next page on it.
    window.history.replaceState(null, '', '/');
    for (const k of Object.keys(meeting)) if (!(k in pristine)) delete meeting[k];
    Object.assign(meeting, pristine);
});

describe('the meeting page', () => {
    it('says where it is: "Meetings" goes back to the list', async () => {
        const user = userEvent.setup();
        const onBack = vi.fn();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" onBack={onBack} />);
        expect(screen.getByRole('heading', { level: 1, name: 'Weekly sync' })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Meetings' }));
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('has four tabs (Insights back as its own), opens on Notes, and the transcript is one click away', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
        expect(tabs).toEqual(['Notes', 'Transcript', 'Insights', 'Recording']);
        expect(screen.getByTestId('body').dataset.tab).toBe('notes');
        await user.click(screen.getByRole('tab', { name: 'Transcript' }));
        expect(screen.getByTestId('body').dataset.tab).toBe('transcript');
    });

    it('never opens the Notes tab with an audio warning: that is on the Recording tab', async () => {
        const user = userEvent.setup();
        Object.assign(meeting, { audio: { available: false, recoverable: false } });
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.queryByText(/no longer available/i)).toBeNull();
        expect(screen.queryByTestId('player')).toBeNull();
        await user.click(screen.getByRole('tab', { name: 'Recording' }));
        expect(screen.getByText(/no longer available/i)).toBeTruthy();
    });

    it('plays from the Recording tab, with the player kept for the transcript', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.queryByTestId('player')).toBeNull();
        await user.click(screen.getByRole('tab', { name: 'Recording' }));
        expect(screen.getByTestId('player')).toBeTruthy();
        await user.click(screen.getByRole('tab', { name: 'Transcript' }));
        expect(screen.getByTestId('player')).toBeTruthy();
    });

    it('plays a moment from the Notes tab in a player above the notes, staying on Notes', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.queryByTestId('player')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'at 00:42' }));
        expect(screen.getByTestId('player')).toBeTruthy();
        expect(screen.getByTestId('body').dataset.tab).toBe('notes');
        expect(screen.getByRole('tab', { name: 'Notes' }).getAttribute('aria-selected')).toBe('true');
    });

    it('without audio a moment from the notes opens the Recording tab, which says why', async () => {
        const user = userEvent.setup();
        Object.assign(meeting, { audio: { available: false, recoverable: false } });
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        await user.click(screen.getByRole('button', { name: 'at 00:42' }));
        expect(screen.getByRole('tab', { name: 'Recording' }).getAttribute('aria-selected')).toBe('true');
        expect(screen.getByText(/no longer available/i)).toBeTruthy();
    });

    it('Ask Bee opens the side panel with this meeting', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.queryByTestId('ask-bee-panel')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Ask Bee' }));
        expect(screen.getByTestId('ask-bee-panel')).toBeTruthy();
    });

    it('shows where the meeting lives in the home chip', () => {
        Object.assign(meeting, { isPublished: true, sharedGroups: [] });
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.getByTestId('home-chip').textContent).toContain('Whole organisation');
    });

    it('the home chip opens the Share dialog, with the move to a project in it', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        await user.click(screen.getByTestId('home-chip'));
        const share = await screen.findByRole('dialog', { name: 'Share Weekly sync' });
        expect(share.textContent).toContain('Only you can open this.');
        await user.click(screen.getByRole('button', { name: 'Move to project…' }));
        expect(await screen.findByRole('dialog', { name: 'Move "Weekly sync" to a project' })).toBeTruthy();
    });

    it('"Move to project…" in the menu asks the same question, for the owner only', async () => {
        const user = userEvent.setup();
        const view = renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        await user.click(screen.getByRole('button', { name: 'More for this meeting' }));
        await user.click(screen.getByRole('menuitem', { name: 'Move to project…' }));
        expect(await screen.findByRole('dialog', { name: 'Move "Weekly sync" to a project' })).toBeTruthy();
        view.unmount();
        Object.assign(meeting, { isOwner: false, sharedBy: { name: 'Ilse Verbeek' } });
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        await user.click(screen.getByRole('button', { name: 'More for this meeting' }));
        expect(screen.queryByRole('menuitem', { name: 'Move to project…' })).toBeNull();
    });

    it('a reader sees who owns the meeting in the Share dialog, and cannot move it', async () => {
        const user = userEvent.setup();
        Object.assign(meeting, { isOwner: false, sharedBy: { name: 'Ilse Verbeek' } });
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        await user.click(screen.getByTestId('home-chip'));
        const share = await screen.findByRole('dialog', { name: 'Share Weekly sync' });
        expect(share.textContent).toContain('Ilse Verbeek');
        expect(screen.queryByRole('button', { name: 'Move to project…' })).toBeNull();
    });

    // Parity with the page before the redesign (2026-11-28).
    it('the owner renames from the pencil next to the title', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        await user.click(screen.getByRole('button', { name: 'Rename' }));
        expect(await screen.findByRole('dialog', { name: 'Rename meeting' })).toBeTruthy();
    });

    it('a reader gets no pencil', () => {
        Object.assign(meeting, { isOwner: false });
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.queryByTestId('meeting-rename')).toBeNull();
    });

    it('goes to the newer or older meeting of the list from the header', async () => {
        const user = userEvent.setup();
        const older = vi.fn();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" neighbours={{ newer: null, older }} />);
        expect(screen.getByRole('button', { name: 'Newer meeting' })).toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'Older meeting' }));
        expect(older).toHaveBeenCalledTimes(1);
    });

    it('the player that opened on Notes for one moment closes again', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        await user.click(screen.getByRole('button', { name: 'at 00:42' }));
        expect(screen.getByTestId('meeting-player-slot').dataset.compact).toBe('true');
        await user.click(screen.getByRole('button', { name: 'Close the player' }));
        expect(screen.queryByTestId('player')).toBeNull();
    });

    it('plays the recording from the header, in the compact player above the notes', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        await user.click(screen.getByRole('button', { name: 'Play recording' }));
        expect(screen.getByTestId('player')).toBeTruthy();
        expect(screen.getByRole('tab', { name: 'Notes' }).getAttribute('aria-selected')).toBe('true');
    });

    it('the Insights tab shows no player of its own: "Play recording" opens the compact one, which closes again', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        await user.click(screen.getByRole('tab', { name: 'Insights' }));
        expect(screen.queryByTestId('player')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Play recording' }));
        expect(screen.getByTestId('meeting-player-slot').dataset.compact).toBe('true');
        expect(screen.getByRole('tab', { name: 'Insights' }).getAttribute('aria-selected')).toBe('true');
        await user.click(screen.getByRole('button', { name: 'Close the player' }));
        expect(screen.queryByTestId('player')).toBeNull();
    });

    it('without audio the header says "No recording", which opens the Recording tab', async () => {
        const user = userEvent.setup();
        Object.assign(meeting, { audio: { available: false, recoverable: false } });
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        await user.click(screen.getByRole('button', { name: 'No recording' }));
        expect(screen.getByRole('tab', { name: 'Recording' }).getAttribute('aria-selected')).toBe('true');
    });

    it('shows who was there as faces with names in the header', () => {
        Object.assign(meeting, { speakers: [{ id: 'Anna de Vries' }, { id: 'Pieter Smit' }], source: 'teams' });
        renderWithClient(<MeetingDetail id="m-1" currentUserId="me" currentUserName="Me" />);
        expect(screen.getByTestId('meeting-people').textContent).toBe('Anna de Vries and Pieter Smit');
        expect(screen.getByTestId('meeting-faces').textContent).toBe('AVPS');
        expect(screen.getByTestId('meeting-source').textContent).toBe('Teams');
    });
});
