import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import scopedStorage from '@/utils/scopedStorage';
import { extractFormState, buildPatch } from './settings/formState';
import SettingsForm from './SettingsForm';
import { INTEGRATION_ITEMS } from './stepPalette';
import { buildStepFromPayload } from '../DiagramPane';
import { computeUpstreamGroups } from '../mapping/upstream';
import { VariablePickerProvider } from '../mapping/VariablePickerContext';

// HttpAuthPicker loads the credential list via useAutomationApi on mount
// (only when the Authentication section is expanded).
const api = {
    listHttpConnections: vi.fn(async () => ({
        connections: [
            { id: 'c-own', label: 'Prod API key', provider: 'http', kind: 'api_key', access: 'own', secretMeta: { headerName: 'X-API-Key' } },
            { id: 'c-lent', label: 'Team OAuth', provider: 'http', kind: 'oauth2_cc', access: 'lent', secretMeta: {} },
        ],
    })),
    createHttpConnection: vi.fn(async (body) => ({
        connection: { id: 'c-new', label: body.label, provider: 'http', kind: body.kind },
    })),
};
vi.mock('@/hooks/useAutomationApi', async (importOriginal) => {
    const mod = await importOriginal();
    return { ...mod, default: () => api };
});

const noIssues = { errors: [], warnings: [] };

function renderForm(step, { onPatch = vi.fn() } = {}) {
    return render(
        <VariablePickerProvider groups={[]} previewSample={null} stepLabelById={new Map()}>
            <SettingsForm step={step} modelTiers={{}} stepIssues={noIssues} saving={false} saveError={null} onPatch={onPatch} catalog={null} groups={[]} />
        </VariablePickerProvider>,
    );
}

describe('http_request — form state round-trip', () => {
    it('extractFormState fills sane defaults for a fresh step', () => {
        const step = buildStepFromPayload({ kind: 'http_request', label: 'HTTP Request' });
        const draft = extractFormState(step);
        expect(draft.url).toBe('');
        expect(draft.method).toBe('GET');
        expect(draft.headers).toEqual({});
        expect(draft.timeoutMs).toBe(10_000);
        expect(draft.blockPrivateTargets).toBe(true);
    });

    it('buildPatch persists everything, uppercases the method, and clamps the timeout', () => {
        const step = { id: 'h1', type: 'http_request' };
        const draft = {
            label: 'Call API', url: 'https://api.example.com/{{trigger.output.id}}',
            method: 'post', headers: { 'Content-Type': 'application/json' },
            body: '{"x":1}', timeoutMs: 999999, blockPrivateTargets: false,
        };
        const patch = buildPatch(step, draft);
        expect(patch.url).toBe('https://api.example.com/{{trigger.output.id}}');
        expect(patch.method).toBe('POST');
        expect(patch.headers).toEqual({ 'Content-Type': 'application/json' });
        expect(patch.body).toBe('{"x":1}');
        expect(patch.timeoutMs).toBe(60_000); // clamped
        expect(patch.blockPrivateTargets).toBe(false);
    });

    it('blockPrivateTargets defaults to TRUE when the draft omits it', () => {
        const patch = buildPatch({ id: 'h1', type: 'http_request' }, { url: 'https://x.test', method: 'GET' });
        expect(patch.blockPrivateTargets).toBe(true);
    });

    it('extractFormState reads step.auth into { connectionId } and defaults to null', () => {
        expect(extractFormState({ id: 'h1', type: 'http_request' }).auth).toBeNull();
        expect(extractFormState({ id: 'h1', type: 'http_request', auth: null }).auth).toBeNull();
        expect(extractFormState({ id: 'h1', type: 'http_request', auth: { connectionId: 'c-own' } }).auth)
            .toEqual({ connectionId: 'c-own' });
        // Malformed shapes degrade to null instead of round-tripping garbage.
        expect(extractFormState({ id: 'h1', type: 'http_request', auth: 'c-own' }).auth).toBeNull();
        expect(extractFormState({ id: 'h1', type: 'http_request', auth: {} }).auth).toBeNull();
    });

    it('buildPatch persists a selected credential and clears with explicit null', () => {
        const step = { id: 'h1', type: 'http_request', url: 'https://x.test' };
        const withAuth = buildPatch(step, { url: 'https://x.test', method: 'GET', auth: { connectionId: 'c-own' } });
        expect(withAuth.auth).toEqual({ connectionId: 'c-own' });
        const cleared = buildPatch(
            { ...step, auth: { connectionId: 'c-own' } },
            { url: 'https://x.test', method: 'GET', auth: null },
        );
        expect(cleared.auth).toBeNull(); // explicit null clears the definition
    });
});

