/**
 * The converters build a fresh definition from a small vocabulary. Every
 * source node gets a report row even if it cannot be made into a step. Keep
 * ordinals instead of user names, ids and file paths, which can carry private
 * content. Never keep source scripts, examples or untrusted strings in notes.
 */
import { createRequire } from 'node:module';
import { ReportBuilder } from '../windmill/report.mts';
import type { ModuleEntry } from '../windmill/report.mts';
import type { Step, Edge } from '../windmill/context.mts';

const nodeRequire = createRequire(import.meta.url);
const { validateDefinition } = nodeRequire('../../validate') as {
    validateDefinition(definition: unknown): { errors: Array<{ code: string }> };
};

export type Row = Record<string, unknown>;
export type Format = 'n8n' | 'power_automate';
export type Dependency = { id: string; branch?: 'then' | 'else' };
export interface Item {
    id: string;
    source: string;
    after: Dependency[];
    connection?: string;
    /** Only the single manual trigger of a supported graph uses this flag. */
    trigger?: boolean;
    step?: Step;
    review?: string;
}

export function isRow(v: unknown): v is Row {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}
export const obj = (v: unknown): Row => isRow(v) ? v : {};
export const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];

// Field names are the only text coming from a source expression. Restrict
// their grammar before assembling a Bee Flow reference or comparison.
const reserved = new Set(['constructor', '__proto__', 'prototype', 'key', 'auth', 'sig', 'secrets']);
const sensitive = ['secret', 'token', 'password', 'credential', 'authorization', 'apikey', 'cookie', 'signature'];
export function fieldName(v: unknown): v is string {
    if (typeof v !== 'string' || v.length === 0 || v.length > 40) return false;
    const name = v.toLowerCase();
    const letters = 'abcdefghijklmnopqrstuvwxyz_';
    const flat = name.replaceAll('_', '');
    if (reserved.has(name) || sensitive.some(key => flat.includes(key))) return false;
    return letters.includes(name[0]) && [...name].every(c => (letters + '0123456789').includes(c));
}

/** Transport servers and request content are deliberately not copied, even
 * for a GET. A bare scheme cannot be fetched, and must be completed first. */
export function mapRequest(item: Item, method: unknown) {
    const verb = typeof method === 'string' ? method.toUpperCase() : '';
    if (!['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(verb)) return;
    item.source = 'HTTP ' + verb;
    item.step = { id: item.id, type: 'http_request', method: verb, url: 'https://',
        encodeUrlValues: true, acceptedStatuses: '200-299', blockPrivateTargets: true };
    item.review = 'Enter the endpoint, request parameters and any saved credential. Check the response mapping.';
}

const FALLBACK = 'Rebuild the dependencies and branch rules shown in the import report.';
const UNSUPPORTED = 'Replace the stop with a native step. Check its inputs and outputs against the original.';

function record(report: ReportBuilder, item: Item, inventory: boolean) {
    const { id, source, after, connection, step, trigger } = item;
    const converted = !inventory && (trigger || !!step);
    const title = id + ' · ' + source;
    let reason = 'Converted';
    if (!converted) reason = inventory ? FALLBACK : UNSUPPORTED;
    const status = !converted ? 'unsupported' : item.review ? 'shim' : 'mapped';
    const entry: ModuleEntry & { after: Dependency[] } = {
        wmId: id, summary: title, source, status, reason: item.review ?? reason, after,
        confidence: status === 'mapped' ? 'high' : 'low',
        stepIds: inventory ? [] : [trigger ? 'trg' : id],
    };
    report.module(entry);
    if (connection) report.connection('resource', connection, id);
    if (status !== 'mapped') {
        report.ai({ wmId: id, stepId: inventory || trigger ? null : id, title, why: entry.reason });
    }
}

function graphOf(items: Item[], inventory: boolean) {
    const trigger = { id: 'trg', type: 'trigger', kind: 'manual' };
    const steps: Step[] = [];
    const edges: Edge[] = [];
    const start = items.find(i => i.trigger)?.id;
    if (!inventory) {
        for (const item of items) {
            if (item.trigger) continue;
            const label = item.id + ' · ' + item.source;
            steps.push(item.step ? { ...item.step, label }
                : { id: item.id, type: 'stop_error', label, message: item.review || UNSUPPORTED });
            for (const { id, branch } of item.after) {
                edges.push({ from: id === start ? 'trg' : id, to: item.id, ...(branch ? { label: branch } : {}) });
            }
        }
    }
    if (!steps.length) {
        steps.push({ id: 'review', type: 'stop_error', label: 'Review import', message: FALLBACK });
        edges.push({ from: 'trg', to: 'review' });
    }
    return { schemaVersion: 2, trigger, steps, edges };
}

/** When the topology cannot be preserved, do not invent a linear sequence
 * through skipped actions. The report remains a complete inventory. */
export function assemble(kind: Format, ordinal: number, items: Item[], inventory = false): Record<string, unknown> {
    const flowPath = kind + '-' + ordinal;
    const title = (kind === 'n8n' ? 'n8n workflow ' : 'Power Automate flow ') + ordinal;
    const report = new ReportBuilder(flowPath);
    const reviewOnly = inventory || items.length < 2;
    const definition = graphOf(items, reviewOnly);
    const errors = validateDefinition(definition).errors.map(e => e.code);
    if (errors.length && !reviewOnly) return assemble(kind, ordinal, items, true);
    report.warn('secret_removed', 'The draft starts manually. Connect accounts again and compare test cases before turning it on.');
    if (reviewOnly) {
        report.warn('not_migrated', 'Only an inventory was possible. The draft stops until you rebuild its graph.');
        report.ai({ wmId: 'graph', stepId: 'review', title: 'Rebuild the workflow', why: FALLBACK });
    }
    for (const item of items) record(report, item, reviewOnly);
    return {
        flowPath, title, envelope: {
            format: 'beeflow.automation', schemaVersion: 1,
            automation: { title, description: '', triggerType: 'manual', definition },
        },
        report: { ...report.finish(), validation: { errors } },
    };
}
