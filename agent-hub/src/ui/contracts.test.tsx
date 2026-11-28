import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PageHeader } from './PageHeader';
import { HomeChip } from './HomeChip';
import { LibraryPage, ItemPage, EditorPage, SettingsPage } from './PageTemplates';
import { ShareDialog } from './ShareDialog';

describe('redesign contracts', () => {
    it('PageHeader shows the breadcrumb, the title as the current page, the home and the actions', async () => {
        const back = vi.fn();
        render(<PageHeader title="Kantoorverhuizing" crumbs={[{ label: 'Projects', onClick: back }]} home={<HomeChip home={{ kind: 'private' }} />} primary={<button type="button">Share</button>} />);
        expect(screen.getByRole('heading', { level: 1, name: 'Kantoorverhuizing' })).toHaveAttribute('aria-current', 'page');
        await userEvent.click(screen.getByRole('button', { name: 'Projects' }));
        expect(back).toHaveBeenCalled();
        expect(screen.getByText('Private')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
    });

    it('HomeChip names the home and, when clickable, says it changes who can open the item', async () => {
        const open = vi.fn();
        render(<HomeChip home={{ kind: 'project', projectName: 'Kantoorverhuizing' }} onClick={open} />);
        await userEvent.click(screen.getByRole('button', { name: /Who can open this: Kantoorverhuizing/ }));
        expect(open).toHaveBeenCalled();
    });

    it('the page templates render their header and content', () => {
        const h = <PageHeader title="T" />;
        for (const page of [<LibraryPage key="l" header={h}>list</LibraryPage>, <ItemPage key="i" header={h}>item</ItemPage>, <EditorPage key="e" header={h}>doc</EditorPage>, <SettingsPage key="s" header={h} nav={<span>nav</span>}>form</SettingsPage>]) {
            const { unmount } = render(page);
            expect(screen.getByTestId('page-header')).toBeInTheDocument();
            unmount();
        }
    });

    it('puts the header row, the tabs and the content of a page in one column (title and list on the same left edge)', () => {
        const column = 'max-w-[var(--ui-page-width,none)]';
        render(<LibraryPage header={<PageHeader title="Agents" />} tabs={<div data-testid="tabs">tabs</div>} toolbar={<span>filters</span>}><p>list</p></LibraryPage>);
        expect(screen.getByTestId('library-page').className).toContain('[--ui-page-width:1280px]');
        expect(screen.getByTestId('page-header-row').className).toContain(column);
        expect(screen.getByTestId('tabs').parentElement!.className).toContain(column);
        expect(screen.getByText('list').parentElement!.className).toContain(column);
    });

    it('lets a header outside a template keep the full width', () => {
        render(<PageHeader title="Studio" />);
        expect(screen.getByTestId('page-header').className).not.toContain('--ui-page-width:');
    });

    it('ShareDialog lists who can open the item with their role by name', () => {
        render(<ShareDialog open onClose={() => {}} itemName="Overleg" home={{ kind: 'private' }} canManage={false} people={[{ id: 'a', name: 'Anna', role: 'owner' }, { id: 'p', name: 'Pieter', role: 'viewer' }]} />);
        expect(screen.getByText('Share Overleg')).toBeInTheDocument();
        expect(screen.getByText('Owner')).toBeInTheDocument();
        expect(screen.getByText('Viewer')).toBeInTheDocument();
    });
});
