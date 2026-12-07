// "Target to track" (./TaskSetTarget.tsx) against a recording fetch: once the target is saved and Cowork drafted its
// check, what Bee said about that check is one line beside it, so what of the goal it cannot count is read before the
// check is approved.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { tParams } from '@/test/i18n';
import TaskSetTarget from './TaskSetTarget';

afterEach(() => { vi.unstubAllGlobals(); });

const GOAL_PATH = '/api/cowork/w1/goal';
const SENTENCE = 'Every invoice chased within a week';
const SAID = 'Each run counts the invoices chased within a week. Teams is not connected, so its chats are not counted.';
const FINGERPRINT = 'f'.repeat(64);
const CHECK = {
    automationId: 'a1', steps: [{ id: 'read', title: 'Read the invoices', type: 'integration_action', effect: 'reads', app: 'outlook', depth: 0 }],
    readsOnly: true, findings: [], fingerprint: FINGERPRINT,
};
const goal = (over: Record<string, unknown> = {}) => ({
    sentence: SENTENCE, targetPercent: 100, check: CHECK, checkSummary: SAID, approved: null, upToDate: false, count: null, results: [], trend: null, ...over,
});

/** The target of task w1: `read` is the goal before anything is done, `drafted` the answer to drafting its check. */
function openTarget({ read = null as unknown, drafted = goal() } = {}) {
    stubRecordingFetch(({ method, url }) => {
        const path = new URL(url, 'http://x').pathname;
        if (method === 'PUT' && path === GOAL_PATH) return jsonResponse({ goal: goal({ check: null, checkSummary: null }) });
        if (method === 'POST' && path === `${GOAL_PATH}/check`) return jsonResponse({ summary: drafted.checkSummary, goal: drafted });
        return jsonResponse({ goal: read });
    });
    render(<TaskSetTarget coworkId="w1" t={tParams} />, { wrapper: queryWrapper() });
    return userEvent.setup();
}

describe('what Bee said about the check of a target', () => {
    it('is one line beside the check once the target is saved and its check drafted', async () => {
        const user = openTarget();
        await user.type(screen.getByLabelText('What should this assignment achieve? One sentence.'), SENTENCE);
        expect(screen.queryByTestId('cowork-goal-check-words')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Save target' }));
        expect(await screen.findByTestId('cowork-goal-check-words')).toHaveTextContent(`What Bee said about this check: ${SAID}`);
        expect(screen.getByTestId('cowork-task-target-state')).toHaveTextContent('The check is ready.');
    });

    it('is read again with the goal while its check waits for a yes', async () => {
        openTarget({ read: goal() });
        expect(await screen.findByTestId('cowork-goal-check-words')).toHaveTextContent(SAID);
    });

    it('says nothing when Bee said nothing a person can read, without a check, or once the check is approved', async () => {
        for (const read of [goal({ checkSummary: null }), goal({ check: null, checkSummary: null }), goal({ approved: { fingerprint: FINGERPRINT, approvedAt: null }, upToDate: true })]) {
            openTarget({ read });
            await screen.findByTestId('cowork-task-target-state');
            expect(screen.queryByTestId('cowork-goal-check-words')).toBeNull();
            cleanup();
            vi.unstubAllGlobals();
        }
    });
});
