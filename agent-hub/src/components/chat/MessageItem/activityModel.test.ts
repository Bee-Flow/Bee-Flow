// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
    currentStep, groupSteps, hostOf, problemLabels, problemsOf, settleSteps, stepKindOf, summaryClauses, webSourcesOf,
    type ActivityStep,
} from './activityModel';

const step = (name: string, over: Partial<ActivityStep> = {}): ActivityStep => ({
    name, status: 'done', title: name, detail: '', error: null, file: null, app: null, effect: null, sources: [], ...over,
});
const read = (file: string, over: Partial<ActivityStep> = {}) => step('office_inspect', { file, title: `Read the cells of ${file}`, ...over });
const edit = (file: string, over: Partial<ActivityStep> = {}) => step('office_edit', { file, title: `Changed cells in ${file}`, ...over });
const search = (over: Partial<ActivityStep> = {}) => step('agent_search', { title: 'Searched the internet', effect: 'reads', ...over });
const settled = (steps: ActivityStep[], streaming = false) => settleSteps(steps, streaming).statuses;

describe('stepKindOf', () => {
    it('knows a built-in step by its tool', () => {
        expect(stepKindOf(step('agent_search'))).toBe('search');
        expect(stepKindOf(step('office_edit'))).toBe('change-file');
        expect(stepKindOf(step('create_word_document'))).toBe('make-file');
    });
    it("reads an app tool's kind from the effect the server sent, never from its name", () => {
        expect(stepKindOf(step('nextcloud_list_files', { app: 'Nextcloud Files', effect: 'reads' }))).toBe('read-app');
        expect(stepKindOf(step('nextcloud_upload_file', { app: 'Nextcloud Files', effect: 'writes' }))).toBe('write-app');
        expect(stepKindOf(step('gmail_compose', { app: 'Gmail', effect: 'sends' }))).toBe('write-app');
        expect(stepKindOf(step('nextcloud_list_files', { app: 'Nextcloud Files' }))).toBe('other');
    });
    it('calls an unknown tool another step, whatever its name suggests', () => {
        expect(stepKindOf(step('mcp_server_read_everything'))).toBe('other');
        expect(stepKindOf(step('mcp_server_read_everything', { effect: 'reads' }))).toBe('other');
    });
});

describe('settleSteps', () => {
    it('a failed look-up in a finished turn is a detour, not a failure', () => {
        expect(settled([search({ status: 'failed' }), step('read_url')])).toEqual(['detour', 'done']);
        expect(settled([read('Budget.xlsx', { status: 'failed' })])).toEqual(['detour']);
    });
    it('a failed change stays failed; so does a failed step whose effect is unknown', () => {
        expect(settled([edit('Budget.xlsx', { status: 'failed' })])).toEqual(['failed']);
        expect(settled([step('mcp_do', { status: 'failed' })])).toEqual(['failed']);
        expect(settled([step('gmail_compose', { app: 'Gmail', effect: 'sends', status: 'failed' })])).toEqual(['failed']);
    });
    it('a later Office edit on the same file does not erase the first failure', () => {
        const { statuses, recovered } = settleSteps([edit('Budget.xlsx', { status: 'failed' }), edit('budget.xlsx')], false);
        expect(statuses).toEqual(['failed', 'done']);
        expect([...recovered]).toEqual([]);
    });
    it('while the turn runs no failure is final', () => {
        expect(settled([edit('Budget.xlsx', { status: 'failed' }), search({ status: 'failed' })], true)).toEqual(['retrying', 'retrying']);
    });
});

describe('problemsOf', () => {
    it('counts changes that were not made and says which', () => {
        const steps = [edit('Budget.xlsx', { status: 'failed' }), search({ status: 'failed' }), step('read_url')];
        const problems = problemsOf(steps, settled(steps), null);
        expect(problems).toMatchObject({ changes: 1, others: 0, lines: ['Could not change Budget.xlsx'] });
        expect(problemLabels(problems, null)).toEqual(['1 change not made']);
    });
    it('names a failed step of unknown effect apart from the changes', () => {
        const steps = [step('mcp_do', { status: 'failed', title: 'Mcp Do' }), edit('a.xlsx', { status: 'failed' }), edit('b.xlsx', { status: 'failed' })];
        expect(problemLabels(problemsOf(steps, settled(steps), null), null)).toEqual(['2 changes not made', '1 step did not work']);
    });
    it('says that no search worked only when one was tried and none did', () => {
        const none = [search({ status: 'failed' })];
        expect(problemsOf(none, settled(none), null).noSearch).toBe(true);
        const one = [search({ status: 'failed' }), search()];
        expect(problemsOf(one, settled(one), null).noSearch).toBe(false);
        const no = [read('a.pdf')];
        expect(problemsOf(no, settled(no), null).noSearch).toBe(false);
    });
    it('has nothing to say about a turn of detours', () => {
        const steps = [search({ status: 'failed' }), search()];
        expect(problemLabels(problemsOf(steps, settled(steps), null), null)).toEqual([]);
    });
});

