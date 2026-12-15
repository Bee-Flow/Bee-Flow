import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Settings } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import StudioSectionHeader, { OBJHEAD, OBJHEAD_FOLD, PRIMARY_ACTION_STYLE } from './StudioSectionHeader';
import type { ComponentProps } from 'react';
import { stub } from '@/test/mocks';

/**
 * The one 48px header every Studio object opens with (artboard 1b). What is
 * pinned here is the CONTRACT its callers rely on:
 *   - the tile follows the kind (kindColors), never a colour of its own;
 *   - tabs are a radiogroup with the badge slot — a count renders after the
 *     label in its tone, no count renders NOTHING (never a "0");
 *   - the back arrow names WHERE it goes; the title renames inline and never
 *     calls back with an empty or unchanged name;
 *   - the narrow-width tab menu offers the same tabs with the same counts.
 */

const TABS = [
    { id: 'content', label: 'Content' },
    { id: 'settings', label: 'Settings', icon: Settings },
    { id: 'review', label: 'Review', count: 2, tone: 'error' },
    { id: 'usage', label: 'Used by', count: 3 },
];

function renderHeader(props = {}) {
    return render(
        <StudioSectionHeader
            kind="kb"
            title="Offerte-kennis"
            tabs={stub<ComponentProps<typeof StudioSectionHeader>['tabs']>(TABS)}
            activeTab="content"
            onTab={() => {}}
            {...props}
        />,
    );
}

describe('StudioSectionHeader — tile, title, chip', () => {
    it('paints the 28px tile in the kind colour at 18%, shape per kind', () => {
        renderHeader();
        const tile = screen.getByTestId('studio-section-kind');
        expect(tile.dataset.kind).toBe('kb');
        expect(tile.style.width).toBe('28px');
        expect(tile.style.height).toBe('28px');
        expect(tile.style.background).toContain('var(--kind-kb) 18%');
        expect(tile.style.color).toBe('var(--kind-kb)');
        expect(tile.style.borderRadius).toBe('8px');
    });

    it('resolves aliases and keeps the trigger shape for an automation', () => {
        renderHeader({ kind: 'automation' });
        const tile = screen.getByTestId('studio-section-kind');
        expect(tile.dataset.kind).toBe('automation');
        expect(tile.style.borderRadius).toBe('14px 8px 8px 14px');
        expect(tile.style.color).toBe('var(--type-trigger)');
    });

    it('shows the name and falls back to Untitled', () => {
        const { unmount } = renderHeader();
        expect(screen.getByTestId('studio-section-title')).toHaveTextContent('Offerte-kennis');
        unmount();
        renderHeader({ title: '   ' });
        expect(screen.getByTestId('studio-section-title')).toHaveTextContent('Untitled');
    });

    it('paints a string statusChip as the 11px chip and a node as-is', () => {
        const { unmount } = renderHeader({ statusChip: 'Saved · v3' });
        const chip = screen.getByTestId('studio-section-status');
        expect(chip).toHaveTextContent('Saved · v3');
        expect(chip.style.borderRadius).toBe('999px');
        expect(chip.style.border).toContain('var(--border-default)');
        expect(chip.style.color).toBe('var(--text-tertiary)');
        unmount();
        renderHeader({ statusChip: <span data-testid="custom-chip">Saving…</span> });
        expect(screen.getByTestId('custom-chip')).toBeInTheDocument();
        expect(screen.queryByTestId('studio-section-status')).toBeNull();
    });

    it('renders no chip at all when there is none', () => {
        renderHeader();
        expect(screen.queryByTestId('studio-section-status')).toBeNull();
    });
});

