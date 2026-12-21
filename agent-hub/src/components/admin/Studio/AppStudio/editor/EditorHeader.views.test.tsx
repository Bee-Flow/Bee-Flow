import { DndContext } from '@dnd-kit/core';
import type { ComponentProps } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, it, expect, vi } from 'vitest';

// The palette (row 2) reads the component catalog; the views mount panels that
// each run their own fetch. This suite is about the HEADER — its five
// segments, the ⋯ menu and the publish pill — so every panel is stubbed to a
// marker and no test here makes a network call.
vi.mock('../studioAppsApi', () => ({
    studioAppsApi: {
        getCatalog: vi.fn().mockResolvedValue({ components: {} }),
        listVersions: vi.fn().mockResolvedValue({ versions: [] }),
        updateApp: vi.fn(),
        getApp: vi.fn(),
        restoreVersion: vi.fn(),
    },
}));
vi.mock('../tables/TablesManager', () => ({ default: () => <div>tables-manager</div> }));
vi.mock('../variables/VariablesManager', () => ({ default: () => <div>variables-manager</div> }));
vi.mock('../measures/MeasuresView', () => ({ default: () => <div>measures-view</div> }));
vi.mock('../rbac/AccessMatrix', () => ({ default: () => <div>access-matrix</div> }));
vi.mock('../rbac/RowRuleEditor', () => ({ default: () => <div>row-rules</div> }));
vi.mock('../rbac/RolesManager', () => ({
    default: ({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) => (
        <div>
            roles-manager
            <button type="button" onClick={() => onDirtyChange?.(true)}>make-dirty</button>
        </div>
    ),
}));
vi.mock('../tests/TestsView', () => ({ default: () => <div>tests-view</div> }));
vi.mock('../collab/BuildersTab', () => ({ default: () => <div>builders-tab</div> }));
// The dot beside the save status reads the app's tests: one failing test here.
vi.mock('../tests/testsApi', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../tests/testsApi')>()),
    testsApi: {
        list: vi.fn().mockResolvedValue({
            tests: [{ id: 't1', kind: 'action', target: { actionId: 'act1' }, label: 'Action act1', name: 'calculates', status: 'failed', revision: 1, origin: 'person', intent: null, confirmed: false, coverage: 'unconfirmed', lastRunAt: null, lastRunId: null }],
            coverage: { actions: { covered: 0, total: 1, uncovered: ['act1'] } },
        }),
    },
}));

import EditorHeader from './EditorHeader';
import { getAdvancedMode, setAdvancedMode } from './advancedMode';
import { AppEditorProvider } from '../state/AppEditorContext';
import { stub } from '@/test/mocks';
import { collabApi } from '../collab/collabApi';
import { askForBuilders } from '../collab/useWaitingCount';

// One screen, one button wired to one automation — so "Logic 1" has something
// to count and the Roles view has a role to list.
const DEF = {
    version: 2,
    meta: { icon: 'LayoutGrid' },
    roles: [{ id: 'seller', name: 'Seller' }],
    homeScreenId: 'scr1',
    screens: [{
        id: 'scr1',
        name: 'New request',
        sections: [{
            id: 'sec1',
            children: [{ id: 'btn1', type: 'button', props: { label: 'Calculate' }, onClick: 'act1' }],
        }],
    }],
    actions: { act1: { kind: 'run_automation', automationId: 'auto1' } },
};

/** The header's own props a test may set (the save state, notices, flush), beside the app row. */
type HeaderTestProps = Partial<Omit<ComponentProps<typeof EditorHeader>, 'app'>> & { app?: Record<string, unknown> };

function renderHeader({ app = {}, ...props }: HeaderTestProps = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const merged = { id: 'app1', name: 'Quote portal', definition: DEF, version: 12, ...app };
    const utils = render(
        <QueryClientProvider client={client}>
            <AppEditorProvider app={merged}>
                <DndContext>
                    <EditorHeader app={merged} onCommit={vi.fn()} {...props} />
                </DndContext>
            </AppEditorProvider>
        </QueryClientProvider>,
    );
    return { app: merged, ...utils };
}

