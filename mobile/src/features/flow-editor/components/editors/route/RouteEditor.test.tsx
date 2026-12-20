/**
 * The Condition, loop, parallel and AI step editors on screen. Choosing several outputs
 * turns a condition into a router, a rule built from a named field saves as
 * its expression, collapsing a wired router asks first; a loop picks its list
 * by name. A parallel group edits branches and controls when to continue.
 * An AI step takes its prompt and structured output.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { api } from '@/core/api/client';
import type { FlowNode } from '@/features/flow-editor/bindings';
import { shownText } from '@/features/flow-editor/components/fields/testing';
import type { FlowStep } from '@/features/flow-editor/model';

import { renderEditor } from '../testing';

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));

const get = api.get as jest.Mock;

const groups = [
    {
        id: 'trg',
        label: 'Trigger',
        kind: 'trigger',
        basePath: 'trigger.output',
        sample: { subject: 'Hello', rows: [{ a: 1 }, { a: 2 }] },
        fields: [
            { key: 'subject', path: 'trigger.output.subject', sample: 'Hello' },
            { key: 'rows', path: 'trigger.output.rows', sample: [{ a: 1 }, { a: 2 }] },
        ],
    },
];
const sampleRoot = { trigger: { output: { subject: 'Hello', rows: [{ a: 1 }, { a: 2 }] } } };

beforeEach(() => {
    jest.clearAllMocks();
    get.mockResolvedValue([]);
});

describe('RouteEditor', () => {
    it('asks for a hand-picked field with Insert data, and shows a formula’s example in its pills’ words', async () => {
        await renderEditor({ id: 'c1', type: 'condition', label: 'Check', expr: 'true' } as FlowNode, { groups, sampleRoot });
        await fireEvent.press(await screen.findByTestId('condition-row-1-field'));
        await fireEvent.press(screen.getByText('Use an expression instead'));
        expect(screen.getByPlaceholderText('Tap Insert data to pick a field')).toBeTruthy();
        await renderEditor({ id: 'c2', type: 'condition', label: 'Check', expr: 'len(trigger.output.rows) > 2' } as FlowNode);
        expect(await screen.findByPlaceholderText('‹Previous step ▸ Amount› > 1000')).toBeTruthy();
    });

    it('saves a field typed as an expression as the path it names, not as the words, and shows it as a pill', async () => {
        const h = await renderEditor({ id: 'c1', type: 'condition', label: 'Check', expr: 'true' } as FlowNode, { groups, sampleRoot });
        await fireEvent.press(await screen.findByTestId('condition-row-1-field'));
        await fireEvent.press(screen.getByText('Use an expression instead'));
        await fireEvent.changeText(screen.getByTestId('condition-row-1-expr-input'), 'trigger.output.subject');
        await fireEvent.changeText(screen.getByLabelText('Value'), 'urgent');
        // Was `"trigger.output.subject" == "urgent"`: two constants, never true.
        // Text "is" ignores upper/lower case (R7): equals().
        expect(h.patch()).toMatchObject({ expr: 'equals(trigger.output.subject, "urgent")' });
        // Typed by hand it stays text under the caret, and is a pill once the field is left.
        await fireEvent(screen.getByTestId('condition-row-1-expr-input'), 'blur');
        expect(shownText(screen.getByTestId('condition-row-1-expr-input'))).toBe(' Trigger ▸ Subject ');
        await fireEvent.changeText(screen.getByTestId('condition-row-1-expr-input'), 'len(trigger.output.subject)');
        expect(h.patch()).toMatchObject({ expr: 'equals(len(trigger.output.subject), "urgent")' });
    });

    it('builds a rule from a named field and saves it as the expression', async () => {
        const h = await renderEditor({ id: 'c1', type: 'condition', label: 'Check', expr: 'true' } as FlowNode, { groups, sampleRoot });
        await fireEvent.press(await screen.findByTestId('condition-row-1-field'));
        await fireEvent.press(screen.getByText('Subject'));
        await fireEvent.changeText(screen.getByLabelText('Value'), 'urgent');
        expect(h.patch()).toMatchObject({ expr: 'equals(trigger.output.subject, "urgent")' });
    });

    it('suggests outputs from plain words, counts them on the sample rows, and applies them on accept', async () => {
        const files = [{ name: 'a.pdf' }, { name: 'b.docx' }, { name: 'c.png' }];
        const fileGroups = [{
            id: 'trg', label: 'Trigger', kind: 'trigger', basePath: 'trigger.output', sample: { files },
            fields: [{ key: 'files', path: 'trigger.output.files', sample: files }],
        }];
        const step = { id: 'c1', type: 'filter', label: 'Split', arrayRef: 'trigger.output.files', expr: '' } as unknown as FlowNode;
        const h = await renderEditor(step, { groups: fileGroups, sampleRoot: { trigger: { output: { files } } } });
        await fireEvent.changeText(await screen.findByTestId('route-assist-input'), 'split these files by pdf and word');
        expect(screen.getByText('Split by file type — 2 outputs, using File type:')).toBeTruthy();
        // Read back as the canvas says it (S3), counted in the list's own word (P3).
        expect(screen.getAllByText(/File type is (PDF|Word) · 1 of 3 sample files$/).length).toBe(2);
        expect(screen.getByText('1 of 3 sample files match none of these and go to “Otherwise”.')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('route-assist-apply'));
        const patch = h.patch() as { type?: string; cases?: { name: string; expr: string }[] };
        expect(patch.type).toBe('switch');
        expect(patch.cases?.map((c) => c.name)).toEqual(['pdf', 'word']);
        expect(patch.cases?.[1]?.expr).toBe('equals(fileType(item), "word")');
    });

    it('says nothing about the rest when every sample row has an output (S5)', async () => {
        const files = [{ name: 'a.pdf' }, { name: 'b.docx' }];
        const fileGroups = [{
            id: 'trg', label: 'Trigger', kind: 'trigger', basePath: 'trigger.output', sample: { files },
            fields: [{ key: 'files', path: 'trigger.output.files', sample: files }],
        }];
        const step = { id: 'c1', type: 'filter', label: 'Split', arrayRef: 'trigger.output.files', expr: '' } as unknown as FlowNode;
        await renderEditor(step, { groups: fileGroups, sampleRoot: { trigger: { output: { files } } } });
        await fireEvent.changeText(await screen.findByTestId('route-assist-input'), 'split these files by pdf and word');
        expect(screen.getAllByText(/File type is (PDF|Word) · 1 of 2 sample files$/).length).toBe(2);
        expect(screen.queryByText(/match none of these/)).toBeNull();
    });

    it('says what it understands when a sentence is not something it can read', async () => {
        await renderEditor({ id: 'c1', type: 'condition', label: 'Check', expr: 'true' } as FlowNode, { groups, sampleRoot });
        await fireEvent.changeText(await screen.findByTestId('route-assist-input'), 'whatever feels right');
        expect(screen.getByText(/Nothing recognised there yet/)).toBeTruthy();
        expect(screen.queryByTestId('route-assist-apply')).toBeNull();
    });

    it('turns a condition into a two-output router that fans out', async () => {
        const h = await renderEditor({ id: 'c1', type: 'condition', label: 'Check', expr: 'trigger.output.subject == "x"' } as FlowNode, { groups, sampleRoot });
        await fireEvent.press(await screen.findByText('Several outputs'));
        expect(h.patch()).toMatchObject({ type: 'switch', matchMode: 'all' });
        expect(screen.getByTestId('route-output-2')).toBeTruthy();
    });

    it('asks before collapsing a router whose outputs are wired', async () => {
        const step = {
            id: 's1',
            type: 'switch',
            label: 'Route',
            cases: [
                { name: 'a', expr: 'trigger.output.subject == "a"' },
                { name: 'b', expr: 'trigger.output.subject == "b"' },
            ],
        } as unknown as FlowNode;
        const definition = { trigger: { id: 'trg', type: 'trigger' }, steps: [step], edges: [{ from: 's1', to: 'x', label: 'case:b', caseName: 'b' }] };
        const h = await renderEditor(step, { groups, sampleRoot, definition: definition as never });
        await fireEvent.press(await screen.findByText('One output'));
        expect(await screen.findByText(/removes b\. That output is wired on the canvas/)).toBeTruthy();
        await fireEvent.press(screen.getByText('Remove them anyway'));
        await waitFor(() => expect(h.patch()).toMatchObject({ type: 'condition', expr: 'trigger.output.subject == "a"' }));
    });

    it('renames an output only when the name is committed, and refuses a sibling’s name', async () => {
        const step = {
            id: 's1',
            type: 'switch',
            label: 'Route',
            cases: [
                { name: 'a', expr: 'trigger.output.subject == "a"' },
                { name: 'b', expr: 'trigger.output.subject == "b"' },
            ],
        } as unknown as FlowNode;
        const h = await renderEditor(step, { groups, sampleRoot });
        const box = await screen.findByTestId('route-output-1-name');
        await fireEvent.changeText(box, 'b');
        await fireEvent(box, 'blur');
        expect(await screen.findByText('A case named “b” already exists.')).toBeTruthy();
        await fireEvent.changeText(box, 'urgent');
        expect(h.patch().cases).toBeUndefined();
        await fireEvent(box, 'blur');
        expect((h.patch().cases as { name: string }[]).map((c) => c.name)).toEqual(['urgent', 'b']);
    });
});

describe('LoopEditor', () => {
    it('picks the list to repeat over by name, and names the item after it', async () => {
        const h = await renderEditor({ id: 'l1', type: 'loop', label: 'Each', overRef: '', body: [] } as unknown as FlowNode, { groups, sampleRoot });
        // Named as the loop's card and the canvas name it, not as `trigger.output.rows`.
        await fireEvent.press(await screen.findByText('Trigger ▸ Rows'));
        expect(h.patch()).toMatchObject({ overRef: 'trigger.output.rows', itemVar: 'row' });
        expect(screen.getAllByText('Trigger ▸ Rows').length).toBe(2);
        expect(screen.getByText('No steps inside the loop yet — add them under the loop in the outline.')).toBeTruthy();
    });

    it('says how each item is reached in its pill’s words, and asks for a typed list with Insert data', async () => {
        await renderEditor({ id: 'l1', type: 'loop', label: 'Each', overRef: '', itemVar: 'row', body: [] } as unknown as FlowNode, { groups, sampleRoot });
        expect(await screen.findByText('The steps inside read each item as “Each row”; pick it with Insert data.')).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Advanced' }));
        expect(screen.getByPlaceholderText('Tap Insert data to pick a list')).toBeTruthy();
    });
});

describe('LoopEditor item name', () => {
    it('lets the name be cleared and retyped, instead of snapping back to "item"', async () => {
        const h = await renderEditor({ id: 'l1', type: 'loop', label: 'Each', overRef: '', itemVar: 'item', body: [] } as unknown as FlowNode, { groups, sampleRoot });
        const box = await screen.findByLabelText('Name each item');
        await fireEvent.changeText(box, '');
        expect(screen.getByLabelText('Name each item').props.value).toBe('');
        await fireEvent.changeText(screen.getByLabelText('Name each item'), 'order');
        expect(h.patch()).toMatchObject({ itemVar: 'order' });
    });
});

describe('ParallelEditor', () => {
    const east = { id: 'east', type: 'http_request', method: 'GET', label: 'East' };
    const west = { id: 'west', type: 'http_request', method: 'GET', label: 'West' };
    const group = (branches: FlowStep[][] = [[east], [west]]) => ({
        id: 'both', type: 'parallel', label: 'Compare', icon: 'GitFork', branches,
    });
    const press = async (id: string) => fireEvent.press(await screen.findByTestId(id));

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

describe('AiStepEditor', () => {
    it('takes a prompt and a structured output', async () => {
        const h = await renderEditor({ id: 'ai1', type: 'ai_step', label: 'Think', prompt: '' } as FlowNode);
        await fireEvent.changeText(await screen.findByTestId('ai-prompt-input'), 'Summarise {{trigger.output.subject}}');
        await fireEvent.press(screen.getByRole('button', { name: 'Structured output' }));
        await fireEvent.press(screen.getByTestId('output-field-add'));
        expect(h.patch()).toMatchObject({ prompt: 'Summarise {{trigger.output.subject}}', outputSchema: { type: 'object', properties: { field: { type: 'string' } } } });
    });
});
