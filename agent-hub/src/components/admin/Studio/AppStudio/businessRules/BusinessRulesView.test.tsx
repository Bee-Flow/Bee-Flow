import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { makeTestQueryClient, renderWithClient } from '@/test/render';
import { DATA_QUERY_KEY_FAMILIES } from '../chat/builderPaneModel';
import { setDemoTransport } from '@/utils/helpers';
import { asBuilder } from '../collab/buildRights.testkit';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import { DataView } from '../editor/EditorViews';
import { goLiveApi } from '../tests/goLiveApi';
import { fakeApi, VIEW } from '../warehouse/warehouse.testkit';
import BusinessRulesView from './BusinessRulesView';
import { base, childId, mainId, snapshot, total } from './rules.testkit';
import { draft, paired, serve } from './transport.testkit';

afterEach(() => {
    setDemoTransport(null);
    vi.restoreAllMocks();
});

function editor(disabled = false, onTables = vi.fn()) {
    return <BusinessRulesView appId="app-1" disabled={disabled} onTables={onTables}
        definition={{ screens: [{ id: 's1', name: 'Overview', sections: [
            { id: 'r1', children: [{ id: 'c1', type: 'grid', props: { source: { tableId: mainId } } }] },
        ] }] }} />;
}
function controls() {
    const user = userEvent.setup();
    const button = (name: string) => screen.findByRole('button', { name });
    const click = async (name: string) => user.click(await button(name));
    const select = (name: string, value: string) => user.selectOptions(screen.getByRole('combobox', { name }), value);
    const fill = async (name: string, value: string) => {
        const input = screen.getByLabelText(name);
        await user.clear(input);
        await user.type(input, value);
    };
    const start = async (kind: string, tableId = mainId) => {
        await click('New rule');
        await fill('Rule name', base.name);
        await fill('Message when a change is refused', base.message);
        await select('App table', tableId);
        await select('Rule type', kind);
    };
    return { user, button, click, select, fill, start };
}

