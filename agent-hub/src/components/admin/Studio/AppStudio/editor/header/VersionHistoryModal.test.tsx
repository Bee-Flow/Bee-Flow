import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The version history names every entry (a number, or the summary the builder gave), says what kind
 * it is and who made it, asks before a restore, and lists the restore's new entry straight away.
 */
import VersionHistoryModal from './VersionHistoryModal';
import { studioAppsApi } from '../../studioAppsApi';
import toast from '@/components/shared/Toast';
import type { FlushResult } from './useFlushGuards';
import { republishApi } from '../../tests/goLiveApi';

const PUBLISHED = { id: '9b1c-uuid-published', summary: 'Published', lane: 'published', kind: 'published', madeBy: 'person', step: 'published', publishedVersion: 1, createdAt: '2026-12-01T10:00:00Z' };
const PHASE = { id: '9b1c-uuid-phase', summary: 'AI checkpoint — Customer screens', lane: 'checkpoint', kind: 'checkpoint', madeBy: 'builder', step: 'phase', note: 'Customer screens', createdAt: '2026-12-02T10:00:00Z' };
const TURN = { id: '9b1c-uuid-turn', summary: 'AI change', lane: 'checkpoint', kind: 'autosave', madeBy: 'builder', step: 'change', createdAt: '2026-12-03T10:00:00Z' };
const RESTORED = { id: '9b1c-uuid-restored', summary: `Restored from ${PUBLISHED.id}`, lane: 'checkpoint', kind: 'restore', madeBy: 'person', step: 'restored', restoredFromId: PUBLISHED.id, createdAt: '2026-12-04T10:00:00Z' };

const api = {
    listVersions: vi.spyOn(studioAppsApi, 'listVersions'),
    getApp: vi.spyOn(studioAppsApi, 'getApp'),
    restoreVersion: vi.spyOn(studioAppsApi, 'restoreVersion'),
};

function renderModal(onFlush: () => Promise<FlushResult> = vi.fn(async () => ({ ok: true }))) {
    const onClose = vi.fn();
    const onServerDefinition = vi.fn();
    render(<VersionHistoryModal open onClose={onClose} app={{ id: 'app1', name: 'Quotes' }} isManaged={false} noteRefusal={() => false} onServerDefinition={onServerDefinition} onAppUpdated={vi.fn()} onFlush={onFlush} />);
    return { onClose, onServerDefinition };
}

/** Restore the publication (the third row) and confirm. */
async function restorePublication(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByText('Version 1');
    await user.click(within(rows()[2]).getByRole('button', { name: 'Restore' }));
    await user.click(screen.getByRole('button', { name: 'Restore this version' }));
}

const rows = () => screen.getAllByRole('listitem');

beforeEach(() => {
    vi.clearAllMocks();
    api.listVersions.mockResolvedValue({ versions: [TURN, PHASE, PUBLISHED] });
    api.getApp.mockResolvedValue({ app: { id: 'app1', definition: {}, definitionVersion: 5 } });
    api.restoreVersion.mockResolvedValue({ success: true, version: 5 });
});

