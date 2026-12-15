import userEvent from '@testing-library/user-event';
import { render, screen, cleanup } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { RunStepRecord } from '@/api/queries/automation/runs';
import RunIo from './RunIo';

const MISS = {
    field: 'to', kind: 'template', path: 'steps.read.output.contact.email', reason: 'not_run', step: 'read', count: 1,
    description: 'input "to" read steps.read.output.contact.email, but step "read" has not run in this run',
};
const labelById = new Map([['read', 'Read the purchasing inbox'], ['mail', 'Send the reply']]);
const row = (over: Record<string, unknown> = {}) => ({
    stepId: 'mail', stepType: 'action', status: 'success', input: { to: '' }, output: { sent: true }, ...over,
}) as RunStepRecord;

beforeEach(() => cleanup());

describe('Runs tab: a step\'s in and out', () => {
    it('keeps technical text folded, routes to the affected step and offers the recorded settings', async () => {
        const user = userEvent.setup();
        const onOpenEditor = vi.fn();
        const failed = row({ status: 'error', error: '550 invalid', output: null, errorInfo: {
            title: 'Address rejected', cause: 'Check the recipient', settingKey: 'inputs.to',
            fixes: [{ id: 'open_settings', label: 'Open the setting' }],
        } });
        render(<RunIo step={failed} label="Send" onOpenEditor={onOpenEditor}
            stepDef={{ inputs: { to: 'old@example.com', token: 'private key' } }} />);
        expect(screen.getByText('Check the recipient')).toBeTruthy();
        expect(screen.queryByText('550 invalid')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Open the setting' }));
        expect(onOpenEditor).toHaveBeenCalledWith('mail');
        await user.click(screen.getByRole('button', { name: /technical message/ }));
        expect(screen.getByText('550 invalid')).toBeTruthy();
        const input = screen.getByRole('tab', { name: 'Input' });
        expect(input.getAttribute('aria-selected')).toBe('true');
        input.focus();
        await user.keyboard('{End}');
        expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Settings' }));
        expect(screen.getByText('old@example.com')).toBeTruthy();
        expect(screen.queryByText('private key')).toBeNull();
    });

    it('does not render a private value from a cached input, output or error', () => {
        const secret = 'should stay private';
        const { container } = render(<RunIo step={row({ dataHidden: true, input: { to: secret }, output: { value: secret }, error: secret })} label="Send" />);
        expect(container.textContent).not.toContain(secret);
        expect(screen.queryByRole('tab')).toBeNull();
    });

    it('says which mappings found nothing, by name', () => {
        render(<RunIo step={row({ bindingWarnings: [MISS] })} label="Send the reply" labelById={labelById} />);
        const block = screen.getByTestId('output-binding-warnings');
        expect(block.textContent).toContain('To');
        expect(block.textContent).toContain('Read the purchasing inbox ▸ Contact ▸ Email');
        expect(block.textContent).toContain('that step did not run');
        expect(screen.getByRole('button', { name: /To/ }).getAttribute('title')).toBe(MISS.description);
    });

    it('shows nothing extra when every mapping found something', () => {
        render(<RunIo step={row()} label="Send the reply" labelById={labelById} />);
        expect(screen.queryByTestId('output-binding-warnings')).toBeNull();
    });
});

it('explains why a step did no work, opens its settings, and keeps the raw output in JSON', async () => {
    const user = userEvent.setup();
    const onOpenEditor = vi.fn();
    const step = row({ status: 'skipped', skippedReason: 'arrayref_unresolved', output: { skipped: 'technical message', count: 0 } });
    const view = render(<RunIo step={step} label="List" onOpenEditor={onOpenEditor} />);
    expect(screen.getByText('Source list missing')).toBeTruthy();
    expect(screen.queryByText(/technical message/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Review step' }));
    expect(onOpenEditor).toHaveBeenCalledWith('mail');
    await user.click(screen.getByText('JSON'));
    expect(screen.getByText(/technical message/)).toBeTruthy();
    view.rerender(<RunIo step={{ ...step, dataHidden: true }} label="List" onOpenEditor={onOpenEditor} />);
    expect(screen.queryByText(/technical message|Source list missing|Review step/)).toBeNull();
});
