import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import AddStepMenu from './AddStepMenu';
import { partial, stub } from '@/test/mocks';
import type { ComponentProps } from 'react';

const CATALOG = {
    apps: [
        {
            id: 'google-drive',
            label: 'Google Drive',
            available: true,
            actions: [
                { name: 'drive_search', label: 'drive search', description: 'Search for files', integrationId: 'google-drive', sideEffect: false },
                { name: 'drive_list_files', label: 'drive list files', description: 'List files', integrationId: 'google-drive', sideEffect: false },
            ],
        },
        {
            id: 'gmail',
            label: 'Gmail',
            available: true,
            actions: [{ name: 'gmail_read', label: 'gmail read', description: 'Read an email', integrationId: 'gmail', sideEffect: false }],
        },
    ],
};

const renderApps = () => {
    const onAdd = vi.fn();
    const { container } = render(<AddStepMenu scope={{ catalog: CATALOG }} showSearch={false} onAdd={onAdd} />);
    return { onAdd, container };
};

/** Text of the row, in DOM order, so "which side is the chevron on" is testable. */
function rowOrder(el: HTMLElement) {
    return [...el.querySelectorAll('svg, span')]
        .map(n => (n.tagName.toLowerCase() === 'svg' ? 'CHEVRON' : n.textContent.trim()))
        .filter(Boolean);
}

/** The Drive app's disclosure row, by the short name the tree now shows. */
const openDrive = () => screen.getAllByRole('button').find(b => b.textContent.includes('Drive'));

describe('AddStepMenu — apps tree', () => {
    beforeEach(cleanup);

    it('expands a category from a chevron that LEADS the row', () => {
        renderApps();
        const category = screen.getAllByRole('button').find(b => b.textContent.includes('Google Workspace'))
            || screen.getAllByRole('button')[0];
        expect(rowOrder(category)[0]).toBe('CHEVRON');
    });

    it('a nested app row puts its chevron on the SAME side as the category (BFSF-337)', async () => {
        const user = userEvent.setup();
        // It used to sit after the action count, on the far right, so drilling
        // one level deeper moved the click target across the whole panel.
        renderApps();
        const categories = screen.getAllByRole('button');
        await user.click(categories[0]);

        const appRow = openDrive();
        expect(appRow).toBeTruthy();
        const order = rowOrder(appRow!);
        expect(order[0]).toBe('CHEVRON');
        // …and the count stays on the right, where it was.
        expect(order[order.length - 1]).toBe('2');
    });

    it('names the app without the vendor word the category row already shows', async () => {
        const user = userEvent.setup();
        renderApps();
        await user.click(screen.getAllByRole('button')[0]);
        // 'Google Drive' sat directly under a row reading 'Google Workspace'.
        expect(screen.getByText('Drive')).toBeTruthy();
        expect(screen.queryByText('Google Drive')).toBeNull();
    });

    it('the app chevron still toggles its actions', async () => {
        const user = userEvent.setup();
        renderApps();
        await user.click(screen.getAllByRole('button')[0]);
        expect(screen.queryByText('Search')).toBeNull();
        await user.click(openDrive()!);
        // The catalog labels these 'drive search' / 'drive list files' — the
        // raw tool name — so the shared prefix comes off for display.
        expect(screen.getByText('Search')).toBeTruthy();
        expect(screen.getByText('List files')).toBeTruthy();
        expect(screen.queryByText('drive search')).toBeNull();
    });

    it('shows what each action does, not just its name', async () => {
        const user = userEvent.setup();
        renderApps();
        await user.click(screen.getAllByRole('button')[0]);
        await user.click(openDrive()!);
        expect(screen.getByText('Search for files')).toBeTruthy();
        expect(screen.getByText('List files', { selector: 'div.truncate' })).toBeTruthy();
    });

    it('clicking an action adds it — with the FULL label on the payload', async () => {
        const user = userEvent.setup();
        const { onAdd } = renderApps();
        await user.click(screen.getAllByRole('button')[0]);
        await user.click(openDrive()!);
        await user.click(screen.getByText('Search'));
        // The node lands on a canvas with no app row above it, so the step it
        // creates keeps the catalog's own name for the action.
        expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({
            kind: 'integration_action', tool: 'drive_search', label: 'drive search',
        }));
    });

    it('the quick-add "+" is separate from the disclosure and adds the primary action', async () => {
        const user = userEvent.setup();
        const { onAdd } = renderApps();
        await user.click(screen.getAllByRole('button')[0]);
        await user.click(screen.getByTitle('Add Google Drive'));
        expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ tool: 'drive_search', label: 'Google Drive' }));
        // Adding must not have expanded the row.
        expect(screen.queryByText('drive list files')).toBeNull();
    });
});

/**
 * A step whose preconditions the current graph doesn't meet (today: the form
 * pages, which need a form trigger). It stays on the list so the author can
 * see it exists and read why it isn't available — but it must not be
 * addable by any route (BFSF-348).
 */
