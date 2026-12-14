import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';

// In-memory scopedStorage so view/sort/group persistence is deterministic.
const { store } = vi.hoisted(() => ({ store: new Map() }));
vi.mock('@/utils/scopedStorage', () => ({
    default: {
        getItem: (k: Parameters<typeof store.has>[0]) => (store.has(k) ? store.get(k) : null),
        setItem: (k: Parameters<typeof store.set>[0], v: unknown) => { store.set(k, v); },
        getJSON: () => null,
        setJSON: () => {},
    },
}));

import AutomationsOverview from './AutomationsOverview';
import { stub } from '@/test/mocks';
import { useState, type ComponentProps } from 'react';
import { useOverviewSession } from './AutomationsOverview/useOverviewSession';

const row = (over: { id?: unknown } = {}) => ({
    id: over.id || Math.random().toString(36).slice(2),
    title: 'Untitled',
    isActive: true,
    isDraft: false,
    triggerType: 'manual',
    lastStatus: null,
    updatedAt: '2026-09-01T00:00:00Z',
    ...over,
});

const LIB = [
    row(stub<Parameters<typeof row>[0]>({ id: 'a', title: 'Daily digest', triggerType: 'schedule', scheduleCron: '0 9 * * *', scheduleTz: 'Europe/Amsterdam', lastStatus: 'success', lastRunAt: '2026-09-10T09:00:00Z', nextRunAt: '2099-01-01T09:00:00Z', updatedAt: '2026-09-01T00:00:00Z', description: 'Sums up the inbox.' })),
    row(stub<Parameters<typeof row>[0]>({ id: 'b', title: 'Invoice intake', lastStatus: 'failed', lastRunAt: '2026-09-12T09:00:00Z', updatedAt: '2026-09-05T00:00:00Z' })),
    row(stub<Parameters<typeof row>[0]>({ id: 'c', title: 'Old webhook', isActive: false, triggerType: 'webhook', updatedAt: '2026-09-03T00:00:00Z' })),
    row(stub<Parameters<typeof row>[0]>({ id: 'd', title: 'Sketch', isDraft: true, isActive: false, updatedAt: '2026-09-18T00:00:00Z', folderId: 'f1' })),
];

const rowProps = (a: Record<string, unknown>) => ({
    automation: a,
    kind: 'automation',
    selected: a.id === 'b',
    onSelect: vi.fn(),
    onOpenRuns: vi.fn(),
    onToggleActive: vi.fn(),
    onDuplicate: vi.fn(),
    onExportJson: vi.fn(),
    onMoveToFolder: vi.fn(),
    onCopyId: vi.fn(),
    onDelete: vi.fn(),
});

const rowTitles = () => screen.getAllByTestId('automations-overview-row').map(r => r.getAttribute('data-automation-id'));

