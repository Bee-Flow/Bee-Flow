import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { buildStepFromPayload } from '../applyAddNode';
import SettingsForm from './SettingsForm';

afterEach(cleanup);

function responseEditor() {
    const onPatch = vi.fn();
    const step = { id: 'reply', type: 'webhook_response', replyStatus: 200, replyCode: 'ok' };
    render(<SettingsForm step={step} onPatch={onPatch} groups={[]} modelTiers={{}}
        stepIssues={{ errors: [], warnings: [] }} saving={false} saveError={null} />);
    return { onPatch, user: userEvent.setup(), status: screen.getByRole('combobox', { name: 'HTTP status' }) };
}

it('previews the exact literal response, warns about retries and persists both fields', async () => {
    const initial = buildStepFromPayload({ kind: 'webhook_response' });
    expect(initial).toMatchObject({ type: 'webhook_response', replyStatus: 200, replyCode: 'ok' });
    const { user, onPatch, status } = responseEditor();
    await user.selectOptions(status, '422');
    const code = screen.getByRole('textbox', { name: 'Public code' });
    await user.clear(code);
    await user.type(code, 'private value');
    expect(code.getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByLabelText('Response preview')).toBeNull();
    await user.clear(code);
    await user.type(code, 'order_invalid');
    await user.tab();
    expect(screen.getByText(/Some senders retry requests/)).toBeTruthy();
    expect(screen.getByLabelText('Response preview').textContent).toBe('422 {"code":"order_invalid"}');
    await waitFor(() => expect(onPatch).toHaveBeenCalledWith(expect.objectContaining({ replyStatus: 422, replyCode: 'order_invalid' })));
});

it('a no-content response clears the code and previews only the status', async () => {
    const { user, onPatch, status } = responseEditor();
    await user.selectOptions(status, '204');
    expect(screen.queryByRole('textbox', { name: 'Public code' })).toBeNull();
    expect(screen.getByLabelText('Response preview').textContent).toBe('204');
    await waitFor(() => expect(onPatch).toHaveBeenCalledWith(expect.objectContaining({ replyStatus: 204, replyCode: null })));
});
