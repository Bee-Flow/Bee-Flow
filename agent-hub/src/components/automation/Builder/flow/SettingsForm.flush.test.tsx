import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DraftQueue from '../draftQueue';
import { EditorQueue } from '../EditorQueue';
import { VariablePickerProvider } from '../mapping/VariablePickerContext';
import { renderInQueryClient as render } from '../ndv/ndvTestProps';
import SettingsForm from './SettingsForm';

function editor(onPatch = vi.fn(async (_patch: unknown) => {})) {
    const queue = new DraftQueue();
    const step = { id: 'trigger', type: 'trigger', kind: 'manual', label: 'First start', output: {} };
    const user = userEvent.setup();
    const { unmount } = render(
        <EditorQueue.Provider value={queue}>
            <VariablePickerProvider groups={[]} previewSample={null} stepLabelById={new Map()}>
                <SettingsForm step={step} modelTiers={{}} stepIssues={{ errors: [], warnings: [] }}
                    saving={false} saveError={null} onPatch={onPatch} groups={[]} />
            </VariablePickerProvider>
        </EditorQueue.Provider>,
    );
    const name = screen.getByLabelText('Step name');
    const type = async (value: string) => { await user.clear(name); await user.paste(value); };
    return { queue, onPatch, type, unmount };
}

afterEach(cleanup);

describe('The builder sees the editor before the debounce', () => {
    it('a run waits for the latest field even when it is typed while the last write is outstanding', async () => {
        let finish!: () => void;
        const pending = new Promise<void>(resolve => { finish = resolve; });
        const write = vi.fn(async (_patch: unknown) => {}).mockImplementationOnce(() => pending);
        const { queue, type } = editor(write);
        await type('First edit');
        const run = queue.flushEditor();
        expect(write).toHaveBeenCalledWith(expect.objectContaining({ label: 'First edit' }));
        await type('Last edit');
        await act(async () => { finish(); await run; });
        expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ label: 'Last edit' }));
        expect(queue.hasChanges).toBe(false);
    });

    it('a quick back saves the edit exactly once before leaving', async () => {
        const { queue, onPatch, type, unmount } = editor();
        await type('Still here');
        expect(queue.hasChanges).toBe(true);
        await act(async () => {
            expect(await queue.canLeave(() => queue.flushEditor())).toBe(true);
        });
        unmount();
        expect(onPatch).toHaveBeenCalledOnce();
    });

    it('a refusal blocks testing, and discarding the draft does not send it again on unmount', async () => {
        const { queue, onPatch, type, unmount } = editor(vi.fn(async () => { throw new Error('Unavailable'); }));
        await type('Local');
        await expect(queue.flushEditor()).rejects.toThrow('Unavailable');
        expect(queue.hasChanges).toBe(true);
        expect(queue.discard()).toBe(true);
        unmount();
        expect(onPatch).toHaveBeenCalledOnce();
    });
});