afterEach(() => { setAdvancedMode(false); vi.restoreAllMocks(); });

// The views load as their own chunk; import it once up front so a cold runner
// does not spend the first find's wait on transforming it.
beforeAll(async () => {
    await import('./EditorViews');
}, 60_000);

describe('EditorHeader — the segments are one control', () => {
    it('can undo and redo a draft change while staying in Preview', async () => {
        const user = userEvent.setup();
        const onUndo = vi.fn();
        const onRedo = vi.fn();
        renderHeader({ canUndo: true, canRedo: true, onUndo, onRedo });
        const preview = screen.getByRole('radio', { name: 'Preview' });
        await user.click(preview);
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        await user.click(screen.getByRole('button', { name: 'Redo' }));
        expect(onUndo).toHaveBeenCalledOnce();
        expect(onRedo).toHaveBeenCalledOnce();
        expect(preview).toHaveAttribute('aria-checked', 'true');
    });

    it('keeps the logic overview and wired-action count available in basic mode', () => {
        renderHeader();
        expect(screen.getByRole('radio', { name: 'Edit' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('radio', { name: 'Preview' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Data' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Roles' })).toBeInTheDocument();
        // The device switch is a radio group too, so count the view segments by name.
        expect(['Edit', 'Preview', 'Data', 'Logic', 'Roles'].filter((n) => screen.queryByRole('radio', { name: new RegExp(`^${n}`) }))).toEqual(['Edit', 'Preview', 'Data', 'Logic', 'Roles']);
        expect(screen.getByRole('radio', { name: /^Logic\s*1$/ })).toBeInTheDocument();
    });

    it('shows Edit · Preview · Data · Logic n · Roles in Advanced mode, with the wired-logic count', () => {
        setAdvancedMode(true);
        renderHeader();
        expect(['Edit', 'Preview', 'Data', 'Logic', 'Roles'].filter((n) => screen.queryByRole('radio', { name: new RegExp(`^${n}`) }))).toHaveLength(5);
        // The one wired onClick is the count the segment carries.
        expect(screen.getByRole('radio', { name: /^Logic\s*1$/ })).toBeInTheDocument();
    });

    it('the ⋯ menu switches Advanced mode with a checkbox item, while Logic stays available', async () => {
        const user = userEvent.setup();
        renderHeader();
        await user.click(screen.getByRole('button', { name: 'More' }));
        const item = screen.getByRole('menuitemcheckbox', { name: /Advanced mode/ });
        expect(item).toHaveAttribute('aria-checked', 'false');
        expect(screen.getByText('Show the step-by-step logic editors')).toBeInTheDocument();
        await user.click(item);
        expect(getAdvancedMode()).toBe(true);
        expect(await screen.findByRole('radio', { name: /^Logic/ })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getByRole('menuitemcheckbox', { name: /Advanced mode/ })).toHaveAttribute('aria-checked', 'true');
        // With the Logic segment on screen, Run history is a tab of it and leaves the menu.
        expect(screen.queryByRole('menuitem', { name: 'Run history' })).not.toBeInTheDocument();
    });

    it('keeps Logic open when advanced mode is turned off', async () => {
        const user = userEvent.setup();
        setAdvancedMode(true);
        const onViewChange = vi.fn();
        renderHeader(stub<Parameters<typeof renderHeader>[0]>({ onViewChange }));
        await user.click(screen.getByRole('radio', { name: /^Logic/ }));
        expect(onViewChange).toHaveBeenLastCalledWith('logic');
        await act(async () => setAdvancedMode(false));
        expect(onViewChange).toHaveBeenLastCalledWith('logic');
    });

    it('Run history opens the run log directly and keeps basic mode', async () => {
        const user = userEvent.setup();
        const onViewChange = vi.fn();
        renderHeader(stub<Parameters<typeof renderHeader>[0]>({ onViewChange }));
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Run history' }));
        expect(onViewChange).toHaveBeenLastCalledWith('logic');
        expect(screen.queryByRole('radiogroup', { name: 'Logic or runs' })).not.toBeInTheDocument();
        expect(getAdvancedMode()).toBe(false);
    });

    it('row 2 (undo/redo · screens · components) exists in Edit and nowhere else', async () => {
        const user = userEvent.setup();
        renderHeader();
        expect(screen.getByTestId('editor-tool-row')).toBeInTheDocument();
        await user.click(screen.getByRole('radio', { name: 'Data' }));
        expect(screen.queryByTestId('editor-tool-row')).not.toBeInTheDocument();
    });

    it('Data and Roles are VIEWS, and the shell is told which one is open', async () => {
        const user = userEvent.setup();
        const onViewChange = vi.fn();
        renderHeader(stub<Parameters<typeof renderHeader>[0]>({ onViewChange }));
        expect(onViewChange).toHaveBeenCalledWith('edit');

        await user.click(screen.getByRole('radio', { name: 'Data' }));
        expect(onViewChange).toHaveBeenLastCalledWith('data');
        // Variables is a SUBTAB of Data (a deviation from the artboard, which
        // dropped it) — not a segment of its own.
        expect(screen.queryByRole('radio', { name: 'Variables' })).not.toBeInTheDocument();
        // The views load as their own chunk (HeaderRows), so they appear a moment after the click.
        expect(await screen.findByRole('tab', { name: /Variables/ })).toBeInTheDocument();
        // Measures is a subtab of Data too, beside the one Tables tab.
        expect(screen.queryByText('measures-view')).not.toBeInTheDocument();
        await user.click(screen.getByRole('tab', { name: 'Measures' }));
        expect(screen.getByText('measures-view')).toBeInTheDocument();

        await user.click(screen.getByRole('radio', { name: 'Roles' }));
        expect(onViewChange).toHaveBeenLastCalledWith('roles');
        expect(await screen.findByText('roles-manager')).toBeInTheDocument();
    });

    it('Tests is a view too, opened by its segment and by the dot beside the save status', async () => {
        const user = userEvent.setup();
        const onViewChange = vi.fn();
        renderHeader(stub<Parameters<typeof renderHeader>[0]>({ onViewChange }));
        await user.click(screen.getByRole('radio', { name: 'Tests' }));
        expect(onViewChange).toHaveBeenLastCalledWith('tests');
        expect(await screen.findByText('tests-view')).toBeInTheDocument();
        await user.click(screen.getByRole('radio', { name: 'Edit' }));
        expect(onViewChange).toHaveBeenLastCalledWith('edit');
        await user.click(await screen.findByRole('button', { name: 'A test fails' }));
        expect(onViewChange).toHaveBeenLastCalledWith('tests');
    });

    it('keeps the Roles panels MOUNTED across its subtabs (they hold unsaved drafts)', async () => {
        const user = userEvent.setup();
        renderHeader();
        await user.click(screen.getByRole('radio', { name: 'Roles' }));
        await user.click(await screen.findByRole('tab', { name: 'Row rules' }));
        // Still in the tree, merely hidden — unmounting would discard the draft.
        expect(screen.getByText('roles-manager')).toBeInTheDocument();
        expect(screen.getByText('row-rules')).toBeInTheDocument();
    });

    it('guards LEAVING the Roles view while a draft is unsaved', async () => {
        const user = userEvent.setup();
        const onViewChange = vi.fn();
        renderHeader(stub<Parameters<typeof renderHeader>[0]>({ onViewChange }));
        await user.click(screen.getByRole('radio', { name: 'Roles' }));
        await user.click(await screen.findByRole('button', { name: 'make-dirty' }));

        await user.click(screen.getByRole('radio', { name: 'Edit' }));
        expect(screen.getByText('Leave without saving?')).toBeInTheDocument();
        expect(onViewChange).toHaveBeenLastCalledWith('roles');

        await user.click(screen.getByRole('button', { name: 'Discard changes' }));
        expect(onViewChange).toHaveBeenLastCalledWith('edit');
    });
});

describe('EditorHeader — publish, view-as and the ⋯ menu', () => {
    it('paints LIVE with no next step when the published version IS the canvas', () => {
        renderHeader({ app: { isPublished: true, publishedVersion: 12, version: 12 } });
        const pill = screen.getByTestId('publish-pill');
        expect(pill).toHaveAttribute('data-status', 'live');
        expect(screen.getByRole('button', { name: 'Publish' })).toBeInTheDocument();
    });

    it('paints OUTDATED and offers "Publish changes" when the audience is behind', () => {
        renderHeader({ app: { isPublished: true, publishedVersion: 9, version: 12 } });
        expect(screen.getByTestId('publish-pill')).toHaveAttribute('data-status', 'stale');
        expect(screen.getByRole('button', { name: 'Publish changes' })).toBeInTheDocument();
    });

    it('says DRAFT for an app nobody can use yet', () => {
        renderHeader({ app: { isPublished: false, publishedVersion: null } });
        expect(screen.getByTestId('publish-pill')).toHaveAttribute('data-status', 'draft');
    });

    it('"View as" is a capsule that opens a role menu', async () => {
        const user = userEvent.setup();
        renderHeader();
        const capsule = screen.getByTestId('view-as-capsule');
        expect(capsule).toHaveTextContent('Owner');
        await user.click(capsule);
        expect(screen.getByRole('menuitemradio', { name: 'Seller' })).toBeInTheDocument();
    });

    it('opens the role picker directly from More and applies the same role as the capsule', async () => {
        const user = userEvent.setup();
        const onCommandOpenChange = vi.fn();
        renderHeader({ onCommandOpenChange });
        const more = screen.getByRole('button', { name: 'More' });
        await user.click(more);
        await user.click(screen.getByRole('menuitem', { name: 'View as role…' }));
        expect(screen.getByRole('menuitemradio', { name: 'Owner (full view)' })).toHaveAttribute('aria-checked', 'true');
        await user.click(screen.getByRole('menuitem', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'View as role…' }));
        await user.keyboard('{End}{Enter}');
        expect(screen.getByTestId('view-as-capsule')).toHaveTextContent('Seller');
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        expect(more).toHaveFocus();
        expect(onCommandOpenChange).not.toHaveBeenCalled();
    });

    it('⌘K, version history and view-as-role live in the ⋯ menu', async () => {
        const user = userEvent.setup();
        renderHeader();
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getByRole('menuitem', { name: /Command palette/ })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Version history' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'View as role…' })).toBeInTheDocument();
    });

    it('a builder\'s menu leaves out the owner\'s parts, and the name says who renames it', async () => {
        const user = userEvent.setup();
        renderHeader({ app: { buildRole: 'builder', rights: { settings: false, versions: false, run_log: false, publish: false, ai_builder: false } } });
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.queryByRole('menuitem', { name: 'Version history' })).not.toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'Run history' })).not.toBeInTheDocument();
        expect(screen.getByTestId('app-name')).toHaveAttribute('title', 'Only the owner of this app can do that.');
        await user.click(screen.getByTestId('app-name'));
        expect(screen.queryByRole('textbox', { name: /name/i })).not.toBeInTheDocument();
    });

    it('the save chip carries the canvas version', () => {
        renderHeader();
        expect(screen.getByTestId('save-status-chip')).toHaveTextContent('Saved · v12');
    });
});

