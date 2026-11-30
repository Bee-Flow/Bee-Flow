// The composer and a brief about each new mail (./coworkMailStart.ts): with a mail app connected and fixed steps, the
// held draft starts on a new mail; without a mail app it stays on the clock and the schedule question is asked.
import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { needsScheduleAnswer } from './coworkConfirmModel';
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

    it('stays on the clock and asks when, saying why, when no mail app is connected', async () => {
        listCoworkMailProviders.mockResolvedValue([]);
        const api = harness();
        await act(async () => { await api.submit(BRIEF); });
        expect(api.draft?.payload).not.toHaveProperty('triggerKind');
        expect(api.draft?.spec?.mailStartGap).toBe('no_mail_app');
        expect(api.draft && needsScheduleAnswer(api.draft)).toBe(true);
    });
});
