import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DraftQueue from '../draftQueue';
import { EditorQueue } from '../EditorQueue';
import { VariablePickerProvider } from '../mapping/VariablePickerContext';
import type { UpstreamNode } from '../mapping/upstream/upstream.types';
import SettingsForm from './SettingsForm';
import { buildPatch, extractFormState } from './settings/formState';

const read = (id: string, label: string) => ({ id, label, type: 'http_request', method: 'GET', url: `https://example.test/${id}` });
const readers = [[read('left', 'Left')], [read('right', 'Right')]];
const group = { id: 'group', type: 'parallel', joinMode: 'all', failOnAnyBranchError: true };
const branch = (n: number) => within(screen.getByRole('region', { name: `Branch ${n}` }));

function editor(branches: UpstreamNode[][] = readers) {
    const queue = new DraftQueue();
    const onPatch = vi.fn();
    render(
        <EditorQueue.Provider value={queue}>
            <VariablePickerProvider groups={[]} previewSample={null} stepLabelById={new Map()}>
                <SettingsForm step={{ ...group, branches }} onPatch={onPatch} stepIssues={{ errors: [], warnings: [] }} modelTiers={{}} />
            </VariablePickerProvider>
        </EditorQueue.Provider>,
    );
    return {
        user: userEvent.setup(),
        flush: async () => {
            await act(() => queue.flushEditor());
            expect(queue.hasChanges).toBe(false);
            expect(onPatch).toHaveBeenCalled();
            return onPatch.mock.calls.at(-1)?.[0];
        },
    };
}

describe('parallel group settings', () => {
    afterEach(cleanup);

    it('adds actions independently and enables an early join only for two eligible reads', async () => {
        const { user, flush } = editor([[], []]);
        const early = screen.getByRole('option', { name: 'First accepted HTTP response' }) as HTMLOptionElement;
        expect(early.disabled).toBe(true);
        for (const n of [1, 2]) {
            await user.click(branch(n).getByText('Add step'));
            await user.click(branch(n).getByText('Call a web service'));
            expect(branch(n).getByText('URL')).toBeTruthy();
        }
        expect(early.disabled).toBe(false);
        await user.selectOptions(screen.getByLabelText('Continue after'), early);
        expect(screen.getByText('steps.group.output.winner.output')).toBeTruthy();
        const patch = await flush();
        expect(patch.joinMode).toBe('firstSuccess');
        expect(patch.branches).toMatchObject([[{ type: 'http_request', method: 'GET' }], [{ type: 'http_request', method: 'GET' }]]);
        expect(patch.branches[0][0].id).not.toBe(patch.branches[1][0].id);
    });

    it('includes both expanded edits when the user starts a test inside the autosave delay', async () => {
        const { user, flush } = editor();
        await user.click(branch(1).getByText('1. Left'));
        await user.click(branch(2).getByText('1. Right'));
        await user.type(branch(1).getByDisplayValue('Left'), ' reader');
        await user.type(branch(2).getByDisplayValue('Right'), ' reader');
        const patch = await flush();
        expect(patch.branches).toMatchObject([[{ id: 'left', label: 'Left reader' }], [{ id: 'right', label: 'Right reader' }]]);
    });

    it('keeps edits on the right branch after moving or removing a neighbour', async () => {
        const { user, flush } = editor();
        await user.click(screen.getByText('Add branch'));
        await user.click(branch(1).getByText('1. Left'));
        await user.click(screen.getByLabelText('Move branch 1 down'));
        await user.type(branch(2).getByDisplayValue('Left'), ' moved');
        await user.click(screen.getByLabelText('Remove branch 1'));
        await user.click(screen.getByLabelText('Fail the group if any branch fails'));
        expect(screen.getByText(/run continues with a status/)).toBeTruthy();
        const patch = await flush();
        expect(patch.failOnAnyBranchError).toBe(false);
        expect(patch.branches).toMatchObject([[{ id: 'left', label: 'Left moved' }], []]);
    });

    it('preserves imported defaults and untouched settings when only the name changes', () => {
        const existing = { id: 'old', type: 'parallel', icon: 'Split', branches: readers };
        const draft = extractFormState(existing);
        expect(draft.failOnAnyBranchError).toBe(false);
        expect(buildPatch(existing, { ...draft, label: 'Renamed' })).toEqual({ label: 'Renamed', labelManual: true });
    });
});
