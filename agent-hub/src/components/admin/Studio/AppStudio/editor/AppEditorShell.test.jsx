import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import toast from '@/components/shared/Toast';
import { setAdvancedMode } from './advancedMode';

// The component palette reads the session-cached component catalog for its
// per-card descriptions, so the shell needs the QueryClient it always has
// around it in the app. Shadowing `render` keeps every case below unchanged.
const render = (ui, options) => rtlRender(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        {ui}
    </QueryClientProvider>,
    options,
);


// The inspector is a sibling module with its own tests — mock it to keep this
// suite about the shell composition.
vi.mock('../inspector/InspectorPanel', () => ({
    default: ({ onCommit }) => <div data-testid="inspector-panel" data-has-commit={typeof onCommit === 'function'} />,
}));

vi.mock('../studioAppsApi', () => {
    const api = {
        saveDefinition: vi.fn().mockResolvedValue({ ok: true, version: 4, warnings: [], repairs: [] }),
        updateApp: vi.fn().mockResolvedValue({}),
        publish: vi.fn().mockResolvedValue({}),
        listVersions: vi.fn().mockResolvedValue({ versions: [] }),
        restoreVersion: vi.fn().mockResolvedValue({}),
        getApp: vi.fn().mockResolvedValue({}),
    };
    return { studioAppsApi: api, default: api };
});

import AppEditorShell from './AppEditorShell';
import { useEditorChrome } from './EditorChromeContext';
import { useAppEditor } from '../state/AppEditorContext';
import { BLANK_APP, KITCHEN_SINK } from '../state/sampleDefinitions';
import { studioAppsApi } from '../studioAppsApi';
import { waitingApi } from '../tests/goLiveApi';

const app = {
    id: 'app-1',
    name: 'Kitchen sink',
    definition: KITCHEN_SINK,
    version: 3,
    isPublished: false,
};

afterEach(() => setAdvancedMode(false));