describe('AddStepMenu — a step the graph cannot accept', () => {
    beforeEach(cleanup);

    const renderFlow = (extra = { hasFormTrigger: false }) => {
        const onAdd = vi.fn();
        render(<AddStepMenu scope={{ catalog: { apps: [] }, ...extra }} showSearch onAdd={onAdd} />);
        return onAdd;
    };
    const formRow = () => screen.getAllByText(/Form: ask for more info/i)[0].closest('[role="button"]');

    it('is listed, explains itself, and is marked disabled', () => {
        renderFlow();
        const row = formRow();
        expect(row!.getAttribute('aria-disabled')).toBe('true');
        expect(row!.getAttribute('title')).toMatch(/form/i);
        expect(row!.textContent).toMatch(/switch the trigger/i);
    });

    it('does nothing on click, Enter or Space', async () => {
        const user = userEvent.setup();
        const onAdd = renderFlow();
        const row = formRow();
        await user.click(row!);
        fireEvent.keyDown(row!, { key: 'Enter' });
        fireEvent.keyDown(row!, { key: ' ' });
        expect(onAdd).not.toHaveBeenCalled();
    });

    it('is not draggable onto the canvas either', () => {
        renderFlow();
        expect(formRow()!.getAttribute('draggable')).toBeNull();
    });

    /**
     * BFSF-348 remainder — the "Suggested next" / "Frequently used" rows were
     * built by the caller and rendered straight through, so they never met
     * `gated()`. Reaching for the same step from the top of the very same
     * menu still added it and still produced the guaranteed
     * `form_page.no_form_trigger` save error.
     */
    it('gates the Suggested / Frequently used rows too, not just the categories', async () => {
        const user = userEvent.setup();
        const reco = [{ key: 'form_page', Icon: () => null, label: 'Form: ask for more info', payload: { kind: 'form_page', mode: 'input', label: 'Ask for more info' } }];
        const onAdd = vi.fn();
        render(<AddStepMenu scope={{ catalog: { apps: [] }, hasFormTrigger: false, suggested: reco }} showSearch onAdd={onAdd} />);
        const row = screen.getAllByText(/Form: ask for more info/i)[0].closest('[role="button"]');
        expect(row!.getAttribute('aria-disabled')).toBe('true');
        await user.click(row!);
        expect(onAdd).not.toHaveBeenCalled();
    });

    it('leaves the reco rows addable when a form trigger exists', async () => {
        const user = userEvent.setup();
        const reco = [{ key: 'form_page', Icon: () => null, label: 'Form: ask for more info', payload: { kind: 'form_page', mode: 'input', label: 'Ask for more info' } }];
        const onAdd = vi.fn();
        render(<AddStepMenu scope={{ catalog: { apps: [] }, hasFormTrigger: true, suggested: reco }} showSearch onAdd={onAdd} />);
        await user.click(screen.getAllByText(/Form: ask for more info/i)[0].closest('[role="button"]')!);
        expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ kind: 'form_page', mode: 'input' }));
    });

    it('adds normally once the automation has a form trigger', async () => {
        const user = userEvent.setup();
        const onAdd = renderFlow({ hasFormTrigger: true });
        const row = formRow();
        expect(row!.getAttribute('aria-disabled')).toBeNull();
        await user.click(row!);
        expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ kind: 'form_page', mode: 'input' }));
    });

    it('does not claim it is impossible when the caller never said', async () => {
        const user = userEvent.setup();
        // Legacy callers may omit hasFormTrigger. Only an explicit false
        // means form steps must be blocked.
        const onAdd = renderFlow(partial<Parameters<typeof renderFlow>[0]>({}));
        expect(formRow()!.getAttribute('aria-disabled')).toBeNull();
        await user.click(formRow()!);
        expect(onAdd).toHaveBeenCalled();
    });
});

/**
 * BFSF-361 — "Suggested next" and "Frequently used" were rendered as two
 * independent blocks with no cross-filtering, so the step a user reaches for
 * most (and which is therefore also the obvious next one) appeared twice, back
 * to back, as if it were two different offers.
 */
