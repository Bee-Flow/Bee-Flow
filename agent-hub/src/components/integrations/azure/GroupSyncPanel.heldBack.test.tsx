/**
 * The group sync says in plain words what happens when someone leaves, and a
 * run the brake on mass removal held back shows what it would have removed,
 * with one action to apply it anyway.
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import GroupSyncPanel from './GroupSyncPanel';

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => ({
    ok: status >= 200 && status < 300, status,
    json: async () => body, text: async () => JSON.stringify(body),
    headers: new Headers({ 'content-type': 'application/json' }),
});

const READ = (heldBack: { removals: number; memberships: number } | null) => ({
    directoryConfigured: true,
    status: { lastSyncAt: '2026-11-27T09:00:00.000Z', lastSyncResult: 'success', syncedGroups: 2, syncedUsers: 0, errorCount: 0, heldBack },
    settings: { destructiveSync: true, autoActivateUsers: true, periodicSync: false, syncIntervalHours: 6 },
});

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const mount = () => renderWithClient(<GroupSyncPanel user={{ organizationId: 'org1' }} />);

describe('GroupSyncPanel: leaving people and the brake', () => {
    it('names the removal switch in plain words and says accounts are never deleted', async () => {
        fetchMock.mockResolvedValue(json(READ(null)));
        mount();
        expect(await screen.findByText('Remove people from Bee Flow groups when they leave the group in Microsoft 365')).toBeInTheDocument();
        expect(screen.getByText(/The sync never deletes or blocks a Bee Flow account/)).toBeInTheDocument();
        expect(screen.queryByText('Destructive sync')).toBeNull();
        expect(screen.queryByText('Nothing was removed')).toBeNull();
    });

    it('shows what the last run held back and applies it only when the admin confirms', async () => {
        fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => (init?.method === 'POST'
            ? json({ ok: true, synced: { groups: 2, users: 0 }, details: [] })
            : json(READ({ removals: 87, memberships: 95 }))));
        mount();
        expect(await screen.findByText('Nothing was removed')).toBeInTheDocument();
        expect(screen.getByText(/would take away 87 of 95 group memberships/)).toBeInTheDocument();
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'The change is right: remove them' }));
        const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
        expect(JSON.parse(String((post?.[1] as RequestInit).body))).toEqual({ confirmRemovals: true });
        expect(await screen.findByText(/Sync completed/)).toBeInTheDocument();
        expect(screen.queryByText('Nothing was removed')).toBeNull();
    });
});
