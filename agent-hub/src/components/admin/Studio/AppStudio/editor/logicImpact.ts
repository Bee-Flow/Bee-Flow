import type { TranslateFn } from '@/hooks/useTranslation';
import { isObject, ownAction, actionSites } from '../state/actionSteps';
import type { AppAction, AppDefinition } from '../inspector/appDefinition';
import { describeEffect } from '../inspector/describeEffect';
import type { EffectLookups } from '../inspector/useEffectLookups';
import { isAnalysis } from '../analytics/config';
import type { LogicRow } from './logicRows.types';

export const FILTERS = ['all', 'ai', 'write', 'calculate', 'communication', 'unlinked'] as const;
export type LogicFilter = typeof FILTERS[number];
export type Impact = Exclude<LogicFilter, 'all' | 'unlinked'> | 'read' | 'delete' | 'review' | 'automation';

const WRITES = new Set(['create_record', 'update_record', 'delete_record']);
const COMMUNICATION = new Set(['send_email', 'send_view', 'http_request']);
const REVIEW = new Set(['confirm', 'request_approval', 'await_approval']);
const READS = new Set(['dataset_query', 'kb_query', 'kb_log_query']);
const AI = new Set(['ai_generate', 'ai_extract', 'ai_browse', 'kb_query', 'redact_pdf']);

export function filterWords(t: TranslateFn): Record<LogicFilter | Impact, string> {
    return {
        all: t('studio_logic.filter_all', 'All'),
        ai: t('studio_logic.filter_ai', 'AI'),
        write: t('studio_logic.filter_write', 'Writes data'),
        delete: t('studio_logic.filter_delete', 'Deletes rows'),
        calculate: t('studio_logic.filter_code', 'Calculations'),
        communication: t('studio_logic.filter_send', 'Sends data'),
        unlinked: t('studio_logic.filter_unlinked', 'Not linked'),
        read: t('studio_logic.filter_read', 'Reads data'),
        review: t('studio_logic.filter_review', 'Review'),
        automation: t('studio_logic.filter_automation', 'Automation'),
    };
}

function noteStep(step: AppAction, effects: Set<Impact>) {
    if (AI.has(step.kind)) effects.add('ai');
    if (WRITES.has(step.kind) || isObject(step.writeTo)) effects.add('write');
    if (step.kind === 'delete_record') effects.add('delete');
    if (READS.has(step.kind)) effects.add('read');
    if (COMMUNICATION.has(step.kind)) effects.add('communication');
    if (REVIEW.has(step.kind)) effects.add('review');
    if (step.kind === 'code' || isAnalysis(step.kind)) effects.add('calculate');
    if (step.kind === 'run_automation') effects.add('automation');
}

interface Effects {
    effects: Set<Impact>;
    tables: Set<string>;
    calls: Set<string>;
    purposes: Set<string>;
}

function noteBindings(value: unknown, found: Effects, visited = new Set<unknown>()) {
    if (!value || typeof value !== 'object' || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
        for (const v of value) noteBindings(v, found, visited);
    } else if (isObject(value)) {
        if (value.kind === 'static') return;
        if (typeof value.tableId === 'string' && value.tableId) {
            found.tables.add(value.tableId);
            if (value.kind === 'records' || value.kind === 'record') found.effects.add('read');
        }
        for (const v of Object.values(value)) noteBindings(v, found, visited);
    }
}

/** Possible effects of the whole action, even in a branch, a failure handler or another action. No values are executed. */
export function actionEffects(id: string, definition: AppDefinition): Effects {
    const found: Effects = { effects: new Set(), tables: new Set(), calls: new Set(), purposes: new Set() };
    const pending = new Set([id]);
    for (const key of pending) {
        const action = ownAction(definition.actions, key);
        noteBindings(action, found);
        for (const { step } of actionSites(action)) {
            noteStep(step, found.effects);
            if (step.kind === 'code' && typeof step.purpose === 'string' && step.purpose.trim()) found.purposes.add(step.purpose.trim());
            if (step.kind === 'call_action' && typeof step.actionId === 'string' && step.actionId) {
                pending.add(step.actionId);
                found.calls.add(step.actionId);
            }
        }
    }
    return found;
}

export type ActionRow = LogicRow & {
    impacts: Impact[];
    tableNames: string[];
    calls: string[];
    purposes: string[];
};

function actionSummary(row: LogicRow, definition: AppDefinition, lookups: EffectLookups, t: TranslateFn) {
    if (!row.actionId || row.actionKind !== 'sequence') return row.what;
    const first = ownAction(definition.actions, row.actionId)?.steps?.[0];
    if (isObject(first) && first.kind === 'code' && typeof first.purpose === 'string' && first.purpose.trim()) {
        return first.purpose.trim();
    }
    return describeEffect(row.actionId, definition, { ...lookups, t }).text;
}

function visibleEffects(row: LogicRow, found: Effects | null | undefined, lookups: EffectLookups) {
    const tables = found?.tables ?? new Set(row.tableIds);
    const impacts = found ? [...found.effects] : [];
    if (row.descriptive && tables.size) impacts.push('read');
    if (row.kind === 'automation') impacts.push('automation');
    return {
        impacts,
        tableNames: [...tables].map(table => lookups.tableName(table)).filter((name): name is string => !!name),
        calls: [...(found?.calls ?? [])],
        purposes: [...(found?.purposes ?? [])],
    };
}

export function describeRows(rows: LogicRow[], definition: AppDefinition, lookups: EffectLookups, t: TranslateFn): ActionRow[] {
    const cache = new Map<string, Effects>();
    return rows.map((row) => {
        const id = row.actionId;
        if (id && !cache.has(id)) cache.set(id, actionEffects(id, definition));
        const found = id ? cache.get(id) : null;
        return {
            ...row,
            when: row.parentActionId
                ? t('studio_logic.called_from', 'Another action · {action}', { action: describeEffect(row.parentActionId, definition, { ...lookups, t }).text })
                : row.when,
            what: actionSummary(row, definition, lookups, t),
            ...visibleEffects(row, found, lookups),
        };
    });
}

export function matchesFilter(row: ActionRow, filter: LogicFilter): boolean {
    if (filter === 'all') return true;
    if (filter === 'unlinked') return !row.wired || !!row.actionId && !row.actionKind;
    return row.impacts.includes(filter);
}

export function searchRows(rows: ActionRow[], search: string, words: Record<Impact, string>) {
    const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return rows;
    return rows.filter((row) => {
        const text = [row.screenName, row.surfaceLabel, row.what, row.when, row.nodeType, row.event,
            ...row.impacts.map(effect => words[effect]), ...row.tableNames, ...row.purposes].join(' ').toLocaleLowerCase();
        return terms.every(term => text.includes(term));
    });
}

export function groupRows(rows: ActionRow[]) {
    const groups = new Map<string, { key: string; name: string; rows: ActionRow[] }>();
    for (const row of rows) {
        const key = row.screenId || '__app__';
        if (!groups.has(key)) groups.set(key, { key, name: row.screenName || '', rows: [] });
        groups.get(key)?.rows.push(row);
    }
    return [...groups.values()];
}
