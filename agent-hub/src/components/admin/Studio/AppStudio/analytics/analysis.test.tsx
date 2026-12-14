import { createRequire } from 'node:module';
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDemoTransport } from '@/utils/helpers';
import type { AppAction, AppDefinition } from '../inspector/appDefinition';
import AppRenderer from '../runtime/AppRenderer';
import { actionEffects } from '../editor/logicImpact';
import StepSettings from '../flow/StepSettings';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import AnalysisView from './AnalysisView';
import AnalysisResult from './AnalysisResult';
import { insertAnalysis } from './insertAnalysis';
import { makeStep, taskOf, type Analysis, type Preview } from './config';
import { isResult } from './results';

const require = createRequire(import.meta.url);
const { analyze, parseOptions } = require('../../../../../../../server/appStudio/analytics/engine.mts');
const { canonicalizeAppDefinition } = require('../../../../../../../server/appStudio/canonicalize.js');
const { validateAppDefinition } = require('../../../../../../../server/appStudio/validate.js');
const { STEP_SPECS } = require('../../../../../../../server/appStudio/componentSpecs.js');

const table = {
    id: 'tbl_costs1', key: 'jobs', name: 'Jobs', fields: [
        { key: 'idcode', name: 'Job', type: 'text' }, { key: 'day', name: 'Order date', type: 'date' },
        { key: 'cost', name: 'Price', type: 'number' }, { key: 'hours', name: 'Hours', type: 'number' },
        { key: 'worker', name: 'Worker', type: 'text' },
    ],
};
const rows = Array.from({ length: 12 }, (_, i) => ({
    idcode: 'Order ' + i, worker: 'Team ' + i % 4, day: new Date(Date.UTC(2025, i, 1)).toISOString(),
    hours: i + 1, cost: 5 + i * 2,
}));
const screenId = 'scr_home01';
const definition: AppDefinition = {
    schemaVersion: 2, meta: { name: 'Service' }, homeScreenId: screenId,
    screens: [{ id: screenId, name: 'Home', sections: [], visibleToRoles: ['finance'] }],
    roles: [{ id: 'finance', name: 'Finance' }], actions: {},
};
const forecast: Analysis = { kind: 'forecast', dateField: 'day', valueField: 'cost' };
const budget: Analysis = { kind: 'optimize', mode: 'budget', labelField: 'idcode', costField: 'cost', valueField: 'hours', capacity: 100 };
const cases: Analysis[] = [
    forecast, { kind: 'predict', features: ['hours'], valueField: 'cost', scenario: { hours: 30 } },
    { kind: 'detect_anomalies', valueField: 'cost', labelField: 'idcode', threshold: 1 },
    budget, { kind: 'optimize', mode: 'assignment', labelField: 'idcode', resourceField: 'worker', costField: 'cost' },
    { kind: 'optimize', mode: 'route', labelField: 'idcode', latitudeField: 'cost', longitudeField: 'hours', start: 'Order 0' },
];
const calculate = (input: Analysis) => analyze(rows, parseOptions(input)) as unknown;
const json = (v: unknown, status = 200) => Response.json(v, { status });
const query = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const sources = { tables: [{ ...table, id: 'tbl_raw001', name: 'Raw landing', layer: 'raw' }, table] };
const button = (name: string) => screen.getByRole('button', { name });
const select = (name: string) => screen.getByRole('combobox', { name });

function mount(transport: (input: Preview) => Response | Promise<Response>, app: AppDefinition = definition) {
    setDemoTransport(async (url, opts) => url.endsWith('/analysis') ? transport(JSON.parse(String(opts.body))) : json(sources));
    const onInsert = vi.fn();
    const askAi = vi.fn();
    render(<QueryClientProvider client={query()}><EditorChromeContext.Provider value={{ appId: 'app1', askAi }}>
        <AnalysisView appId="app1" definition={app} screenId={screenId} onTables={vi.fn()} onInsert={onInsert} disabled={false} />
    </EditorChromeContext.Provider></QueryClientProvider>);
    return { user: userEvent.setup(), onInsert, askAi };
}
afterEach(() => { setDemoTransport(null); });

