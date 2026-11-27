import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

const { ack, popup } = vi.hoisted(() => ({ ack: vi.fn(), popup: vi.fn() }));
vi.mock('@/api/queries/automation/callerNotice', () => ({ acknowledgeCallerNotice: ack }));
vi.mock('@/api/oauthPopupLaunchers', () => ({ openMicrosoftConsentPopup: popup, openGoogleConsentPopup: vi.fn() }));

import AutomationCallCard from './AutomationCallCard';
import { automationCallPrompts } from './automationCallResults';

const failedConnect = { name: 'escalate', result: { status: 'failed', reason: 'Connect Microsoft first.', connect: { provider: 'microsoft' } } };
const needsYes = {
    name: 'escalate',
    result: { status: 'needs_confirmation', notice: { automationId: 'a1', agentId: 'agt1', apps: ['Microsoft'], destinations: ['tables'], items: ['app:microsoft', 'dest:tables'] } },
};

describe('automationCallPrompts', () => {
    it('reads a Connect and a confirmation off the tool results, once each, and ignores the rest', () => {
        expect(automationCallPrompts([failedConnect, failedConnect, needsYes, { name: 'x', result: 'text' }, { name: 'y', result: { status: 'done' } }])).toEqual([
            { kind: 'connect', provider: 'microsoft' },
            { kind: 'confirm', automationId: 'a1', agentId: 'agt1', apps: ['Microsoft'], destinations: ['tables'], items: ['app:microsoft', 'dest:tables'] },
        ]);
        expect(automationCallPrompts(null)).toEqual([]);
        expect(automationCallPrompts([{ result: { status: 'failed', connect: { provider: 'evil' } } }])).toEqual([]);
    });
});

describe('AutomationCallCard', () => {
    it('connects the missing app in a sign-in window and stays in the chat', async () => {
        popup.mockResolvedValue({ success: true });
        const user = userEvent.setup();
        render(<AutomationCallCard toolResults={[failedConnect]} />);
        await user.click(screen.getByRole('button', { name: 'Connect Microsoft 365 (Outlook)' }));
        expect(popup).toHaveBeenCalledTimes(1);
        expect(await screen.findByRole('status')).toHaveTextContent('Connected. Ask again and it runs.');
    });

    it('says whose account it uses and records the yes through the agent', async () => {
        ack.mockResolvedValue(undefined);
        const user = userEvent.setup();
        render(<AutomationCallCard toolResults={[needsYes]} />);
        expect(screen.getByTestId('automation-confirm-card')).toHaveTextContent('Mail and files go out from your own account (Microsoft), not from the owner\'s.');
        expect(screen.getByTestId('automation-confirm-card')).toHaveTextContent('tables the owner holds');
        await user.click(screen.getByRole('button', { name: 'Go ahead' }));
        expect(ack).toHaveBeenCalledWith('a1', ['app:microsoft', 'dest:tables'], 'agt1');
        expect(await screen.findByRole('status')).toHaveTextContent('Done. Ask again and it runs.');
    });

    it('a notice that changed meanwhile is not confirmed blind', async () => {
        ack.mockRejectedValue(Object.assign(new Error('changed'), { status: 409 }));
        const user = userEvent.setup();
        render(<AutomationCallCard toolResults={[needsYes]} />);
        await user.click(screen.getByRole('button', { name: 'Go ahead' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('changed in the meantime');
        expect(screen.queryByRole('button', { name: 'Go ahead' })).toBeNull();
    });
});
