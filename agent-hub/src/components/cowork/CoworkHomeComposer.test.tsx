// The composer of the Cowork home and its ONE confirmation card (./CoworkHomeComposer.tsx, ./CoworkConfirmCard.tsx):
// "Preview assignment" works the sentence out, the card says What, When, Uses and Sends to and lets each be
// changed, an edit of the sentence updates the card without losing what was changed by hand, and "Set up and test"
// creates the task with what the card shows. The network is the seam (a recording fetch).
import type { ReactElement } from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import CoworkHomeComposer from './CoworkHomeComposer';
import { keptSentence } from './coworkHomeDraft';
import { softClasses } from './crisp.testkit';
import EntitlementsContext, { type EntitlementsValue } from '../licensing/EntitlementsContext';
import type { CoworkItem, CoworkSpec } from '@/api/cowork.types';

let calls: RecordedCall[];
const pathOf = (call: RecordedCall): string => new URL(call.url, 'http://x').pathname;
const created = (): RecordedCall | undefined => calls.find((c) => c.method === 'POST' && pathOf(c) === '/api/cowork');
const composed = (): RecordedCall[] => calls.filter((c) => pathOf(c) === '/api/cowork/compose');

/** The server: what it makes of the sentence (per call, so an edit can be read differently), and a workspace with Fireflies and Gmail. */
function serve(spec: CoworkSpec | ((brief: string) => CoworkSpec), tiers = {}, catalog = { apps: [{ id: 'fireflies', label: 'Fireflies.ai', available: true }, { id: 'gmail', label: 'Gmail', available: true }], degraded: false }, allowed: string[] | null = null) {
    calls = stubRecordingFetch((call) => {
        const path = pathOf(call);
        if (path.endsWith('/agents/tool-catalog')) return jsonResponse(catalog);
        if (path.endsWith('/policy/mine')) return jsonResponse({ unattendedApps: allowed, readOnly: false });
        if (path === '/api/datatables') return jsonResponse({ datatables: [{ id: 't1', name: 'Incoming', grade: 'editor' }] });
        if (path.endsWith('/config/tiers-for-user')) return jsonResponse(tiers);
        if (path === '/api/cowork/home/intent') return jsonResponse({ action: 'create' });
        if (path === '/api/cowork/mail-providers') return jsonResponse({ providers: ['gmail', 'msgraph'] });
        if (path === '/api/cowork/compose') return jsonResponse(typeof spec === 'function' ? spec((call.body as { brief: string }).brief) : spec);
        if (path === '/api/cowork' && call.method === 'POST') return jsonResponse({ id: 'new', title: (call.body as { title: string }).title, runCount: 0 });
        if (path.endsWith('/ai/user-settings')) return jsonResponse({ hasFirefliesKey: true, isGoogleUser: true });
        return jsonResponse({});
    });
}
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

/** An organisation with fixed steps (automations), or without. */
const entitled = (steps: boolean, approvals = steps): EntitlementsValue => ({
    loading: false, degraded: false, tier: 'full', mode: 'cloud', effective: { core: [], beta: [], integration: [] }, ceiling: { core: [], beta: [], integration: [] },
    can: (id) => id === 'approvals' ? approvals : steps && ['automations', 'datatables'].includes(id), inCeiling: () => true, lockReason: () => null, hasTier: () => true, reload: () => {},
});
const inOrg = (ui: ReactElement, steps = true) => <EntitlementsContext.Provider value={entitled(steps)}>{ui}</EntitlementsContext.Provider>;

function renderComposer({ steps = true, stepTypes = [] as string[], items = [] as CoworkItem[] } = {}) {
    const onCreated = vi.fn();
    const openTask = vi.fn();
    const onTemplates = vi.fn();
    const onAskTask = vi.fn();
    renderWithClient(inOrg(<CoworkHomeComposer items={items} openTask={openTask} onAskTask={onAskTask} stepTypes={stepTypes} atLimit={false} maxItems={10} onTemplates={onTemplates} onCreated={onCreated} setup={null} />, steps));
    return { onCreated, onTemplates, onAskTask, openTask };
}

const box = () => screen.getByLabelText('Assignment instructions');

async function write(text: string, advanced = true) {
    const user = userEvent.setup();
    await user.type(box(), text);
    if (advanced && !screen.getByText('Advanced').closest('details')?.open) await user.click(screen.getByText('Advanced'));
    await user.click(screen.getByTestId('cowork-continue'));
    const card = await screen.findByTestId('cowork-confirm');
    const toggle = within(card).queryByRole('button', { name: 'Advanced', expanded: false });
    if (advanced && toggle) await user.click(toggle);
    return { user, card };
}

const WEEKLY: CoworkSpec = { title: 'Weekly meeting summary', prompt: 'Summarise last week’s meetings and mail the summary', repeatInterval: 'weekly', daysOfWeek: ['mon'], timeOfDay: '09:00' };