describe('summaryClauses', () => {
    it('says what was searched, read and changed instead of counting steps', () => {
        const steps = [search(), search(), read('Budget.xlsx'), read('Budget.xlsx'), read('Plan.docx'), edit('Budget.xlsx'), edit('Budget.xlsx')];
        expect(summaryClauses(steps, settled(steps), null, 6)).toEqual(['Searched the web', '6 sources', 'read 2 files', 'changed Budget.xlsx']);
    });
    it('names the one file, the one website and the app', () => {
        const steps = [
            step('read_url', { sources: [{ title: '', url: 'https://www.example.org/a' }] }),
            read('Plan.docx'),
            step('nextcloud_calendar_list_events', { app: 'Nextcloud Calendar', effect: 'reads' }),
            step('create_word_document', { file: 'Offer.docx' }),
        ];
        expect(summaryClauses(steps, settled(steps), null)).toEqual(['Read example.org', 'read Plan.docx', 'looked in Nextcloud Calendar', 'made Offer.docx']);
    });
    it('leaves a detour and a failure out, and counts what it has no words for', () => {
        const steps = [search({ status: 'failed' }), read('a.pdf'), step('mcp_do'), step('memory_search'), edit('a.xlsx', { status: 'failed' })];
        expect(summaryClauses(steps, settled(steps), null)).toEqual(['Read a.pdf', 'and 2 other steps']);
    });
    it('falls back to the count when no step has words', () => {
        const steps = [step('mcp_do'), step('mcp_do')];
        expect(summaryClauses(steps, settled(steps), null)).toEqual(['2 steps']);
        expect(summaryClauses([], [], null)).toEqual([]);
    });
    it('keeps a file name that starts the sentence as it is', () => {
        const nl = ((_key: string, _fallback: string, vars: Record<string, string>) => `${vars.name} gelezen`) as never;
        const steps = [read('budget.xlsx')];
        expect(summaryClauses(steps, settled(steps), nl)).toEqual(['budget.xlsx gelezen']);
    });
    it('counts images', () => {
        const steps = [step('generate_image'), step('generate_image'), step('generate_image')];
        expect(summaryClauses(steps, settled(steps), null)).toEqual(['Made 3 images']);
    });
});

describe('groupSteps', () => {
    it('folds the steps on one file per kind, wherever they stand, at the place of the first', () => {
        const steps = [read('Budget.xlsx'), edit('Budget.xlsx'), read('Budget.xlsx'), search(), read('Budget.xlsx'), edit('Budget.xlsx')];
        expect(groupSteps(steps, settled(steps), null)).toEqual([
            { kind: 'many', id: 'read-file|budget.xlsx', title: 'Read Budget.xlsx · 3 times', indices: [0, 2, 4] },
            { kind: 'many', id: 'change-file|budget.xlsx', title: 'Changed Budget.xlsx · 2 times', indices: [1, 5] },
            { kind: 'one', index: 3 },
        ]);
    });
    it('folds repeats of one tool under its own sentence, and images under theirs', () => {
        const steps = [search(), search(), step('crop_image'), step('crop_image'), step('crop_image')];
        expect(groupSteps(steps, settled(steps), null).map(g => (g.kind === 'many' ? g.title : g.index))).toEqual(['Searched the internet · 2 times', 'Cropped 3 images']);
    });
    it('keeps a failed, running or single step on its own row', () => {
        const steps = [edit('a.xlsx'), edit('a.xlsx', { status: 'failed' }), edit('a.xlsx', { status: 'running' }), read('b.pdf')];
        const statuses = ['done', 'failed', 'running', 'done'] as const;
        expect(groupSteps(steps, [...statuses], null).every(g => g.kind === 'one')).toBe(true);
    });
});

describe('webSourcesOf', () => {
    const a = { title: 'A', url: 'https://a.example/x' };
    const b = { title: 'B', url: 'https://b.example/y/' };
    it('lists each address once and fills a title a later step knows', () => {
        const steps = [step('read_url', { sources: [{ title: '', url: a.url }] }), search({ sources: [a, b] })];
        expect(webSourcesOf(steps, settled(steps), '')).toEqual({ cited: [], others: [a, b] });
    });
    it('calls a source cited only when the answer links to it', () => {
        const steps = [search({ sources: [a, b] })];
        expect(webSourcesOf(steps, settled(steps), 'See [B](https://b.example/y).')).toEqual({ cited: [b], others: [a] });
    });
    it('takes nothing from a step that failed', () => {
        const steps = [search({ status: 'failed', sources: [a] })];
        expect(webSourcesOf(steps, settled(steps), '')).toEqual({ cited: [], others: [] });
    });
});

describe('currentStep', () => {
    it('is the newest step still going on, also one the model is still writing', () => {
        const steps = [search(), edit('a.xlsx', { status: 'running' }), step('create_word_document', { status: 'preparing' })];
        expect(currentStep(steps)?.index).toBe(2);
        expect(currentStep([search()])).toBeNull();
    });
});

describe('hostOf', () => {
    it('is the site without www', () => {
        expect(hostOf('https://www.example.org/a?b')).toBe('example.org');
        expect(hostOf('not an address')).toBe('not an address');
    });
});
