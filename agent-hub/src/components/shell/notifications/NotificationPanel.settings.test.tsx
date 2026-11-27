import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import NotificationPanel from './NotificationPanel';
import type { NotificationRowActions } from './NotificationRow';

// The bell panel links to what rings it: Settings → Notifications.

const panel = (onOpenSettings?: () => void) => render(
    <NotificationPanel
        isMobile={false} isIcon notifications={[]} unreadCount={0} loading={false}
        filter="all" setFilter={vi.fn()} onMarkAllRead={vi.fn()} expandedId={null}
        actions={{} as NotificationRowActions} onOpenSettings={onOpenSettings}
    />,
);

describe('NotificationPanel — settings gear', () => {
    it('opens the notification settings', async () => {
        const onOpenSettings = vi.fn();
        const user = userEvent.setup();
        panel(onOpenSettings);
        await user.click(screen.getByRole('button', { name: 'Notification settings' }));
        expect(onOpenSettings).toHaveBeenCalled();
    });

    it('shows no gear outside the app shell', () => {
        panel();
        expect(screen.queryByTestId('notification-settings')).toBeNull();
    });
});
