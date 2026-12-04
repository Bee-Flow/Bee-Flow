// The bell and its drawer (./NotificationCenter.tsx, ./notifications/NotificationDrawer.tsx): the bell's number is what
// waits for the member, the drawer lists Needs you, Running and Updates, a waiting line opens its assignment, and
// Escape closes the drawer. The network is the seam (a recording fetch); no module is mocked.
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { navigate } from '@/router/history';
import NotificationCenter from './NotificationCenter';

const NOW = new Date().toISOString();

function serve({ needs = [] as unknown[], unread = 0, approvals = { pending: 0 } as Record<string, number>, meetings = [] as unknown[], updates = null as unknown[] | null } = {}) {
    stubRecordingFetch(({ url }) => {
        const path = new URL(url, 'http://x').pathname;
        if (path === '/api/cowork') {
            return jsonResponse({ schedules: [
                { id: 'w1', title: 'Weekly digest', prompt: 'p', runCount: 2, lastRunAt: NOW, lastStatus: 'success', isActive: true, repeatInterval: 'weekly' },
                { id: 'r1', title: 'Inbox sorting', prompt: 'p', runCount: 2, lastRunAt: NOW, lastStatus: 'running', isActive: true, repeatInterval: 'daily' },
            ], maxSchedules: 10 });
        }
        if (path === '/api/cowork/needs-you') return jsonResponse({ needs });
        if (path === '/api/transcriptions') return jsonResponse({ transcriptions: meetings });
        if (path === '/api/automation/approvals/facets') return jsonResponse({ facets: { status: approvals } });
        if (path === '/api/notifications/unread-count') return jsonResponse({ count: unread });
        if (path === '/api/notifications') return jsonResponse({ notifications: updates ?? (unread ? [{ id: 'n1', title: 'Notes are ready', message: 'Overleg', category: 'info', read: false, created_at: NOW }] : []) });
        return jsonResponse({});
    });
}
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

const DECISION = { kind: 'decision', itemId: 'w1', title: 'Weekly digest', runId: 'run-1', since: null, reason: null, plan: null };

