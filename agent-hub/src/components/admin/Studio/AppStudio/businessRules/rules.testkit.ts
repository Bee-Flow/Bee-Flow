import { createRequire } from 'node:module';
import type { DataModel } from '../tables/tablesManagerModel';
import type { RulePreview, RuleSet, Snapshot, Total } from './rules';
import { appRoles, ownedTables } from './rules';
import type { Context } from './ruleValidation';

const require = createRequire(import.meta.url);
const { businessRuleErrors } = require('../../../../../../../server/stores/lib/businessRules/validate.mts');
const { previewPolicy, prepareRuleSave } = require('../../../../../../../server/stores/lib/businessRules/lifecycle.mts');

export const mainId = 'tbl_main';
export const childId = 'tbl_details';
export const base = { tableId: mainId, id: 'rule_a1', name: 'Maximum amount', message: 'Reduce the amount.' };
export const total: Total = { ...base, kind: 'total', field: 'value', limit: 50 };

export function snapshot(businessRules?: RuleSet): Snapshot {
    return {
        modelVersion: 7,
        model: {
            modelVersion: 3,
            roles: [{ key: 'manager', label: 'Manager' }, { key: 'member', label: 'Member' }],
            roleMapping: { default: 'member', byGroup: {} },
            tables: [
                { id: mainId, key: 'entries', name: 'Entries', fields: [
                    { key: 'value', name: 'Amount', type: 'number' },
                    { key: 'cap', name: 'Maximum', type: 'number' },
                    { key: 'category', name: 'Category', type: 'text' },
                    { key: 'state', name: 'State', type: 'select', options: ['Pending', 'Accepted', 'Final'] },
                    { key: 'day', type: 'date' }, { key: 'stamp', type: 'datetime' },
                    { key: 'computed', name: 'Stored amount', type: 'computed', computed: { type: 'number', stored: true } },
                    { key: 'temporary', name: 'Live preview', type: 'computed', computed: { type: 'number', stored: false } },
                    { key: 'multi', type: 'relation', name: 'Many', relation: { table: childId, many: true } },
                ] },
                { id: childId, key: 'details', name: 'Details', fields: [
                    { key: 'parent', name: 'Entry', type: 'relation', relation: { table: mainId } },
                    { key: 'amount', name: 'Line value', type: 'number' },
                ] },
                { id: 'tbl_linked', key: 'external', source: { kind: 'datatable', datatableId: 'data1', mode: 'readwrite' }, name: 'External' },
                { id: 'tbl_loaded', key: 'loaded', layer: 'raw', name: 'Loaded' },
            ],
            ...(businessRules && { businessRules }),
        },
    };
}

export function context(model: DataModel): Context {
    const t: Context['t'] = (_key, fallback) => String(fallback);
    return { t, roles: appRoles(model, t), tables: ownedTables(model) };
}

// Use the server's actual shape checks, example execution and activation preconditions.
// Tracking stored revisions and returning preview conflicts is the test transport's job.
export const errors = (s: Snapshot): string[] => businessRuleErrors(s.model);
export function preview(s: Snapshot): RulePreview {
    return { tests: previewPolicy(s.model).tests, conflicts: [] };
}
export function promote(s: Snapshot): { settings?: RuleSet; error?: string } {
    return prepareRuleSave(s.model, s.model, {
        actorId: 'owner', ownerId: 'owner', activate: true, expectedVersion: s.modelVersion, currentVersion: s.modelVersion,
    });
}
