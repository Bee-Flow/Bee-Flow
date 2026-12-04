import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MessageAttachments from './MessageAttachments';

describe('MessageAttachments open button', () => {
    it('shows no Open button without documentId', () => {
        const msg = { id: 'm1', attachments: [{ name: 'a.xlsx', type: 'application/vnd.ms-excel' }] };
        render(<MessageAttachments msg={msg} isUser setLightboxImage={() => {}} />);
        expect(screen.queryByRole('button', { name: /open/i })).toBeNull();
    });

    it('dispatches the open-side event when clicked', async () => {
        const seen = vi.fn((e: Event) => e.preventDefault());
        window.addEventListener('beeflow:open-document-side', seen);
        const msg = { id: 'm1', attachments: [{ name: 'a.xlsx', documentId: 'd1' }] };
        render(<MessageAttachments msg={msg} isUser setLightboxImage={() => {}} />);
        await userEvent.click(screen.getByRole('button', { name: 'Open a.xlsx' }));
        expect(screen.getByRole('button', { name: 'Open a.xlsx' }).textContent).toBe('Open');
        window.removeEventListener('beeflow:open-document-side', seen);
        expect(seen).toHaveBeenCalledTimes(1);
        expect((seen.mock.calls[0][0] as CustomEvent<{ id: string }>).detail.id).toBe('d1');
    });
});

describe('MessageAttachments name', () => {
    it('a long file name wraps to a second line before it is cut', () => {
        const name = 'Geschiedenis-van-de-kunstmatige-intelligentie-2026.pptx';
        const msg = { id: 'm1', attachments: [{ name, storageKey: `users/u1/uploads/1_${name}`, url: `/api/storage/file/users/u1/uploads/1_${name}` }] };
        render(<MessageAttachments msg={msg} isUser setLightboxImage={() => {}} />);
        const el = screen.getByTestId('attachment-name-open');
        expect(el).toHaveClass('line-clamp-2');
        expect(el).not.toHaveClass('truncate');
    });
});

describe('MessageAttachments read state', () => {
    it('says what the chat could read of each file', () => {
        const msg = { id: 'm1', attachments: [
            { name: 'plan.pdf', type: 'application/pdf', read: { state: 'read', pages: 32 } },
            { name: 'scan.pdf', type: 'application/pdf', read: { state: 'unreadable' } },
            { name: 'old.pdf', type: 'application/pdf' },
        ] };
        render(<MessageAttachments msg={msg} isUser={false} setLightboxImage={() => {}} />);
        const states = screen.getAllByTestId('attachment-read-state').map(n => n.textContent);
        expect(states).toEqual(['Read 32 pages', "Couldn't be read"]);
    });
});

describe('MessageAttachments picture', () => {
    it('shows an attached picture whole: a logo is not cut to "Volt…"', () => {
        const msg = { id: 'm1', attachments: [{ name: 'logo.png', type: 'image/png', url: '/api/storage/file/users/u1/uploads/l.png' }] };
        render(<MessageAttachments msg={msg} isUser setLightboxImage={() => {}} />);
        const img = screen.getByRole('img', { name: 'logo.png' });
        expect(img.className).toContain('object-contain');
        expect(img.className).not.toContain('object-cover');
    });
});