describe('AutomationsOverview', () => {
    beforeEach(() => { cleanup(); store.clear(); store.set('automationsOverviewView', 'list'); });

    it('pages large libraries, counts across pages and clamps after removal', async () => {
        store.clear();
        const user = userEvent.setup();
        const flows = Array.from({ length: 121 }, (_, i) => ({
            id: `w${i}`, title: `Workflow ${i}`, isActive: true, pendingChanges: i % 30 === 0 ? 1 : 0,
            updatedAt: 200000 - i,
        }));
        const { rerender } = render(<AutomationsOverview automations={flows} />);
        expect(rowTitles()).toHaveLength(50);
        expect(rowTitles()[0]).toBe('w0');
        expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'Next page' }));
        expect(rowTitles()[0]).toBe('w50');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Automation pages' }), '2');
        expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
        expect(rowTitles()).toHaveLength(21);
        expect(screen.getByText('101–121 of 121 automations')).toBeVisible();
        rerender(<AutomationsOverview automations={flows.slice(0, 92)} />);
        expect(rowTitles()).toHaveLength(42);
        expect(rowTitles()[0]).toBe('w50');
        const pending = screen.getByTestId('automations-overview-state-pending');
        expect(pending).toHaveTextContent('Unpublished changes4');
        await user.click(pending);
        expect(rowTitles()).toEqual(['w0', 'w30', 'w60', 'w90']);
        expect(screen.queryByRole('navigation')).toBeNull();
        rerender(<AutomationsOverview automations={[flows[0]]} libraryCount={121} query="Work" />);
        expect(rowTitles()).toEqual(['w0']);
    });

    it('filters by my access and excludes stale outcomes while a new execution is running', async () => {
        const user = userEvent.setup();
        const flows = [
            { id: 'a', title: 'My workflow', isActive: true, pendingChanges: 1 },
            { id: 'b', title: 'Shared workflow', isActive: true, myRole: 'view', lastStatus: 'failed' },
            { id: 'c', title: 'New draft', isDraft: true, myRole: 'edit', pendingChanges: 3, lastStatus: 'awaiting_form' },
        ];
        render(<AutomationsOverview automations={flows} activeRunIds={new Set(['b', 'c'])} />);
        expect(screen.queryByTestId('automations-overview-state-failing')).toBeNull();
        expect(screen.queryByTestId('automations-overview-state-waiting')).toBeNull();
        expect(screen.getByTestId('automations-overview-state-pending')).toHaveTextContent('Unpublished changes1');
        await user.click(screen.getByTestId('automations-overview-filter'));
        await user.click(screen.getByTestId('automations-overview-access-shared'));
        expect(rowTitles().sort()).toEqual(['b', 'c']);
        expect(screen.getByTestId('automations-overview-state-running')).toHaveTextContent('Running2');
        expect(screen.queryByTestId('automations-overview-state-pending')).toBeNull();
        await user.click(screen.getByTestId('automations-overview-access-mine'));
        expect(rowTitles()).toEqual(['a']);
        await user.keyboard('{Escape}');
        await user.click(screen.getByRole('button', { name: /Clear/ }));
        expect(rowTitles()).toHaveLength(3);
    });

    it('keeps draft test versions and outcomes distinct from published activity and run-only history', async () => {
        const user = userEvent.setup();
        const draftTest = { id: 'r1', mode: 'dry_run', version: 3, status: 'error', startedAt: '2026-06-01T12:30Z' };
        const flows = [
            { id: 'a', title: 'Tax', isDraft: true, draftTest },
            { id: 'b', title: 'Intake', isDraft: true, draftTest: { ...draftTest, mode: 'live', version: 5, status: 'success', startedAt: '2026-07-29T12:00Z' } },
            { id: 'c', title: 'Active', liveVersion: 2, isActive: true, lastStatus: 'success', lastRunAt: '2026-06-17T12:01Z', draftTest },
            { id: 'd', title: 'Shared', myRole: 'run', lastStatus: 'error', lastRunAt: '2026-08-01T10:20Z', draftTest },
        ];
        const open = vi.fn();
        render(<AutomationsOverview automations={flows} rowProps={automation => ({ automation, onOpenRuns: open })} />);
        expect(screen.getByText('Live test · v5')).toBeVisible();
        expect(screen.getByText('My runs')).toBeVisible();
        expect(screen.getByTestId('automations-overview-state-failing')).toHaveTextContent('Failing1');
        await user.click(screen.getByRole('button', { name: 'Last run' }));
        expect(rowTitles()).toEqual(['b', 'c', 'a', 'd']);
        await user.click(screen.getByTestId('automations-overview-state-failing'));
        expect(rowTitles()).toEqual(['a']);
        await user.click(screen.getByText('Dry run · v3'));
        expect(open).toHaveBeenCalledOnce();
    });

    it('moves up and down in the same column without opening the automation', async () => {
        const user = userEvent.setup();
        const actions = { onOpenRuns: vi.fn(), onSelect: vi.fn(), onCopyId: vi.fn() };
        render(<AutomationsOverview automations={[{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]} rowProps={automation => ({ automation, ...actions })} />);
        const [first, second] = screen.getAllByTestId('automations-overview-row');
        within(first).getByRole('button', { name: /View runs/ }).focus();
        await user.keyboard('{ArrowDown}');
        expect(within(second).getByRole('button', { name: /View runs/ })).toHaveFocus();
        await user.tab();
        await user.keyboard('{ArrowUp}');
        expect(within(first).getByRole('button', { name: 'More options' })).toHaveFocus();
        expect(actions.onSelect).not.toHaveBeenCalled();
        expect(actions.onOpenRuns).not.toHaveBeenCalled();
    });

    it('keeps history and menu separate from the rest of a clickable row', async () => {
        const user = userEvent.setup();
        const item = { id: 'a', title: 'Invoice intake', isDraft: true };
        const actions = { automation: item, onSelect: vi.fn(), onOpenRuns: vi.fn(), onCopyId: vi.fn() };
        render(<AutomationsOverview automations={[item]} rowProps={() => actions} />);
        await user.click(screen.getByRole('button', { name: /View runs for Invoice intake/ }));
        expect(actions.onOpenRuns).toHaveBeenCalledOnce();
        await user.click(screen.getByRole('button', { name: 'More options' }));
        await user.click(screen.getByText('Copy ID'));
        expect(actions.onCopyId).toHaveBeenCalledOnce();
        expect(actions.onSelect).not.toHaveBeenCalled();
        await user.click(screen.getByTestId('overview-lifecycle'));
        expect(actions.onSelect).toHaveBeenCalledOnce();
        expect(screen.getByRole('button', { name: /^Invoice intake/ })).toHaveFocus();
    });

    it('opens on the cards view until the user picks another, and cards show the flow strip', () => {
        store.clear();
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[]} />);
        expect(screen.getByTestId('automations-overview').getAttribute('data-view')).toBe('cards');
        expect(screen.getAllByTestId('automations-overview-card')).toHaveLength(4);
        expect(screen.getAllByTestId('overview-step-strip')).toHaveLength(4);
    });

    it('shows the list view newest first, with every column', () => {
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[]} />);
        expect(screen.getByTestId('automations-overview').getAttribute('data-view')).toBe('list');
        expect(rowTitles()).toEqual(['d', 'b', 'c', 'a']);
        const table = screen.getByRole('table', { name: 'Automations' });
        // A scheduled run adds the Next run column. Which columns are
        // visible at this width is a container query.
        for (const col of ['Automation', 'Trigger', 'Status', 'Last run', 'Next run', 'Updated']) {
            expect(within(table).getByText(col)).toBeTruthy();
        }
        // The schedule reads as words, and the draft/paused/live words are on the rows.
        expect(screen.getByText(/09:00 · Europe\/Amsterdam/)).toBeTruthy();
        const states = screen.getAllByTestId('overview-lifecycle').map(el => el.getAttribute('data-status'));
        expect(states).toEqual(['draft', 'live', 'paused', 'live']);
    });

    it('the state pills carry counts and narrow the rows; Clear puts them back', async () => {
        const user = userEvent.setup();
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[]} />);
        const failing = screen.getByTestId('automations-overview-state-failing');
        expect(failing.textContent).toBe('Failing1');
        await user.click(failing);
        expect(rowTitles()).toEqual(['b']);
        await user.click(screen.getByTestId('automations-overview-state-paused'));
        expect(rowTitles()).toEqual(['c']);
        await user.click(screen.getByRole('button', { name: /Clear/ }));
        expect(rowTitles()).toHaveLength(4);
    });

    it('a live-run poll marks the row running without waiting for lastStatus', async () => {
        const user = userEvent.setup();
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[]} activeRunIds={new Set(['c'])} />);
        expect(screen.getByTestId('automations-overview-state-running').textContent).toBe('Running1');
        await user.click(screen.getByTestId('automations-overview-state-running'));
        expect(rowTitles()).toEqual(['c']);
    });

    it('clicking a column header sorts and is remembered across remounts', async () => {
        const user = userEvent.setup();
        const { unmount } = render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[]} />);
        await user.click(screen.getByRole('button', { name: 'Automation' }));
        expect(rowTitles()).toEqual(['a', 'b', 'c', 'd']);
        expect(store.get('automationsOverviewSort')).toBe('name');
        unmount();
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[]} />);
        expect(rowTitles()).toEqual(['a', 'b', 'c', 'd']);
    });

    it('switches to cards and to a board grouped by status, and the choice persists', async () => {
        const user = userEvent.setup();
        const { unmount } = render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[]} />);
        await user.click(screen.getByRole('radio', { name: /Cards/ }));
        expect(screen.getAllByTestId('automations-overview-card')).toHaveLength(4);
        expect(screen.getByText('Sums up the inbox.')).toBeTruthy();

        await user.click(screen.getByRole('radio', { name: /Board/ }));
        const lanes = screen.getAllByTestId('automations-overview-lane');
        expect(lanes.map(l => l.getAttribute('data-lane'))).toEqual(['live', 'paused', 'draft']);
        expect(within(lanes[0]).getAllByTestId('automations-overview-card')).toHaveLength(2);
        expect(within(lanes[2]).getAllByTestId('automations-overview-card')).toHaveLength(1);
        expect(store.get('automationsOverviewView')).toBe('board');

        unmount();
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[]} />);
        expect(screen.getByTestId('automations-overview').getAttribute('data-view')).toBe('board');
    });

    it('the board can group by folder, with the org folders as lanes', async () => {
        const user = userEvent.setup();
        store.set('automationsOverviewView', 'board');
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[{ id: 'f1', name: 'Finance' }]} />);
        await user.click(screen.getByTestId('automations-overview-group'));
        await user.click(screen.getByRole('menuitemradio', { name: 'Folder' }));
        const lanes = screen.getAllByTestId('automations-overview-lane');
        expect(lanes.map(l => l.getAttribute('aria-label'))).toEqual(['No folder', 'Finance']);
        expect(within(lanes[1]).getByText('Sketch')).toBeTruthy();
    });

    it('filters by folder in any view once the library has folders', async () => {
        const user = userEvent.setup();
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[{ id: 'f1', name: 'Finance' }]} />);
        await user.click(screen.getByTestId('automations-overview-filter'));
        // Pills only exist with folders; every org folder keeps a pill, even at 0.
        expect(screen.getByTestId('automations-overview-folder-all').textContent).toBe('Any folder4');
        expect(screen.getByTestId('automations-overview-folder-f1').textContent).toBe('Finance1');
        await user.click(screen.getByTestId('automations-overview-folder-f1'));
        expect(rowTitles()).toEqual(['d']);
        await user.click(screen.getByTestId('automations-overview-folder-__none'));
        expect(rowTitles()).toEqual(['b', 'c', 'a']);
        await user.keyboard('{Escape}');
        // Folder narrowing joins the other pills under Clear; the list stays filtered on dismissal.
        await user.click(screen.getByRole('button', { name: /Clear/ }));
        expect(rowTitles()).toHaveLength(4);
    });

    it('offers no folder pills without folders, and recovers when a filtered folder disappears', async () => {
        const user = userEvent.setup();
        const { rerender } = render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[]} />);
        await user.click(screen.getByTestId('automations-overview-filter'));
        expect(screen.queryByTestId('automations-overview-folder-all')).toBeNull();
        rerender(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[{ id: 'f1', name: 'Finance' }]} />);
        await user.click(screen.getByTestId('automations-overview-folder-f1'));
        expect(rowTitles()).toEqual(['d']);
        rerender(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} folders={[]} />);
        expect(rowTitles()).toHaveLength(4);
    });

    it('"New folder" in the New menu asks for a name and creates the folder', async () => {
        const user = userEvent.setup();
        const onCreateFolder = vi.fn();
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} onCreate={vi.fn()} onCreateFolder={onCreateFolder} />);
        await user.click(screen.getByRole('button', { name: 'Choose what to create' }));
        await user.click(screen.getByRole('menuitem', { name: /New folder/ }));
        const input = screen.getByRole('textbox', { name: 'Folder name' });
        expect(document.activeElement).toBe(input);
        await user.type(input, 'Finance{Enter}');
        expect(onCreateFolder).toHaveBeenCalledWith('Finance');
        expect(screen.queryByRole('textbox', { name: 'Folder name' })).toBeNull();
        // An empty name creates nothing — the button stays disabled.
        await user.click(screen.getByRole('button', { name: 'Choose what to create' }));
        await user.click(screen.getByRole('menuitem', { name: /New folder/ }));
        expect((screen.getByRole('button', { name: 'Create folder' }) as HTMLButtonElement).disabled).toBe(true);
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onCreateFolder).toHaveBeenCalledTimes(1);
    });

    it('a row opens on click and its kebab opens the same actions menu as the sidebar', async () => {
        const user = userEvent.setup();
        const props = new Map();
        const rp = (a: Parameters<typeof rowProps>[0]) => { if (!props.has(a.id)) props.set(a.id, rowProps(a)); return props.get(a.id); };
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={rp} folders={[]} />);
        const first = screen.getAllByTestId('automations-overview-row')[0];
        await user.click(within(first).getByText('Sketch'));
        expect(props.get('d').onSelect).toHaveBeenCalledTimes(1);

        await user.click(within(first).getByRole('button', { name: 'More options' }));
        for (const label of ['Activate', 'View runs', 'Duplicate', 'Export', 'Move to folder…', 'Copy ID', 'Delete']) {
            expect(screen.getByText(label)).toBeTruthy();
        }
        await user.click(screen.getByText('Move to folder…'));
        expect(props.get('d').onMoveToFolder).toHaveBeenCalledTimes(1);
    });

    it('offers useful first steps only when creation is allowed and keeps browsing separate from starting a draft', async () => {
        const user = userEvent.setup();
        const onCreate = vi.fn();
        const onExplore = vi.fn();
        const { rerender } = render(<AutomationsOverview onCreate={onCreate} onExplore={onExplore} hasCreateMenu />);
        expect(screen.getByRole('heading', { name: 'Create your first automation' })).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Browse templates' }));
        expect(onExplore).toHaveBeenLastCalledWith('templates');
        await user.click(screen.getByRole('button', { name: /Find repeating work/ }));
        expect(onExplore).toHaveBeenLastCalledWith('repeating');
        expect(onCreate).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Start from scratch' }));
        expect(onCreate).toHaveBeenCalledTimes(1);
        rerender(<AutomationsOverview onCreate={onCreate} onExplore={onExplore} canCreate={false} hasCreateMenu />);
        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.getByText('Automations shared with you will appear here.')).toBeVisible();
    });

    it('tells "no automations" apart from "none match the filter"', async () => {
        const user = userEvent.setup();
        const onCreate = vi.fn();
        const { rerender } = render(<AutomationsOverview automations={[]} query="" rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} onCreate={onCreate} />);
        expect(screen.getByText('No automations yet')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: /New automation/ }));
        expect(onCreate).toHaveBeenCalled();

        rerender(<AutomationsOverview automations={[]} query="zzz" rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} onCreate={onCreate} />);
        expect(screen.queryByText('No automations yet')).toBeNull();
        expect(screen.getByText(/No automation matches “zzz”/)).toBeTruthy();
    });

    it('the toolbar\'s New is the split +: New makes an automation, the chevron also offers a building block', async () => {
        const user = userEvent.setup();
        const onCreate = vi.fn();
        const onCreateBlock = vi.fn();
        render(<AutomationsOverview automations={stub<ComponentProps<typeof AutomationsOverview>['automations']>(LIB)} rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} onCreate={onCreate} onCreateBlock={onCreateBlock} />);
        await user.click(screen.getByRole('button', { name: 'New' }));
        expect(onCreate).toHaveBeenCalledTimes(1);
        await user.click(screen.getByRole('button', { name: 'Choose what to create' }));
        await user.click(screen.getByRole('menuitem', { name: /New building block/ }));
        expect(onCreateBlock).toHaveBeenCalledTimes(1);
        expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it('while the first load is in flight it says so and shows no count', () => {
        render(<AutomationsOverview automations={[]} loading rowProps={stub<ComponentProps<typeof AutomationsOverview>['rowProps']>(rowProps)} />);
        expect(screen.getByText('Loading…')).toBeTruthy();
        expect(screen.queryByText('No automations yet')).toBeNull();
    });
});