describe('AddStepMenu — the two smart lists do not repeat each other', () => {
    beforeEach(cleanup);

    const row = (label: string) => screen.queryAllByText(label);
    const reco = (key: string, label: string, payload: unknown) => ({ key, Icon: () => null, label, payload });

    it('drops from "Frequently used" whatever "Suggested next" already offered', () => {
        render(<AddStepMenu
            scope={stub<ComponentProps<typeof AddStepMenu>['scope']>({
                catalog: { apps: [] },
                suggested: [reco('set', 'Edit data', { kind: 'set', label: 'Edit data' })],
                frequent: [
                    reco('set', 'Edit data', { kind: 'set', label: 'Edit data' }),
                    reco('loop', 'Loop Over Items', { kind: 'loop', label: 'Loop Over Items' }),
                ],
            })}
            showSearch={false}
            onAdd={() => {}}
        />);
        expect(screen.getByText('Suggested next')).toBeTruthy();
        expect(screen.getByText('Frequently used')).toBeTruthy();
        // Once in Suggested next, once in the Flow category list below — never
        // a second reco row.
        expect(row('Edit data')).toHaveLength(2);
        // The rest of Frequently used is untouched — it is still offered. It
        // appears ONCE under that text because a reco row carries the label the
        // user's own recorded usage had, while the category list below shows
        // the canonical palette name ("Repeat for each"), so the two do not
        // collide in the DOM.
        expect(row('Loop Over Items')).toHaveLength(1);
    });

    it('tells two app actions apart by what they would add, not by their label', () => {
        render(<AddStepMenu
            scope={stub<ComponentProps<typeof AddStepMenu>['scope']>({
                catalog: { apps: [] },
                suggested: [reco('gmail_send', 'Send email', { kind: 'integration_action', tool: 'gmail_send' })],
                frequent: [
                    reco('gmail_send', 'Send email', { kind: 'integration_action', tool: 'gmail_send' }),
                    reco('outlook_send', 'Send email', { kind: 'integration_action', tool: 'outlook_send' }),
                ],
            })}
            showSearch={false}
            onAdd={() => {}}
        />);
        // The duplicate tool goes; the same-labelled DIFFERENT tool stays.
        expect(row('Send email')).toHaveLength(2);
    });

    it('does not let recent or suggested starts replace a trigger on an existing connection', async () => {
        const user = userEvent.setup();
        const item = reco('manual', 'My manual start', { kind: 'trigger', triggerKind: 'manual' });
        render(<AddStepMenu scope={stub<ComponentProps<typeof AddStepMenu>['scope']>({
            mode: 'insert', suggested: [item], frequent: [item],
        })} />);
        expect(screen.queryByText('My manual start')).toBeNull();
        await user.type(screen.getByRole('combobox'), 'manual');
        expect(screen.queryByText('Replaces the current trigger')).toBeNull();
    });

    it('shows no reco blocks at all on the empty canvas (BFSF-367)', () => {
        // With no trigger yet, a "next step" cannot be placed — so suggesting
        // one, above the triggers that are the only legal pick, was pure noise
        // at the very first action a new user takes.
        render(<AddStepMenu
            scope={stub<ComponentProps<typeof AddStepMenu>['scope']>({
                catalog: { apps: [] },
                mode: 'trigger',
                suggested: [reco('set', 'Edit data', { kind: 'set', label: 'Edit data' })],
                frequent: [reco('loop', 'Loop Over Items', { kind: 'loop', label: 'Loop Over Items' })],
            })}
            showSearch={false}
            onAdd={() => {}}
        />);
        expect(screen.queryByText('Suggested next')).toBeNull();
        expect(screen.queryByText('Frequently used')).toBeNull();
        // …and the one section that IS usable is there.
        expect(screen.getByText('Trigger')).toBeTruthy();
    });

    it('drops the whole heading when everything in it was already suggested', () => {
        render(<AddStepMenu
            scope={stub<ComponentProps<typeof AddStepMenu>['scope']>({
                catalog: { apps: [] },
                suggested: [reco('set', 'Edit data', { kind: 'set', label: 'Edit data' })],
                frequent: [reco('set', 'Edit data', { kind: 'set', label: 'Edit data' })],
            })}
            showSearch={false}
            onAdd={() => {}}
        />);
        expect(screen.queryByText('Frequently used')).toBeNull();
    });
});

describe('AddStepMenu — keyboard search when inserting at a specific point', () => {
    beforeEach(cleanup);

    it('moves through search results, resets on edit and adds the selected step once', async () => {
        const user = userEvent.setup();
        const onAdd = vi.fn();
        const onAfterAdd = vi.fn();
        render(<AddStepMenu scope={{ catalog: CATALOG }} showSearch autoFocus onAdd={onAdd} onAfterAdd={onAfterAdd} />);
        const field = screen.getByRole('combobox', { name: /Search steps/i });
        expect(field).toHaveFocus();
        await user.type(field, 'drive');
        const options = screen.getAllByRole('option');
        expect(options.length).toBeGreaterThan(1);
        expect(field).toHaveAttribute('aria-activedescendant', options[0].id);
        await user.keyboard('{ArrowDown}');
        expect(options[1]).toHaveAttribute('aria-selected', 'true');
        expect(field).toHaveAttribute('aria-activedescendant', options[1].id);
        await user.clear(field);
        await user.type(field, 'notification');
        expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
        await user.keyboard('{Enter}');
        expect(onAdd).toHaveBeenCalledOnce();
        expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ kind: 'notification' }));
        expect(onAfterAdd).toHaveBeenCalledOnce();
    });

    it('never inserts disabled results or the previous selection after a failed search', async () => {
        const user = userEvent.setup();
        const onAdd = vi.fn();
        render(<AddStepMenu scope={{ catalog: CATALOG, hasFormTrigger: false }} showSearch onAdd={onAdd} />);
        const field = screen.getByRole('combobox');
        await user.type(field, 'Form: ask for more info');
        expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-disabled', 'true');
        await user.keyboard('{Enter}');
        await user.clear(field);
        await user.type(field, 'zzqzqr');
        expect(screen.queryByRole('option')).toBeNull();
        expect(field).not.toHaveAttribute('aria-activedescendant');
        await user.keyboard('{ArrowUp}{Enter}');
        expect(onAdd).not.toHaveBeenCalled();
    });
});
