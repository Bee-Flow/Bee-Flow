import { act, cleanup, render, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../shared/Toast';
import FileFeedbackDialog from './FileFeedbackDialog';
import { useAutomationFiles } from './useAutomationFiles';

const file = () => new File(['{"format":"beeflow.automation"}'], 'export.json', { type: 'application/json' });

function mount() {
    const refresh = vi.fn(async () => {});
    const open = vi.fn();
    const api = { importAutomation: vi.fn(), exportAutomation: vi.fn() };
    const { result } = renderHook(() => useAutomationFiles(api, refresh, open));
    const show = () => {
        const feedback = result.current.fileFeedback;
        if (!feedback) throw new Error('Expected file feedback');
        const onClose = vi.fn();
        render(<FileFeedbackDialog feedback={feedback} onClose={onClose} />);
        return onClose;
    };
    return { result, refresh, open, api, show };
}

describe('automation import and export', () => {
    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    it('routes external JSON exports to the right review screen before any upload', async () => {
        const { result, api, open, refresh } = mount();
        const preview = { workflows: vi.fn(), openApi: vi.fn() };
        const choose = async (value: unknown) => {
            const selected = new File([JSON.stringify(value)], 'workflow.json');
            await act(() => result.current.importAutomationFile(selected, preview));
            return selected;
        };
        const original = await choose({ nodes: [], connections: {} });
        expect(preview.workflows).toHaveBeenCalledWith(original);
        const cloud = await choose([{ properties: { definition: { triggers: {}, actions: {} } } }]);
        expect(preview.workflows).toHaveBeenLastCalledWith(cloud);
        await choose({ openapi: '3.0.3', paths: { '/orders': { get: { description: 'private value' } } } });
        expect(preview.openApi).toHaveBeenCalledWith(expect.objectContaining({ operations: [expect.objectContaining({ path: '/orders' })] }));
        expect(JSON.stringify(preview.openApi.mock.calls)).not.toContain('private value');
        expect(api.importAutomation).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
        expect(refresh).not.toHaveBeenCalled();
    });

    it('never reports success for an unconfirmed draft and only submits once while pending', async () => {
        const error = vi.spyOn(toast, 'error').mockImplementation(() => 0);
        const success = vi.spyOn(toast, 'success').mockImplementation(() => 0);
        vi.spyOn(toast, 'info').mockImplementation(() => 0);
        const { result, refresh, open, api } = mount();
        api.importAutomation.mockResolvedValue({ automation: {} });
        await act(async () => {
            await Promise.all([result.current.importAutomationFile(file()), result.current.importAutomationFile(file())]);
        });
        expect(api.importAutomation).toHaveBeenCalledTimes(1);
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();
        expect(success).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith(expect.stringContaining('Check your library'));
    });

    it('opens a valid draft and shows all distinct warnings, including how to resolve them', async () => {
        const user = userEvent.setup();
        const { result, open, api, show } = mount();
        api.importAutomation.mockResolvedValue({
            automation: { id: 'new' },
            warnings: [{ message: 'No table.', hint: 'Choose a table.' }, 'Review schedule.', 'Review schedule.', null],
        });
        await act(() => result.current.importAutomationFile(file()));
        expect(open).toHaveBeenCalledWith('new');
        const onClose = show();
        const dialog = within(screen.getByRole('dialog', { name: /Imported as a draft/ }));
        expect(dialog.getByText('No table. Choose a table.')).toBeVisible();
        expect(dialog.getAllByRole('listitem')).toHaveLength(2);
        await user.click(dialog.getByRole('button', { name: 'Close' }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('keeps validation messages visible after a refused file, with no new automation', async () => {
        const { result, open, api, show } = mount();
        api.importAutomation.mockRejectedValue({ details: [{ message: 'Unknown format.' }, { hint: 'Export again.' }] });
        await act(() => result.current.importAutomationFile(file()));
        expect(open).not.toHaveBeenCalled();
        show();
        expect(screen.getByRole('dialog', { name: /Could not import/ })).toHaveTextContent('Export again.');
    });

    it('does not download an ordinary row in place of a portable envelope', async () => {
        const error = vi.spyOn(toast, 'error').mockImplementation(() => 0);
        const { result, api } = mount();
        api.exportAutomation.mockResolvedValue({ envelope: { title: 'Private', builderSession: {} } });
        await act(() => result.current.exportAutomationJson({ id: 'a' }));
        expect(error).toHaveBeenCalledWith('Could not export this automation.');
    });

    it('offers a selected, read-only ID when the browser denies clipboard access', async () => {
        userEvent.setup();
        vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Permission denied'));
        const { result, show } = mount();
        await act(() => result.current.copyAutomationId({ id: 'local-123' }));
        show();
        const input = screen.getByRole('textbox', { name: 'Copy automation ID' });
        expect(input).toHaveFocus();
        expect(input).toHaveAttribute('readonly');
        expect(input).toHaveValue('local-123');
        expect(input).toHaveProperty('selectionEnd', 9);
        expect(input).toHaveProperty('selectionStart', 0);
    });
});
