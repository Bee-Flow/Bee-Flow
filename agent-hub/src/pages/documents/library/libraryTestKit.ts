// What the library's tests do with a row and the toolbar: a row's actions sit
// in its menu, the archive is a choice of the Home filter, and the Kind filter
// (a row of type chips) lists what this reader can filter on.

import { screen, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

type User = ReturnType<typeof userEvent.setup>;

/** The labels in a row's menu, which is closed again afterwards. */
export async function rowActions(u: User, name: string): Promise<string[]> {
    await u.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
    const items = screen.getAllByRole('menuitem').map((m) => m.textContent || '');
    await u.keyboard('{Escape}');
    return items;
}

/** Choose an action from a row's menu. */
export async function rowAction(u: User, name: string, item: string): Promise<void> {
    await u.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
    await u.click(await screen.findByRole('menuitem', { name: item }));
}

/** Open the Filter panel (Home, sort, category, folder), unless it is open already. */
export async function openFilter(u: User): Promise<void> {
    if (screen.queryByRole('dialog', { name: 'Filter documents' })) return;
    await u.click(await screen.findByTestId('documents-filter-button'));
}

/** One of the Filter panel's choices, by its name ("Home", "Sort", "Folder"). */
export async function filterChoice(u: User, name: string): Promise<HTMLElement> {
    await openFilter(u);
    return within(await screen.findByRole('dialog', { name: 'Filter documents' })).findByRole('combobox', { name });
}

/** The archive: a choice of the Home filter. */
export async function showArchive(u: User): Promise<void> {
    await u.selectOptions(await filterChoice(u, 'Home'), 'archived');
}

/** The values the Kind filter offers: its type chips ('' for all of them). */
export function kinds(): Array<string | null> {
    return within(screen.getByRole('group', { name: 'Kind' })).getAllByRole('button').map((b) => (b.getAttribute('data-testid') || '').replace('documents-type-', '').replace(/^all$/, ''));
}

/** Choose a kind from the type chips. */
export async function chooseKind(u: User, value: string): Promise<void> {
    await u.click(within(screen.getByRole('group', { name: 'Kind' })).getByTestId(`documents-type-${value}`));
}
