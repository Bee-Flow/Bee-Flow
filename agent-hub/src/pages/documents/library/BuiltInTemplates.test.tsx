import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import type { LibraryRow } from '../documentQueries';
import BuiltInTemplates from './BuiltInTemplates';
import LibraryList, { type LibraryListProps } from './LibraryList';

const STARTERS = [
    { id: 'proposal', name: 'Quote', docType: 'quote', settings: { contract: { parameters: [{ key: 'a' }, { key: 'b' }] } } },
    { id: 'letter', name: 'Letter', docType: 'letter', settings: { contract: { parameters: [{ key: 'a' }] } } },
];
afterEach(() => vi.restoreAllMocks());

it('lists the built-in templates; choosing one starts a document from it', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ starters: STARTERS }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const onUse = vi.fn();
    render(withQueryClient(<BuiltInTemplates locale="en" busy={false} onUse={onUse} />));
    const region = await screen.findByRole('region', { name: 'Built-in templates' });
    await userEvent.click(within(region).getByRole('button', { name: /Quote/ }));
    expect(onUse).toHaveBeenCalledWith(STARTERS[0]);
    expect(within(region).getByRole('button', { name: /Letter/ })).toBeInTheDocument();
});

it('the Templates view has its own empty state, which offers to make a template', async () => {
    const onCreate = vi.fn();
    const props: LibraryListProps = {
        rows: [] as LibraryRow[], people: {}, currentUserId: 'me', status: 'ok', refreshing: false, archivedView: false, filtered: false,
        selection: [], onSelect: vi.fn(), onOpen: vi.fn(), onDuplicate: vi.fn(), onArchive: vi.fn(async () => undefined),
        onUnarchive: vi.fn(), onRetry: vi.fn(), onCreate, busyId: null, view: 'template',
    };
    render(<LibraryList {...props} />);
    expect(screen.getByText('No templates of your own yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Make a template' }));
    expect(onCreate).toHaveBeenCalled();
});
