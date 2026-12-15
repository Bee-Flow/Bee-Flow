import { render as rtlRender, act, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Characterisation of the shell's lifecycle wiring: Activate / Pause, the AI
 * Act gate in front of going live (dialog, then one retry of the same call),
 * the trigger health check, and Step mode (org groups for the sharing menu,
 * Publish). Pinned before BuilderShell was split into hooks, so the split had
 * to keep every call, URL and order below.
 *
 * Same harness as BuilderShell.triggerPayload.test.jsx: stubbed children hand
 * back what the shell gave them, `authFetch` stands in for the server.
 */

vi.mock('@/utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));
vi.mock('../../shared/Toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('./DiagramPane', () => ({ default: () => null, applyAddNode: (d: unknown) => d }));
vi.mock('../../chat/InputArea', () => ({ default: () => null }));
vi.mock('../../admin/Studio/Executions/ExecutionsPanel', () => ({ default: () => null }));
vi.mock('./versions/VersionsTab', () => ({ default: () => null }));
vi.mock('../../shared/useConfirm', () => ({
    default: () => ({ confirm: () => Promise.resolve(true), confirmDialog: null }),
}));

let header: any = null;
let diagnose: any = null;
let aiAct: any = null;
let goLive: any = null;
vi.mock('./BuilderHeader', () => ({ default: (p: any) => { header = p; return null; } }));
vi.mock('./BuildTab', () => ({ default: (p: { headerProps: object; onVisualEditRoot: (graph: typeof DEF) => void }) => { header = p.headerProps; edit = p.onVisualEditRoot; return null; } }));
vi.mock('./SettingsTab', () => ({ default: () => null }));
vi.mock('./TriggerDiagnosePanel', () => ({ default: (p: any) => { diagnose = p; return null; } }));
vi.mock('./settings/AiActQuestionsDialog', () => ({ default: (p: any) => { aiAct = p; return null; } }));
// The confirmation in front of going live: the stub records what the shell
// asked; the layout unmounts it once it is answered.
vi.mock('./header/GoLiveDialog', () => ({ default: (p: any) => { goLive = p; return null; } }));

import BuilderShellJsx from './BuilderShell';
import { mayNavigate } from '@/utils/unsavedNavigation';
import { queryWrapper } from '@/test/queryWrapper';
import { authFetch } from '@/utils/helpers';

const BuilderShell = BuilderShellJsx as unknown as React.ComponentType<Record<string, unknown>>;
const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: queryWrapper() });
const fetchMock = vi.mocked(authFetch);

const DEF = {
    schemaVersion: 2,
    trigger: { id: 'trg', type: 'trigger', kind: 'app_event', label: 'App event' },
    steps: [{ id: 's1', type: 'ai_step', label: 'Draft it', prompt: 'hi', position: { x: 0, y: 0 } }],
    edges: [{ from: 'trg', to: 's1' }],
};

let row: Record<string, any>;
let edit: ((graph: typeof DEF) => void) | null;
let calls: Array<{ method: string; url: string }>;
let activateAnswers: Array<{ status: number; body: unknown }>;
const json = (body: unknown, { ok = true, status = 200 } = {}) => ({
    ok, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)),
});

function server(url: string, opts: RequestInit = {}) {
    const method = opts.method || 'GET';
    calls.push({ method, url });
    if (url === '/api/automation/a1' && method === 'GET') return Promise.resolve(json({ automation: { ...row } }));
    if (url === '/api/automation/a1' && method === 'PUT') {
        row = { ...row, ...JSON.parse(String(opts.body)), version: row.version + 1, draftRevision: `rev${row.version + 1}` };
        return Promise.resolve(json({ automation: { ...row } }));
    }
    if (url === '/api/automation/a1/activate') {
        const next = activateAnswers.shift() || { status: 200, body: null };
        if (next.status !== 200) return Promise.resolve(json(next.body, { ok: false, status: next.status }));
        row = { ...row, isActive: true, isDraft: false, draftRevision: 'activated-revision' };
        return Promise.resolve(json({ automation: { ...row } }));
    }
    if (url === '/api/automation/a1/publish') {
        row = { ...row, liveVersion: row.version, pendingChanges: 0 };
        return Promise.resolve(json({ automation: { ...row } }));
    }
    if (url === '/api/automation/a1/deactivate') {
        row = { ...row, isActive: false };
        return Promise.resolve(json({ automation: { ...row } }));
    }
    if (url === '/api/automation/a1/diagnose-trigger') return Promise.resolve(json({ ok: true, checks: ['subscribed'] }));
    if (url === '/api/step/st1' && method === 'GET') return Promise.resolve(json({ step: { ...row } }));
    if (url === '/api/step/st1/publish') return Promise.resolve(json({ step: { ...row, publishedVersion: 1 } }));
    if (url === '/api/groups/picker') return Promise.resolve(json([{ id: 'g1', name: 'Sales' }]));
    if (url === '/api/automation/_runs/active') return Promise.resolve(json({ active: [] }));
    if (url.startsWith('/api/automation/builder/session/')) return Promise.resolve(json({}, { ok: false, status: 404 }));
    if (url.startsWith('/ai/config/tiers-for-user')) return Promise.resolve(json({ auto: { label: 'Auto' } }));
    return Promise.resolve(json({}));
}