describe('CoworkHomeComposer', () => {
    const digest = { id: 'weekly-a', title: 'Weekoverzicht', prompt: 'Vat klantgesprekken samen', runCount: 1 };

    it.each(['Wijzig mijn weekoverzicht naar vrijdag', 'Kan je mijn Weekoverzicht aanpassen?'])('carries an explicit change into the named task with Ctrl+Enter: %s', async request => {
        serve(WEEKLY);
        const { onAskTask } = renderComposer({ items: [digest] });
        const user = userEvent.setup();
        await user.type(box(), request);
        expect(screen.getByRole('button', { name: 'Ask Bee about Weekoverzicht' })).toBeVisible();
        await user.keyboard('{Control>}{Enter}{/Control}');
        expect(onAskTask).toHaveBeenCalledWith(digest.id, request);
        expect(composed()).toHaveLength(0);
    });

    it('asks which identically scheduled task the owner means and distinguishes their instructions', async () => {
        serve(WEEKLY);
        const second = { ...digest, id: 'weekly-b', prompt: 'Vat leveranciersgesprekken samen' };
        const { onAskTask } = renderComposer({ items: [digest, second] });
        const user = userEvent.setup();
        const request = 'Pas mijn Weekoverzicht aan';
        await user.type(box(), request);
        await user.keyboard('{Control>}{Enter}{/Control}');
        expect(screen.getByRole('button', { name: 'Weekoverzicht Vat klantgesprekken samen' })).toHaveFocus();
        expect(onAskTask).not.toHaveBeenCalled();
        expect(composed()).toHaveLength(0);
        await user.click(screen.getByRole('button', { name: 'Weekoverzicht Vat leveranciersgesprekken samen' }));
        expect(onAskTask).toHaveBeenCalledWith(second.id, request);
    });

    it('lets the owner deliberately create a new task with the same name', async () => {
        serve(WEEKLY);
        const { onAskTask } = renderComposer({ items: [digest] });
        const user = userEvent.setup();
        await user.type(box(), 'Edit my Weekoverzicht');
        await user.click(screen.getByRole('button', { name: 'Create a new assignment' }));
        await waitFor(() => expect(created()).toBeDefined());
        expect(onAskTask).not.toHaveBeenCalled();
    });

    it('adds a selected Automations step to the existing task description', async () => {
        serve({});
        renderComposer({ stepTypes: ['condition'] });
        const user = userEvent.setup();
        await user.type(box(), 'Review my emails');
        await user.click(screen.getByText('Advanced'));
        await user.click(screen.getByText('Choose a step'));
        await user.click(screen.getByRole('button', { name: 'Condition' }));
        expect(box()).toHaveValue('Review my emails\nUse the Condition step.');
        expect(box()).toHaveFocus();
    });

    it('asks first, offers templates, and waits for a sentence', async () => {
        serve({});
        const { onTemplates } = renderComposer();
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('What should be done for you?');
        expect(screen.getByRole('button', { name: 'Set up and test' })).toBeDisabled();
        await userEvent.setup().click(screen.getByText('Start from a template'));
        await userEvent.setup().click(screen.getByRole('button', { name: 'All templates' }));
        expect(onTemplates).toHaveBeenCalled();
    });

    it('shows the model choice inline and saves the chosen tier on the new task', async () => {
        serve(WEEKLY, { auto: {}, pro: { modelId: 'deep-model' } });
        renderComposer();
        await userEvent.setup().click(screen.getByText('Advanced'));
        const picker = await screen.findByRole('combobox', { name: 'AI model' });
        const user = userEvent.setup();
        await user.selectOptions(picker, 'pro');
        // The tier by its name, never the raw model id.
        expect(picker).toHaveDisplayValue('Deep Thinking');
        expect(box()).toHaveAttribute('placeholder', expect.stringMatching(/^For example: /));
        const { card } = await write('Summarise the meetings every Monday at 09:00');
        await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(created()?.body).toMatchObject({ modelTier: 'pro' }));
    });

    it('keeps Enter for a new paragraph and previews the task with Ctrl+Enter', async () => {
        serve(WEEKLY);
        renderComposer();
        const user = userEvent.setup();
        await user.type(box(), 'Lees de mail van sam@example.com.{Enter}Vat die samen in Cowork.');
        expect(box()).toHaveValue('Lees de mail van sam@example.com.\nVat die samen in Cowork.');
        expect(composed()).toHaveLength(0);
        await user.click(screen.getByText('Advanced'));
        await user.click(box());
        await user.keyboard('{Control>}{Enter}{/Control}');
        const card = await screen.findByTestId('cowork-confirm');
        expect(within(card).getByText('Available in this Cowork assignment')).toBeVisible();
        expect(within(card).queryByLabelText('Add an address')).toBeNull();
    });

    it('opens a recovered task without invoking the new task setup a second time', async () => {
        serve(WEEKLY);
        const { openTask, onCreated } = renderComposer();
        const { user, card } = await write('Every Monday at 09:00, summarise my meetings');
        expect(created()).toBeUndefined();
        const request = fetch;
        vi.stubGlobal('fetch', vi.fn((url: RequestInfo | URL, init?: RequestInit) => init?.method === 'POST'
            ? Promise.resolve(jsonResponse({ code: 'cowork_already_created', details: { id: 'original' } }, 409))
            : request(url, init)));
        await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(openTask).toHaveBeenCalledWith('original'));
        expect(onCreated).not.toHaveBeenCalled();
        const writes = vi.mocked(fetch).mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET');
        expect(writes).toHaveLength(1);
        expect(String(writes[0]?.[0])).toMatch(/\/api\/cowork$/);
        expect(box()).toHaveValue('');
    });

    it('asks for the missing frequency, day and time under the orb before creating a task', async () => {
        serve({ title: 'Meeting overview', prompt: 'Summarise my meetings' });
        const { onCreated } = renderComposer();
        const { user, card } = await write('Summarise my meetings', false);
        expect(card.closest('.cowork-bee-dialog')?.querySelector('.cowork-orb')).toBeVisible();
        const next = within(card).getByRole('button', { name: 'Set up and test' });
        expect(next).toBeDisabled();
        expect(within(card).getAllByRole('radio').map(r => r.textContent)).toEqual(['Now', 'Later', 'Repeat']);
        await user.click(within(card).getByRole('radio', { name: 'Repeat' }));
        await user.selectOptions(within(card).getByLabelText('How often'), 'weekly');
        await user.click(within(card).getByRole('button', { name: 'Mon (Monday)' }));
        expect(next).toBeDisabled();
        fireEvent.change(within(card).getByLabelText('At what time?'), { target: { value: '15:45' } });
        expect(created()).toBeUndefined();
        await user.dblClick(next);
        await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }), 'Summarise my meetings'));
        expect(created()?.body).toMatchObject({ title: 'Meeting overview', repeatInterval: 'weekly', daysOfWeek: ['mon'], timeOfDay: '15:45', setup: { steps: true, sendsTo: [] } });
        expect((created()?.body as { startNow?: boolean }).startNow).toBeUndefined();
        expect(box()).toHaveValue('');
    });

    it('offers Now when nothing was said about when: it starts at once, without a date or a time', async () => {
        serve({ title: 'Meeting overview', prompt: 'Summarise my meetings' });
        const { onCreated } = renderComposer();
        const { user, card } = await write('Summarise my meetings', false);
        await user.click(within(card).getByRole('radio', { name: 'Now' }));
        expect(within(card).queryByLabelText('At what time?')).toBeNull();
        expect(within(card).queryByLabelText('How often')).toBeNull();
        await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        expect(created()?.body).toMatchObject({ repeatInterval: null, startNow: true });
    });

    it('keeps the stated weekday and asks only for the missing time before setup', async () => {
        serve({ ...WEEKLY, timeOfDay: undefined });
        renderComposer();
        const { user, card } = await write('Every Monday, summarise my meetings', false);
        expect(card.closest('.cowork-bee-dialog')?.querySelector('.cowork-orb')).toBeVisible();
        expect(within(card).queryByRole('combobox')).toBeNull();
        expect(created()).toBeUndefined();
        fireEvent.change(within(card).getByLabelText('At what time?'), { target: { value: '11:15' } });
        await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(created()?.body).toMatchObject({ daysOfWeek: ['mon'], timeOfDay: '11:15' }));
    });

    it('an invalid time in Advanced keeps the review open, even on blur or if the last good time is typed again', async () => {
        serve(WEEKLY);
        renderComposer();
        const { user, card } = await write('Summarise the meetings on Monday at nine');
        const time = within(card).getByLabelText('At what time?');
        const start = within(card).getByRole('button', { name: 'Set up and test' });
        await user.clear(time);
        await user.paste('26:70');
        await user.tab();
        expect(time).toHaveValue('26:70');
        expect(time).toHaveAttribute('aria-invalid', 'true');
        expect(start).toBeDisabled();
        await user.click(start);
        expect(created()).toBeUndefined();
        await user.clear(time);
        await user.paste('09:00');
        expect(start).toBeEnabled();
        expect(time).toHaveAttribute('aria-invalid', 'false');
    });

    it('a sentence that says when: no question, every row can be changed, and Cancel makes nothing', async () => {
        serve({ ...WEEKLY, delivery: { quote: 'send it to me', to: ['me'] } });
        renderComposer();
        const { user, card } = await write('Every Monday at 09:00, summarise last week’s meetings and send it to me');
        expect(within(card).queryByRole('combobox', { name: 'Which day?' })).toBeNull();
        expect(within(card).getByText(/Cowork sets up the steps and tests them once\. Nothing is sent during the test/)).toBeInTheDocument();
        expect(within(card).getByLabelText('At what time?')).toHaveValue('09:00');
        expect(within(screen.getByTestId('cowork-confirm-sends')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Me']);
        expect(within(card).queryByRole('switch')).toBeNull();
        expect(within(card).getByRole('button', { name: 'Set up and test' })).toBeEnabled();
        await user.click(within(card).getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByTestId('cowork-confirm')).toBeNull();
        expect(created()).toBeUndefined();
    });

    it('"me and sam@…" shows both; "Me" can be taken off, an address added, and what is chosen goes with the task', async () => {
        serve({ ...WEEKLY, delivery: { quote: 'send it to me and sam@example.com', to: ['me', 'sam@example.com'] } });
        const { onCreated } = renderComposer();
        const { user, card } = await write('Every Monday at 09:00, summarise last week’s meetings and send it to me and sam@example.com');
        const sends = within(screen.getByTestId('cowork-confirm-sends'));
        expect(sends.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Me', 'sam@example.com']);
        expect(sends.getByRole('switch', { name: 'Show me each message first' })).toBeChecked();
        expect(softClasses(card)).toEqual([]);

        await user.type(sends.getByLabelText('Add an address'), 'not an address');
        await user.click(sends.getByRole('button', { name: 'Add' }));
        expect(sends.getByRole('alert')).toHaveTextContent('That is not an e-mail address.');
        await user.clear(sends.getByLabelText('Add an address'));
        await user.type(sends.getByLabelText('Add an address'), 'jo@example.com{Enter}');
        await user.click(sends.getByRole('button', { name: 'Remove Me' }));
        expect(sends.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['sam@example.com', 'jo@example.com', 'Add me']);

        await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        expect((created()?.body as { setup: unknown }).setup).toEqual({ steps: true, sendsTo: ['sam@example.com', 'jo@example.com'], askFirst: true });
        expect((created()?.body as { prompt: string }).prompt).toBe(WEEKLY.prompt);
    });

    it('"Show me each message first" can be switched off, and says what that means', async () => {
        serve({ ...WEEKLY, delivery: { quote: 'mail the summary to sam@example.com', to: ['sam@example.com'] } });
        const { onCreated } = renderComposer();
        const { user, card } = await write('Every Monday, mail the summary to sam@example.com');
        await user.click(within(card).getByRole('switch', { name: 'Show me each message first' }));
        expect(within(card).getByText(/Cowork still shows you each message at first/)).toBeInTheDocument();
        await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        expect((created()?.body as { setup: { askFirst: boolean } }).setup.askFirst).toBe(false);
    });

    it('without fixed steps the card does not offer "Show me each message first": it says the AI sends by itself', async () => {
        serve({ ...WEEKLY, delivery: { quote: 'mail the summary to sam@example.com', to: ['sam@example.com'] } });
        const { onCreated } = renderComposer({ steps: false });
        const { user, card } = await write('Every Monday, mail the summary to sam@example.com');
        expect(within(card).queryByRole('switch', { name: 'Show me each message first' })).toBeNull();
        expect(within(card).getByText(/Messages can go out as soon as the assignment runs/)).toBeVisible();
        expect(within(card).getByRole('button', { name: 'Start' })).toBeDisabled();
        await user.click(within(card).getByRole('checkbox', { name: /Allow Bee to send to sam/ }));
        await user.click(within(card).getByRole('button', { name: 'Start' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        const setup = (created()?.body as { setup: { steps: boolean; sendsTo: string[] } }).setup;
        expect(setup).toMatchObject({ steps: false, sendsTo: expect.arrayContaining(['sam@example.com']) });
        expect(setup).not.toHaveProperty('askFirst');
    });

    it('Uses pre-selects only the apps the sentence names; apps can be added and taken off, and they are saved with the task', async () => {
        serve(WEEKLY);
        const { onCreated } = renderComposer();
        const { user, card } = await write('Every Monday, summarise my Fireflies meetings and send it to me');
        const uses = within(screen.getByTestId('cowork-confirm-uses'));
        await waitFor(() => expect(uses.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Fireflies.ai']));
        const add = uses.getByRole('combobox', { name: 'Add an app' });
        expect(within(add).getAllByRole('option').map((o) => o.textContent)).not.toContain('Fireflies.ai');
        await user.selectOptions(add, 'Gmail');
        expect(uses.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Fireflies.ai', 'Gmail']);
        await user.click(uses.getByRole('button', { name: 'Remove Fireflies.ai' }));
        await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        expect((created()?.body as { enabledApps: string[] }).enabledApps).toEqual(['gmail']);
    });

    it('with every app taken off it says so: the AI only writes', async () => {
        serve(WEEKLY);
        const { onCreated } = renderComposer();
        const { user, card } = await write('Every Monday, summarise my Fireflies meetings');
        const uses = within(screen.getByTestId('cowork-confirm-uses'));
        await user.click(await uses.findByRole('button', { name: 'Remove Fireflies.ai' }));
        expect(uses.getByText('No apps. Bee only writes.')).toBeInTheDocument();
        expect(uses.getByRole('combobox', { name: 'Add an app' })).toBeInTheDocument();
        await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        expect((created()?.body as { enabledApps: string[] }).enabledApps).toEqual([]);
    });

    it('editing the sentence keeps the card: it is read again, and what was changed by hand stays', async () => {
        const sending = { ...WEEKLY, delivery: { quote: 'send it to me and sam@example.com', to: ['me', 'sam@example.com'] } };
        serve((brief) => (brief.includes('Friday') ? { ...sending, title: 'Friday meeting summary', daysOfWeek: ['fri'], timeOfDay: '16:00' } : sending));
        const { onCreated } = renderComposer();
        const { user, card } = await write('Every Monday, summarise my meetings and send it to me and sam@example.com');
        // By hand: the name, and "Me" taken off.
        await user.clear(within(card).getByLabelText('Assignment name'));
        await user.type(within(card).getByLabelText('Assignment name'), 'Digest for Sam');
        await user.click(within(card).getByRole('button', { name: 'Remove Me' }));

        await user.click(screen.getByText('Edit assignment instructions'));
        await user.type(box(), ' and jo@example.com, on Friday');
        expect(screen.getByTestId('cowork-confirm')).toBeInTheDocument();
        await waitFor(() => expect(composed()).toHaveLength(2), { timeout: 4000 });
        expect((composed()[1]?.body as { brief: string }).brief).toContain('on Friday');
        await waitFor(() => expect(within(screen.getByTestId('cowork-confirm')).getByLabelText('At what time?')).toHaveValue('16:00'));
        const after = within(screen.getByTestId('cowork-confirm'));
        expect(after.getByLabelText('Assignment name')).toHaveValue('Digest for Sam');
        expect(within(screen.getByTestId('cowork-confirm-sends')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['sam@example.com', 'Add me']);

        await waitFor(() => expect(after.getByRole('button', { name: 'Set up and test' })).toBeEnabled());
        await user.click(after.getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        expect(created()?.body).toMatchObject({ title: 'Digest for Sam', daysOfWeek: ['fri'], timeOfDay: '16:00', setup: { sendsTo: ['sam@example.com'] } });
    });

    it('an emptied box closes the card', async () => {
        serve(WEEKLY);
        renderComposer();
        const { user } = await write('Every Monday, summarise my meetings');
        await user.click(screen.getByText('Edit assignment instructions'));
        await user.clear(box());
        expect(screen.queryByTestId('cowork-confirm')).toBeNull();
    });

    it('where the organisation has no fixed steps the card says the AI works it out, and the task is started that way', async () => {
        serve(WEEKLY);
        const { onCreated } = renderComposer({ steps: false });
        const { user, card } = await write('Every Monday, summarise my meetings');
        expect(within(card).getByText('Your organisation has no fixed steps, so Bee works this assignment out on every run.')).toBeInTheDocument();
        await user.click(within(card).getByRole('button', { name: 'Start' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        expect((created()?.body as { setup: { steps: boolean } }).setup.steps).toBe(false);
    });

    it('at the limit, it says so', () => {
        serve({});
        renderWithClient(inOrg(<CoworkHomeComposer atLimit maxItems={10} onTemplates={() => {}} onCreated={() => {}} setup={null} />));
        expect(screen.getByText('You have 10 assignments, the most you can have. Delete one to add another.')).toBeInTheDocument();
    });

    it('starts the held test from the brief in one action when no choice is needed', async () => {
        serve(WEEKLY);
        const { onCreated } = renderComposer();
        const user = userEvent.setup();
        await user.type(box(), 'Every Monday, summarise my meetings here');
        await user.click(screen.getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
        expect(created()?.body).toMatchObject({ setup: { steps: true, sendsTo: [] } });
        expect(screen.queryByTestId('cowork-confirm')).toBeNull();
        expect(composed()).toHaveLength(1);
    });

    it.each([true, false])('clarifies the goal before setup and reads only the actual answer (suggestion: %s)', async useSuggestion => {
        const initial = 'Help with my inbox';
        const suggested = 'Summarise unread mail';
        const custom = 'List flagged messages';
        const question = 'What would you like to do with your mail?';
        serve(brief => brief === initial
            ? { ...WEEKLY, clarification: { question, options: [suggested, 'Draft replies'] } }
            : { ...WEEKLY, prompt: brief });
        renderComposer();
        const { user, card } = await write(initial, false);
        expect(within(card).getByText(question)).toBeVisible();
        expect(created()).toBeUndefined();
        if (useSuggestion) {
            await user.click(within(card).getByRole('button', { name: suggested }));
        } else {
            await user.type(within(card).getByRole('textbox', { name: 'Your answer' }), custom);
            await user.click(within(card).getByRole('button', { name: 'Continue' }));
        }
        const completed = initial + '\n' + (useSuggestion ? suggested : custom);
        await waitFor(() => expect(created()?.body).toMatchObject({ prompt: completed, setup: { steps: true, sendsTo: [] } }));
        expect(composed().map(call => (call.body as { brief: string }).brief)).toEqual([initial, completed]);
    });

    it('continues the original task and its constraints when a home clarification is chosen', async () => {
        const original = 'Help me prepare my next team meeting. Use only these notes and do not send anything.';
        const choice = 'Draft an agenda';
        const completed = original + '\n' + choice;
        const calls = stubRecordingFetch(call => {
            const path = pathOf(call);
            if (path === '/api/cowork/home/intent') return jsonResponse({
                action: 'answer', answer: 'What should I prepare?', responses: [choice, 'List decisions'], clarifiesTask: true,
            });
            if (path === '/api/cowork/compose') return jsonResponse({ ...WEEKLY, prompt: completed });
            return jsonResponse({});
        });
        renderWithClient(inOrg(<CoworkHomeComposer guided atLimit={false} maxItems={10} onTemplates={() => {}} onCreated={() => {}} setup={null} />, false));
        const user = userEvent.setup();
        await user.type(screen.getByRole('textbox', { name: 'Ask Bee…' }), original + '{Enter}');
        await user.click(await screen.findByRole('button', { name: choice }));
        expect(await screen.findByRole('button', { name: 'Turn on' })).toBeVisible();
        expect(calls.filter(call => call.method === 'POST').map(pathOf)).toEqual(['/api/cowork/home/intent', '/api/cowork/compose']);
        expect(calls.find(call => pathOf(call) === '/api/cowork/compose')?.body).toMatchObject({ brief: completed });
    });

    it('asks the goal before a missing schedule and allows cancellation', async () => {
        serve({ clarification: { question: 'Which source should I summarise?', options: [] } });
        renderComposer();
        const { user, card } = await write('Make a summary', false);
        expect(within(card).getByText('Which source should I summarise?')).toBeVisible();
        expect(within(card).getByRole('button', { name: 'Continue' })).toBeDisabled();
        await user.click(within(card).getByRole('button', { name: 'Cancel' }));
        expect(created()).toBeUndefined();
        expect(box()).toHaveValue('Make a summary');
    });

    it.each([
        ['Send the summary to me', ['me']],
        ['Mail sam@example.com', ['sam@example.com']],
    ] as const)('starts a single held test for an explicit delivery: %s', async (quote, to) => {
        serve({ ...WEEKLY, delivery: { quote, to: [...to] } });
        const { onCreated } = renderComposer();
        const user = userEvent.setup();
        await user.type(box(), 'Every Monday at 09:00, summarise my Fireflies meetings. ' + quote);
        await user.dblClick(screen.getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
        expect(calls.filter(c => c.method === 'POST' && pathOf(c) === '/api/cowork')).toHaveLength(1);
        expect(created()?.body).toMatchObject({ setup: { steps: true, sendsTo: to } });
        expect(screen.queryByText('Review your assignment')).toBeNull();
    });

    it('keeps the first active week of every other Friday when a time is supplied later', async () => {
        serve({ ...WEEKLY, firstRunDate: '2099-01-21', repeatInterval: 'biweekly', daysOfWeek: ['fri'], timeOfDay: undefined });
        renderComposer();
        const { user, card } = await write('Every other Friday starting January 21, 2099', false);
        const from = within(card).getByLabelText('From date');
        expect(from).toHaveValue('2099-01-21');
        fireEvent.change(within(card).getByLabelText('At what time?'), { target: { value: '09:30' } });
        const start = within(card).getByRole('button', { name: 'Set up and test' });
        for (const value of ['2020-01-01', '']) {
            fireEvent.change(from, { target: { value } });
            expect(start).toBeDisabled();
        }
        fireEvent.change(from, { target: { value: '2099-01-21' } });
        await user.click(start);
        await waitFor(() => expect(created()?.body).toMatchObject({
            nextRunAt: new Date(2099, 0, 23, 9, 30).toISOString(), repeatInterval: 'biweekly', daysOfWeek: ['fri'], timeOfDay: '09:30',
        }));
    });

    it('keeps the weekday and date when both are given up front', async () => {
        serve({ ...WEEKLY, firstRunDate: '2099-01-21', repeatInterval: 'biweekly', daysOfWeek: ['fri'] });
        renderComposer();
        const { user, card } = await write('Every other Friday at 09:00 starting January 21, 2099');
        await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(created()?.body).toMatchObject({ nextRunAt: new Date(2099, 0, 23, 9).toISOString(), repeatInterval: 'biweekly' }));
    });

    it('uses a stated one-off date and asks only for the time', async () => {
        serve({ firstRunDate: '2099-04-16', oneOff: 'scheduled' });
        renderComposer();
        const { user, card } = await write('Summarise my meetings on April 16, 2099', false);
        expect(within(card).queryByRole('combobox')).toBeNull();
        expect(within(card).queryByLabelText('Date')).toBeNull();
        fireEvent.change(within(card).getByLabelText('At what time?'), { target: { value: '15:10' } });
        await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(created()?.body).toMatchObject({ nextRunAt: new Date(2099, 3, 16, 15, 10).toISOString(), repeatInterval: null }));
    });

    it('keeps a live task behind an explicit start in the orb', async () => {
        serve(WEEKLY);
        renderComposer({ steps: false });
        const { user, card } = await write('Summarise my meetings every Monday at 09:00', false);
        expect(card.closest('.cowork-bee-dialog')?.querySelector('.cowork-orb')).toBeVisible();
        expect(created()).toBeUndefined();
        await user.click(within(card).getByRole('button', { name: 'Start' }));
        await waitFor(() => expect(created()?.body).toMatchObject({ setup: { steps: false } }));
    });

    it('keeps a suggested morning time editable and cancels without creating a task', async () => {
        serve({ ...WEEKLY, repeatInterval: 'daily', daysOfWeek: [], timeOfDay: '08:00', timeIsSuggested: true });
        renderComposer();
        const { user, card } = await write('Every morning, summarise my meetings', false);
        expect(within(card).getByLabelText('At what time?')).toHaveValue('08:00');
        await user.click(within(card).getByRole('button', { name: 'Cancel' }));
        expect(box()).toHaveValue('Every morning, summarise my meetings');
        expect(created()).toBeUndefined();
    });

    it('uses the recipient answer and the schedule without another model call', async () => {
        serve({ ...WEEKLY, timeOfDay: undefined, delivery: { quote: 'email the summary', to: [] } });
        renderComposer();
        const { user, card } = await write('Every Monday email the summary', false);
        const recipient = within(card).getByLabelText('Who should receive the result?');
        await user.type(recipient, 'sam@example.com');
        await user.click(within(card).getByRole('button', { name: 'Continue' }));
        fireEvent.change(screen.getByLabelText('At what time?'), { target: { value: '10:30' } });
        await user.click(screen.getByRole('button', { name: 'Set up and test' }));
        await waitFor(() => expect(created()?.body).toMatchObject({ timeOfDay: '10:30', setup: { sendsTo: ['sam@example.com'], askFirst: true } }));
        expect(composed()).toHaveLength(1);
    });

    it('keeps the same orb and composer while reading, and applies a queued clarification to the original draft', async () => {
        const first = 'Every day at 9, summarise my mail';
        const detail = 'Only unread messages';
        const question = 'Which messages should I use?';
        let finishPreview!: (response: Response) => void;
        const replying = new Promise<Response>(resolve => { finishPreview = resolve; });
        const briefs: string[] = [];
        const questions: Array<{message: string; previous: string}> = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
            const path = new URL(url, 'http://x').pathname;
            const body = JSON.parse(String(init?.body || '{}'));
            if (path === '/api/cowork/compose') {
                briefs.push(body.brief);
                return briefs.length === 1 ? replying : jsonResponse(WEEKLY);
            }
            if (path === '/api/cowork/home/intent') {
                questions.push(body);
                return jsonResponse({action: 'refine'});
            }
            return jsonResponse({});
        }));
        const onCreated = vi.fn();
        renderWithClient(inOrg(<CoworkHomeComposer guided atLimit={false} maxItems={10} onTemplates={() => {}} onCreated={onCreated} setup={null} />, false));
        const user = userEvent.setup();
        const composer = screen.getByRole('textbox', {name: 'Ask Bee…'});
        const canvas = document.querySelector('canvas');
        await user.type(composer, first + '{Enter}');
        await screen.findByText('I’m preparing an outline for you to review.');
        expect(screen.getByTestId('cowork-you-asked')).toHaveTextContent(first);
        await user.type(composer, detail + '{Enter}');
        expect(screen.getByText('I’ll take this up with your assignment in a moment.')).toBeVisible();
        expect(briefs).toEqual([first]);
        await act(() => finishPreview(jsonResponse({...WEEKLY, clarification: {question, options: []}})));
        await screen.findByRole('button', {name: 'Turn on'});
        expect(questions).toHaveLength(1);
        expect(questions[0]).toMatchObject({message: detail, previous: expect.stringContaining(question)});
        expect(briefs).toEqual([first, first + '\n' + detail]);
        expect(screen.getByRole('textbox')).toBe(composer);
        expect(document.querySelectorAll('canvas')).toHaveLength(1);
        expect(document.querySelector('canvas')).toBe(canvas);
        expect(onCreated).not.toHaveBeenCalled();
    });

    it('with tests but no message approval, checks consent for the exact recipients and removes it on an edit', async () => {
        const sentence = 'Every Monday, mail the summary to sam@example.com';
        serve({ ...WEEKLY, delivery: { quote: 'mail the summary to sam@example.com', to: ['sam@example.com'] } });
        renderWithClient(<EntitlementsContext.Provider value={entitled(true, false)}>
            <CoworkHomeComposer guided atLimit={false} maxItems={10} onTemplates={() => {}} onCreated={() => {}} setup={null} />
        </EntitlementsContext.Provider>);
        const user = userEvent.setup();
        await user.type(screen.getByTestId('cowork-brief-input'), sentence + '{Enter}');
        const start = await screen.findByTestId('cowork-readback-start');
        expect(start).toBeDisabled();
        expect(screen.queryByText(/I show you each message/)).toBeNull();
        expect(screen.getByTestId('cowork-first-run')).toHaveTextContent(/First run on/);
        await user.click(screen.getByRole('checkbox', { name: /Allow Bee to send to sam/ }));
        expect(start).toBeEnabled();
        await user.click(screen.getByRole('button', { name: 'Change: Result to' }));
        const address = screen.getByLabelText('Add an address');
        await user.type(address, 'jo@example.com');
        expect(start).toBeDisabled();
        expect(screen.getByText('Choose Add or clear the address to continue.')).toBeVisible();
        await user.keyboard('{Enter}');
        expect(created()).toBeUndefined();
        expect(start).toBeDisabled();
        await user.click(screen.getByRole('checkbox', { name: /sam@example.com, jo@example.com/ }));
        await user.click(start);
        await waitFor(() => expect(created()?.body).toMatchObject({ setup: { steps: true, askFirst: false, sendsTo: ['sam@example.com', 'jo@example.com'] } }));
    });

    it('waits for the mailbox when two are connected, then starts on the chosen one', async () => {
        serve({ title: 'Summarise', prompt: 'Summarise new mail', startsOn: 'new_mail' }, {}, { apps: [
            { id: 'gmail', label: 'Gmail', available: true }, { id: 'outlook', label: 'Outlook', available: true },
        ], degraded: false });
        renderWithClient(inOrg(<CoworkHomeComposer guided atLimit={false} maxItems={10} onTemplates={() => {}} onCreated={() => {}} setup={null} />));
        const user = userEvent.setup();
        await user.type(screen.getByTestId('cowork-brief-input'), 'Summarise each new message{Enter}');
        const start = await screen.findByTestId('cowork-readback-start');
        expect(start).toBeDisabled();
        expect(created()).toBeUndefined();
        await user.selectOptions(screen.getByRole('combobox', { name: 'Mailbox' }), 'Gmail');
        await user.click(start);
        await waitFor(() => expect(created()?.body).toMatchObject({ trigger: { provider: 'gmail', event: 'mail.new' } }));
        expect(created()?.body).not.toHaveProperty('mailProviders');
    });

    it('only offers relevant examples and can restrict the draft to writing without apps', async () => {
        serve(WEEKLY);
        renderWithClient(inOrg(<CoworkHomeComposer guided atLimit={false} maxItems={10} onTemplates={() => {}} onCreated={() => {}} setup={null} />));
        const user = userEvent.setup();
        expect(await screen.findByRole('button', { name: 'Summarise my inbox' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Prepare my day' })).toBeNull();
        await user.type(screen.getByTestId('cowork-brief-input'), 'Every Monday draft a meeting agenda{Enter}');
        await user.click(await screen.findByText('Apps and model'));
        await user.click(screen.getByRole('button', { name: 'Use no apps' }));
        await user.click(screen.getByTestId('cowork-readback-start'));
        await waitFor(() => expect(created()?.body).toMatchObject({ enabledApps: [] }));
    });

    it('says under an empty box why to start here, and one example fills the box', async () => {
        renderWithClient(inOrg(<CoworkHomeComposer guided atLimit={false} maxItems={10} onTemplates={() => {}} onCreated={() => {}} setup={null} />, false));
        const user = userEvent.setup();
        expect(screen.getByTestId('cowork-start-line')).toHaveTextContent('Once or on a schedule. You’ll see the details before you start.');
        expect(screen.queryByRole('button', { name: 'Summarise my inbox' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Prepare my day' })).toBeNull();
        await user.click(screen.getByTestId('cowork-start-example'));
        expect(screen.getByRole<HTMLTextAreaElement>('textbox', {name: 'Ask Bee…'}).value).toContain('Make a short checklist');
        expect(screen.queryByTestId('cowork-start-line')).toBeNull();
    });

    it('sends a question about a live trial straight to the task being tested', async () => {
        serve({});
        const ask = vi.fn();
        renderWithClient(inOrg(<CoworkHomeComposer guided atLimit={false} maxItems={10} onAskTask={ask} onTemplates={() => {}} onCreated={() => {}} setup={{id: 'trial', title: 'Inbox', sentence: 'Sort my inbox', status: 'running', phase: 'repairing'}} />));
        await userEvent.setup().type(screen.getByRole('textbox', {name: 'Ask Bee…'}), 'What went wrong?{Enter}');
        expect(ask).toHaveBeenCalledWith('trial', 'What went wrong?');
        expect(composed()).toHaveLength(0);
    });

    it('shows only the current setup phase and keeps creation controls out of the way', () => {
        serve({});
        renderWithClient(inOrg(<CoworkHomeComposer atLimit={false} maxItems={10} onTemplates={() => {}} onCreated={() => {}} setup={{ id: 'new', title: 'Meeting overview', sentence: 'Summarise my meetings', status: 'running', phase: 'trying' }} />));
        expect(softClasses(screen.getByTestId('cowork-setup'))).toEqual([]);
        expect(screen.getByRole('status')).toHaveTextContent('I’m trying the steps once. Nothing is sent.');
        expect(screen.getByRole('textbox', {name: 'Ask Bee…'})).toBeEnabled();
        expect(screen.queryByText('Ready for your check')).not.toBeInTheDocument();
    });
});

it('reads the table answer and starts the held test directly', async () => {
    serve((brief) => ({ ...WEEKLY, ...(brief.includes('Orders') ? {} : { missingTarget: 'table' }) }));
    renderComposer();
    const { user, card } = await write('Every Monday add new rows to a table', false);
    expect(within(card).queryByTestId('cowork-confirm-start')).toBeNull();
    expect(card.closest('.cowork-bee-dialog')?.querySelector('.cowork-orb')).toBeVisible();
    await user.type(within(card).getByLabelText('Which table should receive the rows?'), 'Orders');
    await user.click(within(card).getByRole('button', { name: 'Set up and test' }));
    await waitFor(() => expect(created()?.body).toMatchObject({ setup: { steps: true } }));
    expect(composed()).toHaveLength(2);
});

it('the file example asks for the folder and table in turn and leaves the result editable', async () => {
    serve(WEEKLY, {}, { apps: [{ id: 'nextcloud', label: 'Nextcloud', available: true }], degraded: false });
    renderComposer();
    const user = userEvent.setup();
    await user.click(screen.getByText('Start from a template'));
    await user.click(await screen.findByRole('button', { name: 'Register Nextcloud files' }));
    await user.type(screen.getByLabelText('Which Nextcloud folder should Cowork check?'), '/Intake');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Incoming' }));
    expect((box() as HTMLTextAreaElement).value).toContain('folder /Intake');
    expect((box() as HTMLTextAreaElement).value).toContain('table Incoming');
    expect(composed()).toHaveLength(0);
});


it('offers only connected and permitted integrations and skips the mail app question for Outlook alone', async () => {
    const apps = [
        { id: 'outlook', label: 'Outlook', available: true },
        { id: 'nextcloud', label: 'Nextcloud', available: false },
        { id: 'fireflies', label: 'Fireflies', available: true },
    ];
    serve(WEEKLY, {}, { apps, degraded: false }, ['outlook', 'nextcloud']);
    renderComposer();
    const user = userEvent.setup();
    await user.click(screen.getByText('Start from a template'));
    const mail = await screen.findByRole('button', { name: 'Draft supplier replies' });
    for (const name of ['Weekly Fireflies summary', 'Register Nextcloud files', 'Report exceptions in a table']) {
        expect(screen.queryByRole('button', { name })).toBeNull();
    }
    await user.click(mail);
    await user.type(screen.getByRole('textbox', {name: 'Which supplier email address should it look for?'}), 'supplier@example.com');
    await user.click(screen.getByRole('button', {name: 'Continue'}));
    expect((box() as HTMLTextAreaElement).value).toContain('Outlook');
});

it('keeps external templates hidden if the catalog could not verify connections', async () => {
    serve(WEEKLY, {}, { apps: [{ id: 'fireflies', label: 'Fireflies', available: true }], degraded: true });
    renderComposer();
    await userEvent.setup().click(screen.getByText('Start from a template'));
    expect(await screen.findByRole('button', { name: 'Report exceptions in a table' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Weekly Fireflies summary' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Draft supplier replies' })).toBeNull();
});

describe('a sentence Bee could not read', () => {
    it('is never read back as understood: it stays in sight, with Try again and the form to fill in', async () => {
        serve({ composed: false });
        const panel = vi.fn();
        const destinations = { panel, admin: false, embedded: false, attention: null, shared: null, sharedItems: [] };
        renderWithClient(inOrg(<CoworkHomeComposer guided destinations={destinations} atLimit={false} maxItems={10} onTemplates={() => {}} onCreated={() => {}} setup={null} />));
        const user = userEvent.setup();
        const sentence = 'Every Friday at 15:00 write three lines and send them to me';
        await user.type(screen.getByRole('textbox', { name: 'Ask Bee…' }), `${sentence}{Enter}`);
        expect(await screen.findByRole('alert')).toHaveTextContent('I could not read your request just now. Try again, or set it up yourself.');
        expect(screen.queryByText(/This is what I understood/)).toBeNull();
        expect(screen.getByTestId('cowork-you-asked')).toHaveTextContent(sentence);
        serve(WEEKLY);
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText(/This is what I understood/)).toBeVisible();
    });

    it('goes along to the form', async () => {
        serve({ composed: false });
        const panel = vi.fn();
        const destinations = { panel, admin: false, embedded: false, attention: null, shared: null, sharedItems: [] };
        renderWithClient(inOrg(<CoworkHomeComposer guided destinations={destinations} atLimit={false} maxItems={10} onTemplates={() => {}} onCreated={() => {}} setup={null} />));
        const user = userEvent.setup();
        await user.type(screen.getByRole('textbox', { name: 'Ask Bee…' }), 'Every Friday write three lines{Enter}');
        await user.click(await screen.findByRole('button', { name: 'Set it up yourself' }));
        expect(panel).toHaveBeenCalledWith({ kind: 'new' });
        expect(keptSentence('new')).toBe('Every Friday write three lines');
    });
});