describe('SettingsForm — HttpRequestFields', () => {
    beforeEach(() => {
        cleanup();
        scopedStorage.setCurrentUser('http-test-user');
        try { localStorage.clear(); } catch {}
    });

    const getStep = () => buildStepFromPayload({ kind: 'http_request', label: 'HTTP Request' });

    it('renders URL and Method, and the security toggle (on by default, inside Options)', async () => {
        const user = userEvent.setup();
        renderForm({ ...getStep(), id: 'h1' });
        expect(screen.getByText('URL')).toBeTruthy();
        expect(screen.getByText('Method')).toBeTruthy();
        // The security toggle lives in the (collapsed) Options accordion — expand it.
        await user.click(screen.getByText('Options'));
        const toggle = screen.getByRole('checkbox', { name: /Block requests to private/ });
        expect(toggle.checked).toBe(true); // blockPrivateTargets default on
    });

    it('does NOT show the Body section for a GET, but DOES for a POST', () => {
        renderForm({ ...getStep(), id: 'h1', method: 'GET' });
        expect(screen.queryByText('Body')).toBeNull();
        cleanup();
        renderForm({ ...getStep(), id: 'h1', method: 'POST' });
        expect(screen.getByText('Body')).toBeTruthy();
    });

    it('toggling the security checkbox off is reflected in the control', async () => {
        const user = userEvent.setup();
        renderForm({ ...getStep(), id: 'h1' });
        await user.click(screen.getByText('Options'));
        const toggle = screen.getByRole('checkbox', { name: /Block requests to private/ });
        await user.click(toggle);
        expect(toggle.checked).toBe(false);
    });
});

