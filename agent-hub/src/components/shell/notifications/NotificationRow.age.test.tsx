import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NotificationRow from './NotificationRow';

const dutch = vi.hoisted(() => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
    locale: 'nl',
    resolvedLocale: 'nl',
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => dutch, default: () => dutch }));

const actions = { onActivate: vi.fn(), onDelete: vi.fn(), onNavigateLink: vi.fn(), onOpenResultInChat: vi.fn(), onOpenInDirectChat: vi.fn(), onReconnect: vi.fn() };

describe('the age of a notification', () => {
    it('is written in the language on screen', () => {
        const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000).toISOString();
        render(<NotificationRow n={{ id: 'n1', title: 'Klaar', message: 'm', category: 'info', read: false, created_at: fiveMinutesAgo } as never} index={0} isExpanded={false} actions={actions} />);
        expect(screen.getByText(/5 min/)).toBeTruthy();
        expect(screen.queryByText(/ago/)).toBeNull();
    });
});
