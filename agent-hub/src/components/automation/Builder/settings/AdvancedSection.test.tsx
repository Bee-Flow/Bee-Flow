import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

const { hook } = vi.hoisted(() => ({ hook: { current: null as null | Record<string, unknown> } }));
vi.mock('../webhooks/useWebhooks', () => ({
    default: () => hook.current,
    webhookUrl: (w: { id: string }) => `https://cloud.example.nl/api/automation/webhook/${w.id}`,
    maskSecret: () => '••••••••1234',
    isHeaderToken: (w: { authMode?: string } | null) => w?.authMode === 'header_token',
}));

import * as settings from '@/api/queries/automation/runSettings';
import AdvancedSection, { parseDuration } from './AdvancedSection';

function webhookCtl(overrides: Record<string, unknown> = {}) {
    return {
        webhooks: [{ id: 'wh1', lastSeenAt: null }],
        loading: false, creating: false, errorMsg: null,
        revealedSecrets: { wh1: 'sekret-1234' }, visibleSecretIds: {}, copied: null,
        create: vi.fn(), rotate: vi.fn(), remove: vi.fn(), toggleReveal: vi.fn(),
        copyUrl: vi.fn(), copySecret: vi.fn(), copyCurl: vi.fn(), setErrorMsg: vi.fn(),
        ...overrides,
    };
}

const automation = { id: 'a1', title: 'Collect files', definition: { steps: [{ id: 's1' }], runPolicy: { retry: { max: 2, then: 'stop_notify' } } } };

