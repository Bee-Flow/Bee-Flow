// The platform admin's "Organisation access" menu says, per allowed capability, whom it reaches now
// (everyone, some groups, nobody yet with "Give it out"), and on a server with one organisation that may
// use everything it folds to one line.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import OrgAccessEditor from './OrgAccessEditor';

const CAPS = [
    { id: 'learning_center', kind: 'beta', name: 'Learning Center', category: 'Beta' },
    { id: 'meeting_notes', kind: 'beta', name: 'Meeting Notes', category: 'Beta', groupScoped: true },
    { id: 'slack', kind: 'integration', name: 'Slack', category: 'Productivity' },
];
let availability: Record<string, unknown>;

beforeEach(() => {
    availability = { mode: 'self-hosted', unrestricted: false, ceiling: CAPS.map(c => c.id), available: CAPS.map(c => c.id), capabilities: CAPS };
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
        const body = String(url).includes('group-access')
            ? { orgId: 'org-a', mode: 'self-hosted', capabilities: CAPS, ceiling: CAPS.map(c => c.id), everyone: ['learning_center'], groups: [{ id: 'hr', name: 'HR', granted: ['meeting_notes'] }] }
            : availability;
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
});

const reachOfRow = (id: string) => document.querySelector(`[data-capability="${id}"] [data-testid="access-reach"]`)?.textContent;

describe('OrgAccessEditor', () => {
    it('says per allowed capability whom it reaches, and offers to give out what reaches nobody', async () => {
        const onGiveOut = vi.fn();
        render(withQueryClient(<OrgAccessEditor orgId="org-a" onGiveOut={onGiveOut} />));
        await screen.findByText('Learning Center');
        await vi.waitFor(() => expect(reachOfRow('learning_center')).toBe('On for everyone'));
        expect(reachOfRow('meeting_notes')).toBe('On for 1 group');
        expect(reachOfRow('slack')).toContain('Allowed, given to nobody yet');
        await userEvent.setup().click(screen.getByRole('button', { name: 'Give it out' }));
        expect(onGiveOut).toHaveBeenCalledTimes(1);
    });

    it('on a server with one organisation that may use everything, folds to one line until Restrict is chosen', async () => {
        availability = { ...availability, unrestricted: true };
        render(withQueryClient(<OrgAccessEditor orgId="org-a" foldWhenUnrestricted />));
        expect(await screen.findByTestId('org-access-folded')).toHaveTextContent('This organisation may use everything the licence includes.');
        expect(screen.queryByText('Learning Center')).toBeNull();
        await userEvent.setup().click(screen.getByRole('button', { name: 'Restrict…' }));
        expect(screen.getByText('Learning Center')).toBeInTheDocument();
    });
});