describe('the bell and its drawer', () => {
    it('carries the number that waits, and opens the drawer with Needs you, Running and Updates', async () => {
        serve({ needs: [DECISION], unread: 1 });
        const user = userEvent.setup();
        renderWithClient(<NotificationCenter variant="icon" />);
        const bell = await screen.findByRole('button', { name: 'Notifications, 1 waiting for you' });
        expect(within(bell).getByTestId('bell-count')).toHaveTextContent('1');
        await user.click(bell);
        const drawer = await screen.findByRole('dialog', { name: 'Notifications' });
        // It opens from the right, like the other panels.
        expect(drawer.className).toContain('modal-slide-in-right');
        expect(within(drawer).getByRole('heading', { name: 'Needs you (1)' })).toBeVisible();
        expect(within(drawer).getByText('Approve: send “Weekly digest”')).toBeVisible();
        expect(within(drawer).getByRole('heading', { name: 'Running (1)' })).toBeVisible();
        expect(within(drawer).getByText('Inbox sorting')).toBeVisible();
        expect(within(drawer).getByRole('heading', { name: 'Updates' })).toBeVisible();
        expect(await within(drawer).findByText('Notes are ready')).toBeVisible();
    });

    it('a waiting line opens its assignment and closes the drawer', async () => {
        serve({ needs: [DECISION] });
        const user = userEvent.setup();
        renderWithClient(<NotificationCenter variant="icon" />);
        await user.click(await screen.findByRole('button', { name: 'Notifications, 1 waiting for you' }));
        const drawer = await screen.findByRole('dialog', { name: 'Notifications' });
        await user.click(within(drawer).getByRole('button', { name: 'Review: Approve: send “Weekly digest”' }));
        expect(window.location.pathname).toBe('/app/cowork/w1');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull());
    });

    it('an approval that waits is a line that opens the Approvals page: two clicks from anywhere', async () => {
        serve({ approvals: { pending: 2 } });
        const user = userEvent.setup();
        renderWithClient(<NotificationCenter variant="icon" />);
        await user.click(await screen.findByRole('button', { name: 'Notifications, 2 waiting for you' }));
        const drawer = await screen.findByRole('dialog', { name: 'Notifications' });
        await user.click(within(drawer).getByRole('button', { name: 'Review: 2 approvals wait for you' }));
        expect(window.location.pathname).toBe('/app/approvals');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull());
    });

    it('keeps a way to the Approvals page for someone whose approvals are all decided, and for nobody else', async () => {
        serve({ approvals: { pending: 0, approved: 3 } });
        const user = userEvent.setup();
        const view = renderWithClient(<NotificationCenter variant="icon" />);
        await user.click(await screen.findByRole('button', { name: 'Notifications' }));
        const drawer = await screen.findByRole('dialog', { name: 'Notifications' });
        await user.click(await within(drawer).findByRole('button', { name: 'Approvals' }));
        expect(window.location.pathname).toBe('/app/approvals');
        view.unmount();

        serve();
        renderWithClient(<NotificationCenter variant="icon" />);
        await user.click(await screen.findByRole('button', { name: 'Notifications' }));
        const empty = await screen.findByRole('dialog', { name: 'Notifications' });
        await within(empty).findByText('No updates yet.');
        expect(within(empty).queryByRole('button', { name: 'Approvals' })).toBeNull();
    });

    it('a Cowork result is Cowork’s: its line is plain words, it names its assignment, and it opens there', async () => {
        serve({ updates: [{ id: 'n1', title: 'Your week', message: '- [ ] **Call Sam** about [the offer](https://example.com)\n- Order paper', category: 'cowork', task_id: 'w1', link: null, read: true, created_at: NOW }] });
        const user = userEvent.setup();
        renderWithClient(<NotificationCenter variant="icon" />);
        await user.click(await screen.findByRole('button', { name: 'Notifications' }));
        const drawer = await screen.findByRole('dialog', { name: 'Notifications' });
        await user.click(await within(drawer).findByText('Call Sam about the offer'));
        expect(await within(drawer).findByText('Weekly digest')).toBeVisible();
        expect(within(drawer).queryByText('Automation')).toBeNull();
        // The result itself is read as it was written: Markdown, not its marks.
        expect(within(drawer).getByRole('link', { name: 'the offer' })).toBeVisible();
        await user.click(within(drawer).getByRole('button', { name: 'Open in Cowork' }));
        expect(window.location.pathname).toBe('/app/cowork/w1');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull());
    });

    it('an assignment whose steps are being made is running too, and says what Bee does', async () => {
        stubRecordingFetch(({ url }) => jsonResponse(new URL(url, 'http://x').pathname === '/api/cowork'
            ? { schedules: [{ id: 'm1', title: 'New leads', prompt: 'p', runCount: 0, setup: { steps: 'wanted' }, planJob: { id: 'j', kind: 'make', status: 'running' } }], maxSchedules: 10 } : {}));
        const user = userEvent.setup();
        renderWithClient(<NotificationCenter variant="icon" />);
        await user.click(await screen.findByRole('button', { name: 'Notifications' }));
        const drawer = await screen.findByRole('dialog', { name: 'Notifications' });
        expect(await within(drawer).findByRole('heading', { name: 'Running (1)' })).toBeVisible();
        expect(within(drawer).getByText('Making and testing the steps')).toBeVisible();
    });

    it('lists the meetings being transcribed under Running, and one opens where it lives', async () => {
        serve({ meetings: [
            { id: 'm1', title: 'Overleg kantoorverhuizing', status: 'processing' },
            { id: 'm2', title: 'Kwartaalcijfers', status: 'processing', projectId: 'p1' },
            { id: 'm3', title: 'Weekstart', status: 'completed' },
        ] });
        const user = userEvent.setup();
        renderWithClient(<NotificationCenter variant="icon" />);
        await user.click(await screen.findByRole('button', { name: 'Notifications' }));
        const drawer = await screen.findByRole('dialog', { name: 'Notifications' });
        // The assignment on the go, and the two recordings still being transcribed; the finished meeting is not running.
        expect(await within(drawer).findByRole('heading', { name: 'Running (3)' })).toBeVisible();
        const running = within(within(drawer).getByTestId('notif-running'));
        expect(running.getAllByText('Transcribing')).toHaveLength(2);
        expect(running.queryByText('Weekstart')).toBeNull();
        await user.click(running.getByText('Kwartaalcijfers'));
        expect(window.location.pathname).toBe('/app/projects/p1/meetings/m2');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull());
        await user.click(screen.getByRole('button', { name: 'Notifications' }));
        await user.click(await screen.findByText('Overleg kantoorverhuizing'));
        expect(window.location.pathname).toBe('/app/meetings/m1');
    });

    it('with nothing waiting, an unread update is a dot, and Escape closes the drawer', async () => {
        serve({ unread: 1 });
        const user = userEvent.setup();
        renderWithClient(<NotificationCenter variant="icon" />);
        const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' });
        expect(within(bell).getByTestId('bell-dot')).toBeInTheDocument();
        await user.click(bell);
        await screen.findByRole('dialog', { name: 'Notifications' });
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull());
    });
    it('opens on the right, like the other panels, in the menu and beside the icon rail alike', async () => {
        serve({ needs: [], unread: 0 });
        const user = userEvent.setup();
        const inMenu = renderWithClient(<aside data-testid="sidebar"><NotificationCenter variant="icon" /></aside>);
        await user.click(await screen.findByRole('button', { name: /Notifications/ }));
        const drawer = await screen.findByRole('dialog', { name: 'Notifications' });
        expect(drawer.querySelector('[data-side="right"]')).not.toBeNull();
        expect(drawer.querySelector('[data-side="left"]')).toBeNull();
        expect(drawer.className).not.toContain('ml-[260px]');
        inMenu.unmount();
        renderWithClient(<nav data-testid="shell-rail"><NotificationCenter variant="icon" /></nav>);
        await user.click(await screen.findByRole('button', { name: /Notifications/ }));
        expect((await screen.findByRole('dialog', { name: 'Notifications' })).className).not.toContain('ml-14');
    });

    it('closes when the address changes, so it never stays over the next page', async () => {
        serve({ needs: [], unread: 0 });
        const user = userEvent.setup();
        renderWithClient(<NotificationCenter variant="icon" />);
        await user.click(await screen.findByRole('button', { name: /Notifications/ }));
        await screen.findByRole('dialog', { name: 'Notifications' });
        act(() => { navigate('/app/settings/notifications'); });
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull());
    });
});
