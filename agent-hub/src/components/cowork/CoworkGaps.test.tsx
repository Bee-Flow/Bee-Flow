// What the redesign's loss audit found missing before an assignment exists (LOSS-AUDIT section 6): choosing an
// Automations step, the apps and the model tier while describing an assignment, from the orb ("Ask Bee") and
// from "Set it up yourself", and the assignment limit said before anything is typed.
import type { ReactElement } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import CoworkHomeComposer from './CoworkHomeComposer';
import NewAssignment from './assignments/NewAssignment';
import EntitlementsContext, { type EntitlementsValue } from '../licensing/EntitlementsContext';
import type { CoworkSpec } from '@/api/cowork.types';

let calls: RecordedCall[];
const pathOf = (call: RecordedCall): string => new URL(call.url, 'http://x').pathname;
const WEEKLY: CoworkSpec = { title: 'Weekly meeting summary', prompt: 'Summarise last week’s meetings', repeatInterval: 'weekly', daysOfWeek: ['mon'], timeOfDay: '09:00' };
const TIERS = { auto: {}, fast: {}, thinking: {} };

function serve({ list = {}, spec = WEEKLY }: { list?: object; spec?: CoworkSpec } = {}) {
    calls = stubRecordingFetch((call) => {
        const path = pathOf(call);
        if (path.endsWith('/agents/tool-catalog')) return jsonResponse({ apps: [{ id: 'outlook', label: 'Outlook', available: true }], degraded: false });
        if (path.endsWith('/ai/user-settings')) return jsonResponse({ hasFirefliesKey: true, isGoogleUser: true });
        if (path.endsWith('/policy/mine')) return jsonResponse({ unattendedApps: null, readOnly: false });
        if (path.endsWith('/config/tiers-for-user')) return jsonResponse(TIERS);
        if (path === '/api/cowork/home/intent') return jsonResponse({ action: 'create' });
        if (path === '/api/cowork/compose') return jsonResponse(spec);
        if (path === '/api/cowork' && call.method === 'GET') return jsonResponse({ schedules: [], maxSchedules: 10, stepTypes: ['condition'], ...list });
        if (path === '/api/cowork' && call.method === 'POST') return jsonResponse({ id: 'new', title: 'x', runCount: 0 });
        return jsonResponse({});
    });
}
afterEach(() => { vi.unstubAllGlobals(); });

const entitledWith = (steps: boolean): EntitlementsValue => ({
    loading: false, degraded: false, tier: 'full', mode: 'cloud', effective: { core: [], beta: [], integration: [] }, ceiling: { core: [], beta: [], integration: [] },
    can: (id) => steps && ['automations', 'datatables'].includes(id), inCeiling: () => true, lockReason: () => null, hasTier: () => true, reload: () => {},
});
/** An organisation with fixed steps; without them the card is the short "Start …?" one (with them a complete sentence is tested at once). */
const inOrg = (ui: ReactElement, steps = true) => <EntitlementsContext.Provider value={entitledWith(steps)}>{ui}</EntitlementsContext.Provider>;

function renderOrb(atLimit = false, steps = true) {
    renderWithClient(inOrg(<CoworkHomeComposer guided stepTypes={['condition']} atLimit={atLimit} maxItems={3} onTemplates={() => {}} onCreated={() => {}} setup={null} />, steps));
}

describe('the orb landing, before an assignment exists', () => {
    it('picks an Automations step into the sentence', async () => {
        serve();
        renderOrb();
        const user = userEvent.setup();
        const ask = screen.getByRole('textbox', { name: 'Ask Bee…' });
        await user.type(ask, 'Review my emails');
        await user.click(screen.getByText('Options'));
        await user.click(screen.getByText('Use an automation step'));
        await user.click(screen.getByRole('button', { name: 'Condition' }));
        expect(ask).toHaveValue('Review my emails\nUse the Condition step.');
    });

    it('offers the model tier next to Bee’s input', async () => {
        const user = userEvent.setup();
        serve();
        renderOrb();
        await user.click(await screen.findByText('Options'));
        expect(await screen.findByRole('combobox', { name: 'AI model' })).toBeVisible();
    });

    it('says the limit before anything is typed', () => {
        serve();
        renderOrb(true);
        expect(screen.getByTestId('cowork-at-limit')).toHaveTextContent('You have 3 assignments, the most you can have');
    });

    it('edits the apps and the model in the setup card, and creates with them', async () => {
        serve();
        renderOrb(false, false);
        const user = userEvent.setup();
        await user.type(screen.getByRole('textbox', { name: 'Ask Bee…' }), 'Every Monday summarise my meetings{Enter}');
        const card = await screen.findByTestId('cowork-confirm');
        await user.click(within(card).getByText('Apps and model'));
        await user.selectOptions(await within(card).findByLabelText('Add an app'), 'Fireflies.ai');
        await user.selectOptions(within(card).getByRole('combobox', { name: 'AI model' }), 'fast');
        await user.click(within(card).getByRole('button', { name: 'Start' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST' && pathOf(c) === '/api/cowork')).toBe(true));
        const body = calls.find((c) => c.method === 'POST' && pathOf(c) === '/api/cowork')?.body as { enabledApps?: string[]; modelTier?: string };
        expect(body.enabledApps).toContain('fireflies');
        expect(body.modelTier).toBe('fast');
    });
});

describe('"Set it up yourself"', () => {
    const renderNew = () => renderWithClient(inOrg(<NewAssignment panel={{ kind: 'new' }} user={null} close={() => {}} open={() => {}} fillComposer={() => {}} />));

    it('picks a step, and a model, while describing', async () => {
        serve();
        renderNew();
        const user = userEvent.setup();
        const field = screen.getByLabelText('What should Bee do for you?');
        await user.type(field, 'Review my emails');
        await user.click(await screen.findByText('Options'));
        await user.click(await screen.findByText('Use an automation step'));
        await user.click(screen.getByRole('button', { name: 'Condition' }));
        expect(field).toHaveValue('Review my emails\nUse the Condition step.');
        await user.click(screen.getByText('Options'));
        expect(await screen.findByRole('combobox', { name: 'AI model' })).toBeVisible();
    });

    it('edits the apps on the review', async () => {
        serve();
        renderNew();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText('What should Bee do for you?'), 'Every Monday summarise my meetings');
        await user.click(screen.getByTestId('assignment-describe-next'));
        const review = await screen.findByTestId('assignment-review');
        await user.selectOptions(await within(review).findByLabelText('Add an app'), 'Fireflies.ai');
        expect(within(review).getByTestId('assignment-review-reads')).toHaveTextContent('Fireflies.ai');
    });

    it('is closed at the limit, with the reason', async () => {
        serve({ list: { schedules: [{ id: 'a', title: 'A', prompt: 'p', runCount: 0 }], maxSchedules: 1 } });
        renderNew();
        expect(await screen.findByTestId('assignment-at-limit')).toHaveTextContent('You have 1 assignments, the most you can have');
        expect(screen.getByLabelText('What should Bee do for you?')).toBeDisabled();
        expect(screen.getByTestId('assignment-describe-next')).toBeDisabled();
    });
});