describe('StudioSectionHeader — back and rename', () => {
    it('renders no back arrow without onBack, and a named one with it', async () => {
        const user = userEvent.setup();
        const { unmount } = renderHeader();
        expect(screen.queryByTestId('studio-section-back')).toBeNull();
        unmount();
        const onBack = vi.fn();
        renderHeader({ onBack, backLabel: 'Back to Knowledge' });
        const back = screen.getByRole('button', { name: 'Back to Knowledge' });
        await user.click(back);
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('falls back to a plain Back label', () => {
        renderHeader({ onBack: () => {} });
        expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    });

    it('is a heading, not a button, without onRename', () => {
        renderHeader();
        expect(screen.getByTestId('studio-section-title').tagName).toBe('H1');
    });

    it('renames inline: click → input, Enter commits the trimmed name', async () => {
        const user = userEvent.setup();
        const onRename = vi.fn();
        renderHeader({ onRename });
        expect(screen.getByRole('heading', { name: 'Offerte-kennis', level: 1 })).toBeTruthy();
        await user.click(screen.getByTestId('studio-section-title'));
        expect(screen.getByRole('heading', { name: 'Offerte-kennis', level: 1 })).toBeTruthy();
        const input = screen.getByTestId('studio-section-title-input');
        expect((input as HTMLInputElement).value).toBe('Offerte-kennis');
        await user.clear(input);
        await user.type(input, '  Offertes  ');
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onRename).toHaveBeenCalledWith('Offertes');
        expect(screen.queryByTestId('studio-section-title-input')).toBeNull();
    });

    it('never calls back with an empty or unchanged name; Escape cancels', async () => {
        const user = userEvent.setup();
        const onRename = vi.fn();
        renderHeader({ onRename });
        await user.click(screen.getByTestId('studio-section-title'));
        let input = screen.getByTestId('studio-section-title-input');
        await user.clear(input);
        fireEvent.blur(input);
        expect(onRename).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('studio-section-title'));
        input = screen.getByTestId('studio-section-title-input');
        fireEvent.blur(input);
        expect(onRename).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('studio-section-title'));
        input = screen.getByTestId('studio-section-title-input');
        await user.clear(input);
        await user.type(input, 'Something else');
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(onRename).not.toHaveBeenCalled();
        expect(screen.getByTestId('studio-section-title')).toHaveTextContent('Offerte-kennis');
    });
});

describe('StudioSectionHeader — tabs and badges', () => {
    it('renders the tabs as a radiogroup and reports the active one', () => {
        renderHeader({ activeTab: 'settings' });
        const group = screen.getByRole('radiogroup', { name: 'Sections' });
        const radios = group.querySelectorAll('[role="radio"]');
        expect(radios).toHaveLength(4);
        expect(screen.getByRole('radio', { name: /Settings/ })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('radio', { name: /Content/ })).toHaveAttribute('aria-checked', 'false');
    });

    it('calls onTab with the id', async () => {
        const user = userEvent.setup();
        const onTab = vi.fn();
        renderHeader({ onTab });
        await user.click(screen.getByRole('radio', { name: /Used by/ }));
        expect(onTab).toHaveBeenCalledWith('usage');
    });

    it('shows a count after the label in its tone, and nothing without one', () => {
        renderHeader();
        const usage = screen.getByRole('radio', { name: /Used by/ });
        expect(usage.textContent).toBe('Used by3');
        const usageBadge = usage.querySelector('[data-tone]');
        expect((usageBadge! as HTMLElement).dataset.tone).toBe('neutral');
        expect((usageBadge! as HTMLElement).style.color).toBe('var(--text-tertiary)');

        const review = screen.getByRole('radio', { name: /Review/ });
        expect(review.textContent).toBe('Review2');
        expect((review.querySelector('[data-tone]') as HTMLElement).style.color).toBe('var(--error)');

        const content = screen.getByRole('radio', { name: /Content/ });
        expect(content.textContent).toBe('Content');
        expect(content.querySelector('[data-tone]')).toBeNull();
    });

    it('folds a tab label behind its icon at the first stage, out of sight but still its name', () => {
        renderHeader();
        const TAB_LABEL_FOLD = '@max-[1440px]/objhead:sr-only';
        const settings = screen.getByRole('radio', { name: /Settings/ });
        const label = settings.querySelector(`.${CSS.escape(TAB_LABEL_FOLD)}`);
        expect(label).not.toBeNull();
        expect(label).toHaveTextContent('Settings');
        expect(settings.querySelector('svg')).not.toBeNull();
        // Not the `hidden` fold callers use for their own words: display:none
        // would leave an icon-only radio that announces nothing.
        expect(settings.querySelector(`.${CSS.escape(OBJHEAD_FOLD.label)}`)).toBeNull();
        // A tab without an icon keeps its label unconditionally.
        const content = screen.getByRole('radio', { name: /Content/ });
        expect(content.querySelector(`.${CSS.escape(TAB_LABEL_FOLD)}`)).toBeNull();
    });

    it('folds the strip into the menu at 900px with tabsFold="compact", at 1180px without it', () => {
        const { unmount } = renderHeader();
        const stripOf = () => screen.getByRole('radiogroup').closest('div.flex-shrink-0');
        const menuOf = () => screen.getByTestId('studio-section-tab-menu').parentElement!.parentElement;
        expect(stripOf()!.className).toContain('@max-[1180px]/objhead:hidden');
        expect(menuOf()!.className).toBe('hidden @max-[1180px]/objhead:block');
        unmount();
        renderHeader({ tabsFold: 'compact' });
        expect(stripOf()!.className).toContain('@max-[900px]/objhead:hidden');
        expect(menuOf()!.className).toBe('hidden @max-[900px]/objhead:block');
    });

    it('titleMin keeps the name wrapper from shrinking', () => {
        const { unmount } = renderHeader();
        expect(screen.getByTestId('studio-section-title').parentElement!.className).toMatch(/^min-w-0 /);
        unmount();
        renderHeader({ titleMin: true });
        expect(screen.getByTestId('studio-section-title').parentElement!.className).toMatch(/^shrink-0 max-w-/);
    });

    it('renders no strip and no menu without tabs', () => {
        renderHeader({ tabs: null });
        expect(screen.queryByRole('radiogroup')).toBeNull();
        expect(screen.queryByTestId('studio-section-tab-menu')).toBeNull();
    });

    it('offers the same tabs with the same counts in the narrow-width menu', async () => {
        const user = userEvent.setup();
        const onTab = vi.fn();
        renderHeader({ onTab, activeTab: 'review' });
        const trigger = screen.getByTestId('studio-section-tab-menu');
        expect(trigger).toHaveTextContent('Review2');
        // Named by the tab it shows (the visible words), described as the
        // section menu: a name of only "Sections" hid which tab is open.
        expect(trigger).toHaveAccessibleName(/Review/);
        expect(trigger).not.toHaveAttribute('aria-label');
        expect(trigger).toHaveAccessibleDescription('Sections');
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await user.click(trigger);
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
        const items = screen.getAllByRole('menuitemradio');
        expect(items.map((el) => el.textContent)).toEqual(['Content', 'Settings', 'Review2', 'Used by3']);
        expect(screen.getByRole('menuitemradio', { name: /Review/ })).toHaveAttribute('aria-checked', 'true');
        await user.click(screen.getByRole('menuitemradio', { name: /Used by/ }));
        expect(onTab).toHaveBeenCalledWith('usage');
        expect(screen.queryByRole('menu')).toBeNull();
    });
});

