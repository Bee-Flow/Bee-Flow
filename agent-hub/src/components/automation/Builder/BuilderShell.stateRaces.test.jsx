import { render as rtlRender, act, waitFor, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Builder state races — three ways an edit or a run silently disappeared.
 *
 * All three produce NO error: the request succeeds, the toast says "saved",
 * and the state the shell keeps around is quietly wrong. That is exactly the
 * class of bug that regresses unnoticed, so each test names its symptom.
 *
 * The shell is driven through mocked children: BuildTab and SettingsTab hand
 * back the callbacks they'd invoke from the canvas / the Settings form, and
 * `authFetch` stands in for the server (it echoes writes back the way the real
 * PUT does, so the shell sees a realistic round-trip).
 */

vi.mock('@/utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));
vi.mock('../../shared/Toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
// Heavy leaves the shell only needs for their exports / rendering.
vi.mock('./DiagramPane', () => ({ default: () => null, applyAddNode: (d) => d }));
vi.mock('../../chat/InputArea', () => ({ default: () => null }));
vi.mock('../../admin/Studio/Executions/ExecutionsPanel', () => ({ default: () => null }));
vi.mock('./versions/VersionsTab', () => ({ default: () => null }));
vi.mock('./TriggerDiagnosePanel', () => ({ default: () => null }));

let buildTab = null;
let header = null;
let settings = null;
vi.mock('./BuilderHeader', () => ({ default: (p) => { header = p; return null; } }));
vi.mock('./BuildTab', () => ({ default: (p) => { buildTab = p; header = p.headerProps; return null; } }));
vi.mock('./SettingsTab', async () => {
    const { useQueuedSave } = await import('./settings/settingsUi');
    return { default: function Settings(p) {
        settings = { ...p, onSave: useQueuedSave(p.onSave, p.automation?.definition) };
        return null;
    } };
});

import { mountDesigner } from '@/test/automationDesignerHarness';
import { queryWrapper } from '@/test/queryWrapper';
import { authFetch } from '@/utils/helpers';
import BuilderShell from './BuilderShell';

// The hooks under this tree read through React Query, so every render needs
// a client above it — a fresh one per render, never the app singleton.
const render = (ui, options) => rtlRender(ui, { wrapper: queryWrapper(), ...options });

const D0 = () => ({
    schemaVersion: 2,
    trigger: { id: 'trg', type: 'trigger', kind: 'manual', label: 'Manually' },
    steps: [{ id: 's1', type: 'ai_step', label: 'Draft it', prompt: 'hi', position: { x: 0, y: 0 } }],
    edges: [{ from: 'trg', to: 's1' }],
});

let row;        // the stored automation row
let writes;     // [{ method, url, body }] in order
let dryRunGate; // deferred control over POST /dry-run
let activeRuns;

const json = (body, { ok = true, status = 200 } = {}) => ({ ok, status, json: () => Promise.resolve(body) });

// The last definition the shell PUT to the server.
const lastPutDefinition = () => {
    for (let i = writes.length - 1; i >= 0; i--) {
        if (writes[i].method === 'PUT' && writes[i].body?.definition) return writes[i].body.definition;
    }
    return null;
};

const putCount = () => writes.filter(w => w.method === 'PUT').length;

// Let the debounced visual save (500ms) fire and settle.
const flushDebouncedSave = async () => {
    await act(async () => { await new Promise(r => setTimeout(r, 600)); });
};

const mountShell = async () => {
    render(<BuilderShell automationId="a1" onBack={() => {}} user={{ id: 'u1' }} />);
    // Wait for the GET to land so the canvas has the stored definition.
    await waitFor(() => expect(buildTab?.rootDef?.steps?.length).toBe(1));
};

describe('BuilderShell — state races', () => {
    beforeEach(() => {
        buildTab = null; header = null; settings = null;
        row = { id: 'a1', title: 'Weekly digest', description: null, definition: D0() };
        writes = [];
        dryRunGate = null;
        activeRuns = [];
        authFetch.mockReset();
        authFetch.mockImplementation((url, opts = {}) => {
            const method = opts.method || 'GET';
            if (url === '/api/automation/' && method === 'POST') {
                const body = JSON.parse(opts.body);
                writes.push({ method, url, body });
                if (!body.definition) return Promise.resolve(json({ code: 'invalid_request' }, { ok: false, status: 400 }));
                row = { ...row, ...body, draftRevision: 'rev-first' };
                return Promise.resolve(json({ automation: { ...row } }));
            }
            if (url === '/api/automation/a1/steps/s1/run' && method === 'POST') {
                writes.push({ method, url, body: JSON.parse(opts.body) });
                return Promise.resolve(json({ run: { id: 'r1', status: 'success' }, steps: [{ stepId: 's1', status: 'success' }] }));
            }
            if (url === '/api/automation/a1' && method === 'GET') return Promise.resolve(json({ automation: { ...row } }));
            if (url === '/api/automation/a1' && method === 'PUT') {
                const body = JSON.parse(opts.body);
                writes.push({ method, url, body });
                row = { ...row, ...body };
                return Promise.resolve(json({ automation: { ...row } }));
            }
            if (url === '/api/automation/a1/dry-run') {
                return new Promise((res, rej) => { dryRunGate = { res, rej }; });
            }
            if (url === '/api/automation/_runs/active') return Promise.resolve(json({ active: activeRuns }));
            if (url.startsWith('/api/automation/builder/session/')) return Promise.resolve(json({}, { ok: false, status: 404 }));
            if (url.startsWith('/api/automation/a1/runs')) return Promise.resolve(json({ runs: [] }));
            if (url.startsWith('/ai/config/tiers-for-user')) return Promise.resolve(json({ auto: { label: 'Auto' } }));
            return Promise.resolve(json({}));
        });
    });

    afterEach(() => { cleanup(); });

    function flowletResponse(mode, delay) {
        row.draftRevision = 'base-rev';
        if (mode === 'refine') row.definition.layers = { enrich: { title: 'Original', steps: [] } };
        const send = authFetch.getMockImplementation();
        authFetch.mockImplementation(async (url, opts = {}) => {
            if (url !== '/api/automation/builder/layer-agent') return send(url, opts);
            const request = JSON.parse(opts.body);
            writes.push({ method: opts.method, url, body: request });
            const definition = { ...row.definition, layers: { enrich: {
                title: 'Enrich', trigger: { id: 'input', type: 'trigger', kind: 'layer_input' }, steps: [], edges: [],
            } } };
            row = { ...row, version: 3, draftRevision: 'ai-rev', definition };
            await delay;
            const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
            return new Response(event('draft', { automationId: row.id, draftRevision: 'ai-rev', version: 3, definition })
                + event('layer_agent_done', { layerKey: 'enrich' }) + event('done', { layerKey: 'enrich' }));
        });
    }

    it.each(['create', 'refine'])('adopts an AI flowlet %s as a saved edit with one undo entry', async mode => {
        flowletResponse(mode);
        await mountShell();
        const original = row.definition;
        await act(async () => {
            const saved = mode === 'create'
                ? await buildTab.onBuildLayer('Add a flowlet')
                : await buildTab.onRefineLayer('enrich', 'Improve it');
            expect(saved).toBe(true);
        });
        expect(writes[0].body).toMatchObject({ expectedRevision: 'base-rev', mode });
        expect(buildTab.rootDef.layers.enrich.title).toBe('Enrich');
        expect(buildTab.automation.version).toBe(3);
        await flushDebouncedSave();
        expect(putCount()).toBe(0);
        act(() => { header.onUndo(); });
        expect(header.canUndo).toBe(false);
        await flushDebouncedSave();
        expect(putCount()).toBe(1);
        expect(writes.at(-1).body).toMatchObject({ expectedRevision: 'ai-rev', definition: original });
    });

    it('does not replace a local edit made while a saved flowlet is arriving', async () => {
        let deliver;
        flowletResponse('create', new Promise(resolve => { deliver = resolve; }));
        await mountShell();
        let pending;
        await act(async () => { pending = buildTab.onBuildLayer('Create a layer'); });
        await waitFor(() => expect(writes).toHaveLength(1));
        const def = buildTab.rootDef;
        act(() => { buildTab.onVisualEditRoot({ ...def, steps: [...def.steps, { id: 'mine', type: 'set' }] }); });
        await act(async () => { deliver(); expect(await pending).toBe(false); });
        expect(buildTab.rootDef.steps.map(s => s.id)).toEqual(['s1', 'mine']);
        expect(buildTab.rootDef.layers).toBeUndefined();
        expect(header.canUndo).toBe(true);
    });

    it('keeps local edits and the recovery actions after cancelling a conflicted Ctrl+K jump', async () => {
        const user = userEvent.setup();
        const send = authFetch.getMockImplementation();
        authFetch.mockImplementation(async (url, opts = {}) => {
            if (url === '/api/automation/') return json({ automations: [row, { ...row, id: 'a2', title: 'Other automation' }] });
            if (url === '/api/automation/a1' && opts.method === 'PUT') {
                return json({ code: 'automation_changed', error: 'Concurrent change' }, { ok: false, status: 409 });
            }
            return send(url, opts);
        });
        mountDesigner({ initialTaskId: 'a1' });
        await waitFor(() => expect(buildTab?.automation?.id).toBe('a1'));
        const def = buildTab.rootDef;
        act(() => { buildTab.onVisualEditRoot({ ...def, steps: [...def.steps, { id: 's2', type: 'set' }] }); });
        await flushDebouncedSave();
        expect(screen.getByText('Save as a separate draft')).toBeVisible();
        await user.keyboard('{Control>}k{/Control}');
        await user.type(await screen.findByRole('combobox', { name: 'Jump to an automation' }), 'Other automation{Enter}');
        await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
        expect(buildTab.automation.id).toBe('a1');
        expect(buildTab.rootDef.steps).toHaveLength(2);
        expect(screen.getByText('Save as a separate draft')).toBeVisible();
        expect(authFetch.mock.calls.some(([url]) => url === '/api/automation/a2')).toBe(false);
    });

    it('keeps a Settings save when the next canvas edit is committed', async () => {
        await mountShell();

        // 1. A canvas edit seeds state.draft (moving a node is enough).
        const moved = { ...buildTab.scopedDef, steps: [{ ...buildTab.scopedDef.steps[0], position: { x: 120, y: 40 } }] };
        act(() => { buildTab.onVisualEdit(moved); });
        await flushDebouncedSave();

        // 2. Settings tab: enable "on success" notifications and Save. This is
        //    the exact payload SettingsTab.onApply builds — server definition +
        //    the notification/trigger-payload fields.
        act(() => { header.onTabChange('settings'); });
        await waitFor(() => expect(settings).toBeTruthy());
        const settingsDef = { ...row.definition, manualTriggerPayload: null, notificationSettings: { onSuccess: true } };
        await act(async () => {
            await settings.onSave({ title: 'Weekly digest', description: null, definition: settingsDef });
        });
        expect(row.definition.notificationSettings).toEqual({ onSuccess: true });

        // 3. Back to the editor, add any step. The commit wraps the CURRENT
        //    draft — which used to still be the pre-Settings one, so this write
        //    reverted the setting with no error anywhere.
        act(() => { header.onTabChange('build'); });
        await waitFor(() => expect(buildTab.scopedDef).toBeTruthy());
        expect(buildTab.scopedDef.notificationSettings).toEqual({ onSuccess: true });

        const withStep = {
            ...buildTab.scopedDef,
            steps: [...buildTab.scopedDef.steps, { id: 's2', type: 'ai_step', label: 'Send it', position: { x: 300, y: 40 } }],
        };
        act(() => { buildTab.onVisualEdit(withStep); });
        await flushDebouncedSave();

        expect(lastPutDefinition().notificationSettings).toEqual({ onSuccess: true });
        expect(row.definition.notificationSettings).toEqual({ onSuccess: true });
        expect(row.definition.steps.map(s => s.id)).toEqual(['s1', 's2']);
    });

    it('creates a valid named draft once when the first edit is a rename', async () => {
        render(<BuilderShell automationId={null} onBack={() => {}} user={{ id: 'u1' }} />);
        await waitFor(() => expect(header).toBeTruthy());
        await act(async () => { await header.onRename('Payments'); });
        expect(writes).toEqual([{ method: 'POST', url: '/api/automation/', body: {
            title: 'Payments',
            definition: { schemaVersion: 1, trigger: { id: 'trg', type: 'trigger', kind: 'manual', output: {} }, steps: [], edges: [], vars: {} },
        } }]);
        expect(header.savingState).toBe('saved');
        expect(buildTab.rootDef).toEqual(row.definition);
    });

    it('executes a fresh draft on the first click before the canvas debounce', async () => {
        render(<BuilderShell automationId={null} onBack={() => {}} user={{ id: 'u1' }} />);
        await waitFor(() => expect(buildTab).toBeTruthy());
        act(() => { buildTab.onVisualEditRoot(D0()); });
        await act(async () => { await buildTab.onExecuteStep('s1'); });
        expect(writes.filter(w => w.method === 'POST').map(w => w.url)).toEqual([
            '/api/automation/', '/api/automation/a1/steps/s1/run',
        ]);
        expect(writes.at(-1).body.expectedRevision).toBe('rev-first');
    });

    it('does not adopt the server definition on a title-only rename', async () => {
        await mountShell();

        // A canvas edit that has NOT been persisted yet (debounce still pending)
        // is newer than the row a rename reads back — adopting it would revert
        // the canvas.
        const moved = { ...buildTab.scopedDef, steps: [{ ...buildTab.scopedDef.steps[0], position: { x: 500, y: 90 } }] };
        act(() => { buildTab.onVisualEdit(moved); });
        await act(async () => { await header.onRename('Renamed'); });

        expect(buildTab.rootDef.steps[0].position).toEqual({ x: 500, y: 90 });
        await flushDebouncedSave();
        expect(row.definition.steps[0].position).toEqual({ x: 500, y: 90 });
    });

    it('a run-start request that throws leaves nothing running (BFSF-360)', async () => {
        // Another run of the same automation is going. It is never adopted as
        // this one: the canvas follows only the id the server answers with.
        activeRuns = [{ automationId: 'a1', runId: 'run-x', status: 'running', startedAt: 1 }];
        await mountShell();

        act(() => { header.onDryRun(); });
        await waitFor(() => expect(dryRunGate).toBeTruthy());
        expect(buildTab.state.dryRun?.status).not.toBe('running');

        await act(async () => {
            dryRunGate.rej(new Error('Network down'));
            for (let i = 0; i < 8; i++) await Promise.resolve();
        });

        // No stub was written before the server named a run, so nothing is
        // left 'running' to disable every ▶ Execute button.
        expect(buildTab.state.dryRun?.status).not.toBe('running');
        expect(buildTab.fatalError).toBe('Network down');
        expect(authFetch.mock.calls.some(([url]) => url === '/api/automation/_runs/active')).toBe(false);
    });

    it('keeps both settings and the next canvas edit when the first PUT is delayed', async () => {
        await mountShell();
        act(() => { header.onTabChange('settings'); });
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const send = authFetch.getMockImplementation();
        authFetch.mockImplementation(async (url, opts) => {
            const response = await send(url, opts);
            if (opts?.method === 'PUT' && putCount() === 1) await gate;
            return response;
        });

        const change = patch => {
            const def = settings.automation.definition;
            return settings.onSave({ definition: { ...def, runPolicy: { ...def.runPolicy, ...patch } } });
        };
        let first, second;
        await act(async () => { first = change({ retry: { max: 3 } }); });
        expect(putCount()).toBe(1);
        await act(async () => { second = change({ retentionDays: 7 }); });
        act(() => { header.onTabChange('build'); });
        const def = buildTab.rootDef;
        act(() => { buildTab.onVisualEditRoot({ ...def, steps: [...def.steps, { id: 's2', type: 'set' }] }); });
        expect(buildTab.rootDef.steps).toHaveLength(2);
        await act(async () => { release(); await Promise.all([first, second]); });
        expect(writes.map(w => w.body.definition.steps.length)).toEqual([1, 2]);
        expect(row.definition.runPolicy).toEqual({ retry: { max: 3 }, retentionDays: 7 });
        expect(buildTab.rootDef).toEqual(row.definition);
    });

    it('a settings change clears a stale redo and can itself be undone', async () => {
        await mountShell();
        const def = buildTab.rootDef;
        act(() => { buildTab.onVisualEditRoot({ ...def, steps: [...def.steps, { id: 's2', type: 'set' }] }); });
        act(() => { header.onUndo(); });
        expect(header.canRedo).toBe(true);
        act(() => { header.onTabChange('settings'); });
        await act(async () => { await settings.onSave({ definition: { ...def, runPolicy: { retentionDays: 7 } } }); });
        act(() => { header.onTabChange('build'); });
        expect(header.canRedo).toBe(false);
        act(() => { header.onRedo(); });
        expect(buildTab.rootDef.runPolicy.retentionDays).toBe(7);
        expect(row.definition.steps).toHaveLength(1);
        act(() => { header.onUndo(); });
        expect(buildTab.rootDef.runPolicy).toBeUndefined();
        act(() => { header.onRedo(); });
        expect(buildTab.rootDef.runPolicy.retentionDays).toBe(7);
    });

    it('puts a step-inspector save into undo/redo history so Redo cannot revert it', async () => {
        await mountShell();

        // 1. Canvas edit → history entry.
        const moved = { ...buildTab.scopedDef, steps: [{ ...buildTab.scopedDef.steps[0], position: { x: 200, y: 0 } }] };
        act(() => { buildTab.onVisualEdit(moved); });
        await flushDebouncedSave();

        // 2. Undo it — this is what loads the redo stack.
        act(() => { header.onUndo(); });
        await flushDebouncedSave();
        expect(header.canRedo).toBe(true);

        // 3. Now save from the node inspector.
        const beforeInspectorPuts = putCount();
        const edited = { ...buildTab.scopedDef, steps: [{ ...buildTab.scopedDef.steps[0], prompt: 'inspector wrote this' }] };
        await act(async () => { await buildTab.onSaveStep(edited); });
        expect(row.definition.steps[0].prompt).toBe('inspector wrote this');

        // The inspector's edit is a new branch: it clears the redo stack rather
        // than leaving a stale `future` entry that Redo would restore over it.
        expect(header.canRedo).toBe(false);
        act(() => { header.onRedo(); });
        await flushDebouncedSave();
        expect(buildTab.rootDef.steps[0].prompt).toBe('inspector wrote this');

        // Undo still works, and reaches the pre-inspector definition.
        expect(header.canUndo).toBe(true);
        act(() => { header.onUndo(); });
        await flushDebouncedSave();
        expect(buildTab.rootDef.steps[0].prompt).toBe('hi');

        // Committing to history must not double-write: the inspector persists
        // the definition itself, so applyVisualDraft's debounced PUT is skipped.
        // (The undo above is a local edit and legitimately persists once.)
        expect(putCount() - beforeInspectorPuts).toBe(2);
    });
});
