import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import LibraryList, { type LibraryListProps } from './LibraryList';
import type { LibraryRow } from '../documentQueries';

/**
 * A template a Solution stage manages: the server refuses its archive, so the
 * row offers no Archive and cannot be selected for a bulk action. An ordinary
 * template of the same owner still can. A row's actions sit in its menu.
 */

const now = new Date().toISOString();
const managed: LibraryRow = { id: 't1', name: 'Stage offer', userId: 'me', docType: 'designed', kind: 'template', managed: true, updatedAt: now };
const free: LibraryRow = { id: 't2', name: 'Own offer', userId: 'me', docType: 'designed', kind: 'template', managed: false, updatedAt: now };

function props(rows: LibraryRow[]): LibraryListProps {
    return {
        rows, people: {}, currentUserId: 'me', status: 'ok', refreshing: false, archivedView: false, filtered: false,
        selection: [], onSelect: vi.fn(), onOpen: vi.fn(), onDuplicate: vi.fn(), onArchive: vi.fn(async () => undefined),
        onUnarchive: vi.fn(), onRetry: vi.fn(), onCreate: vi.fn(), busyId: null,
    };
}

/** The labels of a row's menu, opened. */
async function menuOf(name: string): Promise<string[]> {
    await userEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
    const items = screen.getAllByRole('menuitem').map((m) => m.textContent || '');
    await userEvent.keyboard('{Escape}');
    return items;
}

it('a managed template offers neither Archive nor a selection box; an ordinary one does', async () => {
    render(<LibraryList {...props([managed, free])} />);
    const stage = screen.getByTestId('library-row-t1');
    expect(await menuOf('Stage offer')).not.toContain('Archive');
    expect(within(stage).queryByRole('checkbox')).not.toBeInTheDocument();
    const own = screen.getByTestId('library-row-t2');
    expect(await menuOf('Own offer')).toContain('Archive');
    expect(within(own).getByRole('checkbox', { name: 'Select Own offer' })).toBeInTheDocument();
});

it('an organisation admin sees no Archive on a managed team template either', async () => {
    render(<LibraryList {...props([{ ...managed, userId: 'someone', visibility: 'team' }])} orgAdmin />);
    expect(await menuOf('Stage offer')).not.toContain('Archive');
});

it('offers a template file download on designed documents and templates, not on pages', async () => {
    const onExport = vi.fn();
    const doc: LibraryRow = { id: 'd1', name: 'Notes', userId: 'me', docType: 'page', kind: 'document', updatedAt: now };
    render(<LibraryList {...props([free, doc])} onExport={onExport} />);
    expect(await menuOf('Notes')).not.toContain('Template file');
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Own offer' }));
    // The name alone does not say what it does: the tooltip does.
    expect(screen.getByRole('menuitem', { name: 'Template file' })).toHaveAttribute('title', expect.stringContaining('.bftemplate'));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Template file' }));
    expect(onExport).toHaveBeenCalledWith(free);
});

it('a row says Shared for some people and Organisation for everyone, from the audience the server sends', () => {
    const doc = (id: string, audience: LibraryRow['audience']): LibraryRow => ({ id, name: `Doc ${id}`, userId: 'me', docType: 'page', kind: 'document', visibility: audience === 'private' ? 'private' : 'team', audience, updatedAt: now });
    render(<LibraryList {...props([doc('a', 'restricted'), doc('b', 'organisation'), doc('c', 'private')])} />);
    expect(screen.getByTestId('library-row-a')).toHaveTextContent('Shared');
    expect(screen.getByTestId('library-row-a')).not.toHaveTextContent('Organisation');
    expect(screen.getByTestId('library-row-b')).toHaveTextContent('Organisation');
    expect(screen.getByTestId('library-row-c')).not.toHaveTextContent(/Shared|Organisation/);
});

it('a row is the standard list row: its name opens it, its menu shares it, and the selection box is there for bulk actions', async () => {
    const p = { ...props([free]), onShare: vi.fn() };
    render(<LibraryList {...p} />);
    await userEvent.click(screen.getByRole('button', { name: 'Own offer' }));
    expect(p.onOpen).toHaveBeenCalledWith(free);
    expect(await menuOf('Own offer')).toEqual(['Share', 'Make a copy', 'Archive']);
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Own offer' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Share' }));
    expect(p.onShare).toHaveBeenCalledWith(free);
});
