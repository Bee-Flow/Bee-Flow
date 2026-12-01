import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CoworkProposal } from '@/api/coworkProposals';
import CoworkProposalDetails, { textLines } from './CoworkProposalDetails';

const t = (_key: string, fallback?: string, vars?: Record<string, unknown>) => (fallback ?? '').replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k] ?? ''));

describe('textLines: a changed text line by line', () => {
    it('keeps what stays, strikes what goes where it stood, and marks what comes', () => {
        const lines = textLines({ before: 'Checklist:\n- Agenda\n- Room\n- Notes', after: 'Checklist:\n- Agenda\n- Notes\n- Follow-up' });
        expect(lines).toEqual([
            { line: 'Checklist:', mark: 'same' }, { line: '- Agenda', mark: 'same' }, { line: '- Room', mark: 'gone' },
            { line: '- Notes', mark: 'same' }, { line: '- Follow-up', mark: 'new' },
        ]);
    });
});

describe('CoworkProposalDetails: what its owner approves', () => {
    const proposal = {
        id: 'p', kind: 'repair', reasonCode: 'owner_request', stepId: null, stepTitle: null, status: 'open', fingerprint: 'f', createdAt: null, decidedAt: null,
        widens: [], undoVersion: null, replay: { done: true, total: 1, same: 0, differs: 1, partial: 0, notReplayable: 0 },
        steps: [{ id: 'list', title: 'Make the checklist' }, { id: 'mail', title: 'Mail it to me' }],
        changes: [{ id: 'list', title: 'Make the checklist', kind: 'ai', change: 'changed', text: [{ before: '- Agenda\n- Room\n- Notes', after: '- Agenda\n- Notes' }] }],
    } as CoworkProposal;

    it('shows every step once approved, the changed text line by line, and the replay in plain words', () => {
        render(<CoworkProposalDetails proposal={proposal} t={t} />);
        const steps = within(screen.getByTestId('cowork-proposal-steps'));
        expect(steps.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Make the checklist· Changed', 'Mail it to me']);
        const text = screen.getByTestId('cowork-proposal-text');
        expect(text.querySelector('[data-mark="gone"]')?.textContent).toContain('- Room');
        expect(screen.getByTestId('cowork-proposal-replay')).toHaveTextContent('Tried on the last run, without sending anything: it would now come out different.');
    });
});
