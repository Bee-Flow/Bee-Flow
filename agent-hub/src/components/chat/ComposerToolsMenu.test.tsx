import { render, screen, waitFor } from '@testing-library/react';
import userEvent, { UserEvent } from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';

import ComposerToolsMenu, { placeMenu } from './ComposerToolsMenu';
import type { ComponentProps } from 'react';
import { partial } from '@/test/mocks';

/**
 * The composer used to carry up to eight loose icons. They are rows behind one
 * "+" now, so the invariants worth pinning are: nothing became unreachable,
 * hovering a picker row reveals it beside the menu rather than replacing it,
 * state that used to be visible as a lit icon is still advertised while the
 * menu is shut, and the pickers that own their own panels still get a
 * positioning root even when they have no row.
 */

const openMenu = async (user: UserEvent) => {
    await user.click(screen.getByTestId('composer-tools-button'));
};

describe('ComposerToolsMenu', () => {
    it('a row of kind menu opens a small menu beside it; an action in it runs and closes both, a picker in it opens to its right and the small menu stays', async () => {
        const user = userEvent.setup();
        const onSeed = vi.fn();
        const onOpenChange = vi.fn();
        render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'attach', label: 'Upload files', group: 'add', kind: 'action', onSelect: vi.fn() },
            { id: 'create', label: 'Create', group: 'add', kind: 'menu', rows: [
                { id: 'create-document', label: 'Document', group: 'create', kind: 'action', onSelect: onSeed },
                { id: 'fill-template', label: 'Fill in a template', group: 'create', kind: 'panel', open: false, onOpenChange },
            ] },
        ])} />);
        await openMenu(user);
        // Folded: its rows are not on the first level.
        expect(screen.queryByTestId('composer-tool-create-document')).not.toBeInTheDocument();
        await user.click(screen.getByTestId('composer-tool-create'));
        expect(screen.getByTestId('composer-tool-create')).toHaveAttribute('aria-expanded', 'true');
        await user.click(screen.getByTestId('composer-tool-fill-template'));
        expect(onOpenChange).toHaveBeenCalledWith(true);
        expect(screen.getByTestId('composer-tools-sub-create')).toBeInTheDocument();
        expect(screen.getByTestId('composer-tools-panel')).toBeInTheDocument();
        await user.click(screen.getByTestId('composer-tool-create-document'));
        expect(onSeed).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('composer-tools-panel')).not.toBeInTheDocument();
    });

    it('a click on a row that hovering already opened keeps it open: a small menu and a picker never fold away on a click', async () => {
        const user = userEvent.setup();
        const onOpenChange = vi.fn();
        const { rerender } = render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'create', label: 'Create', group: 'add', kind: 'menu', rows: [
                { id: 'create-document', label: 'Document', group: 'create', kind: 'action', onSelect: vi.fn() },
            ] },
            { id: 'knowledge', label: 'Knowledge', group: 'reach', kind: 'panel', open: false, onOpenChange },
        ])} />);
        await openMenu(user);
        await user.click(screen.getByTestId('composer-tool-create'));
        await user.click(screen.getByTestId('composer-tool-create'));
        expect(screen.getByTestId('composer-tool-create')).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByTestId('composer-tools-sub-create')).toBeInTheDocument();

        // A picker that is open already: a click on its row asks nothing, it stays open.
        rerender(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'knowledge', label: 'Knowledge', group: 'reach', kind: 'panel', open: true, onOpenChange },
        ])} />);
        onOpenChange.mockClear();
        await user.click(screen.getByTestId('composer-tool-knowledge'));
        expect(onOpenChange).not.toHaveBeenCalledWith(false);
    });

    it('shows one trigger, and the rows only once opened', async () => {
        const user = userEvent.setup();
        render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'attach', label: 'Add photos & files', group: 'add', kind: 'action', onSelect: vi.fn() },
            { id: 'web-search', label: 'Web search', group: 'mode', kind: 'toggle', onSelect: vi.fn() },
        ])} />);

        expect(screen.queryByTestId('composer-tools-panel')).not.toBeInTheDocument();
        await openMenu(user);
        expect(screen.getByTestId('composer-tool-attach')).toBeInTheDocument();
        expect(screen.getByTestId('composer-tool-web-search')).toBeInTheDocument();
    });

    it('skips falsy entries so callers can inline their gating', async () => {
        const user = userEvent.setup();
        render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'attach', label: 'Add photos & files', kind: 'action', onSelect: vi.fn() },
            false,
            null,
        ])} />);

        await openMenu(user);
        expect(screen.getByTestId('composer-tool-attach')).toBeInTheDocument();
        expect(screen.queryByTestId('composer-tool-skills')).not.toBeInTheDocument();
    });

    it('hovering a picker row opens it beside the menu, menu still up', async () => {
        const user = userEvent.setup();
        const onOpenChange = vi.fn();
        render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'apps', label: 'Apps', group: 'reach', kind: 'panel', open: false, onOpenChange },
        ])} />);

        await openMenu(user);
        await user.hover(screen.getByTestId('composer-tool-apps'));
        await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(true));
        expect(screen.getByTestId('composer-tools-panel')).toBeInTheDocument();
    });

    it('hovering away from a picker puts it back', async () => {
        const user = userEvent.setup();
        const onOpenChange = vi.fn();
        render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'apps', label: 'Apps', group: 'reach', kind: 'panel', open: true, onOpenChange },
            { id: 'web-search', label: 'Web search', group: 'mode', kind: 'toggle', onSelect: vi.fn() },
        ])} />);

        await openMenu(user);
        await user.hover(screen.getByTestId('composer-tool-web-search'));
        await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });

    it('only one picker is open at a time', async () => {
        const user = userEvent.setup();
        const appsOpenChange = vi.fn();
        const skillsOpenChange = vi.fn();
        render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'apps', label: 'Apps', group: 'reach', kind: 'panel', open: true, onOpenChange: appsOpenChange },
            { id: 'skills', label: 'Skills', group: 'reach', kind: 'panel', open: false, onOpenChange: skillsOpenChange },
        ])} />);

        await openMenu(user);
        await user.hover(screen.getByTestId('composer-tool-skills'));
        await waitFor(() => expect(skillsOpenChange).toHaveBeenCalledWith(true));
        expect(appsOpenChange).toHaveBeenCalledWith(false);
    });

    it('closes behind an action, but not behind a toggle', async () => {
        const user = userEvent.setup();
        const onToggle = vi.fn();
        const onAction = vi.fn();
        render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'web-search', label: 'Web search', group: 'mode', kind: 'toggle', onSelect: onToggle },
            { id: 'attach', label: 'Add photos & files', group: 'add', kind: 'action', onSelect: onAction },
        ])} />);

        await openMenu(user);
        // Flipping two switches in a row must not mean reopening the menu twice.
        await user.click(screen.getByTestId('composer-tool-web-search'));
        expect(onToggle).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('composer-tools-panel')).toBeInTheDocument();

        await user.click(screen.getByTestId('composer-tool-attach'));
        expect(onAction).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('composer-tools-panel')).not.toBeInTheDocument();
    });

    it('a disabled row is inert', async () => {
        const user = userEvent.setup();
        const onSelect = vi.fn();
        render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'web-search', label: 'Web search', kind: 'toggle', disabled: true, hint: 'Blocked by policy', onSelect },
        ])} />);

        await openMenu(user);
        await user.click(screen.getByTestId('composer-tool-web-search'));
        expect(onSelect).not.toHaveBeenCalled();
    });


    it('renders the handed-off pickers even when no row survives its gating', () => {
        // A picker row and the picker it opens are gated separately; the picker
        // must never lose its positioning root along with the button.
        render(
            <ComposerToolsMenu items={[]}>
                <div data-testid="kb-panel" />
            </ComposerToolsMenu>,
        );
        expect(screen.queryByTestId('composer-tools-button')).not.toBeInTheDocument();
        expect(screen.getByTestId('kb-panel')).toBeInTheDocument();
    });

    it('closes on Escape, and takes its flyout with it', async () => {
        const user = userEvent.setup();
        const onOpenChange = vi.fn();
        render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'apps', label: 'Apps', kind: 'panel', open: true, onOpenChange },
        ])} />);

        await openMenu(user);
        await user.keyboard('{Escape}');
        expect(screen.queryByTestId('composer-tools-panel')).not.toBeInTheDocument();
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });
});

