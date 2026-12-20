import { fireEvent, screen } from '@testing-library/react-native';

import type { FlowStep } from '@/features/flow-editor/model';

import { renderEditor } from '../testing';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const east = { id: 'east', type: 'http_request', method: 'GET', label: 'East' };
const west = { id: 'west', type: 'http_request', method: 'GET', label: 'West' };
const group = (branches: FlowStep[][] = [[east], [west]]) => ({
    id: 'both', type: 'parallel', label: 'Compare', icon: 'GitFork', branches,
});
const press = async (id: string) => fireEvent.press(await screen.findByTestId(id));

beforeEach(() => { mockPush.mockClear(); });

describe('ParallelEditor', () => {
    it('keeps the defaults of a legacy group until edited and restores the failure setting after an early join', async () => {
        const editor = await renderEditor(group(), { mode: 'simple' });
        expect(editor.patch()).toEqual({});
        expect(screen.getByTestId('parallel-strict').props.accessibilityState.checked).toBe(false);
        expect(screen.getByText('steps.both.output.branches[0].output')).toBeTruthy();
        await press('parallel-strict');
        expect(editor.patch()).toEqual({ failOnAnyBranchError: true });
        await press('parallel-first');
        expect(editor.patch()).toEqual({ failOnAnyBranchError: true, joinMode: 'firstSuccess' });
        expect(screen.queryByTestId('parallel-strict')).toBeNull();
        expect(screen.getByText('steps.both.output.winner.output')).toBeTruthy();
        expect(screen.getByTestId('parallel-add-step-1')).toBeDisabled();
        await press('parallel-all');
        expect(screen.getByTestId('parallel-strict').props.accessibilityState.checked).toBe(true);
        expect(editor.patch()).toEqual({ failOnAnyBranchError: true });
    });

    it.each([
        { method: 'POST' }, { method: 'HEAD' }, { httpPagination: { maxPages: 2 } }, { disabled: true },
        { forEach: { overRef: 'trigger.output.items' } }, { cacheInto: { tableId: 'results' } },
    ])('disallows an early join with %p and lets the author repair an existing one', async (extra) => {
        const editor = await renderEditor({ ...group([[{ ...east, ...extra }], [west]]), joinMode: 'firstSuccess' });
        expect(screen.getByTestId('parallel-first').props.accessibilityState).toMatchObject({ disabled: true, selected: true });
        expect(screen.getByText(/To use the first response/)).toBeTruthy();
        await press('parallel-all');
        expect(editor.patch()).toEqual({ joinMode: 'all' });
        expect(screen.getByTestId('parallel-first').props.accessibilityState.selected).toBe(false);
    });

    it('moves whole branches, confirms removal of a populated branch and keeps at least two', async () => {
        const editor = await renderEditor(group());
        expect(screen.queryByLabelText('Remove branch 1')).toBeNull();
        await fireEvent.press(screen.getByLabelText('Move Branch 1 down'));
        expect(editor.patch().branches).toEqual([[west], [east]]);
        await press('parallel-add');
        expect(editor.patch().branches).toEqual([[west], [east], []]);
        expect(screen.getByTestId('parallel-first')).toBeDisabled();
        await fireEvent.press(screen.getByLabelText('Remove branch 1'));
        await fireEvent.press(await screen.findByRole('button', { name: 'Cancel' }));
        expect(editor.patch().branches).toEqual([[west], [east], []]);
        await fireEvent.press(screen.getByLabelText('Remove branch 1'));
        await fireEvent.press(await screen.findByRole('button', { name: 'Remove' }));
        expect(editor.patch().branches).toEqual([[east], []]);
        expect(screen.queryByLabelText('Remove branch 1')).toBeNull();
    });

    it('uses the outline picker in a nested flowlet, then opens the inserted step by its full address', async () => {
        const step = { ...group([[east], []]), joinMode: 'firstSuccess' };
        const editor = await renderEditor(step, {
            stepAddress: 'outer/both', flowlet: 'compare',
            definition: {
                trigger: { id: 'input', type: 'trigger', kind: 'layer_input' },
                steps: [{ id: 'outer', type: 'loop', body: [step] }], edges: [{ from: 'input', to: 'outer' }],
            },
        });
        await press('parallel-step-east');
        expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ params: { id: 'flow-1', stepId: 'outer/both/east', flowlet: 'compare' } }));
        await press('parallel-add-step-2');
        await fireEvent.changeText(await screen.findByPlaceholderText('Search steps and apps'), 'http');
        await fireEvent.press(await screen.findByLabelText('Call a web service'));
        const branches = editor.patch().branches as FlowStep[][];
        const added = branches[1]?.[0];
        expect(branches[0]).toEqual([east]);
        expect(added).toMatchObject({ type: 'http_request', method: 'GET' });
        expect(added).not.toHaveProperty('position');
        expect(mockPush).toHaveBeenLastCalledWith({
            pathname: '/automations/[id]/steps/[stepId]',
            params: { id: 'flow-1', stepId: `outer/both/${added?.id}`, flowlet: 'compare' },
        });
        expect(screen.getByTestId('parallel-first').props.accessibilityState).toMatchObject({ disabled: false, selected: true });
    });

    it('reorders and removes a step only in its own branch', async () => {
        const extra = { id: 'x', type: 'set', label: 'Format' };
        const editor = await renderEditor(group([[east], [west, extra]]));
        await press('parallel-actions-x');
        await fireEvent.press(await screen.findByRole('menuitem', { name: 'Move up' }));
        expect(editor.patch().branches).toEqual([[east], [extra, west]]);
        await press('parallel-actions-x');
        await fireEvent.press(await screen.findByRole('menuitem', { name: 'Delete' }));
        await fireEvent.press(await screen.findByRole('button', { name: 'Remove' }));
        expect(editor.patch().branches).toEqual([[east], [west]]);
    });

    it('keeps a reader below the step that provides its data', async () => {
        const consumer = { id: 'x', type: 'notification', body: '{{steps.west.output.data}}' };
        const editor = await renderEditor(group([[east], [west, consumer]]));
        await press('parallel-actions-x');
        expect(await screen.findByRole('menuitem', { name: 'Move up' })).toBeDisabled();
        expect(editor.patch()).toEqual({});
    });

    it('protects branch order, contents and join options while the draft is locked', async () => {
        const editor = await renderEditor(group(), { disabled: true });
        for (const id of ['parallel-first', 'parallel-strict', 'parallel-add', 'parallel-add-step-1', 'parallel-actions-west']) {
            expect(screen.getByTestId(id)).toBeDisabled();
        }
        expect(screen.getByLabelText('Move Branch 1 down')).toBeDisabled();
        expect(editor.patch()).toEqual({});
    });
});
