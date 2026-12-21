// What the check found, in the publish dialog: the verdict sentence, a box per line that needs an
// acknowledgement, a field per dropped name, the tests with their revision, what changes in the flow
// (all of it on the right), how far a running round is, and the policy under Settings. A refused
// publication's own view wins over the preview.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { WaitingApi } from './goLiveApi';
import { queryWrapper, testQueryClient } from '@/test/queryWrapper';
import GoLiveTab from './GoLiveTab';
import { asBuilder } from '../collab/buildRights.testkit';
import { codeApp, inCodeEditor } from '../code/codeEditor.testkit';
import { answersOf } from './goLiveApi';
import type { GoLiveApi, GoLiveView } from './goLiveApi';

const view = (over: Partial<GoLiveView> = {}): GoLiveView => ({
    outcome: 'needs_ack', sentence: 'Two changes need your acknowledgement.',
    policy: { policy: 'warn', source: 'default', defaultPolicy: 'warn', orgMinimum: null, appPolicy: null },
    exempt: false, fingerprint: 'fp',
    lines: [
        { key: 'table_wider:sales:orders.read', code: 'table_wider', need: 'ack', text: 'Sales now reads every order.' },
        { key: 'name_removed:screen:Admin', code: 'name_removed', need: 'reason', text: 'Screen Admin is gone.' },
    ],
    missingAcks: ['table_wider:sales:orders.read'], missingReasons: [{ kind: 'screen', name: 'Admin' }],
    impact: { changes: [{ area: 'screens', id: 'scr_admin', change: 'removed', text: 'Screen Admin removed' }], typeChanges: [] },
    round: { verdict: 'passed', reportId: 'r1', jobId: null, tests: [{ id: 't1', name: 'Approve an order', revision: 3, status: 'passed', part: 'unchanged' }] },
    tests: [],
    ...over,
});

function api(v: GoLiveView): GoLiveApi {
    return { preview: vi.fn(async () => v), run: vi.fn(async () => ({ started: true, jobId: 'j' })), setPolicy: vi.fn(async () => ({ ok: true, policy: null })), askSecondPerson: vi.fn(async () => ({ ok: true })) };
}

it('shows the sentence, asks per line, lists the tests with revision, and what changes in the flow', async () => {
    const onAck = vi.fn();
    const onReason = vi.fn();
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={onAck} onReason={onReason} api={api(view())} />, { wrapper: queryWrapper() });
    expect(await screen.findByTestId('golive-sentence')).toHaveTextContent('Two changes need your acknowledgement.');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Acknowledge' }));
    expect(onAck).toHaveBeenCalledWith('table_wider:sales:orders.read', true);
    await userEvent.type(screen.getByRole('textbox', { name: 'Why is it gone?' }), 'x');
    expect(onReason).toHaveBeenCalledWith('name_removed:screen:Admin', 'x');
    expect(screen.getByText('Approve an order, revision 3 · Passed')).toBeInTheDocument();
    // What changes is in the flow: how many and the first ones, without opening anything.
    expect(screen.getByTestId('golive-changes-sentence')).toHaveTextContent('What changes since the last publication: 1.');
    expect(screen.getByTestId('golive-changes-inline')).toHaveTextContent('Screen Admin removed');
    await userEvent.click(screen.getByRole('button', { name: 'All changes' }));
    expect(await screen.findByTestId('golive-changes')).toHaveTextContent('Screen Admin removed');
});

it('the box of failing tests says what ticking it does, with how many fail', async () => {
    const onAck = vi.fn();
    const red = view({ lines: [{ key: 'tests_red', code: 'tests_red', need: 'ack', text: 'Tests that fail (1): Approve. Open Tests to see why.', msg: { key: 'studio_golive.tests_failed_named', values: { names: ['Approve'], count: 1 } } }], missingAcks: ['tests_red'], missingReasons: [] });
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={onAck} onReason={vi.fn()} api={api(red)} />, { wrapper: queryWrapper() });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Publish anyway, although 1 test fails' }));
    expect(onAck).toHaveBeenCalledWith('tests_red', true);
    expect(screen.queryByRole('checkbox', { name: 'Acknowledge' })).toBeNull();
});

