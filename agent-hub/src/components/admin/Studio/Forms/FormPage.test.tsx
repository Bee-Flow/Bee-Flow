import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FormPage from './FormPage';
import { mayNavigate, whenMayNavigate } from '@/utils/unsavedNavigation';

/**
 * The Form page: the owner gets four tabs and saves through PUT /:id with the
 * whole definition; a colleague the answers table is shared with gets only
 * Answers and no rename; the token is never in a navigation call; unsaved
 * questions ask before a tab switch; Settings' collect toggle saves
 * `collect` on the trigger form.
 */

const { api } = vi.hoisted(() => ({
    api: {
        getForm: vi.fn(), updateAutomation: vi.fn(), activate: vi.fn(), deactivate: vi.fn(),
        deleteAutomation: vi.fn(), provisionAnswersTable: vi.fn(),
        listFormPages: vi.fn(), createFormPage: vi.fn(), rotateFormPage: vi.fn(),
    },
}));
const publish = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock('@/api/queries/automation/meta', () => ({ publishAutomation: publish }));
vi.mock('@/hooks/useAutomationApi', () => ({ default: () => api }));
vi.mock('./answers/AnswersDashboard', () => ({
    default: ({ datatableId, grade, mine }: { datatableId?: unknown; grade?: unknown; mine?: unknown }) => <div data-testid="dash-stub" data-table={datatableId} data-grade={grade || ''} data-mine={String(!!mine)} />,
}));
vi.mock('@/components/automation/Builder/flow/settings/FormBuilderFields', () => ({
    default: ({ form, onChange }: { form: { title?: string }; onChange: (...args: unknown[]) => void }) => (
        <div data-testid="builder-stub">
            <input aria-label="Title" value={form.title || ''} onChange={(e) => onChange({ ...form, title: e.target.value })} />
        </div>
    ),
}));
vi.mock('../Datatables/datatablesApi', () => ({
    datatablesApi: { get: vi.fn().mockResolvedValue({ datatable: { id: 'tbl_a', name: 'Answers', grade: 'owner', scopeKind: 'org', isPublished: false, sharedGroups: [], writeMode: 'grants' } }), listGrants: vi.fn().mockResolvedValue({ grants: [] }) },
}));
vi.mock('../Datatables/DatatableSharing', () => ({ default: () => <div data-testid="sharing-stub" /> }));
vi.mock('../AppStudio/rbac/useAppRoles', () => ({ useOrgDirectory: () => ({ users: [{ id: 'u-pat', name: 'Pat Jansen' }], groups: [{ id: 'g-fin', name: 'Finance' }] }) }));

const TOKEN = 'a'.repeat(48);
const DEFINITION = {
    schemaVersion: 1,
    trigger: { id: 'trg', type: 'trigger', kind: 'form', form: { title: 'Customer feedback', collect: true, fields: [{ name: 'q1', type: 'text', label: 'Q1' }] } },
    steps: [], edges: [], vars: {},
};
const row = (over = {}) => ({
    id: TOKEN, url: `/f/${TOKEN}`, automationId: 'au1', triggerStepId: null, title: 'Customer feedback', live: true,
    submissions: 5, lastSeenAt: null, createdAt: '2026-09-01T00:00:00Z', mine: true, canManage: true,
    answers: { collecting: true, datatableId: 'tbl_a', grade: 'owner', rowCount: 5, linked: true, lastWriteError: null },
    ...over,
});
const detail = (over = {}) => ({
    ...row(), isActive: true, isDraft: false,
    questions: { title: 'Customer feedback', description: '', submitLabel: '', successMessage: '', collect: true, fields: [{ name: 'q1', type: 'text', label: 'Q1' }], theme: null },
    pages: [], definition: DEFINITION, automationTitle: 'Feedback', draftRevision: 'a'.repeat(64),
    ...over,
});

beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    api.getForm.mockResolvedValue({ form: detail() });
    api.updateAutomation.mockResolvedValue({ automation: { id: 'au1' }, answers: { datatableId: 'tbl_a' } });
});

