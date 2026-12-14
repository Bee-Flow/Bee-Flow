import { tryEvaluate } from '@shared/expr/engine.mjs';
import { useState } from 'react';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import { useDataContext } from '../DataContext';
import { useRuntime } from '../RuntimeContext';
import { displayValue } from '../uiBits';
import { resolveBinding, walkPath } from '../resolveBinding';
import type { DataBinding, Scope } from '../resolveBinding.types';
import { CANDIDATE_LIMIT, useHasQueryClient, type ComboOption } from './comboBox';

type Id = ComboOption['id'];
type Row = Record<string, unknown>;
interface Config {
    tableId?: string | null;
    displayField?: string | null;
    filter?: string | null;
}

function idOf(row: Row): Id | null {
    const id = row.id ?? row._id ?? row.uuid;
    return typeof id === 'string' || typeof id === 'number' ? id : null;
}

function asRows(value: unknown): Row[] {
    return Array.isArray(value) ? value.filter(row => row && typeof row === 'object') : [];
}

function displayColumn(rows: Row[], field?: string | null) {
    if (field) return field.includes('.') ? undefined : field;
    return ['name', 'title', 'label'].find(key => rows.some(row => Object.hasOwn(row, key)));
}

/** Restrict text on the server before its page cap. Picked ids have a separate, bounded
 * lookup so their chips stay labelled when the search changes or the form was prefilled.
 * Both go through ordinary record reads with the visitor's row and column rights. */
export function extraReads(props: Config, rows: Row[], term: string, selected: Id[]) {
    const { tableId, displayField } = props;
    const field = displayColumn(rows, displayField);
    const search: DataBinding | null = tableId && field && term
        ? { kind: 'records', tableId, search: { value: term, fields: [field] }, limit: CANDIDATE_LIMIT } : null;
    const loaded = new Set(rows.map(idOf));
    const missing = selected.filter(id => !loaded.has(id)).slice(0, 200);
    const picked: DataBinding | null = tableId && missing.length
        ? { kind: 'records', tableId, filter: [{ field: 'id', op: 'in', value: missing }], limit: missing.length } : null;
    return { search, picked };
}

/** A formula is an extra UI restriction over every page, including matches and preselection.
 * Invalid or unresolved expressions must not widen the choices. */
export function relationChoices(rows: Row[], { filter, displayField }: Config, scope: Scope) {
    const expr = typeof filter === 'string' ? filter.trim() : '';
    const options = new Map<Id, ComboOption>();
    for (const item of rows) {
        const id = idOf(item);
        if (id === null || options.has(id)) continue;
        if (expr && !tryEvaluate(expr, { ...scope, item }).value) continue;
        const label = displayField ? walkPath(item, displayField) : (item.name ?? item.title ?? item.label ?? id);
        options.set(id, { id, label: displayValue(label) });
    }
    return [...options.values()];
}

function hasLocalMatch(options: ComboOption[], selected: Id[], query: string) {
    const text = query.trim().toLowerCase();
    return options.some(option => !selected.includes(option.id) && option.label.toLowerCase().includes(text));
}

function available(mode: string, connected: boolean, source: DataBinding | null, page: ReturnType<typeof resolveBinding>) {
    return connected && mode === 'run' && !!source && !page.isLoading && !page.error;
}

export function useRelationChoices(props: Config, selectedIds: Id[]) {
    const { mode, dataState, scope } = useRuntime();
    const context = useDataContext();
    const client = useHasQueryClient();
    const [query, setQuery] = useState('');
    const term = useDebouncedValue(query.trim(), 250);
    const bag = { scope, dataState: { ...context.dataState, ...dataState } };
    const source: DataBinding | null = props.tableId ? { kind: 'records', tableId: props.tableId, limit: CANDIDATE_LIMIT } : null;
    const page = resolveBinding(source, bag);
    const rows = asRows(page.value);
    const canFetch = !!context.appId && client;
    const online = available(mode, canFetch, source, page);
    const { search, picked } = online
        ? extraReads(props, rows, term === query.trim() ? term : '', selectedIds) : { search: null, picked: null };
    const matches = resolveBinding(search, bag);
    const current = resolveBinding(picked, bag);
    const options = relationChoices([...rows, ...asRows(matches.value), ...asRows(current.value)], props, scope);
    const local = hasLocalMatch(options, selectedIds, query);
    const searching = online && !!query.trim() && (query.trim() !== term || matches.isLoading);
    return {
        source: canFetch ? source : null, search, picked, options, setQuery, sample: mode !== 'run',
        isLoading: page.isLoading || (!local && searching),
        loadError: page.error || (!local && matches.error) || null,
    };
}