it('before any round it says that publishing runs the tests, and never that they are still running', async () => {
    const pending = view({
        outcome: 'wait', sentence: 'x', sentenceMsg: { key: 'studio_golive.sentence_wait_start' },
        lines: [{ key: 'tests_pending', code: 'tests_not_run', need: 'wait', text: 'x', msg: { key: 'studio_golive.tests_not_run' } }],
        missingAcks: [], missingReasons: [], round: { verdict: 'not_run', reportId: null, jobId: null, tests: [] },
    });
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={api(pending)} />, { wrapper: queryWrapper() });
    expect(await screen.findByTestId('golive-sentence')).toHaveTextContent('Publish to run the tests: the app goes live as soon as they pass.');
    expect(screen.getByTestId('golive-line')).toHaveTextContent('Publishing runs every test first');
    expect(screen.queryByText(/still running|Waiting for the round/)).toBeNull();
    expect(screen.queryByTestId('golive-round-running')).toBeNull();
    expect(screen.getByTestId('golive-group')).toHaveAttribute('data-group', 'group_tests');
});

it('a finished round says how it ended and when, and each test how it did', async () => {
    const tests = [
        { id: 't1', name: 'Ticket', revision: 2, status: 'passed', part: 'unchanged' as const },
        { id: 't2', name: 'Two tickets', revision: 1, status: 'failed', part: 'unchanged' as const },
    ];
    const done = view({ round: { verdict: 'failed', reportId: 'r1', jobId: null, tests, at: '2026-12-11T06:01:00.000Z', passed: 1, total: 2 } });
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={api(done)} />, { wrapper: queryWrapper() });
    expect(await screen.findByTestId('golive-round-result')).toHaveTextContent(/^1 of 2 tests did not pass \(.+\)\.$/);
    expect(screen.getByText('Two tickets, revision 1 · Failed')).toBeInTheDocument();
});

it('What changes in the flow counts every change: the ones it does not show are named as a number', async () => {
    const changes = ['a', 'b', 'c', 'd'].map((id) => ({ area: 'screens', id, change: 'changed', text: `Screen ${id} changed` }));
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={api(view({ impact: { changes, typeChanges: [] } }))} />, { wrapper: queryWrapper() });
    expect(await screen.findByTestId('golive-changes-sentence')).toHaveTextContent('What changes since the last publication: 4.');
    expect(screen.getByTestId('golive-changes-more')).toHaveTextContent('And 1 more: see All changes.');
});

it('explains changed components by name and keeps exact file changes available for review', async () => {
    const user = userEvent.setup();
    const definition = codeApp({ codeComponents: { PartA: { visual: true, label: 'Activity overview' } } });
    const data = view({
        lines: [{ key: 'preview', code: 'build_stale', need: 'fix', text: 'Build code again' }],
        impact: { typeChanges: [], changes: [], sections: {
            codeFiles: [
                { area: 'codeFile', id: 'components/PartA/index.tsx', change: 'changed', text: 'File components/PartA/index.tsx changed' },
                { area: 'codeFile', id: 'app/Root.tsx', change: 'changed', text: 'File app/Root.tsx changed' },
                { area: 'codeFile', id: 'lib/dictionary.json', change: 'changed', text: 'File lib/dictionary.json changed' },
            ],
            codeSchemas: [{ area: 'codeSchema', id: 'PartA', change: 'added', text: 'Schema of PartA added' }],
        } },
    });
    render(inCodeEditor(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={api(data)} />, definition));
    const summary = await screen.findByTestId('golive-changes-inline');
    expect(summary).toHaveTextContent('Updated “Activity overview”');
    expect(summary).toHaveTextContent('Updated “Shared layout”');
    expect(summary).toHaveTextContent('Updated “Shared content”');
    expect(summary).not.toHaveTextContent(/code|PartA|schema|\.tsx|\.json/i);
    expect(screen.getByTestId('golive-group')).toHaveTextContent('Update the components');
    await user.click(screen.getByRole('button', { name: 'All changes' }));
    const files = await screen.findByTestId('golive-section-codeFiles');
    expect(files).toHaveTextContent('Component behaviour');
    const details = files.querySelector('details')!;
    expect(details.open).toBe(false);
    await user.click(details.querySelector('summary')!);
    expect(details.open).toBe(true);
    expect(details).toHaveTextContent('components/PartA/index.tsx');
});