const renderPage = (props = {}) => render(<FormPage form={row()} onBack={vi.fn()} onNavigate={vi.fn()} onTab={vi.fn()} {...props} />);

describe('<FormPage>', () => {
    it('the owner gets Questions · Share · Answers · Settings, opens on Questions and can rename', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        renderPage({ onNavigate });
        await screen.findByTestId('builder-stub');
        const tabs = screen.getAllByRole('tab').map(el => el.textContent);
        expect(tabs.join('|')).toMatch(/Questions.*Share.*Answers.*Settings/);
        expect(api.getForm).toHaveBeenCalledWith('au1');
        await user.click(screen.getByTestId('form-page-open-automation'));
        expect(onNavigate).toHaveBeenCalledWith('studio/automations/au1');
        for (const [target] of onNavigate.mock.calls) expect(target).not.toContain(TOKEN);
    });

    it('saving the questions PUTs the WHOLE definition with the edited trigger form', async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByTestId('builder-stub');
        await user.clear(screen.getByLabelText('Title'));
        await user.type(screen.getByLabelText('Title'), 'Feedback 2026');
        await user.click(screen.getByTestId('form-save'));
        await waitFor(() => expect(api.updateAutomation).toHaveBeenCalled());
        const [id, body] = api.updateAutomation.mock.calls[0];
        expect(id).toBe('au1');
        expect(body.expectedRevision).toBe('a'.repeat(64));
        expect(body.definition.trigger.form.title).toBe('Feedback 2026');
        expect(body.definition.trigger.form.collect).toBe(true);
        expect(body.definition.steps).toEqual([]);
    });

    it('unsaved questions ask before a tab switch, and "Keep editing" stays', async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByTestId('builder-stub');
        await user.clear(screen.getByLabelText('Title'));
        await user.type(screen.getByLabelText('Title'), 'Changed');
        await user.click(screen.getByRole('tab', { name: /Share/ }));
        expect(await screen.findByText('Unsaved changes')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Keep editing' }));
        expect(screen.getByTestId('builder-stub')).toBeTruthy();
    });

    it('keeps edits on a cancelled sidebar exit and asks only once when a local exit reaches the shell', async () => {
        const user = userEvent.setup();
        const go = vi.fn();
        const page = renderPage({ onNavigate: () => whenMayNavigate(go) });
        await user.type(await screen.findByLabelText('Title'), ' changed');
        const unload = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(unload);
        expect(unload.defaultPrevented).toBe(true);
        act(() => { whenMayNavigate(go); whenMayNavigate(go); });
        expect(go).not.toHaveBeenCalled();
        await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
        expect(go).not.toHaveBeenCalled();
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toContain('changed');
        await user.click(screen.getByTestId('form-page-open-automation'));
        await user.click(await screen.findByRole('button', { name: 'Leave' }));
        await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
        expect(screen.queryByText('Unsaved changes')).toBeNull();
        page.unmount();
        expect(mayNavigate()).toBe(true);
    });

    it('blocks app navigation while a form write is in flight', async () => {
        const user = userEvent.setup();
        let complete!: () => void;
        api.updateAutomation.mockImplementationOnce(() => new Promise(resolve => {
            complete = () => resolve({ automation: { id: 'au1' } });
        }));
        renderPage();
        await user.type(await screen.findByLabelText('Title'), ' revise');
        await user.click(screen.getByTestId('form-save'));
        expect(await mayNavigate()).toBe(false);
        await act(async () => { complete(); });
        expect(screen.queryByText('Unsaved changes')).toBeNull();
    });

    it('opens a later page by step id and asks before leaving unsaved edits', async () => {
        const user = userEvent.setup();
        api.getForm.mockResolvedValue({ form: detail({ pages: [{ stepId: 'next&run=other', label: 'Office address' }] }) });
        const onNavigate = vi.fn();
        renderPage({ onNavigate });
        await user.type(await screen.findByLabelText('Title'), ' revised');
        await user.click(screen.getByRole('button', { name: /Office address/ }));
        expect(onNavigate).not.toHaveBeenCalled();
        await user.click(await screen.findByRole('button', { name: 'Leave' }));
        expect(onNavigate).toHaveBeenCalledWith('studio/automations/au1?view=build&step=next%26run%3Dother');
    });

    it('the workflow button and the back button guard unsaved questions', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        const onBack = vi.fn();
        renderPage({ onNavigate, onBack });
        await user.type(await screen.findByLabelText('Title'), ' changed');
        await user.click(screen.getByTestId('form-page-open-automation'));
        await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
        expect(onNavigate).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'All forms' }));
        await user.click(await screen.findByRole('button', { name: 'Leave' }));
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('drops editor data and links if access was withdrawn during a write', async () => {
        const user = userEvent.setup();
        const denied = Object.assign(new Error('Access changed'), { status: 403 });
        api.getForm.mockResolvedValueOnce({ form: detail() }).mockRejectedValue(denied);
        api.updateAutomation.mockRejectedValueOnce(denied);
        renderPage();
        await user.type(await screen.findByLabelText('Title'), ' changed');
        expect(screen.getByTestId('form-page-copy')).toBeTruthy();
        await user.click(screen.getByTestId('form-save'));
        await screen.findByRole('alert');
        expect(screen.queryByTestId('form-page-copy')).toBeNull();
        expect(screen.queryByTestId('form-page-open')).toBeNull();
        expect(screen.queryByTestId('builder-stub')).toBeNull();
        expect(screen.queryByTestId('form-page-open-automation')).toBeNull();
    });

    it('offers a review when the workflow changed, then saves against the newest steps and revision', async () => {
        const user = userEvent.setup();
        const latest = { ...DEFINITION, steps: [{ id: 'added-in-builder', type: 'note' }] };
        api.getForm.mockResolvedValueOnce({ form: detail() }).mockResolvedValue({
            form: detail({ definition: latest, draftRevision: 'b'.repeat(64) }),
        });
        api.updateAutomation.mockRejectedValueOnce(Object.assign(new Error('Changed'), { code: 'automation_changed' }));
        renderPage();
        await user.type(await screen.findByLabelText('Title'), ' changed');
        await user.click(screen.getByTestId('form-save'));
        await user.click(await screen.findByRole('button', { name: 'Combine changes' }));
        expect(api.updateAutomation).toHaveBeenCalledTimes(1);
        await user.click(screen.getByTestId('form-save'));
        const [, request] = api.updateAutomation.mock.calls[1];
        expect(request.expectedRevision).toBe('b'.repeat(64));
        expect(request.definition.steps).toEqual(latest.steps);
        expect(request.definition.trigger.form.title).toBe('Customer feedback changed');
    });

    it('shows competing edits in context and waits for a decision before replacing a draft', async () => {
        const user = userEvent.setup();
        const definition = { ...DEFINITION, trigger: { ...DEFINITION.trigger, form: { ...DEFINITION.trigger.form, title: 'Team inbox' } } };
        api.getForm.mockResolvedValueOnce({ form: detail() }).mockResolvedValue({
            form: detail({ definition, draftRevision: 'c'.repeat(64) }),
        });
        api.updateAutomation.mockRejectedValueOnce(Object.assign(new Error('Changed'), { code: 'automation_changed' }));
        renderPage();
        await user.type(await screen.findByLabelText('Title'), ' changed');
        await user.click(screen.getByTestId('form-save'));
        const comparison = await screen.findByTestId('question-conflict');
        expect(comparison).toBe(document.activeElement);
        expect(comparison.textContent).toContain('Team inbox');
        expect(comparison.textContent).toContain('Customer feedback changed');
        expect(screen.queryByTestId('form-save')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Discard my changes and reload' }));
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Team inbox');
        expect(api.updateAutomation).toHaveBeenCalledTimes(1);
    });

    it('a colleague with a viewer grade gets only Answers, no rename, no automation button', async () => {
        api.getForm.mockResolvedValue({ form: detail({ mine: false, definition: undefined, answers: { collecting: true, datatableId: 'tbl_a', grade: 'viewer', rowCount: 5 } }) });
        renderPage({ form: row({ mine: false, answers: { collecting: true, datatableId: 'tbl_a', grade: 'viewer', rowCount: 5 } }) });
        const dash = await screen.findByTestId('dash-stub');
        expect(dash.getAttribute('data-grade')).toBe('viewer');
        expect(dash.getAttribute('data-mine')).toBe('false');
        expect(screen.getAllByRole('tab').length).toBe(1);
        expect(screen.queryByTestId('form-page-open-automation')).toBeNull();
        expect(screen.queryByTestId('builder-stub')).toBeNull();
    });

    it('cannot publish while editing, then publishes only the revision being reviewed', async () => {
        api.getForm.mockResolvedValue({ form: detail({ version: 4, liveVersion: 3, pendingChanges: 1 }) });
        const user = userEvent.setup();
        renderPage();
        await user.type(await screen.findByLabelText('Title'), ' pending');
        const action = screen.getByTestId('form-page-publish') as HTMLButtonElement;
        expect(action.disabled).toBe(true);
        await user.click(action);
        expect(publish).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Discard changes' }));
        await user.click(action);
        expect(publish).toHaveBeenCalledWith('au1', 4, 'a'.repeat(64));
    });

    it.each([true, false])('includes the inspected revision when changing the active state from %s', async isActive => {
        api.getForm.mockResolvedValue({ form: detail({ isActive }) });
        const user = userEvent.setup();
        renderPage({ tab: 'settings' });
        await screen.findByTestId('form-settings');
        await user.click(document.getElementById('form-live')!);
        expect(isActive ? api.deactivate : api.activate).toHaveBeenCalledWith('au1', 'a'.repeat(64));
    });

    it.each([null, 4])('managed settings protect questions and deletion, with live version %s', async liveVersion => {
        const managed = { solutionId: 'solution', solutionName: 'Intake', stage: 'prd', releaseSeq: 1, devRef: null };
        api.getForm.mockResolvedValue({ form: detail({ managed, liveVersion, isActive: false }) });
        renderPage({ tab: 'settings' });
        await screen.findByTestId('form-settings');
        expect((document.getElementById('form-collect') as HTMLInputElement).disabled).toBe(true);
        expect((document.getElementById('form-live') as HTMLInputElement).disabled).toBe(liveVersion == null);
        expect(screen.queryByRole('button', { name: 'Delete this form' })).toBeNull();
    });

    it('Settings: the collect toggle saves `collect` on the trigger form; switching off asks first', async () => {
        const user = userEvent.setup();
        renderPage({ tab: 'settings' });
        await screen.findByTestId('form-settings');
        await user.click(document.getElementById('form-collect')!);
        expect(await screen.findByText('Stop collecting?')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Stop collecting' }));
        await waitFor(() => expect(api.updateAutomation).toHaveBeenCalled());
        expect(api.updateAutomation.mock.calls[0][1].definition.trigger.form.collect).toBe(false);
    });

    it('Share: who can fill it in sits between the link and the answers sharing, and the link sentence follows it', async () => {
        api.getForm.mockResolvedValue({ form: detail({ audience: { mode: 'restricted', groups: ['g-fin'], users: [] } }) });
        renderPage({ tab: 'share' });
        const card = await screen.findByTestId('form-audience');
        expect(card.textContent).toContain('Finance');
        expect(screen.getByText(/Only the people and groups listed under/)).toBeTruthy();
        // order on the page: link, audience, answers
        const ids = [...document.querySelectorAll('[data-testid]')].map(el => el.getAttribute('data-testid'));
        expect(ids.indexOf('form-link-card')).toBeLessThan(ids.indexOf('form-audience'));
        expect(ids.indexOf('form-audience')).toBeLessThan(ids.indexOf('form-answers-sharing'));
    });

    it('Answers with no table says so instead of a blank', async () => {
        api.getForm.mockResolvedValue({ form: detail({ answers: null, questions: { title: 'x', collect: false, fields: [] } }) });
        renderPage({ form: row({ answers: null }), tab: 'answers' });
        expect(await screen.findByTestId('form-answers-none')).toBeTruthy();
    });
});
