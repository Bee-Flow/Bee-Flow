import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { BuilderConfirmProvider, type BuilderConfirmFn } from '@/components/automation/Builder/BuilderConfirmContext';
import { IntegrationActionFields } from './integrationActionFields';
import { VariablePickerProvider } from '@/components/automation/Builder/mapping/VariablePickerContext';

const path = { kind: 'literal', value: '/Project/offer.pdf' };
const note = { kind: 'ref', path: 'steps.draft.output.text' };
const step = { id: 'read1', type: 'integration_action', tool: 'nextcloud_preview', appId: 'nextcloud' };
const read = { name: 'nextcloud_read_file', label: 'Read file', sideEffect: false,
    inputSchema: { properties: { path: { type: 'string', title: 'Path' } } } };

function form(set: (name: string, value: unknown) => void, confirm: BuilderConfirmFn,
    { available = true, inputs = { path, note } as Record<string, unknown> } = {}) {
    const catalog = { apps: [{ id: 'nextcloud', label: 'Nextcloud', available, actions: [read] }] };
    return (
        <BuilderConfirmProvider value={confirm}>
            <VariablePickerProvider groups={[]} previewSample={null} stepLabelById={new Map()}>
                <IntegrationActionFields step={step} draft={{ ...step, inputs }} set={set} catalog={catalog} />
            </VariablePickerProvider>
        </BuilderConfirmProvider>
    );
}

async function choose() {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Switch' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Read file' }));
}

afterEach(cleanup);

it('shows the lost permission and offers the only remaining action, keeping common bindings', async () => {
    const set = vi.fn();
    const confirm = vi.fn().mockResolvedValue(true);
    render(form(set, confirm));
    expect(screen.getByText(/This action is unavailable for your account/)).toBeTruthy();
    await choose();
    await waitFor(() => expect(set).toHaveBeenCalledWith('tool', read.name));
    expect(set).toHaveBeenCalledWith('sideEffect', false);
    expect(set).toHaveBeenCalledWith('inputs', { path });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0].description).toMatch(/note/i);
    expect(JSON.stringify(confirm.mock.calls[0])).not.toContain(path.value);
});

it('does not lose a single mapping when the switch is cancelled', async () => {
    const set = vi.fn();
    const confirm = vi.fn().mockResolvedValue(false);
    render(form(set, confirm));
    await choose();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
});

it('skips the dialog when all configured settings carry over', async () => {
    const set = vi.fn();
    const confirm = vi.fn();
    render(form(set, confirm, { inputs: { path, note: { kind: 'literal', value: '' } } }));
    await choose();
    expect(set).toHaveBeenCalledWith('inputs', { path });
    expect(confirm).not.toHaveBeenCalled();
});

it('does not expose a choice from an unavailable app in an older catalog', () => {
    render(form(vi.fn(), vi.fn(), { available: false }));
    expect(screen.queryByRole('button', { name: 'Switch' })).toBeNull();
    expect(screen.getByText(/This action is unavailable for your account/)).toBeTruthy();
});

it('discards a late confirmation if access changed while the dialog was open', async () => {
    const set = vi.fn();
    let answer: (v: boolean) => void = () => {};
    const confirm = vi.fn(() => new Promise<boolean>(resolve => { answer = resolve; }));
    const view = render(form(set, confirm));
    await choose();
    expect(confirm).toHaveBeenCalledTimes(1);
    view.rerender(form(set, confirm, { available: false }));
    answer(true);
    await Promise.resolve();
    expect(set).not.toHaveBeenCalled();
});