it('a first publication says that everything goes live', async () => {
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={api(view({ firstPublication: true }))} />, { wrapper: queryWrapper() });
    expect(await screen.findByTestId('golive-changes-sentence')).toHaveTextContent('Nothing of this app was live before: everything in it goes live.');
});

it('What changes shows the code\'s files and schemas as sections of the one list, under their own heading', async () => {
    const sections = {
        codeFiles: [{ area: 'codeFiles', id: 'components/OrderTable/index.tsx', change: 'changed', text: 'File components/OrderTable/index.tsx changed' }],
        codeSchemas: [{ area: 'codeSchemas', id: 'OrderTable', change: 'changed', text: 'Schema of OrderTable changed' }],
        empty: [],
    };
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={api(view({ impact: { changes: [], typeChanges: [], sections } }))} />, { wrapper: queryWrapper() });
    await userEvent.click(await screen.findByRole('button', { name: 'All changes' }));
    expect(await screen.findByTestId('golive-section-codeFiles')).toHaveTextContent('Code files');
    expect(screen.getByTestId('golive-section-codeFiles')).toHaveTextContent('File components/OrderTable/index.tsx changed');
    expect(screen.getByTestId('golive-section-codeSchemas')).toHaveTextContent('Schema of OrderTable changed');
    expect(screen.queryByTestId('golive-section-empty')).toBeNull();
    expect(screen.queryByText('Nothing changed since the last publication.')).toBeNull();
});

it('a refused publication shows its own view, and the answers go out as keys and reasons', async () => {
    render(<GoLiveTab appId="a1" refused={view({ sentence: 'A second person must acknowledge this.', outcome: 'needs_second_person' })} acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={api(view())} />, { wrapper: queryWrapper() });
    expect(screen.getByTestId('golive-sentence')).toHaveTextContent('A second person must acknowledge this.');
    expect(answersOf(new Set(['k']), { 'name_removed:screen:Admin': ' moved ', 'name_removed:table:x': '' })).toEqual({
        goLiveAcks: ['k'], removedNameReasons: [{ kind: 'screen', name: 'Admin', reason: 'moved' }],
    });
});

it('says every line from its key with values, groups the lines per kind, and one box acknowledges a whole group', async () => {
    const onAck = vi.fn();
    const wider = (table: string) => ({
        key: `table_wider:app:${table}.read`, code: 'table_wider', need: 'ack' as const, text: 'English fallback',
        msg: { key: 'studio_golive.table_wider', values: {
            role: { key: 'studio_golive.role_everyone' }, table, verb: { key: 'studio_golive.verb_read' },
            rows: { key: 'studio_golive.class_all' }, was: { key: 'studio_golive.class_own' },
        } },
    });
    const v = view({
        sentence: 'English', sentenceMsg: { key: 'studio_golive.sentence_needs_ack_publish_many', values: { count: 2 } },
        lines: [wider('Orders'), wider('Customers')], missingAcks: [], missingReasons: [],
    });
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={onAck} onReason={vi.fn()} api={api(v)} />, { wrapper: queryWrapper() });
    expect(await screen.findByTestId('golive-sentence')).toHaveTextContent('2 changes need your acknowledgement before publishing.');
    expect(screen.getAllByTestId('golive-group')).toHaveLength(1);
    expect(screen.getByText('Wider access: everyone who can open the app may read every row of the table “Orders” (was their own rows).')).toBeInTheDocument();
    expect(screen.queryByText(/table_wider|app:/)).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: 'All in this group acknowledged' }));
    expect(onAck.mock.calls).toEqual([['table_wider:app:Orders.read', true], ['table_wider:app:Customers.read', true]]);
});

it('What changes with nothing changed says so, and offers no list to open', async () => {
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={api(view({ impact: { changes: [], typeChanges: [], sections: { tests: [] } } }))} />, { wrapper: queryWrapper() });
    expect(await screen.findByTestId('golive-changes-sentence')).toHaveTextContent('Nothing changed since the last publication.');
    expect(screen.queryByRole('button', { name: 'All changes' })).toBeNull();
});

