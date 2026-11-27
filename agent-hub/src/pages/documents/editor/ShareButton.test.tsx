import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import ShareButton from './ShareButton';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
afterEach(() => vi.restoreAllMocks());

const DOC = { id: 'd1', name: 'Quote Acme', docType: 'quote', userId: 'me', sharing: { audience: 'private' as const } };

it('the owner shares an open document from its header, with the same dialog as the list', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => json(String(input instanceof Request ? input.url : input).endsWith('/principals')
        ? { users: [], groups: [] }
        : { sharing: { audience: 'private', sharedGroups: [], sharedUserIds: [], organizationId: 'o1' } }));
    render(withQueryClient(<ShareButton doc={DOC} currentUserId="me" />));
    const button = screen.getByRole('button', { name: 'Share' });
    expect(button).toHaveAttribute('title', 'Private: only you can open it');
    await userEvent.click(button);
    expect(await screen.findByRole('dialog', { name: 'Share Quote Acme' })).toBeInTheDocument();
});

it('someone else\'s document has no Share button', () => {
    render(withQueryClient(<ShareButton doc={DOC} currentUserId="you" />));
    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
});