describe('Studio analyses', () => {
    it.each(cases.map((analysis) => [taskOf(analysis), analysis] as const))('saves and renders the real %s output without storing sample rows', (_, analysis) => {
        const input = { tableId: table.id, analysis, where: { field: 'worker', value: 'Team 2' } };
        const added = insertAnalysis(definition, screenId, input, { title: 'Overview', button: 'Run' })!;
        expect(definition.screens![0].sections).toHaveLength(0);
        const { def } = canonicalizeAppDefinition(JSON.parse(JSON.stringify(added.definition))) as { def: AppDefinition };
        expect(validateAppDefinition(def, { dataModel: { tables: [table] } }).errors).toEqual([]);
        expect(def.screens![0].visibleToRoles).toEqual(['finance']);
        expect(JSON.stringify(def)).not.toContain('Order 6');
        const [id] = Object.keys(def.actions!);
        const step = def.actions![id].steps![0];
        expect(step).toMatchObject(makeStep(input));
        expect(actionEffects(id, def).effects).toEqual(new Set(['read', 'calculate']));
        const result = calculate(analysis);
        expect(isResult(result)).toBe(true);
        const view = render(<AppRenderer mode="run" definition={def} screenId={screenId} actionState={{ [id]: { status: 'success', result, error: null } }} />);
        expect(view.container.querySelector('[data-app-analysis="' + analysis.kind + '"]')).toBeTruthy();
        expect(screen.getAllByRole('table').length).toBeGreaterThan(0);
        view.rerender(<AppRenderer mode="run" definition={def} screenId={screenId} actionState={{ [id]: { status: 'error', result, error: 'failed' } }} />);
        expect(screen.queryByRole('table')).toBeNull();
        expect(screen.getByRole('alert')).toBeTruthy();
    });

    it('never draws malformed bindings, oversized details or non-numeric points', () => {
        const result = calculate(forecast) as object;
        for (const point of [null, 1, Infinity, { date: 'invalid', value: 3 }, { date: '2025-01-01', value: {} }]) {
            expect(isResult({ ...result, rows: [point] })).toBe(false);
        }
        expect(isResult({ ...result, rows: Array(37).fill({ date: '2025-01-01', value: 3 }) })).toBe(false);
        render(<AnalysisResult value={{ kind: 'optimize', rows: [{}] }} />);
        expect(screen.getByText(/not a complete analysis result/)).toBeTruthy();
    });

    it('previews changes, narrows a numeric filter and adds one wired action with the selected settings', async () => {
        const inputs: Preview[] = [];
        const { user, onInsert } = mount((input) => { inputs.push(input); return json(calculate(input.analysis)); });
        await screen.findByRole('button', { name: 'Run analysis' });
        expect(within(select('Source table')).queryByText('Raw landing')).toBeNull();
        expect(select('Date')).toHaveValue('day');
        await user.click(button('Filter rows'));
        await user.selectOptions(select('Column'), 'hours');
        await user.type(screen.getByRole('spinbutton', { name: 'Equals' }), '7');
        await user.click(button('Run analysis'));
        expect(await screen.findByText('Linear trend', { selector: 'dd' })).toBeTruthy();
        await user.selectOptions(select('Period'), 'week');
        await user.selectOptions(select('Missing periods'), 'zero');
        expect(screen.queryByRole('button', { name: 'Add to screen' })).toBeNull();
        await user.click(button('Run analysis'));
        await user.click(await screen.findByRole('button', { name: 'Add to screen' }));
        expect(inputs[1]).toMatchObject({ where: { field: 'hours', value: 7 }, analysis: { interval: 'week', valueField: 'cost' } });
        expect(onInsert).toHaveBeenCalledOnce();
        const [app, id] = onInsert.mock.calls[0] as [AppDefinition, string];
        const [action] = Object.values(app.actions!);
        expect(action.steps).toEqual([makeStep(inputs[1])]);
        expect(app.screens![0].sections![0].children![1].id).toBe(id);
    });

    it('prepares an editable assistant request from the schema without trial values or a data query', async () => {
        const run = vi.fn(() => json({}));
        const { user, askAi, onInsert } = mount(run);
        await user.click(await screen.findByRole('button', { name: 'Predict a value' }));
        await user.selectOptions(select('Predict for'), 'scenario');
        await user.type(screen.getByRole('spinbutton', { name: 'Hours' }), '9876');
        await user.click(button('Filter rows'));
        await user.selectOptions(select('Column'), 'worker');
        await user.type(screen.getByRole('textbox', { name: 'Equals' }), 'Private label');
        await user.click(button('Set up with AI'));
        expect(askAi).toHaveBeenCalledOnce();
        const text = askAi.mock.calls[0][0] as string;
        for (const word of ['jobs', 'Predict a value', 'hours', 'worker', 'cost', 'training range']) expect(text).toContain(word);
        expect(text).not.toMatch(/9876|Private label|Order 0/);
        expect(run).not.toHaveBeenCalled();
        expect(onInsert).not.toHaveBeenCalled();
    });

    it.each(['code', 'public'])('keeps a %s screen intact and can add a restricted, interactive budget page', async (kind) => {
        const initial = structuredClone(definition);
        if (kind === 'public') initial.publicAccess = { screenIds: [screenId] };
        else initial.screens![0].kind = 'code';
        const { user, onInsert } = mount(({ analysis }) => json(calculate(analysis)), initial);
        await user.click(await screen.findByRole('button', { name: 'Optimize' }));
        await user.type(screen.getByRole('spinbutton', { name: 'Available budget' }), '760');
        await user.click(button('Run analysis'));
        const page = await screen.findByRole('combobox', { name: 'Add the live analysis to' });
        expect(page).toHaveValue('');
        expect(within(page).queryByText('Home')).toBeNull();
        await user.click(screen.getByRole('checkbox', { name: 'Let the app user enter the budget' }));
        await user.click(button('Add to screen'));
        const [next, node, target] = onInsert.mock.calls[0] as [AppDefinition, string, string];
        expect(next.screens).toHaveLength(2);
        expect(next.screens![0]).toEqual(initial.screens![0]);
        expect(next.screens![1]).toMatchObject({ id: target, visibleToRoles: ['finance'] });
        const [form, result] = next.screens![1].sections![0].children!;
        expect(result).toMatchObject({ type: 'analysis_result', id: node });
        const [action] = Object.values(next.actions!);
        expect(form.type).toBe('form');
        expect(action.steps![0]).toMatchObject({ capacity: { kind: 'formula', expr: 'form.' + form.children![0].props!.name } });
    });

    it('discards a late response and reports server errors without reflecting raw data', async () => {
        let finish!: (response: Response) => void;
        const pending = new Promise<Response>((resolve) => { finish = resolve; });
        let first = true;
        const { user } = mount(() => {
            if (first) { first = false; return pending; }
            return json({ code: 'outlier_short', error: 'untrusted text' }, 422);
        });
        await user.click(await screen.findByRole('button', { name: 'Run analysis' }));
        await user.click(button('Detect anomalies'));
        await act(async () => { finish(json(calculate(forecast))); await pending; });
        expect(screen.queryByRole('table')).toBeNull();
        await user.click(button('Run analysis'));
        expect(await screen.findByRole('alert')).toHaveTextContent('five numbers');
        expect(screen.queryByText('untrusted text')).toBeNull();
    });

    it('binds scenario numbers only for selected inputs and flags extrapolation', async () => {
        const { user, onInsert } = mount(({ analysis }) => json(calculate(analysis)));
        await user.click(await screen.findByRole('button', { name: 'Predict a value' }));
        await user.selectOptions(select('Predict for'), 'scenario');
        await user.type(screen.getByRole('spinbutton', { name: 'Hours' }), '70');
        await user.click(button('Run analysis'));
        expect(await screen.findByText('Outside training range')).toBeTruthy();
        expect(screen.getByRole('checkbox', { name: 'Let the app user try new inputs' })).toBeChecked();
        await user.click(button('Add to screen'));
        const [next] = onInsert.mock.calls[0] as [AppDefinition];
        const [form] = next.screens![0].sections![0].children!;
        expect(form.children![0].props!.label).toBe('Hours');
        const step = Object.values(next.actions!)[0].steps![0];
        expect(step).toMatchObject({ scenario: { kind: 'formula', expr: '{"hours":form.' + form.children![0].props!.name + '}' } });
        const { def } = canonicalizeAppDefinition(next);
        expect(validateAppDefinition(def, { dataModel: { tables: [table] } }).errors).toEqual([]);
        await user.selectOptions(select('Number to predict'), 'hours');
        await user.click(button('Run analysis'));
        expect(await screen.findByRole('alert')).toHaveTextContent('numeric input');
    });

    it('preserves filters, bindings and guards when editing a plan, and drops budget-only keys on a mode switch', async () => {
        const user = userEvent.setup();
        const initial: AppAction = {
            ...makeStep({ tableId: table.id, analysis: budget, where: { field: 'hours', value: 2 } }, 'choice'),
            capacity: { kind: 'formula', expr: 'value.budget' }, guard: 'true',
        };
        let latest: AppAction = initial;
        function Harness() {
            const [step, setStep] = useState<AppAction>(initial);
            return <StepSettings step={step} onChange={(v) => { latest = v; setStep(v); }} definition={definition} />;
        }
        setDemoTransport((url) => {
            if (url.includes('/studio-apps/catalog')) return json({ components: {}, actions: { stepSpecs: STEP_SPECS } });
            return json(url.includes('/data/tables') ? sources : {});
        });
        render(<QueryClientProvider client={query()}><EditorChromeContext.Provider value={{ appId: 'app1' }}>
            <Harness />
        </EditorChromeContext.Provider></QueryClientProvider>);
        await screen.findByRole('option', { name: 'Jobs' });
        await user.selectOptions(select('Cost'), 'hours');
        expect(latest).toMatchObject({ ...initial, costField: 'hours' });
        await user.selectOptions(select('Goal'), 'assignment');
        expect(latest).toMatchObject({ source: initial.source, mode: 'assignment', resourceField: 'worker', guard: 'true', resultVar: 'choice' });
        expect(latest).not.toHaveProperty('capacity');
        expect(latest).not.toHaveProperty('valueField');
    });
});