describe('StudioSectionHeader — slots and exports', () => {
    it('places capsule, primary and extras in that order in the action cluster', () => {
        renderHeader({
            capsule: <span data-testid="s-capsule">Organisation</span>,
            primary: <button type="button" data-testid="s-primary" style={PRIMARY_ACTION_STYLE}>Publish</button>,
            extras: <span data-testid="s-extras">…</span>,
        });
        const cluster = screen.getByTestId('studio-section-actions');
        const ids = Array.from(cluster.children).map((el) => (el as HTMLElement).dataset.testid);
        expect(ids).toEqual(['s-capsule', 's-primary', 's-extras']);
        const primary = screen.getByTestId('s-primary');
        expect(primary.style.background).toBe(PRIMARY_ACTION_STYLE.background);
        expect(primary.style.color).toBe(PRIMARY_ACTION_STYLE.color);
    });

    it('renders no action cluster when every slot is empty', () => {
        renderHeader();
        expect(screen.queryByTestId('studio-section-actions')).toBeNull();
    });

    it('exports the container name the status pill folds against', () => {
        expect(OBJHEAD).toBe('objhead');
        expect(OBJHEAD_FOLD.label).toContain('/objhead:');
        expect(OBJHEAD_FOLD.action).toContain('/objhead:');
        expect(OBJHEAD_FOLD.compact).toBe('@max-[900px]/objhead:hidden');
    });
});

describe('PRIMARY_ACTION_STYLE', () => {
    it('is the primary-button fill every theme declares, so a header action matches the page buttons', () => {
        expect(PRIMARY_ACTION_STYLE).toEqual({ background: 'var(--button-primary-bg)', color: 'var(--button-primary-fg)' });
    });
});