describe('EditorHeader — a narrow header folds, it never wraps', () => {
    it('every view segment keeps a tooltip and a name when its word folds away to an icon', () => {
        setAdvancedMode(true);
        renderHeader();
        for (const name of ['Edit', 'Preview', 'Data', 'Roles', 'Tests']) {
            expect(screen.getByRole('radio', { name })).toHaveAttribute('title', name);
        }
        // The Logic count stays part of its name; the tooltip names the view.
        expect(screen.getByRole('radio', { name: /^Logic\s*1$/ })).toHaveAttribute('title', 'Logic');
    });

    it('the save chip names its state as a tooltip, for when only its icon shows', () => {
        renderHeader();
        expect(screen.getByTestId('save-status-chip')).toHaveAttribute('title', 'Saved · v12');
    });

    it('the header is one row: it never wraps the ⋯ button or the publish pill onto a second line', () => {
        renderHeader();
        const header = screen.getByTestId('app-editor-header');
        expect(header).toHaveClass('flex-nowrap');
        expect(header).not.toHaveClass('flex-wrap');
    });

    /*
     * One row only works when the right things give way. The tabs' wrapper used to shrink first
     * (min-w-0, zero basis) while the tabs inside could not, so they painted over the name, the
     * save chip, the notice and the publish pill. Now the tabs keep their width and take the free
     * space; the name truncates, a failed save's sentence truncates, "n to check" folds to its
     * number. jsdom lays nothing out: these are the rules, measured in a browser across name
     * length, Advanced mode, notices and a failed save when they were set.
     */
    it('the tabs never give way; the name and a failed save do', () => {
        renderHeader({ saveStatus: 'error', saveError: 'Failed to fetch', saveErrorKind: 'offline', onFlush: vi.fn() });
        const tabs = screen.getByTestId('view-segments');
        expect(tabs).toHaveClass('shrink-0', 'grow');
        expect(tabs).not.toHaveClass('min-w-0');
        expect(screen.getByTestId('app-name')).toHaveClass('shrink', 'min-w-12');
        const failed = screen.getByTestId('save-notice-capsule');
        expect(failed.parentElement).toHaveClass('min-w-0');
        expect(failed).toHaveAttribute('title', 'Not saved: the server cannot be reached. Your changes are kept in this tab.');
        expect(screen.getByTestId('publish-pill')).toHaveClass('shrink-0');
    });

    it('"n to check" folds to its number and keeps its sentence as its name, without shrinking under it', () => {
        renderHeader({ saveNotices: { warnings: [{ message: 'Check a', path: '' }, { message: 'Check b', path: '' }] } });
        const capsule = screen.getByRole('button', { name: '2 to check' });
        expect(capsule.parentElement).toHaveClass('shrink-0');
        expect(capsule.parentElement).not.toHaveClass('min-w-0');
        expect(capsule.querySelector('.tabular-nums')).toHaveTextContent('2');
    });

    it('the failing-tests dot stays at every width', async () => {
        renderHeader();
        const dot = await screen.findByTestId('tests-status-dot');
        for (let el: HTMLElement | null = dot; el && el.dataset.testid !== 'app-editor-header'; el = el.parentElement) {
            expect(el.className).not.toMatch(/:hidden\b/);
        }
    });
});

