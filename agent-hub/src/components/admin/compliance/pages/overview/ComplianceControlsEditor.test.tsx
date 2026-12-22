import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { ComplianceControls } from '@/api/queries/complianceControls';
import ComplianceControlsEditor from './ComplianceControlsEditor';

const controls: ComplianceControls = {
    enabled: false, canManage: true, organizationId: 'org-a', revision: 'r1', scopeChangedAt: null,
    frameworks: [
        { id: 'gdpr', regulation: 'GDPR', enabled: false, active: false, savedEnabled: true, draftEnabled: false, locked: null },
        { id: 'custom', regulation: 'CUSTOM', enabled: true, savedEnabled: true, active: false, locked: null },
        { id: 'nis2', regulation: 'NIS2', enabled: false, active: false, locked: 'not_granted' },
    ],
};

function renderEditor(save = vi.fn(async () => controls), policy = controls) {
    const reload = vi.fn(async () => undefined);
    const onClose = vi.fn();
    render(<ComplianceControlsEditor controls={policy} organisation="Meridian Insurance" save={save}
        reload={reload} onClose={onClose} onOtherSettings={vi.fn()} />);
    return { save, reload, onClose };
}

describe('Compliance policy editor', () => {
    it('counts selected frameworks separately from whether checks are running', async () => {
        const { save } = renderEditor();
        const user = userEvent.setup();
        expect(screen.getByText('1 selected')).toBeVisible();
        expect(screen.getByRole('switch', { name: 'Run Compliance checks' })).not.toBeChecked();
        expect(screen.queryByRole('switch', { name: /NIS2/ })).toBeNull();
        await user.click(screen.getByRole('switch', { name: 'GDPR' }));
        expect(screen.getByText('2 selected')).toBeVisible();
        expect(screen.getByRole('switch', { name: 'Run Compliance checks' })).not.toBeChecked();
        expect(save).not.toHaveBeenCalled();
    });

    it('reviews a discarded dormant choice before saving, and returns focus on cancel', async () => {
        const { save } = renderEditor();
        const user = userEvent.setup();
        expect(screen.getByText('Saved setting: On. Draft: Off.')).toBeVisible();
        expect(screen.getByText('This framework has not been granted to your organisation.')).toBeVisible();
        expect(screen.getAllByRole('switch')).toHaveLength(3);
        await user.click(screen.getByRole('button', { name: 'Discard saved draft' }));
        const review = screen.getByRole('button', { name: 'Review changes' });
        await user.click(review);
        const dialog = screen.getByRole('dialog', { name: 'Review changes' });
        expect(dialog).toHaveTextContent('Meridian Insurance');
        await user.keyboard('{Escape}');
        expect(save).not.toHaveBeenCalled();
        expect(review).toHaveFocus();
        await user.keyboard('{Enter}');
        await user.click(within(screen.getByRole('dialog', { name: 'Review changes' })).getByRole('button', { name: 'Discard draft' }));
        expect(save).toHaveBeenCalledWith({ revision: 'r1', enabled: false, frameworks: { gdpr: true } });
    });

    it('saves just the new choice as a draft without starting checks', async () => {
        const { save } = renderEditor();
        const user = userEvent.setup();
        await user.click(screen.getByRole('switch', { name: 'Custom frameworks' }));
        await user.click(screen.getByRole('button', { name: 'Review changes' }));
        const review = screen.getByRole('dialog', { name: 'Review changes' });
        expect(review).toHaveTextContent('Custom frameworks · Off');
        expect(review).toHaveTextContent('Checks will stay paused');
        expect(review).not.toHaveTextContent('GDPR');
        await user.click(within(review).getByRole('button', { name: 'Save draft' }));
        expect(save).toHaveBeenCalledWith({ revision: 'r1', enabled: false, frameworks: { custom: false } });
    });

    it('names the consequences of pausing and leaves unchanged settings out of the request', async () => {
        const { save } = renderEditor(undefined, { ...controls, enabled: true, frameworks: [controls.frameworks[1]] });
        const user = userEvent.setup();
        await user.click(screen.getByRole('switch', { name: 'Run Compliance checks' }));
        await user.click(screen.getByRole('button', { name: 'Review changes' }));
        const review = screen.getByRole('alertdialog', { name: 'Review changes' });
        expect(review).toHaveTextContent('Run Compliance checks · Off');
        expect(review).toHaveTextContent('chat monitoring');
        expect(review).toHaveTextContent('retention continue');
        await user.click(within(review).getByRole('button', { name: 'Pause checks' }));
        expect(save).toHaveBeenCalledWith({ revision: 'r1', enabled: false, frameworks: {} });
    });

    it('warns when the last eligible framework will be disabled', async () => {
        renderEditor(undefined, { ...controls, enabled: true, frameworks: [controls.frameworks[1], controls.frameworks[2]] });
        const user = userEvent.setup();
        await user.click(screen.getByRole('switch', { name: 'Custom frameworks' }));
        await user.click(screen.getByRole('button', { name: 'Review changes' }));
        expect(screen.getByRole('dialog', { name: 'Review changes' })).toHaveTextContent('Select a framework to start running checks');
    });

    it('revalidates on conflict and leaves the published paused setting visible', async () => {
        const { save, reload, onClose } = renderEditor(vi.fn().mockRejectedValue(new ApiError('conflict', { status: 409 })));
        const user = userEvent.setup();
        await user.click(screen.getByRole('switch', { name: 'Run Compliance checks' }));
        await user.click(screen.getByRole('button', { name: 'Review changes' }));
        const dialog = screen.getByRole('dialog', { name: 'Review changes' });
        expect(dialog).toHaveTextContent('Run Compliance checks · On');
        expect(dialog).toHaveTextContent('GDPR · Off');
        await user.click(within(dialog).getByRole('button', { name: 'Resume checks' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Settings changed since you opened them.');
        expect(save).toHaveBeenCalledWith({ revision: 'r1', enabled: true, frameworks: {} });
        expect(reload).toHaveBeenCalledOnce();
        expect(onClose).not.toHaveBeenCalled();
    });
});

it('names the other administrator’s changes after a conflict and discards the stale submission', async () => {
    const save = vi.fn().mockRejectedValue(new ApiError('conflict', { status: 409 }));
    const props = { organisation: 'Meridian', save, reload: vi.fn(), onClose: vi.fn(), onOtherSettings: vi.fn() };
    const user = userEvent.setup();
    const view = render(<ComplianceControlsEditor {...props} controls={controls} />);
    await user.click(screen.getByRole('switch', { name: 'Run Compliance checks' }));
    await user.click(screen.getByRole('button', { name: 'Review changes' }));
    await user.click(screen.getByRole('button', { name: 'Resume checks' }));
    await screen.findByRole('alert');
    const latest = { ...controls, revision: 'r2', frameworks: controls.frameworks.map(row =>
        row.id === 'gdpr' ? { ...row, enabled: true, draftEnabled: undefined } : row) };
    view.rerender(<ComplianceControlsEditor {...props} controls={latest} />);
    expect(screen.getByRole('alert')).toHaveTextContent('GDPR changed from Off to On');
    expect(screen.getByRole('switch', { name: 'Run Compliance checks' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Review changes' })).toBeDisabled();
    expect(save).toHaveBeenCalledOnce();
});
