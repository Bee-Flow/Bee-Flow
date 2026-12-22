import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import PriorityOverview from './PriorityOverview';

const transfer = { id: 'transfer', code: 'GDPR-Art44-external-transfers', status: 'fail', action: { type: 'navigate', target: '/app/admin/compliance/ropa' } };
const chatId = 'GDPR-Art35-project-ai-participation';
const chat = { id: 'chat', code: chatId, status: 'fail', action: { type: 'auto_fix' } };
const rows = [
    { check_id: chatId, scope_id: 'project_chat:a', severity: 'high', status: 'fail', evidence: { subject_label: 'Claims' } },
    { check_id: chatId, scope_id: 'project_chat:c', severity: 'high', status: 'fail', evidence: { subject_label: 'Accepted' }, finding_state: { active: true } },
    { check_id: chatId, scope_id: 'project_chat:b', severity: 'high', status: 'pass', evidence: { subject_label: 'Unrelated' } },
];

function policy(canManage: boolean, enabled: boolean) {
    return {
        controls: {
            organizationId: 'org-a', revision: 'r1', scopeChangedAt: null, canManage, enabled,
            frameworks: [{ id: 'gdpr', regulation: 'GDPR', active: enabled, enabled: true, locked: null }],
        },
        failed: false, loading: false, save: vi.fn(), reload: vi.fn(),
    };
}

it('allows a failed settings read to be retried without saving or running checks', async () => {
    const failed = { ...policy(true, true), failed: true };
    const run = vi.fn();
    render(<PriorityOverview policy={failed} overview={{}} items={[]} deadlines={[]} checks={[]}
        navigate={vi.fn()} onRun={run} />);
    await userEvent.click(screen.getByRole('button', { name: 'Reload settings' }));
    expect(failed.reload).toHaveBeenCalledOnce();
    expect(failed.save).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
});

it('reviews the exact failing chat by name before making any change', async () => {
    const apply = vi.fn(async () => {});
    const user = userEvent.setup();
    render(<PriorityOverview policy={policy(true, true)} overview={{ organization_name: 'Meridian' }}
        items={[transfer, chat]} total={2} deadlines={[]} checks={rows} onMentionOnly={apply} navigate={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Review 1 chat' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Claims');
    expect(dialog).not.toHaveTextContent('Unrelated');
    expect(dialog).not.toHaveTextContent('Accepted');
    expect(apply).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Switch to mentions only' }));
    expect(apply).toHaveBeenCalledWith(['project_chat:a']);
});

it('opens the framework checks from the score and shows the sum of warnings and failures', async () => {
    const navigate = vi.fn();
    render(<PriorityOverview policy={policy(true, true)}
        overview={{ frameworks_detail: { gdpr: { score: 76, total: 14, pass: 10, warn: 3, fail: 1 } } }}
        items={[]} deadlines={[]} checks={[]} navigate={navigate} />);
    const framework = screen.getByRole('button', { name: /GDPR.*76 of 100.*4 open/ });
    await userEvent.click(framework);
    expect(navigate).toHaveBeenCalledWith('gdpr', undefined, 'checks');
});

it('preserves dated licensed history during pause while withholding management from a delegated reader', () => {
    render(<PriorityOverview policy={policy(false, false)}
        overview={{ historical_frameworks: { gdpr: { score: 72, captured_at: '2026-01-02T10:00:00Z' } } }}
        items={[]} deadlines={[]} checks={[]} navigate={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Checks paused');
    expect(screen.queryByRole('button', { name: 'Manage settings' })).toBeNull();
    expect(screen.getByRole('button', { name: /GDPR.*72.*Historical/ })).toBeVisible();
});

it('never shows running checks or offers a run if the organisation has no active frameworks', () => {
    const empty = policy(true, true);
    empty.controls.frameworks[0].active = false;
    empty.controls.frameworks[0].enabled = false;
    render(<PriorityOverview policy={empty} overview={{ last_run_at: '2026-01-02T10:00:00Z' }}
        items={[]} deadlines={[]} checks={[]} navigate={vi.fn()} onRun={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('No frameworks active');
    expect(screen.getByRole('button', { name: 'Manage settings' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Run checks/ })).toBeNull();
    expect(screen.queryByText(/No priorities were found/)).toBeNull();
});

it('keeps the previous result dated and labels the individual pause despite a cached current score', () => {
    const partial = policy(true, true);
    partial.controls.frameworks[0].active = false;
    partial.controls.frameworks[0].enabled = false;
    partial.controls.frameworks.push({ id: 'aia', regulation: 'AIA', active: true, enabled: true, locked: null });
    render(<PriorityOverview policy={partial}
        overview={{ frameworks_detail: { gdpr: { score: 93, total: 14, pass: 13, warn: 1 } }, historical_frameworks: { gdpr: { score: 72, captured_at: '2026-01-02T10:00:00Z' } } }}
        items={[]} deadlines={[]} checks={[]} navigate={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Checks on');
    expect(screen.getByRole('button', { name: /GDPR.*72.*Framework paused.*Historical/ })).toBeVisible();
    expect(screen.queryByText('93')).toBeNull();
});

it('identifies an overdue assessment separately from the total open checks', async () => {
    const navigate = vi.fn();
    const item = { id: 'attestation_expiry:agent:a', kind: 'attestation_expiry', state: 'overdue',
        target: '/app/admin/compliance/aia', title: 'Helpdesk', due_at: '2026-01-02T10:00:24Z' };
    render(<PriorityOverview policy={policy(true, true)} overview={{}} items={[transfer]} total={1}
        deadlines={[item]} checks={[]} navigate={navigate} />);
    expect(screen.getByText('Open checks · 1')).toBeVisible();
    const review = screen.getByRole('button', { name: 'Review deadline' });
    const row = review.closest('article');
    expect(row).toHaveTextContent('AI Act self-assessment · Overdue');
    expect(row).toHaveTextContent('Helpdesk');
    expect(row).not.toHaveTextContent(/\d{2}:\d{2}:\d{2}/);
    await userEvent.click(review);
    expect(navigate).toHaveBeenCalledWith('aia', undefined, undefined);
});
