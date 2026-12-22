import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { authFetch, setDemoTransport } from '@/utils/helpers';
import EmailThreadExplorer from './EmailThreadExplorer';

const threadPath = '/threads/synthetic-thread/documents';
const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => setDemoTransport(null));

it('distinguishes loading, empty and failed detail, then retries by keyboard', async () => {
    let finish!: (response: Response) => void;
    const opening = new Promise<Response>((resolve) => { finish = resolve; });
    let attempts = 0;
    setDemoTransport(async (url) => {
        if (!url.endsWith(threadPath)) return json({ threads: [{ thread_id: 'synthetic-thread', message_count: 1 }] });
        if (url.includes('/kb/empty/')) return opening;
        if (++attempts === 1) return json({ error: 'Temporary failure' }, 500);
        return json({ documents: [{ id: 'doc-1', title: 'Synthetic reply' }] });
    });
    const user = userEvent.setup();
    const onOpenDoc = vi.fn();
    const { rerender } = renderWithClient(<EmailThreadExplorer kbId="empty" authFetch={authFetch} onOpenDoc={onOpenDoc} />);
    const first = await screen.findByRole('button', { name: /synthetic-thread/i });
    first.focus();
    await user.keyboard('{Enter}');
    expect(first).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText('Loading…')).toBeVisible();
    finish(json({ documents: [] }));
    expect(await screen.findByText('No messages in this thread.')).toBeVisible();

    rerender(<EmailThreadExplorer kbId="working" authFetch={authFetch} onOpenDoc={onOpenDoc} />);
    const second = await screen.findByRole('button', { name: /synthetic-thread/i });
    expect(second).toHaveAttribute('aria-expanded', 'false');
    second.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Could not load messages.')).toBeVisible();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Synthetic reply')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(onOpenDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'doc-1' }));
});

it('keeps a late detail response scoped to its knowledge base', async () => {
    let finish!: (response: Response) => void;
    const opening = new Promise<Response>((resolve) => { finish = resolve; });
    setDemoTransport(async (url) => {
        if (!url.endsWith(threadPath)) return json({ threads: [{ thread_id: 'synthetic-thread', message_count: 1 }] });
        if (url.includes('/kb/first/')) return opening;
        return json({ documents: [{ id: 'b', title: 'Second knowledge base' }] });
    });
    const user = userEvent.setup();
    const { rerender } = renderWithClient(<EmailThreadExplorer kbId="first" authFetch={authFetch} />);
    await user.click(await screen.findByRole('button', { name: /synthetic-thread/i }));
    expect(await screen.findByText('Loading…')).toBeVisible();
    rerender(<EmailThreadExplorer kbId="second" authFetch={authFetch} />);
    await user.click(await screen.findByRole('button', { name: /synthetic-thread/i }));
    expect(await screen.findByText('Second knowledge base')).toBeVisible();

    await act(async () => finish(json({ documents: [{ id: 'a', title: 'First knowledge base' }] })));
    expect(screen.queryByText('First knowledge base')).not.toBeInTheDocument();
    expect(screen.getByText('Second knowledge base')).toBeVisible();
});
