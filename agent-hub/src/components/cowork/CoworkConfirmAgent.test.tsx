// The agent line of the confirmation card (./CoworkConfirmAgent.tsx, ./coworkConfirmModel.ts withAgent): it names
// the agent the composer picked and why, and Change offers the agents this person may run, or none.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import CoworkConfirmAgent from './CoworkConfirmAgent';
import { confirmView, type ConfirmChoices } from './coworkConfirmModel';
import type { CoworkDraft } from './useCoworkComposer';
import type { CoworkPayload } from '@/api/cowork.types';

const t = (_key: string, fallback: string, vars: Record<string, string> = {}) => fallback.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
const PAYLOAD: CoworkPayload = { title: 'Contract review', prompt: 'Review', nextRunAt: '2099-01-05T08:00:00.000Z', repeatInterval: 'weekly', modelTier: 'auto', timezone: 'UTC', agentId: 'a-con' };
const DRAFT: CoworkDraft = {
    payload: PAYLOAD,
    spec: { agentId: 'a-con', agentName: 'Contract reviewer', agentChoices: [{ id: 'a-con', name: 'Contract reviewer' }, { id: 'a-sales', name: 'Sales coach' }] },
};

function Card({ onView }: { onView: (agentId: string | undefined) => void }) {
    const [choices, setChoices] = useState<ConfirmChoices>({});
    const view = confirmView(DRAFT, choices, 'Let the Contract reviewer check new contracts', []);
    onView(view.payload.agentId);
    return <CoworkConfirmAgent view={view} spec={DRAFT.spec} chosen={choices.agentId} steps onChoose={(c) => setChoices((was) => ({ ...was, ...c }))} t={t as never} />;
}

describe('the agent on the confirmation card', () => {
    it('names the agent and why, and Change picks another or none', async () => {
        let agent: string | undefined;
        render(<Card onView={(a) => { agent = a; }} />);
        expect(screen.getByTestId('cowork-confirm-agent')).toHaveTextContent('Uses agent Contract reviewer: you named it in your sentence · Change');
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Change' }));
        await user.selectOptions(screen.getByRole('combobox', { name: 'Agent' }), 'a-sales');
        expect(screen.getByTestId('cowork-confirm-agent')).toHaveTextContent('Uses agent Sales coach · Change');
        expect(agent).toBe('a-sales');
        await user.click(screen.getByRole('button', { name: 'Change' }));
        await user.selectOptions(screen.getByRole('combobox', { name: 'Agent' }), '');
        expect(agent).toBeUndefined();
        expect(screen.queryByTestId('cowork-confirm-agent')).toBeNull();
    });
});