describe('EditorHeader — the changes that wait for the owner', () => {
    const waitFor = (n: number) => {
        vi.spyOn(collabApi, 'listBuilders').mockResolvedValue({ role: 'owner', people: [] });
        vi.spyOn(collabApi, 'listPendingChanges').mockResolvedValue(stub({
            changes: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, target: 'definition', part: 'screen:scr1', reasons: [], status: 'pending' })),
        }));
    };

    it('counts them on the Roles segment and on the Builders tab', async () => {
        const user = userEvent.setup();
        waitFor(2);
        renderHeader();
        await user.click(await screen.findByRole('radio', { name: /^Roles\s*2$/ }));
        expect(await screen.findByTestId('builders-tab-badge')).toHaveTextContent('2');
        expect(screen.getByTestId('builders-tab-badge')).toHaveAttribute('aria-label', '2 waiting for you');
    });

    it('shows no count to a builder, who has nothing to decide', async () => {
        vi.spyOn(collabApi, 'listBuilders').mockResolvedValue({ role: 'builder', people: [] });
        const pending = vi.spyOn(collabApi, 'listPendingChanges');
        renderHeader();
        await screen.findByRole('radio', { name: 'Roles' });
        expect(pending).not.toHaveBeenCalled();
    });

    it('a link to the builders opens the Roles view on its Builders tab', async () => {
        const user = userEvent.setup();
        waitFor(1);
        askForBuilders('app1');
        renderHeader();
        await user.click(await screen.findByRole('radio', { name: /^Roles/ }));
        expect(await screen.findByText('builders-tab')).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /Builders/ })).toHaveAttribute('aria-selected', 'true');
    });
});
