// A publication that waits for its check is followed by the header, so its end reaches the person
// with the publish dialog closed: a toast, the app read again when it went live, and a "Not
// published" badge with the sentence why when a late refusal (a red test, a stale code build) came.
// A publication the server stopped telling about ends too, in a sentence, never in silence.

import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { RoundProgress, WaitingApi, WaitingPublication } from '../../tests/goLiveApi';
import { usePendingPublication } from './usePendingPublication';
import type { SeenEnds } from './usePendingPublication';
import { PendingPublicationBadge } from './HeaderControls';
import { asBuilder } from '../../collab/buildRights.testkit';

import toast from '@/components/shared/Toast';

const t = ((_k: string, fallback?: unknown, values?: Record<string, unknown>) => String(fallback ?? '')
    .replace(/\{(\w+)\}/g, (_m, k: string) => String(values?.[k] ?? ''))) as TranslateFn;

const waiting: WaitingPublication = { state: 'waiting', since: '2026-12-11T10:00:00Z', endedAt: null, text: 'The check runs.', msg: { key: 'studio_golive.waiting_running', values: {} } };
const refused: WaitingPublication = {
    state: 'refused', since: waiting.since, endedAt: '2026-12-11T10:01:00Z',
    text: 'The app was not published. The code build is older than the draft.', msg: { key: 'none.here', values: {} },
};
const round = (done: number): RoundProgress => ({ running: true, done, total: 4, startedAt: null });

/** What this browser has said, in memory. */
const memorySeen = (): SeenEnds => { const m = new Map<string, string>(); return { get: (id) => m.get(id) ?? null, set: (id, at) => { m.set(id, at); return true; } }; };

/** A server that answers the given states in turn, the last one for good. */
function server(...answers: Array<{ waiting: WaitingPublication | null; round: RoundProgress | null }>): WaitingApi {
    let i = 0;
    return { waiting: vi.fn(async () => answers[Math.min(i++, answers.length - 1)]) };
}

beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(toast, 'success').mockImplementation(() => 0);
    vi.spyOn(toast, 'error').mockImplementation(() => 0);
});

describe('usePendingPublication', () => {
    it('follows after Publish was told to wait, and a late refusal is said with the dialog closed', async () => {
        const api = server({ waiting: null, round: null }, { waiting, round: round(1) }, { waiting: refused, round: null });
        const onPublished = vi.fn();
        const { result } = renderHook(() => usePendingPublication({ appId: 'a1', t, onPublished, api, intervalMs: 10, seen: memorySeen() }));
        expect(result.current.following).toBe(false);
        act(() => result.current.follow());
        await waitFor(() => expect(result.current.status?.state).toBe('refused'));
        expect(result.current.following).toBe(false);
        expect(toast.error).toHaveBeenCalledWith(refused.text);
        expect(onPublished).not.toHaveBeenCalled();
    });

    it('says it went live and reads the app again', async () => {
        const published: WaitingPublication = { ...refused, state: 'published', text: 'The app is published.', publishedVersion: 9 };
        const api = server({ waiting, round: round(2) }, { waiting: published, round: null });
        const onPublished = vi.fn();
        const { result } = renderHook(() => usePendingPublication({ appId: 'a1', t, onPublished, api, intervalMs: 10, seen: memorySeen() }));
        // The editor opened on an app whose publication still waits: it follows by itself.
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('The app is published.'));
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        // What the dialog asked for once live (its Nextcloud menu choice) runs then, once.
        const after = vi.fn();
        const next = renderHook(() => usePendingPublication({ appId: 'a2', t, api: server({ waiting, round: round(1) }, { waiting: published, round: null }), intervalMs: 10, seen: memorySeen() }));
        act(() => next.result.current.follow({ onPublished: after }));
        await waitFor(() => expect(after).toHaveBeenCalledTimes(1));
        expect(result.current.status?.state).toBe('published');
    });

    it('a publication the server no longer knows ended: the check stopped, publish again', async () => {
        const api = server({ waiting: null, round: null });
        const { result } = renderHook(() => usePendingPublication({ appId: 'a1', t, api, intervalMs: 10, seen: memorySeen() }));
        act(() => result.current.follow());
        await waitFor(() => expect(result.current.following).toBe(false));
        expect(result.current.status?.state).toBe('refused');
        expect(toast.error).toHaveBeenCalledWith('The check stopped before its end, so the app was not published. Publish again to try once more.');
        expect(toast.success).not.toHaveBeenCalled();
    });

    it('a publication that waits while no check runs for it ends after a while, said once however slow the reads', async () => {
        const idle = { waiting, round: { running: false, done: 0, total: 4, startedAt: null } };
        let slow = true;
        const api: WaitingApi = { waiting: vi.fn(async () => { if (slow) { slow = false; await new Promise((r) => setTimeout(r, 60)); } return idle; }) };
        const { result } = renderHook(() => usePendingPublication({ appId: 'a1', t, api, intervalMs: 5, graceMs: 30, seen: memorySeen() }));
        act(() => result.current.follow());
        await waitFor(() => expect(result.current.status?.state).toBe('refused'));
        await new Promise((r) => setTimeout(r, 40));
        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(result.current.following).toBe(false);
    });

    it('a refusal that came while the editor was closed is said when it opens, once; dismiss clears it', async () => {
        const seen = memorySeen();
        const api = server({ waiting: refused, round: null });
        const first = renderHook(() => usePendingPublication({ appId: 'a1', t, api, intervalMs: 10, seen }));
        await waitFor(() => expect(first.result.current.status?.state).toBe('refused'));
        expect(toast.error).toHaveBeenCalledTimes(1);
        act(() => first.result.current.dismiss());
        expect(first.result.current.status).toBeNull();
        first.unmount();
        const again = renderHook(() => usePendingPublication({ appId: 'a1', t, api, intervalMs: 10, seen }));
        await new Promise((r) => setTimeout(r, 20));
        expect(again.result.current.status).toBeNull();
        expect(toast.error).toHaveBeenCalledTimes(1);
    });

    it('a builder, who does not publish, opens the editor without asking about a waiting publication', async () => {
        const api = server({ waiting: refused, round: null });
        const { result } = renderHook(() => usePendingPublication({ appId: 'a1', t, api, intervalMs: 10, seen: memorySeen() }), { wrapper: ({ children }) => asBuilder(children) });
        await new Promise((r) => setTimeout(r, 20));
        expect(api.waiting).not.toHaveBeenCalled();
        expect(result.current.status).toBeNull();
    });
});

describe('PendingPublicationBadge', () => {
    it('says the check runs and how far, then "Not published" with the sentence why', async () => {
        const onOpen = vi.fn();
        const { rerender } = render(<PendingPublicationBadge pending={{ following: true, status: waiting, round: round(3) }} onOpen={onOpen} />);
        expect(screen.getByTestId('publish-pending')).toHaveTextContent('Check runs · 3 of 4');
        rerender(<PendingPublicationBadge pending={{ following: false, status: refused, round: null }} onOpen={onOpen} />);
        const badge = screen.getByRole('button', { name: /Not published/ });
        expect(badge).toHaveAttribute('title', refused.text);
        badge.click();
        expect(onOpen).toHaveBeenCalled();
        rerender(<PendingPublicationBadge pending={{ following: false, status: null, round: null }} onOpen={onOpen} />);
        expect(screen.queryByTestId('publish-refused')).toBeNull();
    });
});
