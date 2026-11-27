import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import NotificationDrawer from './NotificationDrawer';
import { ageGroupOf } from './notificationAge';

/**
 * The drawer's Updates (LOSS-AUDIT 2.26, 2.27): an "Unread only" filter, and
 * the list grouped by age (Today, Earlier this week, Older), as the inbox
 * popover had them before the bell became a drawer.
 */
const now = new Date();
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const NOTES = [
    { id: 'n1', title: 'Notes are ready', message: 'm', category: 'info', read: false, created_at: now.toISOString() },
    { id: 'n2', title: 'Reply in Office move', message: 'm', category: 'info', read: true, created_at: daysAgo(3) },
    { id: 'n3', title: 'Old reminder', message: 'm', category: 'info', read: false, created_at: daysAgo(30) },
];
const actions = { onActivate: vi.fn(), onDelete: vi.fn(), onNavigateLink: vi.fn(), onOpenResultInChat: vi.fn(), onOpenInDirectChat: vi.fn(), onReconnect: vi.fn() };

function renderDrawer(notifications = NOTES) {
    render(
        <NotificationDrawer
            open onClose={vi.fn()} waiting={[]} otherApprovals={0} running={[]} notifications={notifications as never}
            unreadCount={2} loading={false} expandedId={null} actions={actions} onMarkAllRead={vi.fn()}
            onOpenAssignment={vi.fn()} onOpenApprovals={vi.fn()}
        />,
    );
    return screen.getByTestId('notif-updates');
}

describe('the drawer\'s Updates', () => {
    it('groups the updates by age', () => {
        const updates = renderDrawer();
        expect(within(within(updates).getByRole('group', { name: 'Today' })).getByText('Notes are ready')).toBeTruthy();
        expect(within(within(updates).getByRole('group', { name: 'Earlier this week' })).getByText('Reply in Office move')).toBeTruthy();
        expect(within(within(updates).getByRole('group', { name: 'Older' })).getByText('Old reminder')).toBeTruthy();
    });

    it('"Unread only" leaves out what was read, and says so when nothing is left', async () => {
        const user = userEvent.setup();
        const updates = renderDrawer();
        await user.click(within(updates).getByRole('button', { name: 'Unread only' }));
        expect(within(updates).queryByText('Reply in Office move')).toBeNull();
        expect(within(updates).getByText('Notes are ready')).toBeTruthy();
        expect(within(updates).getByText('Old reminder')).toBeTruthy();
    });

    it('says there is nothing unread rather than nothing at all', async () => {
        const user = userEvent.setup();
        const updates = renderDrawer([NOTES[1]]);
        await user.click(within(updates).getByRole('button', { name: 'Unread only' }));
        expect(within(updates).getByText('No unread updates.')).toBeTruthy();
    });

    it('offers no filter while there are no updates', () => {
        const updates = renderDrawer([]);
        expect(within(updates).queryByRole('button', { name: 'Unread only' })).toBeNull();
    });

    it('reads a date it cannot parse as older', () => {
        expect(ageGroupOf('not a date', now)).toBe('older');
        expect(ageGroupOf(null, now)).toBe('older');
    });
});
