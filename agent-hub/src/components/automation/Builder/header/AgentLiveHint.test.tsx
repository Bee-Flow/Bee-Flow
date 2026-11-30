import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import AgentLiveHint from './AgentLiveHint';
import type { LiveState } from './liveState';

// The network is the seam: GET /api/automation/:id/agent-bindings answers one agent.
beforeEach(() => {
    stubRecordingFetch(({ url }) => (url.includes('/agent-bindings')
        ? jsonResponse({ bindings: [{ agentId: 'agt1', name: 'Help desk', canEdit: true }], isAgentCall: true })
        : jsonResponse({ error: 'unexpected' }, 404)));
});
afterEach(() => { vi.unstubAllGlobals(); });

const ahead: LiveState = { kind: 'live', liveVersion: 3, workingVersion: 4, pendingChanges: 2, primary: 'publish', canPause: true, managed: false, notDeployed: false };

describe('AgentLiveHint', () => {
    it('tells the builder the agent still uses the live version, with Make live', async () => {
        const user = userEvent.setup();
        const onPublish = vi.fn();
        render(withQueryClient(<AgentLiveHint automationId="a1" triggerKind="agent_call" live={ahead} onPublish={onPublish} />));
        expect(await screen.findByText(/Help desk still uses the live version \(v3\)/)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Make v4 live' }));
        expect(onPublish).toHaveBeenCalledTimes(1);
    });

    it('stays away when nothing is pending, the trigger is not an agent, or nothing is live', () => {
        const { container } = render(withQueryClient(<>
            <AgentLiveHint automationId="a1" triggerKind="agent_call" live={{ ...ahead, pendingChanges: 0 }} onPublish={vi.fn()} />
            <AgentLiveHint automationId="a1" triggerKind="schedule" live={ahead} onPublish={vi.fn()} />
            <AgentLiveHint automationId="a1" triggerKind="agent_call" live={{ ...ahead, kind: 'never' }} onPublish={vi.fn()} />
        </>));
        expect(container.querySelector('[data-testid="agent-live-hint"]')).toBeNull();
    });
});
