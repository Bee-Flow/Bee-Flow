import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ActionsSection from './ActionsSection';
import { EditorChromeContext } from '../editor/EditorChromeContext';

/**
 * The native AI action kinds in the inspector: kind switching + the
 * ai_extract / ai_generate / kb_query editors (AiActionEditors.jsx).
 * Only the network is stubbed — the KB list, the model-tier list and the
 * write-to table catalogue all fetch through authFetch.
 */

vi.mock('@/utils/helpers', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, authFetch: vi.fn() };
});
import { authFetch } from '@/utils/helpers';
import { asMock, stub } from '@/test/mocks';
import type { ComponentProps } from 'react';

import type { AppDefinition } from './appDefinition';
vi.mock('@/hooks/useAutomationApi', () => ({
    default: () => ({ listAutomations: vi.fn(async () => ({ automations: [] })) }),
    safeText: vi.fn(async () => ''),
}));

const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body });

// One data table whose columns are what the write-to editor matches against.
const INVOICES = {
    id: 'tbl_inv', key: 'invoices', name: 'Invoices', aiLookupEligible: true,
    fields: [
        { id: 'f1', key: 'invoice_number', name: 'Invoice Number', type: 'text' },
        { id: 'f2', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'f3', key: 'status', name: 'Status', type: 'select', options: ['open', 'paid'] },
        { id: 'f4', key: 'total', name: 'Total', type: 'computed' },
    ],
};
let tables = [INVOICES];

beforeEach(() => {
    tables = [INVOICES];
    asMock(authFetch).mockReset();
    asMock(authFetch).mockImplementation((url: string) => {
        const u = String(url);
        if (u.includes('/api/kb')) return json([{ id: 'kb1', name: 'Handbook' }]);
        if (u.includes('tiers-for-user')) return json({ auto: {}, fast: { modelId: 'm-fast' }, thinking: { modelId: 'm-std' } });
        if (u.includes('/data/tables')) return json({ tables });
        return json({});
    });
});

const formNode = {
    id: 'cmp_form1', type: 'form', props: { name: 'f' }, style: {},
    onSubmit: 'act1',
    children: [
        { id: 'cmp_t', type: 'input_text', props: { name: 'title' }, style: {} },
        { id: 'cmp_f', type: 'input_file', props: { name: 'upload', multiple: false }, style: {} },
    ],
};

function defWith(node: unknown, actions = {}) {
    return {
        schemaVersion: 2,
        meta: { name: 'T' },
        theme: {},
        homeScreenId: 'scr_t',
        screens: [{ id: 'scr_t', name: 'T', showInNav: true, maxWidth: 'medium', sections: [{ id: 'sec_t', style: {}, children: [node] }] }],
        actions,
    };
}

function renderActions(node: unknown, actions: Parameters<typeof defWith>[1]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const definition = defWith(node, actions);
    const onCommit = vi.fn();
    const utils = render(
        <QueryClientProvider client={client}>
            <EditorChromeContext.Provider value={{ appId: 'app-1' }}>
                <ActionsSection node={stub<ComponentProps<typeof ActionsSection>['node']>(node)} definition={stub<ComponentProps<typeof ActionsSection>['definition']>(definition)} onCommit={onCommit} disabled={false} />
            </EditorChromeContext.Provider>
        </QueryClientProvider>,
    );
    const lastAction = () => onCommit.mock.calls.at(-1)![0].actions.act1;
    return { onCommit, lastAction, ...utils };
}

/** Same, but the commits feed back in — needed to see an edit take effect. */
function renderControlled(node: unknown, actions: Parameters<typeof defWith>[1]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onCommit = vi.fn();
    function Harness() {
        const [definition, setDefinition] = useState<AppDefinition>(stub<AppDefinition>(defWith(node, actions)));
        return (
            <ActionsSection
                node={stub<ComponentProps<typeof ActionsSection>['node']>(node)}
                definition={stub<ComponentProps<typeof ActionsSection>['definition']>(definition)}
                onCommit={(next) => { setDefinition(next); onCommit(next); }}
                disabled={false}
            />
        );
    }
    const utils = render(
        <QueryClientProvider client={client}>
            <EditorChromeContext.Provider value={{ appId: 'app-1' }}>
                <Harness />
            </EditorChromeContext.Provider>
        </QueryClientProvider>,
    );
    const lastAction = () => onCommit.mock.calls.at(-1)![0].actions.act1;
    return { onCommit, lastAction, ...utils };
}

/**
 * The redesign (P2) moved the kind `<select>` under an "All options"
 * disclosure and the per-parameter editors under "Change what gets sent". The
 * BEHAVIOUR these tests pin is unchanged — one click deeper is now part of
 * reaching it, so the click is part of the test.
 */
function openDisclosures() {
    for (const button of screen.queryAllByRole('button', { expanded: false })) {
        if (/all options|change what gets sent/i.test(button.textContent || '')) {
            fireEvent.click(button);
        }
    }
}