describe('VersionHistoryModal', () => {
    it('names every entry and says what kind it is and who made it, never by its id', async () => {
        renderModal();
        await screen.findByText('Version 1');
        const [turn, phase, published] = rows();
        expect(turn).toHaveTextContent('Change by the AI builder');
        expect(turn).toHaveTextContent('Automatic save');
        expect(turn).toHaveTextContent('by the AI builder');
        expect(phase).toHaveTextContent('Customer screens');
        expect(phase).toHaveTextContent('Checkpoint');
        expect(published).toHaveTextContent('Publication');
        expect(published).toHaveTextContent('by you');
        expect(document.body.textContent).not.toMatch(/uuid/);
    });

    it('asks before restoring, in a sentence that says what happens', async () => {
        const user = userEvent.setup();
        renderModal();
        await screen.findByText('Version 1');
        await user.click(within(rows()[2]).getByRole('button', { name: 'Restore' }));
        expect(api.restoreVersion).not.toHaveBeenCalled();
        expect(screen.getByText('Restore “Version 1”?')).toBeInTheDocument();
        expect(screen.getByText(/The draft as it is now is kept in this list first/)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(api.restoreVersion).not.toHaveBeenCalled();
        expect(rows()).toHaveLength(3);
    });

    it('after a restore the list stays open and shows the new entry at the top', async () => {
        const user = userEvent.setup();
        const { onClose } = renderModal();
        await screen.findByText('Version 1');
        api.listVersions.mockResolvedValue({ versions: [RESTORED, TURN, PHASE, PUBLISHED] });
        await user.click(within(rows()[2]).getByRole('button', { name: 'Restore' }));
        await user.click(screen.getByRole('button', { name: 'Restore this version' }));
        expect(api.restoreVersion).toHaveBeenCalledWith('app1', PUBLISHED.id);
        await waitFor(() => expect(rows()).toHaveLength(4));
        expect(rows()[0]).toHaveTextContent('Restored from version 1');
        expect(rows()[0]).toHaveTextContent('Restore');
        expect(onClose).not.toHaveBeenCalled();
    });

    it('saves the edits still waiting in this tab before it restores, so the entry kept first holds them', async () => {
        const user = userEvent.setup();
        const order: string[] = [];
        const onFlush = vi.fn(async () => { order.push('flush'); return { ok: true, version: 4 }; });
        api.restoreVersion.mockImplementation(async () => { order.push('restore'); return { success: true, version: 5 }; });
        renderModal(onFlush);
        await restorePublication(user);
        await waitFor(() => expect(order).toEqual(['flush', 'restore']));
        expect(api.restoreVersion).toHaveBeenCalledWith('app1', PUBLISHED.id, 4);
    });

    it('keeps the editor intact when another tab saved a newer revision', async () => {
        const toastError = vi.spyOn(toast, 'error').mockReturnValue(0);
        api.restoreVersion.mockRejectedValueOnce({ code: 'definition_changed' });
        const { onServerDefinition } = renderModal();
        await restorePublication(userEvent.setup());
        await waitFor(() => expect(toastError).toHaveBeenCalledWith('The draft changed. Reload the latest version before restoring.'));
        expect(onServerDefinition).not.toHaveBeenCalled();
        toastError.mockRestore();
    });

    it('restores nothing when those edits could not be saved, and says why in plain words', async () => {
        const user = userEvent.setup();
        const toastError = vi.spyOn(toast, 'error').mockReturnValue(0);
        const { onServerDefinition } = renderModal(vi.fn(async () => ({ ok: false, error: 'Failed to fetch', kind: 'offline' as const })));
        await restorePublication(user);
        await waitFor(() => expect(toastError).toHaveBeenCalledWith('Not saved: the server cannot be reached. Your changes are kept in this tab. Nothing was restored, so those changes are not lost.'));
        expect(api.restoreVersion).not.toHaveBeenCalled();
        expect(onServerDefinition).not.toHaveBeenCalled();
        toastError.mockRestore();
    });

    it('"Make live" names the version the way the list does, in the confirmation and the toast, and says what it does not know', async () => {
        const user = userEvent.setup();
        // The server counts a rollback as a new publication: its number is not the one the list shows.
        const republish = vi.spyOn(republishApi, 'republish').mockResolvedValue({ ok: true, publishedVersion: 4, snapshotId: PUBLISHED.id, report: null, smoke: { tests: 0 } } as never);
        const success = vi.spyOn(toast, 'success');
        api.listVersions.mockResolvedValue({ versions: [TURN, { ...PUBLISHED, live: false, report: { sameModel: false }, goneTables: ['Orders'] }] });
        renderModal();
        await screen.findByText('Version 1');
        await user.click(screen.getByRole('button', { name: 'Make this the live version' }));
        expect(screen.getByText('Make “Version 1” the live version?')).toBeInTheDocument();
        expect(screen.getByTestId('make-live-model')).toHaveTextContent('“Orders”');
        await user.click(screen.getByRole('button', { name: 'Make live' }));
        expect(republish).toHaveBeenCalledWith('app1', PUBLISHED.id);
        await waitFor(() => expect(success).toHaveBeenCalledWith('“Version 1” is live again.'));
    });
});