describe('placeMenu', () => {
    // The welcome screen centres the composer: at 1440x700 only ~250px sit above
    // the "+" while the menu is 362px tall.
    const button = { top: 260, bottom: 296 };

    it('stays above when the menu fits there', () => {
        expect(placeMenu({ top: 600, bottom: 636 }, 362, 900)).toEqual({ flip: false, maxHeight: null });
    });

    it('flips below when only the space below fits', () => {
        expect(placeMenu(button, 362, 900)).toEqual({ flip: true, maxHeight: null });
    });

    it('caps the height on the larger side when neither fits', () => {
        const placed = placeMenu(button, 500, 700);
        expect(placed.flip).toBe(true);
        expect(placed.maxHeight).toBe(700 - 296 - 16);
        expect((placed.maxHeight ?? 0) + 296 + 16).toBeLessThanOrEqual(700);
    });

    it('shows a row\'s note as one muted line under its label', async () => {
        const user = userEvent.setup();
        render(<ComposerToolsMenu items={partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
            { id: 'web-search', label: 'Search the internet', note: 'Search terms go to the internet.', group: 'mode', kind: 'toggle', onSelect: vi.fn() },
        ])} />);
        await openMenu(user);
        expect(screen.getByTestId('composer-tool-web-search-note')).toHaveTextContent('Search terms go to the internet.');
    });
});