describe('SettingsForm — Authentication section (HttpAuthPicker)', () => {
    beforeEach(() => {
        cleanup();
        vi.clearAllMocks();
        scopedStorage.setCurrentUser('http-test-user');
        try { localStorage.clear(); } catch {}
    });

    const getStep = () => buildStepFromPayload({ kind: 'http_request', label: 'HTTP Request' });

    const openAuthSection = async () => {
        const user = userEvent.setup();
        await user.click(screen.getByText('Authentication'));
        // The picker lazy-loads on expand; wait for the loaded select.
        return waitFor(() => {
            const sel = screen.getAllByRole('combobox').find(s => s.querySelector('option[value=""]')?.textContent === 'None (no credential)');
            if (!sel) throw new Error('credential select not loaded yet');
            return sel;
        });
    };

    it('renders the accordion and lists own + shared credentials from the API', async () => {
        renderForm({ ...getStep(), id: 'h1' });
        const select = await openAuthSection();
        expect(api.listHttpConnections).toHaveBeenCalledTimes(1);
        const texts = Array.from(select.querySelectorAll('option')).map(o => o.textContent);
        expect(texts).toContain('None (no credential)');
        expect(texts).toContain('Prod API key — API key (custom header)');
        expect(texts).toContain('Team OAuth — OAuth2 (client credentials) (shared with you)');
        // Encrypted-vault hint is visible under the select.
        expect(screen.getByText(/stored encrypted in your organization's vault/)).toBeTruthy();
    });

    it('selecting a credential lands in the saved patch as auth.connectionId', async () => {
        const user = userEvent.setup();
        const onPatch = vi.fn(async () => {});
        renderForm({ ...getStep(), id: 'h1' }, { onPatch });
        const select = await openAuthSection();
        await user.selectOptions(select, 'c-own');
        await user.click(screen.getByText('Save'));
        await waitFor(() => expect(onPatch).toHaveBeenCalled());
        const patch = onPatch.mock.calls.at(-1)[0];
        expect(patch.auth).toEqual({ connectionId: 'c-own' });
    });

    it('picking None clears the credential (auth: null in the patch)', async () => {
        const user = userEvent.setup();
        const onPatch = vi.fn(async () => {});
        renderForm({ ...getStep(), id: 'h1', auth: { connectionId: 'c-own' } }, { onPatch });
        // Section defaults open when a credential is set — the select loads directly.
        const select = await waitFor(() => {
            const sel = screen.getAllByRole('combobox').find(s => s.querySelector('option[value=""]')?.textContent === 'None (no credential)');
            if (!sel) throw new Error('not loaded');
            return sel;
        });
        expect(select.value).toBe('c-own');
        await user.selectOptions(select, '');
        await user.click(screen.getByText('Save'));
        await waitFor(() => expect(onPatch).toHaveBeenCalled());
        expect(onPatch.mock.calls.at(-1)[0].auth).toBeNull();
    });

    it('shows a disabled Unknown-credential placeholder for an inaccessible id', async () => {
        renderForm({ ...getStep(), id: 'h1', auth: { connectionId: 'ghost' } });
        const select = await waitFor(() => {
            const sel = screen.getAllByRole('combobox').find(s => s.querySelector('option[value=""]')?.textContent === 'None (no credential)');
            if (!sel) throw new Error('not loaded');
            return sel;
        });
        expect(select.value).toBe('ghost');
        const ghost = select.querySelector('option[value="ghost"]');
        expect(ghost).toBeTruthy();
        expect(ghost.disabled).toBe(true);
        expect(ghost.textContent).toMatch(/Unknown credential \(not accessible\)/);
    });

    it('inline create posts the new credential and auto-selects it', async () => {
        const user = userEvent.setup();
        renderForm({ ...getStep(), id: 'h1' });
        const select = await openAuthSection();
        await user.click(screen.getByText('Add credential'));
        // Default auth type is Bearer token — a single password field.
        const form = screen.getByText('Save credential').closest('div').parentElement;
        const nameInput = form.querySelector('input[type="text"]');
        await user.clear(nameInput);
        await user.type(nameInput, 'My bearer');
        const tokenInput = form.querySelector('input[type="password"]');
        expect(tokenInput).toBeTruthy(); // secrets are never plain text inputs
        await user.clear(tokenInput);
        await user.type(tokenInput, 'tok-inline-test');
        await user.click(screen.getByText('Save credential'));
        await waitFor(() => expect(api.createHttpConnection).toHaveBeenCalledTimes(1));
        expect(api.createHttpConnection).toHaveBeenCalledWith({
            provider: 'http', kind: 'bearer', label: 'My bearer', secret: { token: 'tok-inline-test' },
        });
        await waitFor(() => expect(select.value).toBe('c-new'));
        // The mini-form collapsed back to the toggle.
        expect(screen.queryByText('Save credential')).toBeNull();
    });

    it('links to Settings for full credential management', async () => {
        renderForm({ ...getStep(), id: 'h1' });
        await openAuthSection();
        const link = screen.getByText('Manage credentials in Settings');
        // Top-level integrations tab — that's where IntegrationsSection hosts
        // ConnectionsManager (behind Advanced, which #named-connections opens);
        // /organisation/integrations is the org-admin panel.
        expect(link.getAttribute('href')).toBe('/app/settings/integrations#named-connections');
    });
});

describe('http_request — palette + upstream', () => {
    it('is offered as an Integrations palette item (design 1f moved the web service call out of Data)', () => {
        const item = INTEGRATION_ITEMS.find(i => i.id === 'http_request');
        expect(item).toBeTruthy();
        expect(item.payload.kind).toBe('http_request');
    });

    it('surfaces status/ok/body as bindable upstream fields for a downstream step', () => {
        const def = {
            trigger: { id: 'trg', kind: 'manual' },
            steps: [
                { id: 'h1', type: 'http_request', url: 'https://api.example.com', label: 'Call API' },
                { id: 'n1', type: 'notification', title: 'x' },
            ],
            edges: [{ from: 'trg', to: 'h1' }, { from: 'h1', to: 'n1' }],
        };
        const groups = computeUpstreamGroups(def, 'n1', {});
        const httpGroup = groups.find(g => g.id === 'h1');
        expect(httpGroup).toBeTruthy();
        expect(httpGroup.basePath).toBe('steps.h1.output');
        const fieldKeys = httpGroup.fields.map(f => f.key);
        expect(fieldKeys).toContain('status');
        expect(fieldKeys).toContain('ok');
        expect(fieldKeys).toContain('body');
    });
});

/**
 * `output.data` — the parsed body.
 *
 * `body` is a string and always was; a string can never satisfy `arrayRef` or
 * `repeat_for_each`, both of which require a real array, so a JSON API was
 * unusable as a list. `data` is the same body already parsed, added alongside
 * rather than replacing it — every saved automation reading `body` as text keeps
 * working byte for byte.
 */
describe('http_request — the parsed response', () => {
    it('offers `data` as a bindable field downstream', () => {
        const def = {
            trigger: { id: 'trg', kind: 'manual' },
            steps: [
                { id: 'h1', type: 'http_request', url: 'https://api.example.com', label: 'Call API' },
                { id: 'n1', type: 'notification', title: 'x' },
            ],
            edges: [{ from: 'trg', to: 'h1' }, { from: 'h1', to: 'n1' }],
        };
        const fields = computeUpstreamGroups(def, 'n1', {}).find(g => g.id === 'h1').fields.map(f => f.key);
        expect(fields).toContain('data');
        // …without taking the raw text away.
        expect(fields).toContain('body');
    });

    it('stops offering it when the author turned parsing off', () => {
        const def = {
            trigger: { id: 'trg', kind: 'manual' },
            steps: [
                { id: 'h1', type: 'http_request', url: 'https://api.example.com', parseResponse: 'never' },
                { id: 'n1', type: 'notification', title: 'x' },
            ],
            edges: [{ from: 'trg', to: 'h1' }, { from: 'h1', to: 'n1' }],
        };
        const fields = computeUpstreamGroups(def, 'n1', {}).find(g => g.id === 'h1').fields.map(f => f.key);
        expect(fields).not.toContain('data');
    });

    it('defaults to auto and stores that as absence', () => {
        const step = buildStepFromPayload({ kind: 'http_request', label: 'HTTP Request' });
        const draft = extractFormState(step);
        expect(draft.parseResponse).toBe('auto');
        expect(buildPatch(step, draft).parseResponse).toBeUndefined();
    });

    it('persists an explicit override', () => {
        const step = buildStepFromPayload({ kind: 'http_request', label: 'HTTP Request' });
        expect(buildPatch(step, { ...extractFormState(step), parseResponse: 'always' }).parseResponse).toBe('always');
        expect(buildPatch(step, { ...extractFormState(step), parseResponse: 'never' }).parseResponse).toBe('never');
    });

    it('offers the three choices in Options', async () => {
        const user = userEvent.setup();
        renderForm(buildStepFromPayload({ kind: 'http_request', label: 'HTTP Request' }));
        await user.click(screen.getByText('Options'));
        const select = screen.getByDisplayValue('Read JSON automatically');
        expect([...select.querySelectorAll('option')].map(o => o.value)).toEqual(['auto', 'always', 'never']);
    });
});
