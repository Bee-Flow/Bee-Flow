/**
 * The confirm sheet says a failed create through describeError: an offline
 * phone reads as offline, not as the raw sentence the error was built with.
 * Start sends who it sends to as the task's set-up, with "show me each
 * message first" only where there are fixed steps and someone else gets it.
 */

import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { OfflineError } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { ConfirmCoworkSheet } from './ConfirmCoworkSheet';
import type { Proposal } from '../model/proposal';

jest.setTimeout(60_000);

let mockSteps = true;
let mockApprovals = true;
let mockReady = true;
jest.mock('@/core/access', () => ({
    ...jest.requireActual('@/core/access'),
    useAccess: () => ({ entitlementsState: mockReady ? 'ready' : 'unavailable' }),
    can: (_access: unknown, id: string) => id === 'approvals' ? mockApprovals : mockSteps,
}));

const PROPOSAL: Proposal = {
    title: 'Weekly digest',
    prompt: 'Summarise the week.',
    scheduleSentence: 'Every Monday at 08:00',
    repeat: null,
    payload: null,
    recipients: { me: true, others: ['ann@team.example'] },
};

const draw = (proposal: Proposal = PROPOSAL, onCreate = jest.fn()) =>
    renderScreen(<ConfirmCoworkSheet proposal={proposal} error={null} creating={false} onCreate={onCreate} onDismiss={jest.fn()} />);

beforeEach(() => {
    mockSteps = true;
    mockApprovals = true;
    mockReady = true;
});

describe('ConfirmCoworkSheet', () => {
    it('says a failed create in describeError’s words', async () => {
        await renderScreen(
            <ConfirmCoworkSheet proposal={PROPOSAL} error={new OfflineError()} creating={false} onCreate={jest.fn()} onDismiss={jest.fn()} />,
        );
        expect(screen.getByText('Bee Flow will pick up where you left off once you are back on a network.')).toBeTruthy();
        expect(screen.queryByText('You appear to be offline.')).toBeNull();
    });

    it('starts with who it sends to, and shows each message first by default', async () => {
        const onCreate = jest.fn();
        await draw(PROPOSAL, onCreate);
        expect(screen.getByText('Remove ann@team.example')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('cowork-confirm-start'));
        expect(onCreate).toHaveBeenCalledWith(PROPOSAL, { steps: true, sendsTo: ['me', 'ann@team.example'], askFirst: true });
    });

    it('lets its owner drop an address and say nothing needs showing first', async () => {
        const onCreate = jest.fn();
        await draw({ ...PROPOSAL, recipients: { me: false, others: ['ann@team.example', 'bo@team.example'] } }, onCreate);
        await fireEvent.press(screen.getByTestId('cowork-confirm-show-first'));
        await fireEvent.press(screen.getByText('Remove bo@team.example'));
        await fireEvent.press(screen.getByTestId('cowork-confirm-start'));
        expect(onCreate).toHaveBeenCalledWith(expect.anything(), { steps: true, sendsTo: ['ann@team.example'], askFirst: false });
    });

    it('without fixed steps it asks nothing first, and says Bee sends by itself', async () => {
        mockSteps = false;
        const onCreate = jest.fn();
        await draw(PROPOSAL, onCreate);
        expect(screen.queryByTestId('cowork-confirm-show-first')).toBeNull();
        expect(screen.getByText(/There is no test run/)).toBeTruthy();
        await fireEvent.press(screen.getByTestId('cowork-confirm-start'));
        expect(onCreate).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('cowork-confirm-automatic'));
        await fireEvent.press(screen.getByTestId('cowork-confirm-start'));
        expect(onCreate).toHaveBeenCalledWith(PROPOSAL, { steps: false, sendsTo: ['me', 'ann@team.example'] });
    });

    it('asks for consent again after an address changes when only the plan can be tested', async () => {
        mockApprovals = false;
        const onCreate = jest.fn();
        await draw({ ...PROPOSAL, recipients: { me: false, others: ['ann@team.example', 'bo@team.example'] } }, onCreate);
        await fireEvent.press(screen.getByTestId('cowork-confirm-automatic'));
        await fireEvent.press(screen.getByText('Remove bo@team.example'));
        await fireEvent.press(screen.getByTestId('cowork-confirm-start'));
        expect(onCreate).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('cowork-confirm-automatic'));
        await fireEvent.press(screen.getByTestId('cowork-confirm-start'));
        expect(onCreate).toHaveBeenCalledWith(expect.anything(), { steps: true, sendsTo: ['ann@team.example'], askFirst: false });
    });

    it('waits when the capabilities could not be checked', async () => {
        mockReady = false;
        const onCreate = jest.fn();
        await draw(PROPOSAL, onCreate);
        await fireEvent.press(screen.getByTestId('cowork-confirm-start'));
        expect(onCreate).not.toHaveBeenCalled();
    });

    it('says nobody gets it when the sentence did not ask', async () => {
        await draw({ ...PROPOSAL, recipients: { me: false, others: [] } });
        expect(screen.getByText('Nobody. The result stays in the assignment.')).toBeTruthy();
        expect(screen.getByText('Add me')).toBeTruthy();
    });
});