it('What changes says which screens read a field whose type changes, by their names', async () => {
    const retyped = { area: 'field', id: 'orders.amount', change: 'typeChanged', text: 'Changed: the field “Deals › Amount” goes from Number to Text' };
    const read = {
        table: 'orders', field: 'amount', from: 'number', to: 'text', screens: ['scr_crmdeal'], formulas: [],
        msg: { key: 'studio_golive.type_change_read', values: { field: 'Deals › Amount', screens: ['Pipeline'] } },
    };
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={api(view({ impact: { changes: [retyped], typeChanges: [read] } }))} />, { wrapper: queryWrapper() });
    await userEvent.click(await screen.findByRole('button', { name: 'All changes' }));
    expect(await screen.findByTestId('golive-type-read')).toHaveTextContent('The field “Deals › Amount” is read on Pipeline: check those screens after the change.');
    expect(screen.queryByText(/scr_crmdeal/)).toBeNull();
});

it('the policy sits under Settings, one sentence per choice, and a choice is saved', async () => {
    const a = api(view());
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={a} />, { wrapper: queryWrapper() });
    const settings = await screen.findByTestId('golive-settings');
    expect(settings.tagName).toBe('DETAILS');
    expect(settings).not.toHaveAttribute('open');
    await userEvent.click(screen.getByText('Settings'));
    expect(screen.getByRole('radio', { name: /^Default · What your organisation sets for every app\. Now: Warn\.$/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Off · No tests run before publishing\./ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Warn · Every test runs before publishing; a failing test needs your acknowledgement\.$/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /^Block · / }));
    expect(a.setPolicy).toHaveBeenCalledWith('a1', 'block');
});

it('a builder reads what the check found, and is told that the owner runs it and sets its policy', async () => {
    const a = api(view());
    render(asBuilder(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={a} />), { wrapper: queryWrapper() });
    expect(await screen.findByTestId('golive-sentence')).toHaveTextContent('Two changes need your acknowledgement.');
    expect(screen.queryByRole('button', { name: 'Run every test' })).toBeNull();
    expect(screen.queryByTestId('golive-settings')).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent('The owner of the app runs the check and sets its policy.');
});

it('while the round runs it says how far it is, and reads the check again when it ended', async () => {
    const a = api(view({ round: { verdict: 'running', reportId: null, jobId: 'j', tests: [] } }));
    let running = true;
    const waits = { state: 'waiting' as const, since: '', endedAt: null, msg: { key: 'studio_golive.waiting_running' }, text: '' };
    const rounds: WaitingApi = { waiting: vi.fn(async () => ({ waiting: waits, round: { running, done: running ? 2 : 5, total: 5, startedAt: null } })) };
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={a} rounds={rounds} />, { wrapper: queryWrapper() });
    expect(await screen.findByText('The check runs: 2 of 5 tests done. Publishing goes on by itself when it is green.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run every test' })).toBeDisabled();
    running = false;
    await waitFor(() => expect(a.preview).toHaveBeenCalledTimes(2), { timeout: 6000 });
}, 10_000);

it('a round of "Run every test" shows how far it is, promises no publication, and an earlier round\'s answer does not end it', async () => {
    const a = api(view());
    const client = testQueryClient();
    // The answer of an earlier round that ended, still in the cache.
    client.setQueryData(['studio-app-golive-round', 'a1'], { waiting: null, round: { running: false, done: 5, total: 5, startedAt: null } });
    let running = true;
    const rounds: WaitingApi = { waiting: vi.fn(async () => ({ waiting: null, round: { running, done: running ? 1 : 3, total: 3, startedAt: null } })) };
    render(<GoLiveTab appId="a1" acks={new Set()} reasons={{}} onAck={vi.fn()} onReason={vi.fn()} api={a} rounds={rounds} />, { wrapper: queryWrapper(client) });
    // The check already has a report for this draft: its verdict, no running round.
    await userEvent.click(await screen.findByRole('button', { name: 'Run every test' }));
    expect(await screen.findByTestId('golive-round-running')).toHaveTextContent('The check runs: 1 of 3 tests done.');
    expect(screen.getByTestId('golive-round-running')).not.toHaveTextContent('Publishing goes on');
    expect(screen.getByRole('button', { name: 'Run every test' })).toBeDisabled();
    running = false;
    await waitFor(() => expect(screen.queryByTestId('golive-round-running')).toBeNull(), { timeout: 6000 });
    expect(vi.mocked(a.preview).mock.calls.length).toBeGreaterThanOrEqual(3);
}, 10_000);
