// Right-click on a chat row opens the same menu as its three-dot button, at the pointer, and does not open the chat.
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import ConvRow from './ConvRow';

const t = ((key: string, fallback?: string) => fallback || key) as TranslateFn;
const conv = { id: 'c1', title: 'Plan', updated_at: null } as unknown as React.ComponentProps<typeof ConvRow>['conv'];

describe('a chat row in the sidebar: right-click', () => {
    it('opens the row menu at the pointer, with the same items as the three-dot button', async () => {
        const selectConv = vi.fn();
        render(<ConvRow conv={conv} t={t} active={false} selectConv={selectConv} deleteConv={vi.fn()} onRenameConversation={vi.fn()} />);
        fireEvent.contextMenu(screen.getByTestId('conv-row-c1'), { clientX: 40, clientY: 60 });
        const rename = screen.getByRole('button', { name: /rename/i });
        const menu = rename.closest('.fixed') as HTMLElement;
        expect(menu.style.left).toBe('40px');
        expect(menu.style.top).toBe('60px');
        expect(screen.getByTestId('conv-delete-c1')).toBeTruthy();
        // A click inside the menu does not open the chat; choosing an item closes it.
        await userEvent.click(rename);
        expect(selectConv).not.toHaveBeenCalled();
        expect(screen.queryByTestId('conv-delete-c1')).toBeNull();
    });
});