const posts = () => calls.filter(c => c.method === 'POST').map(c => c.url);

beforeEach(() => {
    header = null; diagnose = null; aiAct = null; goLive = null;
    calls = [];
    activateAnswers = [];
    row = { id: 'a1', title: 'Intake', definition: DEF, isActive: false, isDraft: false };
    fetchMock.mockReset();
    fetchMock.mockImplementation(server as any);
});
afterEach(() => { cleanup(); });

const goLivePosts = () => posts().filter(u => u.endsWith('/activate') || u.endsWith('/publish'));

/** Press Activate or Make live: the shell asks first, and nothing is posted until the answer. */
async function press(action: 'activate' | 'publish') {
    goLive = null;
    const before = goLivePosts().length;
    await act(async () => { await (action === 'publish' ? header.onPublish() : header.onActivate()); });
    await waitFor(() => expect(goLive?.action).toBe(action));
    expect(goLivePosts()).toHaveLength(before);
}
async function activateAndConfirm() {
    await press('activate');
    await act(async () => { await goLive.onConfirm(); });
}

async function mountAutomation() {
    render(<BuilderShell automationId="a1" onBack={() => {}} user={{ id: 'u1' }} />);
    await waitFor(() => expect(header?.automation?.id).toBe('a1'));
}

describe('BuilderShell lifecycle (characterisation)', () => {
    it('saves the latest visual change before the app shell may switch pages', async () => {
        row.version = 3;
        await mountAutomation();
        await act(async () => { edit?.({ ...DEF, steps: [{ ...DEF.steps[0], prompt: 'Sidebar exit' }] }); });
        expect(mayNavigate('/app/studio/automations/a1?view=runs')).toBe(true);
        expect(calls.filter(c => c.method === 'PUT')).toHaveLength(0);
        await act(async () => { expect(await mayNavigate('/app/studio/forms')).toBe(true); });
        expect(row.definition.steps[0].prompt).toBe('Sidebar exit');
        expect(calls.filter(c => c.method === 'PUT')).toHaveLength(1);
    });

    it('Activate posts /activate and the header follows the answer; Pause posts /deactivate', async () => {
        await mountAutomation();
        expect(header.isActive).toBe(false);
        expect(header.statusLabel).toBe('Paused');
        expect(header.canActivate).toBe(true);
        expect(header.canDiagnose).toBe(true);

        await activateAndConfirm();
        await waitFor(() => expect(header.isActive).toBe(true));
        expect(header.statusLabel).toBe('Live');
        expect(header.busy).toBe(false);
        expect(posts()).toContain('/api/automation/a1/activate');

        await act(async () => { await header.onDeactivate(); });
        await waitFor(() => expect(header.isActive).toBe(false));
        const pauseRequest = fetchMock.mock.calls.find(([url]) => String(url) === '/api/automation/a1/deactivate');
        expect(pauseRequest?.[1]?.body).toBe(JSON.stringify({ expectedRevision: 'activated-revision' }));
        expect(posts().filter(u => u.endsWith('/activate') || u.endsWith('/deactivate')))
            .toEqual(['/api/automation/a1/activate', '/api/automation/a1/deactivate']);
    });

    it('an AI Act refusal opens the questions dialog, and answering retries Activate once', async () => {
        activateAnswers = [{ status: 409, body: { error: 'Answer the AI Act questions first.', code: 'ai_act_check_required' } }];
        await mountAutomation();

        await activateAndConfirm();
        await waitFor(() => expect(aiAct).not.toBeNull());
        expect(aiAct.automationId).toBe('a1');
        expect(aiAct.action).toBe('activate');
        expect(header.isActive).toBe(false);

        // The retry goes straight to the call: the person already confirmed.
        goLive = null;
        await act(async () => { aiAct.onAnswered(); });
        await waitFor(() => expect(header.isActive).toBe(true));
        expect(goLive).toBeNull();
        expect(posts().filter(u => u.endsWith('/activate'))).toEqual(['/api/automation/a1/activate', '/api/automation/a1/activate']);
    });

    it('cancelling the confirmation posts nothing and leaves the automation as it was', async () => {
        await mountAutomation();
        await press('activate');
        expect(goLive.automation.id).toBe('a1');

        goLive.onCancel();
        await waitFor(() => expect(header.busy).toBe(false));
        expect(goLivePosts()).toEqual([]);
        expect(header.isActive).toBe(false);
        expect(header.statusLabel).toBe('Paused');
    });

    it('shows the saved version and sends only the approved revision even after a later change', async () => {
        row = { ...row, version: 3, draftRevision: 'rev3', isActive: true, liveVersion: 2 };
        await mountAutomation();
        await act(async () => { edit?.({ ...DEF, steps: [{ ...DEF.steps[0], prompt: 'Ready' }] }); });
        await press('publish');
        expect(goLive.automation).toMatchObject({ version: 4, draftRevision: 'rev4' });
        await act(async () => { edit?.({ ...DEF, steps: [{ ...DEF.steps[0], prompt: 'Later' }] }); });
        await act(async () => { await goLive.onConfirm(); });
        const post = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/publish'));
        expect(row.version).toBe(5);
        expect(JSON.parse(String(post?.[1]?.body))).toEqual({ version: 4, expectedRevision: 'rev4' });
    });

    it('Make vN live asks first, then posts /publish', async () => {
        row = { ...row, isActive: true, version: 5, liveVersion: 3, neverLive: false, pendingChanges: 2 };
        await mountAutomation();
        await press('publish');

        await act(async () => { await goLive.onConfirm(); });
        await waitFor(() => expect(goLivePosts()).toEqual(['/api/automation/a1/publish']));
        expect(header.busy).toBe(false);
    });

    it('Diagnose posts /diagnose-trigger and hands the answer to the panel', async () => {
        await mountAutomation();
        expect(diagnose).toBeNull();

        await act(async () => { await header.onDiagnose(); });
        await waitFor(() => expect(diagnose?.loading).toBe(false));
        expect(diagnose.result).toEqual({ ok: true, checks: ['subscribed'] });
        expect(diagnose.error).toBeNull();
        expect(diagnose.anchorRef).toBe(header.diagnoseAnchorRef);
        expect(posts()).toContain('/api/automation/a1/diagnose-trigger');
    });

    it('Step mode reads the org groups for the sharing menu and Publish posts to the Step router', async () => {
        row = { id: 'st1', title: 'Lookup', definition: { schemaVersion: 2, trigger: { id: 'trg', type: 'trigger', kind: 'layer_input', params: [] }, steps: [{ id: 'out', type: 'layer_output', fields: {} }], edges: [] } };
        const onPublished = vi.fn();
        render(<BuilderShell automationId="st1" mode="step" onBack={() => {}} user={{ id: 'u1' }} onPublished={onPublished} />);
        await waitFor(() => expect(header?.step?.id).toBe('st1'));
        await waitFor(() => expect(header.orgGroups).toEqual([{ id: 'g1', name: 'Sales' }]));
        expect(header.automation).toBeNull();
        expect(header.canActivate).toBe(false);
        expect(header.onAssistant).toBeNull();
        expect(header.onExportJson).toBeNull();

        await act(async () => { await header.onPublishStep(); });
        expect(posts()).toContain('/api/step/st1/publish');
        expect(onPublished).toHaveBeenCalledWith('st1');
        expect(header.busy).toBe(false);
    });

    it('an automation never reads the org groups', async () => {
        await mountAutomation();
        expect(header.orgGroups).toEqual([]);
        expect(calls.some(c => c.url === '/api/groups/picker')).toBe(false);
    });
});
