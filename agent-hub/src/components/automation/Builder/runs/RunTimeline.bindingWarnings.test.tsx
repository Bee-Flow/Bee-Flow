import userEvent from '@testing-library/user-event';
import { render, screen, cleanup } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { RunStepRecord } from '@/api/queries/automation/runs';
import RunTimeline from './RunTimeline';

const MISS = { field: 'to', kind: 'ref', path: 'steps.read.output.contact.email', reason: 'missing', count: 4 };
const definition = {
    trigger: { id: 't1', type: 'trigger', kind: 'manual' },
    steps: [{ id: 'read', type: 'action', label: 'Read the purchasing inbox' }, { id: 'mail', type: 'action', label: 'Send the reply' }],
};
const steps = [
    { stepId: 'read', stepType: 'action', status: 'success', output: { ok: 1 } },
    { stepId: 'mail', stepType: 'action', status: 'success', output: { sent: true }, bindingWarnings: [MISS, { ...MISS, field: 'cc' }] },
] as RunStepRecord[];

beforeEach(() => cleanup());

it('announces a failure once, retaining the status when the result describes the problem', () => {
    const failed: RunStepRecord[] = [
        { stepId: 'read', status: 'failed', error: 'Inbox unavailable' },
        { stepId: 'mail', status: 'error', errorInfo: { title: 'Address rejected' }, durationMs: 610 },
    ];
    render(<RunTimeline run={{ id: 'r1', status: 'error' }} steps={failed} definition={definition}
        selectedStepId="mail" onSelectStep={vi.fn()} onViewCanvas={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^Read the purchasing inbox\s*failed\s*Inbox unavailable$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Send the reply\s*failed\s*610 ms$/ })).toBeTruthy();
});

describe('What happened: a step whose mappings found nothing says so on its card', () => {
    it('finds a step in a long run and moves keyboard focus between matching steps only', async () => {
        const user = userEvent.setup();
        const onSelectStep = vi.fn();
        const many = Array.from({ length: 60 }, (_, i) => ({ stepId: `step${i}`, status: 'success' }));
        const def = { steps: many.map((s, i) => ({ id: s.stepId, type: 'set', label: i % 10 ? `Read ${i}` : `Save ${i}` })) };
        render(<RunTimeline run={{ id: 'bulk' }} steps={many} definition={def}
            selectedStepId={null} onSelectStep={onSelectStep} onViewCanvas={vi.fn()} />);
        await user.type(screen.getByRole('searchbox'), 'save');
        expect(screen.queryByRole('button', { name: /Read 1/ })).toBeNull();
        await user.click(screen.getByRole('button', { name: /Save 0/ }));
        await user.keyboard('{ArrowDown}');
        expect(onSelectStep).toHaveBeenLastCalledWith('step10');
        await user.keyboard('{End}');
        expect(onSelectStep).toHaveBeenLastCalledWith('step50');
        expect(document.activeElement).toBe(screen.getByRole('button', { name: /Save 50/ }));
    });

    it('counts the inputs, not the items they missed on', () => {
        render(
            <RunTimeline run={{ id: 'r1', status: 'success' }} steps={steps} definition={definition}
                selectedStepId={null} onSelectStep={vi.fn()} onViewCanvas={vi.fn()} />,
        );
        const mail = screen.getByRole('button', { name: /Send the reply/ });
        expect(mail.textContent).toContain('2 mappings found nothing');
        const readCard = screen.getByRole('button', { name: /Read the purchasing inbox/ });
        expect(readCard.textContent).not.toContain('found nothing');
    });

    it('one miss reads in the singular', () => {
        const one = [{ ...steps[1], bindingWarnings: [MISS] }] as unknown as RunStepRecord[];
        render(
            <RunTimeline run={{ id: 'r1', status: 'success' }} steps={one} definition={definition}
                selectedStepId={null} onSelectStep={vi.fn()} onViewCanvas={vi.fn()} />,
        );
        expect(screen.getByRole('button', { name: /Send the reply/ }).textContent).toContain('1 mapping found nothing');
    });
});

describe('What happened: a step a dry run held back', () => {
    it('says simulated and what did not happen, and leaves a real step as it was', () => {
        const dry = [
            { stepId: 'read', stepType: 'integration_action', status: 'success', output: { items: [{ id: 1 }] } },
            { stepId: 'mail', stepType: 'notification', status: 'success', output: { _dryRun: true, wouldNotify: ['email'] } },
        ] as RunStepRecord[];
        render(
            <RunTimeline run={{ id: 'r1', status: 'success', mode: 'dry_run' }} steps={dry} definition={definition}
                selectedStepId={null} onSelectStep={vi.fn()} onViewCanvas={vi.fn()} />,
        );
        expect(screen.getByRole('button', { name: /Send the reply/ }).textContent).toContain('Simulated: not sent');
        expect(screen.getByRole('button', { name: /Read the purchasing inbox/ }).textContent).not.toContain('Simulated');
    });
});