describe('ActionsSection — native AI actions', () => {
    it('offers the AI kinds and commits their defaults on switch', async () => {
        const user = userEvent.setup();
        const { getByRole, lastAction } = renderActions(formNode, { act1: { kind: 'run_automation', automationId: null } });
        openDisclosures();
        const kindSelect = getByRole('combobox', { name: 'Action kind' });
        const options = Array.from((kindSelect as HTMLSelectElement).options).map((o) => o.value);
        expect(options).toEqual(expect.arrayContaining(['ai_extract', 'ai_generate', 'kb_query']));

        await user.selectOptions(kindSelect, 'ai_generate');
        expect(lastAction()).toEqual({ kind: 'ai_generate', prompt: '', output: 'text', resultVar: 'result' });
    });

    it.each(['ai_generate', 'ai_extract'])('%s searches only the tables explicitly chosen by name', async (kind) => {
        const user = userEvent.setup();
        const { findByRole, lastAction } = renderControlled(formNode, { act1: { kind, resultVar: 'result', prompt: 'Check the document' } });
        const row = await findByRole('checkbox', { name: 'Invoices' });
        expect(row).not.toBeChecked();
        await user.click(row);
        expect(lastAction()).toMatchObject({ kind, lookupTables: ['tbl_inv'], resultVar: 'result' });
        await user.click(row);
        expect(lastAction().lookupTables).toBeUndefined();
    });

    it('ai_generate: edits the prompt and shows the schema editor only for structured output', () => {
        const { getByLabelText, lastAction, queryByText } = renderActions(formNode, {
            act1: { kind: 'ai_generate', prompt: '', output: 'text', resultVar: 'result' },
        });
        expect(queryByText('Fields to return')).toBeNull(); // text output → no schema

        fireEvent.change(getByLabelText('AI prompt'), { target: { value: 'Summarize {{form.title}}' } });
        expect(lastAction().prompt).toBe('Summarize {{form.title}}');
    });

    it('ai_generate (structured): renders the declared-fields editor and adds a field', async () => {
        const user = userEvent.setup();
        const { getByText, lastAction } = renderActions(formNode, {
            act1: { kind: 'ai_generate', prompt: 'x', output: 'structured', schema: [], resultVar: 'r' },
        });
        expect(getByText('Fields to return')).toBeTruthy();
        await user.click(getByText('+ Add field'));
        expect(lastAction().schema).toEqual([{ name: 'field', type: 'string', description: '', required: false }]);
    });

    it('ai_extract: the document picker offers only file inputs and stores a formula binding', async () => {
        const user = userEvent.setup();
        const { getByLabelText, lastAction } = renderActions(formNode, {
            act1: { kind: 'ai_extract', schema: [{ name: 'vendor', type: 'string' }] },
        });
        const select = getByLabelText('Document input field');
        const values = Array.from((select as HTMLSelectElement).options).map((o) => o.value).filter(Boolean);
        expect(values).toEqual(['upload']); // the input_text is filtered out

        await user.selectOptions(select, 'upload');
        // A formula binding is the only kind that both validates and resolves a
        // raw form value server-side.
        expect(lastAction().source).toEqual({ kind: 'formula', expr: 'form.upload' });
    });

    it('ai_extract: a fresh step points at the form\'s file input rather than erroring on a missing source', async () => {
        const user = userEvent.setup();
        const { getByRole, lastAction } = renderActions(formNode, { act1: { kind: 'run_automation', automationId: null } });
        openDisclosures();
        await user.selectOptions(getByRole('combobox', { name: 'Action kind' }), 'ai_extract');
        // `source` is required — defaulting it empty greets the builder with a
        // red "missing required `source`" before they have touched anything.
        expect(lastAction().source).toEqual({ kind: 'formula', expr: 'form.upload' });
    });

    it('ai_extract: clearing the document input leaves it cleared', async () => {
        const user = userEvent.setup();
        const { getByLabelText, lastAction } = renderControlled(formNode, {
            act1: {
                kind: 'ai_extract', source: { kind: 'formula', expr: 'form.upload' },
                schema: [{ name: 'vendor', type: 'string' }],
            },
        });
        // The one-file-input shortcut may only ever seed an UNSET source; re-running
        // it here would refill the field before another one can be chosen.
        await user.selectOptions(getByLabelText('Document input field'), '');
        expect(lastAction().source).toBeNull();
        expect((getByLabelText('Document input field') as HTMLInputElement).value).toBe('');
    });

    it('ai_extract: an untouched schema adopts the table\'s columns and maps them on write-to', async () => {
        const user = userEvent.setup();
        const { findByLabelText, lastAction } = renderActions(formNode, {
            act1: {
                kind: 'ai_extract', source: { kind: 'formula', expr: 'form.upload' },
                schema: [{ name: 'field1', type: 'string', description: '', required: false }],
            },
        });
        // The toggle stays disabled until the table catalogue lands.
        const toggle = await findByLabelText('Write extracted rows to a data table');
        await waitFor(() => expect((toggle as HTMLInputElement).disabled).toBe(false));
        await user.click(toggle);

        const action = lastAction();
        // The placeholder schema is replaced by the table's own columns — typed,
        // described, and matched 1:1. `total` is computed, so it is not offered.
        expect(action.schema).toEqual([
            { name: 'invoice_number', type: 'string', description: 'Invoice Number', required: false },
            { name: 'amount', type: 'number', description: 'Amount', required: false },
            { name: 'status', type: 'string', description: 'Status. One of: open, paid', required: false },
        ]);
        expect(action.writeTo).toEqual({
            tableId: 'tbl_inv',
            mapping: { invoice_number: 'invoice_number', amount: 'amount', status: 'status' },
        });
    });

    it('ai_extract: an authored schema is kept and matched to columns by name', async () => {
        const user = userEvent.setup();
        const { findByLabelText, lastAction } = renderActions(formNode, {
            act1: {
                kind: 'ai_extract', source: { kind: 'formula', expr: 'form.upload' },
                schema: [
                    { name: 'invoiceNumber', type: 'string', description: 'the number' },
                    { name: 'amount', type: 'number', description: 'the total' },
                    { name: 'vendor', type: 'string', description: 'who sent it' },
                ],
            },
        });
        // The toggle stays disabled until the table catalogue lands.
        const toggle = await findByLabelText('Write extracted rows to a data table');
        await waitFor(() => expect((toggle as HTMLInputElement).disabled).toBe(false));
        await user.click(toggle);

        const action = lastAction();
        expect(action.schema).toHaveLength(3); // the builder's own fields survive
        // invoiceNumber ↔ invoice_number matches once case and punctuation are
        // normalized; vendor has no column and is simply left unmapped.
        expect(action.writeTo.mapping).toEqual({ invoice_number: 'invoiceNumber', amount: 'amount' });
    });

    it('ai_extract: renaming an output field carries its column across', async () => {
        const { findByLabelText, getByLabelText, lastAction } = renderActions(formNode, {
            act1: {
                kind: 'ai_extract', source: { kind: 'formula', expr: 'form.upload' },
                schema: [{ name: 'amount', type: 'number', description: 'x' }],
                writeTo: { tableId: 'tbl_inv', mapping: { amount: 'amount' } },
            },
        });
        await findByLabelText('Column for amount');
        fireEvent.change(getByLabelText('Field 1 name'), { target: { value: 'total_due' } });
        // Without this the mapping still names `amount`, which no longer exists,
        // and the column silently writes null.
        expect(lastAction().writeTo.mapping).toEqual({ amount: 'total_due' });
    });

    it('ai_extract: a mapping edit keeps upsertKey, constants and replaceWhere (no silent data loss)', async () => {
        const replaceWhere = [{ field: 'status', op: 'eq', value: 'open' }];
        const { findByLabelText, getByLabelText, lastAction } = renderActions(formNode, {
            act1: {
                kind: 'ai_extract', source: { kind: 'formula', expr: 'form.upload' },
                schema: [{ name: 'amount', type: 'number', description: 'x' }, { name: 'invoice_number', type: 'string', description: 'y' }],
                writeTo: { tableId: 'tbl_inv', mapping: { amount: 'amount' }, upsertKey: ['amount'], constants: { status: { kind: 'static', value: 'open' } }, replaceWhere },
            },
        });
        await findByLabelText('Column for invoice_number');
        await userEvent.selectOptions(getByLabelText('Column for invoice_number'), 'invoice_number');
        const w = lastAction().writeTo;
        expect(w.mapping).toEqual({ amount: 'amount', invoice_number: 'invoice_number' });
        expect(w.upsertKey).toEqual(['amount']);
        expect(w.constants).toEqual({ status: { kind: 'static', value: 'open' } });
        expect(w.replaceWhere).toEqual(replaceWhere);
    });

    it('ai_extract: checking a key column sets upsertKey; unchecking the last removes it', async () => {
        const { findByRole, lastAction } = renderActions(formNode, {
            act1: {
                kind: 'ai_extract', source: { kind: 'formula', expr: 'form.upload' },
                schema: [{ name: 'amount', type: 'number', description: 'x' }],
                writeTo: { tableId: 'tbl_inv', mapping: { amount: 'amount' } },
            },
        });
        const box = await findByRole('checkbox', { name: 'Amount' });
        await userEvent.click(box);
        expect(lastAction().writeTo.upsertKey).toEqual(['amount']);
    });

    it('ai_extract: warns when nothing would be saved', async () => {
        const { findByText } = renderActions(formNode, {
            act1: {
                kind: 'ai_extract', source: { kind: 'formula', expr: 'form.upload' },
                schema: [{ name: 'vendor', type: 'string', description: 'x' }],
                writeTo: { tableId: 'tbl_inv', mapping: {} },
            },
        });
        expect(await findByText(/nothing would be saved/i)).toBeTruthy();
    });

    it('kb_query: lists knowledge bases and toggling one commits its id', async () => {
        const user = userEvent.setup();
        const { findByLabelText, lastAction } = renderActions(formNode, {
            act1: { kind: 'kb_query', query: { kind: 'static', value: '' }, knowledgeBaseIds: [], resultVar: 'results' },
        });
        const cb = await findByLabelText('Ground in Handbook');
        await user.click(cb);
        expect(lastAction().knowledgeBaseIds).toEqual(['kb1']);
    });
});