describe('Business rules in the Studio data workspace', () => {
    it('reopens the bookmarked tab and sends AI the normal data tools plus the visible rule tab', async () => {
        const server = serve(draft());
        const reportDataArea = vi.fn();
        const { click } = controls();
        renderWithClient(<EditorChromeContext.Provider value={{ reportDataArea }}>
            <DataView app={{ id: 'app-1' }} definition={null} screenId={null} onCommit={vi.fn()} dispatch={vi.fn()}
                initialTab="business-rules" warehouse={fakeApi(VIEW())} />
        </EditorChromeContext.Provider>);
        expect(await screen.findByText('New draft')).toBeVisible();
        await userEvent.click(screen.getByText('Tables outside these rules (2)'));
        expect(screen.getByText(/Linked to a Studio table · Read and write/)).toBeVisible();
        expect(screen.getByText(/Writes to a linked table run separately/)).toBeVisible();
        expect(screen.getByRole('tab', { name: 'Business rules' })).toHaveAttribute('aria-selected', 'true');
        expect(reportDataArea).toHaveBeenCalledWith('tables', 'business-rules');
        await click('Edit Maximum amount');
        expect(screen.getByLabelText('Maximum total')).toHaveValue(50);
        expect(server.read).toBe(1);
    });

    it('keeps owner-only data out of builder sessions and respects the editor lock', async () => {
        const server = serve();
        const test = renderWithClient(asBuilder(editor()));
        expect(screen.getByText('Only the app owner can manage business rules.')).toBeVisible();
        expect(screen.queryByText('New rule')).toBeNull();
        expect(server.read).toBe(0);
        test.rerender(editor(true));
        expect(await screen.findByRole('button', { name: 'New rule' })).toBeDisabled();
    });

    it('receives live AI proposals without replacing an in-progress edit', async () => {
        const client = makeTestQueryClient();
        const server = serve();
        const turn = async () => act(async () => {
            await Promise.all(DATA_QUERY_KEY_FAMILIES('app-1').map(queryKey => client.invalidateQueries({ queryKey })));
        });
        const { click, fill } = controls();
        render(<QueryClientProvider client={client}>{editor()}</QueryClientProvider>);
        expect(await screen.findByText('No rules yet')).toBeVisible();
        server.current = { ...draft(), modelVersion: 8 };
        await turn();
        await click('Edit Maximum amount');
        await fill('Rule name', 'Mine');
        server.current = { ...draft(paired({ ...total, name: 'Revised' })), modelVersion: 9 };
        await turn();
        expect(await screen.findByText(/The data model changed/)).toBeVisible();
        expect(screen.getByLabelText('Rule name')).toHaveValue('Mine');
        expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
        expect(server.submissions).toEqual([]);
    });

    it('offers the table designer for an empty app and retries a failed schema read', async () => {
        const server = serve();
        server.get = () => Response.json({}, { status: 500 });
        const onTables = vi.fn();
        const { click } = controls();
        renderWithClient(editor(false, onTables));
        expect(await screen.findByText('Could not load the rules for this app.')).toBeVisible();
        server.get = () => Response.json({}, { status: 404 });
        await click('Try again');
        await click('Open Tables');
        expect(onTables).toHaveBeenCalledOnce();
        expect(server.submissions).toEqual([]);
    });

    it('saves edited examples, reviews impact and activates only the exact reviewed version', async () => {
        const server = serve();
        const flush = vi.fn(async () => ({ ok: true }));
        const { click, fill, select, button } = controls();
        const client = makeTestQueryClient();
        const reports = [['studio-app-tests', 'app-1'], ['studio-app-test', 'app-1', 'case1'], ['studio-app-golive', 'app-1']];
        const invalidated = () => reports.map(key => client.getQueryState(key)?.isInvalidated);
        for (const key of reports) client.setQueryData(key, {});
        render(<QueryClientProvider client={client}><EditorChromeContext.Provider value={{ flush }}>{editor()}</EditorChromeContext.Provider></QueryClientProvider>);
        await click('New rule');
        expect(await button('Save draft')).toBeDisabled();
        await click('Test examples');
        expect(screen.getByText('Give the rule a name.')).toBeVisible();
        await fill('Rule name', base.name);
        await fill('Message when a change is refused', base.message);
        expect(screen.queryByRole('option', { name: 'External' })).toBeNull();
        expect(screen.queryByRole('option', { name: 'Loaded' })).toBeNull();
        await select('App table', mainId);
        await select('Rule type', 'total');
        expect(screen.getByRole('option', { name: 'Stored amount' })).toBeInTheDocument();
        expect(screen.queryByRole('option', { name: 'Live preview' })).toBeNull();
        await select('Field to add up', 'value');
        await select('Group by', 'category');
        await fill('Maximum total', '20');
        await click('Test examples');
        await fill('Example name', 'Exactly at limit');
        await click('Save draft');
        expect(await screen.findByText('New draft')).toBeVisible();
        expect(server.submissions).toHaveLength(1);
        const saved = server.current.model;
        expect(saved.businessRules).toMatchObject({ active: [], draft: [{
            name: base.name, message: base.message, group: 'category', kind: 'total', field: 'value', limit: 20,
            examples: [{ name: 'Exactly at limit', expected: true }, { expected: false }],
        }] });
        expect(server.submissions[0]).toEqual({ model: saved, expectedVersion: 7 });
        await click('Review and test');
        expect(await screen.findByText('All checks passed. No conflicts found.')).toBeVisible();
        expect(screen.getByText(/Screens linked to these tables · Overview/)).toBeVisible();
        expect(within(screen.getByRole('table', { name: base.name })).getByText('Exactly at limit')).toBeVisible();
        expect(server.submissions[1]).toEqual({ model: saved, expectedVersion: 8, dryRun: true });
        expect(server.current.model.businessRules?.active).toEqual([]);
        expect(invalidated()).toEqual([false, false, false]);
        await click('Activate changes');
        expect(await screen.findByText(/Active version 9/)).toBeVisible();
        expect(invalidated()).toEqual([true, true, true]);
        expect(server.submissions[2]).toEqual({ model: saved, expectedVersion: 8, activateBusinessRules: true });
        expect(server.current.model.businessRules?.draft).toBeUndefined();
        expect(server.current.model.businessRules?.active).toEqual(saved.businessRules?.draft);
        expect(flush).toHaveBeenCalledTimes(2);
        await click('Test active rules');
        expect(await screen.findByText('All checks passed. No conflicts found.')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Activate changes' })).toBeNull();
    });

    it('configures approvals over related amounts and requires an explicit app role', async () => {
        const server = serve();
        const { start, select, click, fill, user } = controls();
        renderWithClient(editor());
        await start('approval');
        await select('Amount to check', 'sum');
        await select('Table with related records', childId);
        await select('Link to this table', 'parent');
        await select('Field to add up', 'amount');
        await fill('Require approval above', '100');
        await select('Status field', 'state');
        await select('Pending review', 'Pending');
        await select('Approved', 'Accepted');
        await select('Released', 'Final');
        await click('Save draft');
        expect(screen.getByText('Choose at least one current app role.')).toBeVisible();
        await user.click(screen.getByRole('checkbox', { name: 'Manager' }));
        await click('Test examples');
        expect(screen.getByRole('combobox', { name: 'Act as' })).toHaveValue('manager');
        await click('Save draft');
        await click('Review and test');
        expect(await screen.findByText('All checks passed. No conflicts found.')).toBeVisible();
        expect(server.current.model.businessRules?.draft?.[0]).toMatchObject({
            kind: 'approval', roles: ['manager'], lines: { tableId: childId, relation: 'parent', field: 'amount' }, limit: 100,
        });
    });

    it.each(['check', 'related', 'transition'])('completes both outcomes for a visually authored %s', async kind => {
        const server = serve();
        const { start, click, select, user } = controls();
        renderWithClient(editor());
        await start(kind, kind === 'related' ? childId : mainId);
        if (kind === 'transition') {
            await select('Status field', 'state');
            await select('Required previous status', 'Pending');
            await select('Target status', 'Accepted');
            await user.click(screen.getByRole('checkbox', { name: 'Manager' }));
        } else if (kind === 'related') {
            await select('Field', 'amount');
            await select('Condition', 'lte');
            await select('Relationship', 'parent');
            await select('Field on related record', 'value');
        } else {
            await select('Field', 'value');
            await select('Condition', 'lt');
            await select('Compare with', 'field');
            await select('Comparison field', 'cap');
        }
        await click('Test examples');
        if (kind === 'related') expect(screen.getByRole('combobox', { name: 'Entry' })).toHaveValue('r2');
        await click('Save draft');
        await click('Review and test');
        expect(await screen.findByText('All checks passed. No conflicts found.')).toBeVisible();
        await click('Activate changes');
        expect(await screen.findByText(/Active version 9/)).toBeVisible();
        expect(server.current.model.businessRules?.active[0].kind).toEqual(kind);
    });

    it('stages and undoes removal while keeping other rules in their original order', async () => {
        const active = { active: [paired(), paired({ ...total, id: 'rule_two', name: 'Another rule' })], activeVersion: 6, activatedBy: 'owner' };
        const server = serve(snapshot(active));
        const { click } = controls();
        renderWithClient(editor());
        await click('Remove Maximum amount');
        expect(server.submissions).toEqual([]);
        await click('Remove rule');
        expect(await screen.findByText('Pending removal')).toBeVisible();
        expect(server.current.model.businessRules).toEqual({ ...active, draft: [active.active[1]] });
        await click('Revert changes to Maximum amount');
        await click('Revert changes');
        await waitFor(() => expect(screen.queryByText('Pending removal')).toBeNull());
        expect(server.current.model.businessRules).toEqual(active);
    });

    it('saves an AI draft after a manual edit, retaining examples unless the owner replaces them', async () => {
        const aiRule = paired();
        const server = serve(draft(aiRule));
        const { click, fill } = controls();
        renderWithClient(editor());
        await click('Edit Maximum amount');
        await fill('Maximum total', '49');
        await click('Save draft');
        await click('Review and test');
        expect(await screen.findByText('Failed')).toBeVisible();
        expect(screen.getByRole('button', { name: 'Activate changes' })).toBeDisabled();
        expect(server.current.model.businessRules?.draft?.[0]).toEqual({ ...aiRule, limit: 49 });
        await click('Edit Maximum amount and its examples');
        await click('Test examples');
        await click('Use suggested examples');
        await click('Replace examples');
        await click('Save draft');
        await click('Review and test');
        expect(await screen.findByText('All checks passed. No conflicts found.')).toBeVisible();
        expect(server.current.model.businessRules?.draft?.[0]).toEqual(paired({ ...total, limit: 49 }));
    });

    it('blocks activation of an incomplete draft, then allows a review after adding examples', async () => {
        const server = serve(draft(total));
        const { click } = controls();
        renderWithClient(editor());
        await click('Review and test');
        expect(await screen.findByText(/Add both an allowed example and a refused example/)).toBeVisible();
        expect(screen.getByRole('button', { name: 'Activate changes' })).toBeDisabled();
        await click('Edit Maximum amount and its examples');
        await click('Test examples');
        await click('Add example');
        await click('Save draft');
        expect(screen.getByText('Give each example a name.')).toBeVisible();
        await click('Remove New example');
        await click('Save draft');
        await click('Review and test');
        expect(await screen.findByText('All checks passed. No conflicts found.')).toBeVisible();
        expect(server.current.model.businessRules?.active).toEqual([]);
    });

    it('prevents silent loss of changes and examples on a cancelled edit or a different condition', async () => {
        const server = serve(draft());
        const { click, select, fill } = controls();
        renderWithClient(editor());
        await click('Edit Maximum amount');
        await fill('Rule name', 'Updated rule');
        await select('Rule type', 'transition');
        expect(await screen.findByText('Reset the condition and examples?')).toBeVisible();
        await click('Reset');
        expect(screen.getByLabelText('Rule name')).toHaveValue('Updated rule');
        await click('Cancel');
        await click('Keep editing');
        expect(screen.getByRole('combobox', { name: 'Rule type' })).toHaveValue('transition');
        await click('Cancel');
        await click('Discard changes');
        expect(await screen.findByText('Maximum amount')).toBeVisible();
        expect(server.submissions).toEqual([]);
    });
});

describe('Rule review and publication safeguards', () => {
    it('requires a new successful review if records change after a clean preview', async () => {
        const server = serve(draft());
        server.intercept = req => req.activateBusinessRules
            ? Response.json({ code: 'business_rule' }, { status: 422 }) : undefined;
        const { click, button } = controls();
        renderWithClient(editor());
        await click('Review and test');
        expect(await screen.findByText('All checks passed. No conflicts found.')).toBeVisible();
        await click('Activate changes');
        expect(await screen.findByText(/Existing records conflict with the draft/)).toBeVisible();
        expect(await button('Activate changes')).toBeDisabled();
        expect(screen.queryByText('All checks passed. No conflicts found.')).toBeNull();
        server.report = report => ({ ...report, conflicts: [{ ruleId: total.id, message: total.message }] });
        await click('Run again');
        expect(await screen.findByText(/Existing records would fail this rule/)).toBeVisible();
        expect(await button('Activate changes')).toBeDisabled();
        expect(server.current.model.businessRules?.active).toEqual([]);
    });

    it('does not trust an offline, stale or mismatched preview', async () => {
        const server = serve(draft());
        server.intercept = () => Response.json({}, { status: 503 });
        const { click, button } = controls();
        renderWithClient(editor());
        await click('Review and test');
        expect(await screen.findByText(/The check could not finish/)).toBeVisible();
        expect(await button('Activate changes')).toBeDisabled();
        server.current.modelVersion++;
        server.intercept = () => Response.json({ currentVersion: 8, rulePreview: { tests: [], conflicts: [] } });
        await click('Run again');
        expect((await screen.findAllByText(/The data model changed/))[0]).toBeVisible();
        expect(await button('Activate changes')).toBeDisabled();
        expect(server.submissions.every(req => req.dryRun)).toBe(true);
    });

    it('keeps unsaved input visible but never replays over a concurrent save', async () => {
        const server = serve(draft());
        const { click, fill, button } = controls();
        renderWithClient(editor());
        await click('Edit Maximum amount');
        await fill('Rule name', 'Local changes');
        server.current.modelVersion++;
        await click('Save draft');
        expect(await screen.findByText(/The data model changed/)).toBeVisible();
        await waitFor(() => expect(screen.getByLabelText('Rule name')).toBeDisabled());
        expect(screen.getByLabelText('Rule name')).toHaveValue('Local changes');
        expect(await button('Save draft')).toBeDisabled();
        expect(server.submissions).toHaveLength(1);
        expect(server.current.model.businessRules?.draft?.[0].name).toBe(base.name);
    });

    it('keeps the draft when the screen cannot be flushed or the server did not confirm the activation', async () => {
        const server = serve(draft());
        const flush = vi.fn(async () => ({ ok: false }));
        const { click, button } = controls();
        renderWithClient(<EditorChromeContext.Provider value={{ flush }}>{editor()}</EditorChromeContext.Provider>);
        await click('Review and test');
        await click('Activate changes');
        expect(await screen.findByText(/Save the pending screen changes/)).toBeVisible();
        expect(server.submissions.every(req => req.dryRun)).toBe(true);
        flush.mockResolvedValue({ ok: true });
        server.intercept = req => req.activateBusinessRules
            ? Response.json({ version: 8, model: req.model }) : undefined;
        await click('Run again');
        expect(await screen.findByText('All checks passed. No conflicts found.')).toBeVisible();
        await click('Activate changes');
        expect(await screen.findByText(/Could not confirm the save/)).toBeVisible();
        expect(await button('Activate changes')).toBeDisabled();
        expect(server.current.model.businessRules?.active).toEqual([]);
    });

    it('asks the second person about the promoted model but submits only the saved draft', async () => {
        const server = serve(draft());
        const key = 'rule_changed';
        server.intercept = req => req.activateBusinessRules ? Response.json({
            code: 'golive.needs_second_person', error: 'Second person required.',
            goLive: { lines: [{ key, code: key, need: 'ack', text: 'Change a rule.' }], missingAcks: [key] },
        }, { status: 409 }) : undefined;
        const ask = vi.spyOn(goLiveApi, 'askSecondPerson').mockResolvedValue({ ok: true });
        const { click } = controls();
        renderWithClient(editor());
        await click('Review and test');
        await click('Activate changes');
        const { model } = server.current;
        expect(await screen.findByText('Second person required.')).toBeVisible();
        await click('Ask a second person');
        expect(ask).toHaveBeenCalledWith('app-1', [key], {
            ...model, businessRules: { active: model.businessRules?.draft, activeVersion: 8 },
        });
        expect(server.submissions[1]).toEqual({ model, expectedVersion: 7, activateBusinessRules: true });
        expect(model.businessRules?.active).toEqual([]);
    });
});