describe('AppEditorShell', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // clearAllMocks keeps implementations, so a save shape set by one test
        // would otherwise leak into the next.
        studioAppsApi.saveDefinition.mockResolvedValue({ ok: true, version: 4, warnings: [], repairs: [] });
    });

    it('renders the header controls, tabs, canvas and mocked inspector', async () => {
        const user = userEvent.setup();
        render(<AppEditorShell app={app} onClose={vi.fn()} />);

        // Let the inspector chunk mount before the synchronous accessibility queries walk the canvas.
        expect(await screen.findByTestId('inspector-panel', {}, { timeout: 5000 })).toHaveAttribute('data-has-commit', 'true');

        // The editor header's own title (the edit canvas's app shell shows the name in its brand too).
        expect(within(screen.getByTestId('app-editor-header')).getByText('Kitchen sink')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Redo' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /publish/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Edit' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Preview' })).toBeInTheDocument();
        // Row 2 (EditorToolRow) carries undo/redo, the screen pills and the
        // component chips; the full ribbon only unfolds behind "All components".
        expect(screen.getByTestId('editor-tool-row')).toBeInTheDocument();
        expect(screen.getByTestId('palette-kicker')).toBeInTheDocument();
        expect(screen.queryByRole('toolbar', { name: 'Add a component' })).toBeNull();

        // Screen tabs + canvas content from the fixture (the canvas's app navigation names the screen too).
        expect(within(screen.getByTestId('editor-tool-row')).getByText('Dashboard')).toBeInTheDocument();
        // 'New request' exists as a tab AND as a canvas button label.
        expect(screen.getAllByText('New request').length).toBeGreaterThanOrEqual(2);
        expect(screen.getByText('Team dashboard')).toBeInTheDocument();

        // Version history has no button of its own any more — it is one of the
        // three items in the ⋯ menu.
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getByRole('menuitem', { name: 'Version history' })).toBeInTheDocument();
    });

    it('provides the rights of the person it opens for: a builder\'s editor does not ask about a publication only the owner makes', async () => {
        const waiting = vi.spyOn(waitingApi, 'waiting').mockResolvedValue({ waiting: null, round: null });
        const owner = render(<AppEditorShell app={app} onClose={vi.fn()} />);
        await waitFor(() => expect(waiting).toHaveBeenCalledWith('app-1'));
        owner.unmount();
        waiting.mockClear();
        render(<AppEditorShell app={{ ...app, buildRole: 'builder' }} onClose={vi.fn()} />);
        await new Promise((r) => { setTimeout(r, 20); });
        expect(waiting).not.toHaveBeenCalled();
        waiting.mockRestore();
    });

    it('starts with undo and redo disabled', () => {
        render(<AppEditorShell app={app} onClose={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled();
    });

    it('click-to-add from the palette commits into history (undo becomes possible)', async () => {
        const user = userEvent.setup();
        render(<AppEditorShell app={app} onClose={vi.fn()} />);

        // Row 2 carries the five most-used components as chips — click Heading.
        await user.click(screen.getByRole('button', { name: 'Heading' }));

        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled();
        });
        // The new node landed on the canvas: the fixture's dashboard now has
        // a second default "Heading" text besides the existing headings.
        expect(screen.getAllByText('Heading').length).toBeGreaterThan(0);
    });

    it('hangs the AI\'s plan on the canvas, from the cue the pane publishes — never in the conversation', async () => {
        const user = userEvent.setup();
        // Owner, 2026-09-16: the checklist used to ride at the top of the chat
        // thread and scrolled away under the messages it was describing.
        function PlanPublisher() {
            const chrome = useEditorChrome();
            return (
                <div data-testid="chat-slot">
                    <button type="button" onClick={() => chrome.publishBuildCue({ running: true, todos: [{ text: 'Link the table', done: true }, { text: 'Add the tiles', done: false }] })}>publish</button>
                    <button type="button" onClick={() => chrome.publishBuildCue(null)}>clear</button>
                </div>
            );
        }
        render(<AppEditorShell app={app} onClose={vi.fn()} chatSlot={<PlanPublisher />} />);
        expect(screen.queryByTestId('app-plan-panel')).toBeNull();

        await user.click(screen.getByRole('button', { name: 'publish' }));
        const panel = await screen.findByTestId('app-plan-panel');
        expect(panel.textContent).toContain('Link the table');
        expect(panel.textContent).toContain('Add the tiles');
        // On the canvas column, not inside the chat pane.
        expect(screen.getByTestId('chat-slot').contains(panel)).toBe(false);

        await user.click(screen.getByRole('button', { name: 'clear' }));
        await waitFor(() => expect(screen.queryByTestId('app-plan-panel')).toBeNull());
    });

    it('shows the collapsed AI rail without a chatSlot and the slot content with one', () => {
        const { unmount } = render(<AppEditorShell app={app} onClose={vi.fn()} />);
        expect(screen.getByLabelText('AI assistant (coming soon)')).toBeInTheDocument();
        unmount();

        render(<AppEditorShell app={app} onClose={vi.fn()} chatSlot={<div data-testid="chat-slot" />} />);
        expect(screen.getByTestId('chat-slot')).toBeInTheDocument();
        expect(screen.queryByLabelText('AI assistant (coming soon)')).not.toBeInTheDocument();
    });

    it('collapses the AI pane to a rail WITHOUT unmounting the slot, and reopens it', async () => {
        const user = userEvent.setup();
        render(<AppEditorShell app={app} onClose={vi.fn()} chatSlot={<div data-testid="chat-slot" />} />);

        await user.click(screen.getByRole('button', { name: 'Hide the AI builder' }));
        // Hidden, never unmounted: the transcript and a possibly-streaming AI
        // turn live in the slot, and collapsing the column must lose neither.
        expect(screen.getByTestId('chat-slot')).toBeInTheDocument();
        expect(screen.getByLabelText('AI builder')).toHaveClass('hidden');

        await user.click(screen.getByRole('button', { name: 'Show the AI builder' }));
        expect(screen.getByLabelText('AI builder')).not.toHaveClass('hidden');
        expect(screen.queryByRole('button', { name: 'Show the AI builder' })).not.toBeInTheDocument();
    });

    it('⌘K "Ask the AI builder" reopens a collapsed chat pane and focuses the composer', async () => {
        const user = userEvent.setup();
        render(
            <AppEditorShell
                app={app}
                onClose={vi.fn()}
                chatSlot={<textarea data-app-ai-composer aria-label="AI composer" />}
            />,
        );
        await user.click(screen.getByRole('button', { name: 'Hide the AI builder' }));
        expect(screen.getByLabelText('AI builder')).toHaveClass('hidden');

        // Open the command palette and run the AI action: the pane must come
        // back — focusing a composer inside a display:none pane is a no-op.
        fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
        await user.click(await screen.findByText('Ask the AI builder'));

        await waitFor(() => {
            expect(screen.getByLabelText('AI builder')).not.toHaveClass('hidden');
        });
        await waitFor(() => {
            expect(document.activeElement).toBe(screen.getByLabelText('AI composer'));
        });
    });

    it('opens Data / Logic / Roles from the segments, and keeps ⋯ a pure menu', async () => {
        const user = userEvent.setup();
        setAdvancedMode(false);
        render(<AppEditorShell app={app} onClose={vi.fn()} />);

        // Data, Logic and Roles are three of the five segments now — not tools
        // hidden in a menu.
        expect(screen.getByRole('radio', { name: 'Data' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: /Logic/ })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Roles' })).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getByRole('menuitem', { name: /Command palette/ })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Version history' })).toBeInTheDocument();
        // A pure menu: view-as is a menuitem routing to the command palette's
        // "Preview as" actions, never an embedded <select> (role="menu" allows
        // only menu items).
        expect(screen.getByRole('menuitem', { name: 'View as role…' })).toBeInTheDocument();
        // The ARIA menu pattern: opening moves focus to the first item so
        // arrow keys work immediately (the portal breaks natural tab order).
        await waitFor(() => {
            expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: /Command palette/ }));
        });

        // Variables is a SUBTAB of the Data view, not a dialog of its own.
        await user.click(screen.getByRole('radio', { name: 'Data' }));
        await user.click(await screen.findByRole('tab', { name: /Variables/ }, { timeout: 10000 }));
        expect(screen.getByRole('tab', { name: /Variables/ })).toHaveAttribute('aria-selected', 'true');
        // A panel view replaces the canvas and the inspector beside it.
        expect(screen.queryByTestId('inspector-panel')).toBeNull();
    });

    it('flushes pending saves and calls onClose when closing', async () => {
        const user = userEvent.setup();
        const onClose = vi.fn();
        render(<AppEditorShell app={app} onClose={onClose} />);
        await user.click(screen.getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it('keeps the editor open when the closing flush could not save (Bug 2)', async () => {
        const user = userEvent.setup();
        studioAppsApi.saveDefinition.mockResolvedValue({
            ok: false, invalid: true, errors: [{ message: 'Screen name is required' }],
        });
        const onClose = vi.fn();
        render(<AppEditorShell app={app} onClose={onClose} />);

        await user.click(screen.getByRole('button', { name: 'Heading' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled());

        await user.click(screen.getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(studioAppsApi.saveDefinition).toHaveBeenCalled(), { timeout: 2500 });
        // The work is still on screen and the reason is shown — closing here
        // would have thrown the unsaved edit away without a word.
        expect(onClose).not.toHaveBeenCalled();
        expect((await screen.findAllByText(/Not saved: something in the app needs fixing first\./)).length).toBeGreaterThan(0);
    });

    it('restore adopts the server definitionVersion as the next save base (Bug 3)', async () => {
        const user = userEvent.setup();
        const restored = JSON.parse(JSON.stringify(KITCHEN_SINK));
        restored.screens[0].name = 'Restored dashboard';
        studioAppsApi.listVersions.mockResolvedValue({
            versions: [{ id: 'ver-7', version: 7, createdAt: '2026-01-01T10:00:00.000Z' }],
        });
        // What the API really returns (sanitizeAppRow): definitionVersion, no `version`.
        studioAppsApi.getApp.mockResolvedValue({
            app: { id: 'app-1', name: 'Kitchen sink', definition: restored, definitionVersion: 12 },
        });
        studioAppsApi.saveDefinition.mockResolvedValue({ ok: true, version: 13, warnings: [], repairs: [] });
        render(<AppEditorShell app={app} onClose={vi.fn()} />);

        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Version history' }));
        // The first open imports the history dialog, then loads the selected app's versions.
        await user.click(await screen.findByRole('button', { name: 'Restore' }, { timeout: 5000 }));
        await user.click(await screen.findByRole('button', { name: 'Restore this version' }));
        // The header's screen pills (the edit canvas's app navigation names the screen too).
        await waitFor(() => expect(within(screen.getByTestId('editor-tool-row')).getByText('Restored dashboard')).toBeInTheDocument());

        // The next edit must save against 12 — with a stale base every save
        // comes back as a conflict.
        await user.click(screen.getByRole('button', { name: 'Heading' }));
        await waitFor(() => expect(studioAppsApi.saveDefinition).toHaveBeenCalled(), { timeout: 2500 });
        expect(studioAppsApi.saveDefinition.mock.calls[0][2]).toBe(12);
    });

    it('labels the command palette with the key THIS keyboard has (Bug 9)', async () => {
        const user = userEvent.setup();
        render(<AppEditorShell app={app} onClose={vi.fn()} />);
        // jsdom reports a non-Mac platform, so the hint must read Ctrl+K.
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getByRole('menuitem', { name: /Command palette/ })).toHaveTextContent('Ctrl+K');
    });

    it('an app request can be reopened from the empty page without losing the text or starting a build', async () => {
        const user = userEvent.setup();
        const text = 'Plan a delivery round';
        render(<AppEditorShell app={{ ...app, definition: BLANK_APP }} startWithChat
            chatSlot={<textarea data-app-ai-composer aria-label="Request" defaultValue={text} />} />);
        await user.click(screen.getByRole('button', { name: 'Hide the AI builder' }));
        await user.click(await screen.findByRole('button', { name: 'Go to your request' }));
        await waitFor(() => expect(screen.getByLabelText('Request')).toHaveFocus());
        expect(screen.getByLabelText('Request')).toHaveValue(text);
        await user.click(screen.getByRole('button', { name: 'Add heading' }));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Go to your request' })).toBeNull());
    });

    it('a blank page explains the real UI and offers starter chips (Bug 10)', async () => {
        const user = userEvent.setup();
        render(<AppEditorShell app={{ ...app, definition: BLANK_APP }} onClose={vi.fn()} />);

        expect(await screen.findByText(/Drag a component from the strip above/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Go to your request' })).toBeNull();
        // Nothing in this UI is called "Add" — the old copy pointed at a ghost.
        expect(screen.queryByText(/pick one from Add/)).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Add heading' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled());
        // The chip inserted through the normal path, so the placeholder is gone.
        expect(screen.queryByText(/Drag a component from the strip above/)).toBeNull();
    });

    it('conflict "Load latest" adopts the server definition but KEEPS undo history (Bug 2)', async () => {
        const user = userEvent.setup();
        const serverDef = JSON.parse(JSON.stringify(KITCHEN_SINK));
        serverDef.screens[0].name = 'Server dashboard';
        studioAppsApi.saveDefinition.mockResolvedValue({
            ok: false, conflict: true, currentVersion: 9, definition: serverDef,
        });
        render(<AppEditorShell app={app} onClose={vi.fn()} />);

        // Make an edit so there is real undo history to preserve.
        await user.click(screen.getByRole('button', { name: 'Heading' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled());

        // The autosave debounce fires → conflict → the conflict dialog appears.
        const loadLatest = await screen.findByRole('button', { name: 'Load latest' }, { timeout: 2500 });
        await user.click(loadLatest);

        // Server definition adopted…
        await waitFor(() => expect(within(screen.getByTestId('editor-tool-row')).getByText('Server dashboard')).toBeInTheDocument());
        // …and undo history is preserved (the dialog promises this).
        expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled();
    });

    it('conflict "Overwrite with mine" ignores a double-click and saves the edited def once (Bug 4)', async () => {
        const user = userEvent.setup();
        const serverDef = JSON.parse(JSON.stringify(KITCHEN_SINK));
        let releaseOverwrite;
        studioAppsApi.saveDefinition
            .mockResolvedValueOnce({ ok: false, conflict: true, currentVersion: 9, definition: serverDef })
            .mockImplementation(() => new Promise((r) => {
                releaseOverwrite = () => r({ ok: true, version: 11, warnings: [], repairs: [] });
            }));
        render(<AppEditorShell app={app} onClose={vi.fn()} />);

        // Edit so autosave has a dirty definition to save.
        await user.click(screen.getByRole('button', { name: 'Heading' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled());

        // Debounce fires → conflict dialog (exactly one save so far: the conflict).
        const overwriteBtn = await screen.findByRole('button', { name: /Overwrite/i }, { timeout: 2500 });
        await waitFor(() => expect(studioAppsApi.saveDefinition).toHaveBeenCalledTimes(1));

        // Two rapid clicks before the dialog unmounts — the in-flight guard must
        // let only ONE overwrite through.
        await user.click(overwriteBtn);
        await user.click(overwriteBtn);
        await waitFor(() => expect(studioAppsApi.saveDefinition).toHaveBeenCalledTimes(2));

        releaseOverwrite();
        // Still exactly two calls (1 conflict + 1 overwrite) after settling.
        await waitFor(() => expect(studioAppsApi.saveDefinition).toHaveBeenCalledTimes(2));
        // The overwrite persisted the EDITED definition (with the added heading),
        // captured at click time — not a stale/empty one.
        const countNodes = (def) => {
            let n = 0;
            const walk = (kids) => { for (const k of kids || []) { n++; if (k.children) walk(k.children); } };
            for (const s of def.screens) for (const sec of s.sections) walk(sec.children);
            return n;
        };
        const overwriteArgs = studioAppsApi.saveDefinition.mock.calls[1];
        expect(countNodes(overwriteArgs[1])).toBeGreaterThan(countNodes(KITCHEN_SINK));
        expect(overwriteArgs[2]).toBe(9); // saved against the server's current version
    });

    it('conflict "Overwrite with mine" tells the user when the overwrite is refused', async () => {
        const user = userEvent.setup();
        const toastError = vi.spyOn(toast, 'error').mockReturnValue(0);
        studioAppsApi.saveDefinition
            .mockResolvedValueOnce({ ok: false, conflict: true, currentVersion: 9, definition: JSON.parse(JSON.stringify(KITCHEN_SINK)) })
            .mockResolvedValue({ ok: false, managed: { message: 'Managed by a stage' }, error: 'This app is managed by a Solution stage.' });
        render(<AppEditorShell app={app} onClose={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: 'Heading' }));
        await user.click(await screen.findByRole('button', { name: /Overwrite/i }, { timeout: 2500 }));
        // In the person's words (editor/saveFailure.ts), not the save path's own text.
        await waitFor(() => expect(toastError).toHaveBeenCalledWith('Not saved: a Solution stage manages this app, so it cannot be changed here.'));
        toastError.mockRestore();
    });

    it('conflict "Overwrite with mine": an edit during the round trip saves on the new base, with no second conflict', async () => {
        const user = userEvent.setup();
        let releaseOverwrite;
        studioAppsApi.saveDefinition
            .mockResolvedValueOnce({ ok: false, conflict: true, currentVersion: 9, definition: JSON.parse(JSON.stringify(KITCHEN_SINK)) })
            .mockImplementationOnce(() => new Promise((r) => { releaseOverwrite = () => r({ ok: true, version: 11, warnings: [], repairs: [] }); }))
            .mockResolvedValue({ ok: true, version: 12, warnings: [], repairs: [] });
        render(<AppEditorShell app={app} onClose={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: 'Heading' }));
        await user.click(await screen.findByRole('button', { name: /Overwrite/i }, { timeout: 2500 }));
        await waitFor(() => expect(studioAppsApi.saveDefinition).toHaveBeenCalledTimes(2));

        // Another edit while the overwrite is on the wire.
        await user.click(screen.getByRole('button', { name: 'Heading' }));
        releaseOverwrite();
        await waitFor(() => expect(studioAppsApi.saveDefinition).toHaveBeenCalledTimes(3), { timeout: 4000 });
        expect(studioAppsApi.saveDefinition.mock.calls[2][2]).toBe(11);
        expect(screen.queryByRole('button', { name: /Overwrite/i })).toBeNull();
    });

    // The whole point of these: the server writes plain-English feedback on
    // every save and the shell used to drop it on the floor.
    describe('save feedback', () => {
        const addAHeading = async () => {
            const user = userEvent.setup();
            await user.click(screen.getByRole('button', { name: 'Heading' }));
            await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled());
        };

        it('shows the server warnings on the save pill and jumps to the node behind one', async () => {
            const user = userEvent.setup();
            studioAppsApi.saveDefinition.mockResolvedValue({
                ok: true,
                version: 4,
                warnings: [{
                    code: 'binding.table_unset',
                    path: 'screens[0].sections[0].children[0]',
                    message: 'This list has no table picked yet.',
                    hint: 'Pick a table before people use the app.',
                }],
                repairs: [],
            });
            render(<AppEditorShell app={app} onClose={vi.fn()} />);
            await addAHeading();

            const pill = await screen.findByRole('button', { name: /1 to check/ }, { timeout: 2500 });
            await user.click(pill);
            expect(screen.getByText('This list has no table picked yet.')).toBeInTheDocument();
            expect(screen.getByText('Pick a table before people use the app.')).toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: 'Show me' }));
            const target = KITCHEN_SINK.screens[0].sections[0].children[0].id;
            await waitFor(() => {
                expect(document.querySelector(`[data-node-id="${target}"]`)).toHaveAttribute('data-selected');
            });
        });

        it('counts repairs too and stays silent when the save was clean', async () => {
            studioAppsApi.saveDefinition.mockResolvedValue({
                ok: true,
                version: 4,
                warnings: [{ path: 'meta.name', message: 'The app has no description yet.' }],
                repairs: [{ code: 'style.clamped', path: 'screens[0]', message: 'A width was outside the allowed range and was set back.' }],
            });
            const { unmount } = render(<AppEditorShell app={app} onClose={vi.fn()} />);
            await addAHeading();
            await screen.findByRole('button', { name: /2 to check/ }, { timeout: 2500 });
            unmount();

            studioAppsApi.saveDefinition.mockClear();
            studioAppsApi.saveDefinition.mockResolvedValue({ ok: true, version: 4, warnings: [], repairs: [] });
            render(<AppEditorShell app={app} onClose={vi.fn()} />);
            await addAHeading();
            await waitFor(
                () => expect(screen.getByTestId('save-status-chip')).toHaveTextContent('Saved · v4'),
                { timeout: 2500 },
            );
            expect(screen.queryByText(/to check/)).toBeNull();
        });

        it('never shows an entry that would leak an internal role token', async () => {
            const user = userEvent.setup();
            studioAppsApi.saveDefinition.mockResolvedValue({
                ok: true,
                version: 4,
                warnings: [
                    { path: 'screens[0]', message: 'This screen is hidden from everyone.' },
                    { path: 'screens[0]', message: 'visibleToRoles contains "__nobody__".' },
                ],
                repairs: [],
            });
            render(<AppEditorShell app={app} onClose={vi.fn()} />);
            await addAHeading();

            const pill = await screen.findByRole('button', { name: /1 to check/ }, { timeout: 2500 });
            await user.click(pill);
            expect(screen.getByText('This screen is hidden from everyone.')).toBeInTheDocument();
            expect(screen.queryByText(/__nobody__/)).toBeNull();
        });

        it('keeps every validation error from a rejected save, not just the first', async () => {
            const user = userEvent.setup();
            studioAppsApi.saveDefinition.mockResolvedValue({
                ok: false,
                invalid: true,
                errors: [
                    { path: 'screens[0]', message: 'Screen name is required' },
                    { path: 'screens[0].sections[0].children[0]', message: 'This button has no action.', hint: 'Pick what it should do.' },
                ],
                warnings: [],
            });
            render(<AppEditorShell app={app} onClose={vi.fn()} />);
            await addAHeading();

            expect(await screen.findByText('Not saved: something in the app needs fixing first.', undefined, { timeout: 2500 })).toBeInTheDocument();
            await user.click(screen.getByRole('button', { name: 'All 2' }));
            expect(screen.getByText('Screen name is required')).toBeInTheDocument();
            expect(screen.getByText('This button has no action.')).toBeInTheDocument();
            expect(screen.getByText('Pick what it should do.')).toBeInTheDocument();
        });
    });

    describe('publish button', () => {
        it('says nothing about being current when publishedVersion is missing', () => {
            render(<AppEditorShell app={{ ...app, isPublished: true }} onClose={vi.fn()} />);
            expect(screen.getByRole('button', { name: /^Publish$/ })).toBeInTheDocument();
            expect(screen.queryByText(/up to date/)).toBeNull();
        });

        it('offers "Publish changes" while the live version is behind', () => {
            render(<AppEditorShell app={{ ...app, isPublished: true, publishedVersion: 2 }} onClose={vi.fn()} />);
            const btn = screen.getByRole('button', { name: /Publish changes/ });
            expect(btn).toHaveAttribute('title', expect.stringContaining('older than what you see here'));
        });

        it('wears the LIVE status word when the live version matches', () => {
            render(<AppEditorShell app={{ ...app, isPublished: true, publishedVersion: 3 }} onClose={vi.fn()} />);
            // The shared split pill (shared/StatusActionPill over statusOf.app):
            // the status half says it, the action half stays "Publish".
            expect(screen.getByTestId('publish-pill')).toHaveAttribute('data-status', 'live');
            expect(screen.getByRole('button', { name: 'Publish' })).toBeInTheDocument();
        });
    });

    it('admits that a role preview does not filter the data (Bug 3)', async () => {
        const user = userEvent.setup();
        const withRoles = { ...KITCHEN_SINK, roles: [{ id: 'staff', name: 'Staff' }] };
        render(<AppEditorShell app={{ ...app, definition: withRoles }} onClose={vi.fn()} />);

        await user.click(screen.getByTestId('view-as-capsule'));
        await user.click(screen.getByRole('menuitemradio', { name: 'Staff' }));

        const banner = document.querySelector('[data-preview-role-banner="staff"]');
        expect(banner.textContent).toContain('Lists and tables still show everything you can see');
        expect(banner.textContent).toContain('own rows once they open the app themselves');
    });

    it('records a whole AI turn (lock → transient drafts → commitTurn) as ONE undo step', async () => {
        const user = userEvent.setup();
        // Simulates BuilderChatPane's integration through the chrome handle:
        // lock, apply transient drafts (plain set_definition), then commitTurn.
        const DRAFT = JSON.parse(JSON.stringify(KITCHEN_SINK));
        DRAFT.screens[0].sections[0].children.push({
            id: 'cmp_aibtn1', type: 'heading', visible: true,
            props: { text: 'AI added heading', level: 2 },
            style: { span: 12, align: 'start', color: null },
        });

        function FakeAIPane() {
            const { dispatch } = useAppEditor();
            const chrome = useEditorChrome();
            return (
                <div>
                    <button
                        type="button"
                        onClick={() => dispatch({ type: 'set_stream_lock', streamLock: true })}
                    >
                        ai-lock
                    </button>
                    <button
                        type="button"
                        onClick={() => dispatch({ type: 'set_definition', definition: DRAFT })}
                    >
                        ai-draft
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            chrome.commitTurn(DRAFT);
                            chrome.markSaved(DRAFT, 9);
                            dispatch({ type: 'set_stream_lock', streamLock: false });
                        }}
                    >
                        ai-done
                    </button>
                </div>
            );
        }

        render(<AppEditorShell app={app} onClose={vi.fn()} chatSlot={<FakeAIPane />} />);
        expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();

        await user.click(screen.getByRole('button', { name: 'ai-lock' }));
        await user.click(screen.getByRole('button', { name: 'ai-draft' }));
        // Transient draft is on the canvas but NOT in history.
        expect(screen.getByText('AI added heading')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();

        await user.click(screen.getByRole('button', { name: 'ai-done' }));
        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled();
        });
        expect(screen.getByText('AI added heading')).toBeInTheDocument();

        // One Cmd+Z undoes the whole AI turn back to the pre-turn definition.
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(() => {
            expect(screen.queryByText('AI added heading')).not.toBeInTheDocument();
        });
        // markSaved adopted the server-persisted draft: nothing was re-saved
        // by autosave at the moment the turn completed.
        expect(studioAppsApi.saveDefinition).not.toHaveBeenCalledWith(
            'app-1', DRAFT, expect.anything(),
        );
    });

    it('keeps the built app when the turn ends before the last draft\'s effects ran, and never saves the pre-turn app over it', async () => {
        const user = userEvent.setup();
        const DRAFT = JSON.parse(JSON.stringify(KITCHEN_SINK));
        DRAFT.screens[0].sections[0].children.push({
            id: 'cmp_aibuilt', type: 'heading', visible: true,
            props: { text: 'Built by the AI', level: 2 },
            style: { span: 12, align: 'start', color: null },
        });

        function FakeAIPane() {
            const { dispatch } = useAppEditor();
            const chrome = useEditorChrome();
            const [lastDraftAt, setLastDraftAt] = useState(0);
            const endedRef = useRef(0);
            // The pane sits under the shell, so this effect runs BEFORE the
            // shell's effects of the same render: the order in which a `done`
            // event lands when it arrives before the passive effects of the
            // last draft's render have run. Then useBuilderTurn's handleDone.
            useEffect(() => {
                if (!lastDraftAt || endedRef.current === lastDraftAt) return;
                endedRef.current = lastDraftAt;
                chrome.commitTurn(DRAFT);
                chrome.markSaved(DRAFT, 9);
                dispatch({ type: 'set_version', version: 9 });
                dispatch({ type: 'set_stream_lock', streamLock: false });
            }, [lastDraftAt, chrome, dispatch]);
            return (
                <div>
                    <button type="button" onClick={() => dispatch({ type: 'set_stream_lock', streamLock: true })}>ai-lock</button>
                    <button
                        type="button"
                        onClick={() => {
                            dispatch({ type: 'set_definition', definition: DRAFT });
                            setLastDraftAt(Date.now());
                        }}
                    >
                        ai-last-draft-and-done
                    </button>
                </div>
            );
        }

        render(<AppEditorShell app={app} onClose={vi.fn()} chatSlot={<FakeAIPane />} />);
        await user.click(screen.getByRole('button', { name: 'ai-lock' }));
        await user.click(screen.getByRole('button', { name: 'ai-last-draft-and-done' }));

        // Past the autosave debounce: the build is still there and nothing was
        // saved (the builder route already persisted it). Before the fix the
        // canvas fell back to the pre-turn app and autosave wrote THAT, with
        // the version the turn had adopted, over the build.
        await new Promise((resolve) => { setTimeout(resolve, 1100); });
        expect(screen.queryByText('Built by the AI')).toBeInTheDocument();
        expect(studioAppsApi.saveDefinition).not.toHaveBeenCalled();

        // Still ONE undo step back to the pre-turn app.
        expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(() => {
            expect(screen.queryByText('Built by the AI')).not.toBeInTheDocument();
        });
    });
});

