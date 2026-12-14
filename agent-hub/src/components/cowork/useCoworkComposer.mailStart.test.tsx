// The composer and a brief about each new mail (./coworkMailStart.ts): with a mail app connected and fixed steps, the
// held draft starts on a new mail; a missing mailbox never changes the request into a timer.
import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import useCoworkComposer, { type UseCoworkComposerReturn } from './useCoworkComposer';

const composeCowork = vi.fn();
const listCoworkMailProviders = vi.fn();
vi.mock('../../api/coworkApi', () => ({
    composeCowork: (...a: unknown[]) => composeCowork(...a),
    createCowork: vi.fn(),
    listCoworkMailProviders: () => listCoworkMailProviders(),
    listCoworkAgents: async () => [],
}));
vi.mock('../licensing/EntitlementsContext', () => ({
    useEntitlements: () => ({ loading: false, can: (id: string) => id === 'automations' }),
}));

function harness() {
    const api = {} as UseCoworkComposerReturn;
    function Probe() {
        Object.assign(api, useCoworkComposer({ confirm: true }));
        return null;
    }
    renderWithClient(<Probe />);
    return api;
}

const BRIEF = 'Als er een mail van een klant binnenkomt, vat die samen';

beforeEach(() => {
    vi.clearAllMocks();
    composeCowork.mockResolvedValue({ title: 'Klantmail', prompt: 'Vat de mail samen', startsOn: 'new_mail', repeatInterval: null, daysOfWeek: null, timeOfDay: null, runOnce: false, agentId: null });
});

describe('a brief about each new mail', () => {
    it('becomes a task that starts on a new mail, set up with fixed steps', async () => {
        listCoworkMailProviders.mockResolvedValue(['msgraph']);
        const api = harness();
        await act(async () => { await api.submit(BRIEF); });
        expect(api.draft?.payload).toMatchObject({ triggerKind: 'app_event', trigger: { provider: 'msgraph' }, setup: { steps: true } });
    });

    it.each(['empty', 'error'])('leaves no actionable preview if mailbox access is %s', async mode => {
        listCoworkMailProviders.mockResolvedValueOnce(['gmail']);
        if (mode === 'error') listCoworkMailProviders.mockRejectedValueOnce(new Error('unavailable'));
        else listCoworkMailProviders.mockResolvedValueOnce([]);
        const api = harness();
        await act(async () => { await api.submit(BRIEF); });
        expect(api.draft?.payload).toMatchObject({ trigger: { provider: 'gmail' } });
        await act(async () => { await api.submit(BRIEF); });
        expect(api.draft).toBeNull();
        expect(api.error).toMatch(/mailbox/);
        expect(api.error).not.toMatch(/Gmail|Outlook/);
    });
});
