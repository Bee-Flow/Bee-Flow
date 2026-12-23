import { StrictMode } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SidebarActions } from './SidebarChrome';
import { WorkspaceSwitch } from './ShellRail';

const t = (key: string, fallback?: string) => fallback ?? key;

describe('sidebar keyboard navigation', () => {
    it.each([true, false])('keeps focus and uses the latest search action when the menu updates (open=%s)', async (isOpen) => {
        const user = userEvent.setup();
        const newChat = vi.fn();
        const firstSearch = vi.fn();
        const nextSearch = vi.fn();
        const { rerender } = render(
            <StrictMode><SidebarActions t={t} isOpen={isOpen} onNewChat={newChat} onOpenSearch={firstSearch} /></StrictMode>,
        );
        await user.tab();
        expect(screen.getByRole('button', { name: 'New chat' })).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(newChat).toHaveBeenCalledTimes(1);

        await user.tab();
        const search = screen.getByRole('button', { name: /^Search/ });
        expect(search).toHaveFocus();
        expect(search).toHaveAttribute('aria-haspopup', 'dialog');
        expect(search).toHaveAttribute('aria-keyshortcuts', 'Control+K Meta+K');
        if (!isOpen) expect(within(search).getByTestId('rail-tooltip')).toHaveStyle({ left: '10px' });

        const translated = (key: string, fallback?: string) => key === 'shell.search' ? 'Zoeken' : t(key, fallback);
        rerender(<StrictMode><SidebarActions t={translated} isOpen={isOpen} onOpenSearch={nextSearch} /></StrictMode>);
        expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull();
        expect(search).toHaveAccessibleName(/^Zoeken/);
        expect(search).toHaveFocus();
        await user.keyboard(' ');
        expect(firstSearch).not.toHaveBeenCalled();
        expect(nextSearch).toHaveBeenCalledTimes(1);
    });

    it.each(['header', 'rail'] as const)('updates the current workspace and available destinations in the %s', async (layout) => {
        const user = userEvent.setup();
        const chat = { key: 'chats', onSelect: vi.fn() } as const;
        const studio = { key: 'studio', onSelect: vi.fn() } as const;
        const admin = { key: 'admin', onSelect: vi.fn() } as const;
        const { rerender } = render(<WorkspaceSwitch t={t} value="chats" sides={[chat, studio, admin]} layout={layout} />);

        await user.tab();
        await user.keyboard('{Enter}');
        expect(chat.onSelect).not.toHaveBeenCalled();
        await user.tab();
        await user.tab();
        const button = screen.getByRole('button', { name: 'Admin' });
        expect(button).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(admin.onSelect).toHaveBeenCalledTimes(1);

        rerender(<WorkspaceSwitch t={t} value="admin" sides={[chat, admin]} layout={layout} />);
        expect(screen.queryByRole('button', { name: 'Studio' })).toBeNull();
        expect(button).toHaveAttribute('aria-current', 'page');
        expect(button).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(admin.onSelect).toHaveBeenCalledTimes(1);
        await user.tab({ shift: true });
        await user.keyboard(' ');
        expect(chat.onSelect).toHaveBeenCalledTimes(1);

        rerender(<WorkspaceSwitch t={t} value="chats" sides={[chat]} layout={layout} />);
        expect(screen.queryByRole('group')).toBeNull();
    });
});