describe('AppEditorShell — inspector column', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        studioAppsApi.saveDefinition.mockResolvedValue({ ok: true, version: 4, warnings: [], repairs: [] });
        window.localStorage?.clear?.();
    });

    it('the inspector can be collapsed, giving its width back to the canvas', async () => {
        const user = userEvent.setup();
        // A fixed 320px column is not a layout decision, it is the absence of
        // one: too narrow for a binding editor, too wide when you are only
        // nudging spans.
        render(<AppEditorShell app={app} onClose={vi.fn()} />);
        expect(screen.getByRole('complementary', { name: 'Inspector' })).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Collapse the inspector' }));
        expect(screen.queryByRole('complementary', { name: 'Inspector' })).toBeNull();

        // …and back, from a rail that is still on screen.
        await user.click(screen.getByRole('button', { name: 'Show the inspector' }));
        expect(screen.getByRole('complementary', { name: 'Inspector' })).toBeInTheDocument();
        expect(await screen.findByTestId('inspector-panel', {}, { timeout: 5000 })).toHaveAttribute('data-has-commit', 'true');
    });

    it('the inspector is resizable, and the panel owns its width exactly once', () => {
        render(<AppEditorShell app={app} onClose={vi.fn()} />);
        const separator = screen.getByRole('separator', { name: 'Resize the inspector' });
        expect(separator).toBeInTheDocument();

        // Keyboard resize (the drag path shares this handler).
        fireEvent.keyDown(separator, { key: 'ArrowLeft' });
        expect(Number(separator.getAttribute('aria-valuenow'))).toBeGreaterThan(320);

        // ONE element owns the width. The inspector used to render a second
        // <aside> inside this one — two borders, two scroll containers, and two
        // different widths (320px outside, w-80 inside) fighting each other.
        expect(screen.getAllByRole('complementary', { name: 'Inspector' })).toHaveLength(1);
    });
});