describe('AutomationsOverview — navigation and recovery', () => {
    beforeEach(() => { cleanup(); store.clear(); });

    it('keeps the editor, previous runs and actions keyboard-independent in gallery cards', async () => {
        const user = userEvent.setup();
        const item = { id: 'm', title: 'Monthly invoice', isActive: true, lastStatus: 'error', lastRunAt: '2026-04-04T11:00:00Z' };
        const actions = { automation: item, onOpenRuns: vi.fn(), onSelect: vi.fn(), onCopyId: vi.fn() };
        render(<AutomationsOverview automations={[item]} rowProps={() => actions} />);
        const more = screen.getByRole('button', { name: 'More options' });
        more.focus();
        await user.keyboard('{Enter}');
        expect(screen.getByRole('menu')).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(more).toHaveFocus();
        const runs = screen.getByRole('button', { name: /View runs for Monthly invoice/ });
        runs.focus();
        await user.keyboard(' ');
        expect(actions.onOpenRuns).toHaveBeenCalledOnce();
        expect(actions.onSelect).not.toHaveBeenCalled();
        screen.getByRole('button', { name: /^Monthly invoice/ }).focus();
        await user.keyboard('{Enter}');
        expect(actions.onSelect).toHaveBeenCalledOnce();
    });

    it('labels reverse sorting for a screen reader and persists it', async () => {
        store.set('automationsOverviewView', 'list');
        const user = userEvent.setup();
        const rows = [{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Beta' }];
        const { unmount } = render(<AutomationsOverview automations={rows} />);
        const header = screen.getByRole('columnheader', { name: 'Automation' });
        await user.click(within(header).getByRole('button'));
        expect(header).toHaveAttribute('aria-sort', 'ascending');
        await user.click(within(header).getByRole('button'));
        expect(header).toHaveAttribute('aria-sort', 'descending');
        expect(rowTitles()).toEqual(['b', 'a']);
        unmount();
        render(<AutomationsOverview automations={rows} />);
        expect(rowTitles()).toEqual(['b', 'a']);
    });

    it('shows matching blocks when the library is collapsed without reporting a failed search', () => {
        render(<AutomationsOverview automations={[]} query="vendor" matchingBlocks={<button type="button">Vendor lookup</button>} />);
        expect(screen.getByRole('button', { name: 'Vendor lookup' })).toBeVisible();
        expect(screen.queryByText(/No automation matches/)).toBeNull();
    });

    it('warns about a failed refresh while keeping the last good results available', async () => {
        const user = userEvent.setup();
        const onRetry = vi.fn();
        render(<AutomationsOverview automations={[{ id: 'x', title: 'Receipts' }]} loadFailed onRetry={onRetry} />);
        expect(screen.getByRole('alert')).toHaveTextContent('out of date');
        expect(screen.getByText('Receipts')).toBeVisible();
        await user.click(within(screen.getByRole('alert')).getByRole('button'));
        expect(onRetry).toHaveBeenCalledOnce();
    });
});

function TripToBuilder({ remove = false }: { remove?: boolean }) {
    const session = useOverviewSession();
    const [page, setPage] = useState('library');
    if (page === 'editor') return <button type="button" onClick={() => setPage('back')}>Back</button>;
    const item = { id: 'm', title: 'Monthly invoice', isActive: true, lastStatus: 'error', lastRunAt: '2026-04-04T11:00:00Z' };
    const other = { id: 'n', title: 'Old draft', isDraft: true, isActive: false };
    const open = () => setPage('editor');
    return (
        <AutomationsOverview
            session={session}
            automations={page === 'back' && remove ? [other] : [item, other]}
            rowProps={automation => ({ automation, onSelect: open, onOpenRuns: open })}
        />
    );
}

function LargeLibrary() {
    const session = useOverviewSession();
    const [editing, setEditing] = useState(false);
    if (editing) return <button type="button" onClick={() => setEditing(false)}>Back</button>;
    const flows = Array.from({ length: 55 }, (_, i) => ({
        id: `w${i}`, title: `Workflow ${i}`, isActive: true, updatedAt: 200000 - i,
    }));
    return <AutomationsOverview session={session} automations={flows} rowProps={automation => ({ automation, onSelect: () => setEditing(true) })} />;
}

describe('return from an editor', () => {
    beforeEach(() => { cleanup(); store.clear(); });

    it('restores the active page and focus after opening a workflow below the fold', async () => {
        const user = userEvent.setup();
        render(<LargeLibrary />);
        await user.click(screen.getByRole('button', { name: 'Next page' }));
        await user.click(screen.getByText('Workflow 51'));
        await user.click(screen.getByText('Back'));
        expect(rowTitles()).toHaveLength(5);
        expect(screen.getByRole('button', { name: /^Workflow 51/ })).toHaveFocus();
    });

    it('expands only the requested lane, restoring it and keyboard focus across a round trip', async () => {
        store.set('automationsOverviewView', 'board');
        const user = userEvent.setup();
        render(<LargeLibrary />);
        const cards = () => screen.getAllByTestId('automations-overview-card');
        expect(cards()).toHaveLength(24);
        await user.click(screen.getByRole('button', { name: 'Show 24 more' }));
        expect(cards()).toHaveLength(48);
        expect(within(cards()[24]).getByRole('button')).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'Show 7 more' }));
        expect(cards()).toHaveLength(55);
        expect(within(cards()[48]).getByRole('button')).toHaveFocus();
        await user.keyboard('{Enter}');
        await user.click(screen.getByText('Back'));
        expect(within(cards()[48]).getByRole('button')).toHaveFocus();
    });

    it.each(['cards', 'list', 'board'])('restores a filter and the focused run action on %s, only in the same visit', async view => {
        store.set('automationsOverviewView', view);
        const user = userEvent.setup();
        const { unmount } = render(<TripToBuilder />);
        await user.click(screen.getByTestId('automations-overview-state-failing'));
        const action = () => screen.getByRole('button', { name: /View runs for Monthly invoice/ });
        action().focus();
        await user.keyboard('{Enter}');
        await user.click(screen.getByText('Back'));
        expect(action()).toHaveFocus();
        expect(screen.queryByText('Old draft')).not.toBeInTheDocument();
        unmount();
        render(<TripToBuilder />);
        expect(screen.getByText('Old draft')).toBeInTheDocument();
    });

    it('restores horizontal and per-lane scroll without focusing an unrelated item', async () => {
        store.set('automationsOverviewView', 'board');
        const user = userEvent.setup();
        render(<TripToBuilder remove />);
        const board = () => screen.getByTestId('automations-overview-board');
        const lane = () => board().querySelector<HTMLElement>('[data-lane-scroll="draft"]')!;
        board().scrollLeft = 125;
        lane().scrollTop = 67;
        await user.click(screen.getByRole('button', { name: /^Monthly invoice/ }));
        await user.click(screen.getByText('Back'));
        expect(board().scrollLeft).toBe(125);
        expect(lane().scrollTop).toBe(67);
        expect(screen.getByRole('button', { name: /^Old draft/ })).not.toHaveFocus();
    });
});
