// Step 3 of "New assignment" (./AssignmentTestStep.tsx) once the steps were made and tested: beside what the test
// produced, what Bee said about the steps when it made them, so what it left out of the description is read before
// "Turn on".
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import type { PlanJob, PlanState, PlanTried } from '@/api/coworkPlan.types';
import { planState } from '../coworkPlan.fixture';
import AssignmentTestStep from './AssignmentTestStep';

const SAID = 'Each run sums up your meetings. Slack is not connected, so the summary is only sent to you as a notification.';
const MADE: PlanJob = {
    id: 'j1', kind: 'make', status: 'done', phase: null, round: 2, steps: [], step: null, tryId: null, startedAt: '2026-12-07T08:00:00.000Z',
    finishedAt: '2026-12-07T08:02:00.000Z', errorCode: null, error: null, summary: SAID, stale: false,
};
const PASSED: PlanTried = { status: 'passed', tryId: 't1', current: true, required: true, blocksApproval: false, summary: null, problems: [], rounds: 1 };

function tested(plan: PlanState) {
    const noop = vi.fn();
    render(<AssignmentTestStep state={{ phase: 'tested', id: 'w1', plan }} onStart={noop} onAgain={noop} onStop={noop} onTurnOn={noop}
        turningOn={false} turnOnError={null} onBack={noop} onReword={noop} onOpen={noop} />, { wrapper: queryWrapper() });
}

describe('the test of the steps Bee made for a new assignment', () => {
    it('says what Bee said about the steps beside the result', () => {
        tested(planState({ tried: PASSED, job: MADE }));
        expect(screen.getByTestId('cowork-planner-words')).toHaveTextContent(`What Bee said about these steps: ${SAID}`);
    });

    it('lists every other recipient, including ones picked at run time, alongside a personal sample', () => {
        const plan = planState({ tried: PASSED, job: MADE });
        if (plan.draft) plan.draft.recipients = { summary: 'owner', sent: 'team@example.com', copy: '*', duplicate: 'team@example.com' };
        tested(plan);
        const notice = screen.getByTestId('cowork-delivery-notice');
        expect(notice).toHaveTextContent('send messages to team@example.com.');
        expect(notice).toHaveTextContent('Some recipients are chosen during the run.');
    });

    it.each([null, { ...PASSED, current: false }, { ...PASSED, status: 'failed' as const }])('does not offer activation without a current, successful test', (tried) => {
        tested(planState({ tried }));
        expect(screen.queryByTestId('assignment-turn-on')).toBeNull();
        expect(screen.getByTestId('assignment-test-again')).toBeEnabled();
    });

    it('says nothing of a making from other instructions', () => {
        tested(planState({ tried: PASSED, job: { ...MADE, stale: true } }));
        expect(screen.getByTestId('assignment-test')).toBeInTheDocument();
        expect(screen.queryByTestId('cowork-planner-words')).toBeNull();
    });
});