describe('Settings › Advanced', () => {
    it('is collapsed by default and names what is inside', () => {
        hook.current = webhookCtl();
        render(<AdvancedSection automation={automation} onSave={vi.fn()} />);
        expect(screen.getByRole('button', { name: /Advanced/ }).getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByText('If a step fails')).toBeNull();
    });

    it.each([
        [null, null, '5 min'],
        [90_000, null, '90 s'],
        [900_000, null, '15 min'],
        [7_200_000, null, '60 min'],
        [900_000, 3, '3 min'],
    ])('shows the work budget for a row timeout of %s ms and a policy of %s min', (runTimeoutMs, maxDurationMin, budget) => {
        hook.current = webhookCtl();
        const row = { ...automation, runTimeoutMs, definition: { runPolicy: { maxDurationMin } } };
        render(<AdvancedSection automation={row} onSave={vi.fn()} defaultOpen />);
        const duration = screen.getByLabelText('Maximum duration');
        expect(duration).toHaveAttribute('placeholder', 'Use default');
        expect(duration).toHaveAccessibleDescription(expect.stringContaining(`Work time limit: ${budget}.`));
    });

    it('saves the run policy by itself, keeping the rest of the definition', async () => {
        hook.current = webhookCtl();
        const user = userEvent.setup();
        const onSave = vi.fn().mockResolvedValue(undefined);
        render(<AdvancedSection automation={automation} onSave={onSave} />);
        await user.click(screen.getByRole('button', { name: /Advanced/ }));
        expect(screen.getByRole('combobox', { name: 'Retries' })).toHaveProperty('value', '2');

        await user.selectOptions(screen.getByRole('combobox', { name: 'After the last attempt' }), 'continue');
        expect(onSave).toHaveBeenLastCalledWith({ definition: { steps: [{ id: 's1' }], runPolicy: { retry: { max: 2, then: 'continue' } } } });

        await user.click(screen.getByRole('radio', { name: 'Allowed at the same time' }));
        expect(onSave.mock.lastCall![0].definition.runPolicy.concurrency).toBe('parallel');

        const preview = vi.spyOn(settings, 'previewRetention').mockResolvedValue({ days: 30, runs: 5, fixtures: 3, scenarios: 7, goldens: 2 });
        const keep = screen.getByLabelText('Keep runs');
        const saves = onSave.mock.calls.length;
        await user.selectOptions(keep, '90');
        expect(preview).toHaveBeenCalledWith('a1', 90);
        expect(screen.getByText(/older than 30 days.*5/)).toBeInTheDocument();
        expect(screen.getByText(/Golden runs: 2.*Form scenarios: 7.*test inputs: 3/)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(keep).toHaveValue('');
        expect(onSave).toHaveBeenCalledTimes(saves);
        await user.selectOptions(keep, '90');
        await user.click(screen.getByRole('button', { name: 'Apply retention period' }));
        preview.mockRestore();
        expect(onSave.mock.lastCall![0].definition.runPolicy.retentionDays).toBe(90);

        await user.type(screen.getByLabelText('Maximum duration'), '30');
        await user.tab();
        await waitFor(() => expect(onSave.mock.lastCall![0].definition.runPolicy.maxDurationMin).toBe(30));
        expect(screen.getByText('waiting for people does not count')).toBeTruthy();
    });

    it('leaves the setting alone on a failed preview and can extend a custom window', async () => {
        hook.current = webhookCtl();
        const user = userEvent.setup();
        const onSave = vi.fn();
        const preview = vi.spyOn(settings, 'previewRetention').mockRejectedValue(new Error('offline'));
        const row = { ...automation, liveVersion: 4, definition: { runPolicy: { retentionDays: 42 } } };
        render(<AdvancedSection automation={row} onSave={onSave} defaultOpen />);
        expect(screen.getByText(/apply to new live runs immediately/)).toBeInTheDocument();
        const keep = screen.getByLabelText('Keep runs');
        await user.selectOptions(keep, '7');
        expect(await screen.findByRole('alert')).toHaveTextContent(/unchanged/);
        expect(keep).toHaveValue('42');
        expect(onSave).not.toHaveBeenCalled();
        await user.selectOptions(keep, '365');
        expect(preview).toHaveBeenCalledTimes(1);
        expect(onSave.mock.lastCall![0].definition.runPolicy.retentionDays).toBe(365);
        preview.mockRestore();
    });

    it('limits parallel runs, explains overflow and lets the owner remove the limit', async () => {
        hook.current = webhookCtl();
        const user = userEvent.setup();
        const onSave = vi.fn();
        const policy = { concurrency: 'parallel', maxConcurrentRuns: 3 };
        render(<AdvancedSection automation={{ ...automation, definition: { runPolicy: policy } }} onSave={onSave} defaultOpen />);
        const select = screen.getByLabelText('Maximum parallel runs');
        expect(select).toHaveValue('3');
        expect(select).toHaveAccessibleDescription(expect.stringContaining('100 are waiting'));
        await user.selectOptions(select, '100');
        expect(onSave.mock.lastCall![0].definition.runPolicy.maxConcurrentRuns).toBe(100);
        await user.selectOptions(select, '');
        expect(onSave.mock.lastCall![0].definition.runPolicy.maxConcurrentRuns).toBeNull();
    });

    it('no longer holds whose account mail goes out from: that is decided in Who can do what', () => {
        hook.current = webhookCtl();
        render(<AdvancedSection automation={automation} onSave={vi.fn()} defaultOpen />);
        expect(screen.queryByRole('radiogroup', { name: 'Whose connections' })).toBeNull();
        expect(screen.queryByText('Only the person who runs it')).toBeNull();
    });

    it('shows parallel runs as the default for an automation an agent starts', () => {
        hook.current = webhookCtl();
        const agentCalled = { ...automation, definition: { ...automation.definition, trigger: { kind: 'agent_call' } } };
        render(<AdvancedSection automation={agentCalled} onSave={vi.fn()} defaultOpen />);
        expect(screen.getByRole('radio', { name: 'Allowed at the same time' }).getAttribute('aria-checked')).toBe('true');
    });

    it('shows the webhook card with copy, cURL, renew and revoke', async () => {
        const ctl = webhookCtl();
        hook.current = ctl;
        const user = userEvent.setup();
        render(<AdvancedSection automation={automation} onSave={vi.fn()} defaultOpen />);
        const card = screen.getByRole('listitem');
        expect(within(card).getByText('new · copy now')).toBeTruthy();
        expect(within(card).getByText('never used')).toBeTruthy();
        expect(within(card).getByText('You only see the secret now. Requests without a valid signature are refused.')).toBeTruthy();
        await user.click(within(card).getByRole('button', { name: 'Copy webhook URL' }));
        await user.click(within(card).getByRole('button', { name: 'Copy as cURL' }));
        await user.click(within(card).getByRole('button', { name: 'Renew secret' }));
        await user.click(within(card).getByRole('button', { name: 'Revoke' }));
        expect(ctl.copyUrl).toHaveBeenCalled();
        expect(ctl.copyCurl).toHaveBeenCalled();
        expect(ctl.rotate).toHaveBeenCalled();
        expect(ctl.remove).toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Create webhook' }));
        expect(ctl.create).toHaveBeenCalled();
    });
});

describe('parseDuration', () => {
    it('clamps to the server range and treats empty as no limit', () => {
        expect(parseDuration('')).toBeNull();
        expect(parseDuration('0')).toBe(1);
        expect(parseDuration('90')).toBe(60);
        expect(parseDuration('12')).toBe(12);
    });
});
