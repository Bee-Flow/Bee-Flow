// What the library's tests do with a row and the toolbar: a row's actions sit
// in its menu, the archive is a choice of the Home filter, and the Kind filter
// lists what this reader can filter on.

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

/** The archive: a choice of the Home filter. */
export async function showArchive(u: User): Promise<void> {
    await u.selectOptions(await screen.findByRole('combobox', { name: 'Home' }), 'archived');
}

/** The values the Kind filter offers. */
export function kinds(): Array<string | null> {
    return within(screen.getByRole('combobox', { name: 'Kind' })).getAllByRole('option').map((o) => o.getAttribute('value'));
}
