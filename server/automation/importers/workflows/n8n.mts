/** Convert one-item mappings only. n8n expressions are never evaluated.
 * The small accepted grammar becomes native field references and comparisons.
 * Even an otherwise supported operation drops scripts and request content. */
import { assemble, fieldName, isRow, list, mapRequest, obj } from './review.mts';
import type { Item, Row } from './review.mts';
import { InputError, MAX_ITEMS } from './read.mts';

const PREFIX = 'n8n-nodes-base.';
const MANUAL = PREFIX + 'manualTrigger';
const CONDITION = PREFIX + 'if';
const SET = PREFIX + 'set';
const REQUEST = PREFIX + 'httpRequest';
const STARTS = new Map([
    [MANUAL, 'Manual trigger'], [PREFIX + 'webhook', 'Webhook'], [PREFIX + 'scheduleTrigger', 'Schedule'],
    [PREFIX + 'cron', 'Schedule'], [PREFIX + 'executeWorkflowTrigger', 'Sub-workflow trigger'],
    [PREFIX + 'formTrigger', 'Form trigger'],
]);
const LABELS = new Map([
    ...STARTS, [CONDITION, 'If'], [SET, 'Edit fields'], [REQUEST, 'HTTP request'],
    [PREFIX + 'code', 'Code'], [PREFIX + 'function', 'Function'], [PREFIX + 'merge', 'Merge'],
    [PREFIX + 'switch', 'Switch'], [PREFIX + 'splitInBatches', 'Loop'], [PREFIX + 'wait', 'Wait'],
    [PREFIX + 'stickyNote', 'Note'], [PREFIX + 'slack', 'Slack'], [PREFIX + 'gmail', 'Gmail'],
    [PREFIX + 'googleSheets', 'Google Sheets'], [PREFIX + 'microsoftSharePoint', 'SharePoint'],
]);
type Node = { raw: Row; type: string; item: Item; next: Node[] };

function nodeOf(value: unknown, index: number): Node {
    if (!isRow(value) || typeof value.type !== 'string' || typeof value.name !== 'string') throw new InputError();
    const type = value.type;
    const source = LABELS.get(type) ?? 'Other node';
    const item: Item = { id: 'n' + (index + 1), source, after: [] };
    if (value.credentials) item.connection = source === 'Other node' ? 'n8n connection' : source;
    return { raw: value, type, item, next: [] };
}

function connect(from: Node, links: unknown, byName: Map<unknown, Node>): boolean {
    if (!isRow(links)) return false;
    const branches = list(links.main);
    let supported = Object.keys(links).every(k => k === 'main') && branches.length <= (from.type === CONDITION ? 2 : 1);
    for (const [port, branch] of branches.entries()) {
        if (!Array.isArray(branch) || branch.length > 1) supported = false;
        for (const target of list(branch)) {
            const edge = obj(target);
            const to = byName.get(edge.node);
            if (!to || edge.type !== 'main' || edge.index !== 0) { supported = false; continue; }
            if (to.item.after.length >= MAX_ITEMS) throw new InputError();
            const output = from.type === CONDITION ? (port === 0 ? 'then' : 'else') : undefined;
            to.item.after.push({ id: from.item.id, ...(output ? { branch: output } : {}) });
            from.next.push(to);
        }
    }
    return supported;
}

function wire(nodes: Node[], links: Row) {
    const byName = new Map(nodes.map(node => [node.raw.name, node]));
    let valid = byName.size === nodes.length;
    for (const [name, outputs] of Object.entries(links)) {
        const from = byName.get(name);
        if (!from || !connect(from, outputs, byName)) valid = false;
    }
    return valid && nodes.every(({ type, item }) => item.after.length === (STARTS.has(type) ? 0 : 1));
}

function fieldRef(text: unknown, base: string | null): string | null {
    if (!base || typeof text !== 'string' || text.length > 200) return null;
    const expression = text.trim();
    if (!expression.startsWith('={{') || !expression.endsWith('}}')) return null;
    const value = expression.slice(3, -2).trim();
    if (!value.startsWith('$json.')) return null;
    const names = value.slice(6).split('.');
    return names.every(fieldName) ? base + '.' + names.join('.') : null;
}

function assignments(params: Row, base: string | null) {
    const pairs = list(obj(params.assignments).assignments);
    if (params.includeOtherFields || !pairs.length || pairs.length > 40) return null;
    const fields: Row = {};
    for (const value of pairs) {
        const entry = obj(value);
        const key = entry.name;
        if (!fieldName(key) || Object.hasOwn(fields, key)) return null;
        const path = fieldRef(entry.value, base);
        if (path) fields[key] = { kind: 'ref', path };
        else if (typeof entry.value === 'boolean') fields[key] = { kind: 'literal', value: entry.value };
        else return null;
    }
    return fields;
}

const COMPARISONS = new Map<unknown, string>([['equals', '=='], ['notEquals', '!='], ['gt', '>'], ['gte', '>='], ['lt', '<'], ['lte', '<=']]);
function condition(params: Row, base: string | null): string | null {
    const clauses = list(obj(params.conditions).conditions);
    if (clauses.length !== 1) return null;
    const part = obj(clauses[0]);
    const { type, operation } = obj(part.operator);
    const left = fieldRef(part.leftValue, base);
    if (!left) return null;
    if (type === 'boolean' && (operation === 'true' || operation === 'false')) return left + ' == ' + operation;
    const op = COMPARISONS.get(operation);
    if (!op || type !== 'number') return null;
    const value = part.rightValue;
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 100_000) return null;
    return left + ' ' + op + ' ' + String(value);
}

function convert(node: Node, base: string | null): string | null {
    const { raw, type, item } = node;
    const { id } = item;
    const params = obj(raw.parameters);
    const output = 'steps.' + id + '.output';
    if (raw.disabled || raw.continueOnFail || raw.retryOnFail || raw.onError) {
        item.review = 'Review the disabled state or failure policy before rebuilding this step.';
        return null;
    }
    if (type === REQUEST) {
        mapRequest(item, params.method ?? params.requestMethod ?? 'GET');
        return item.step ? output + '.data' : null;
    }
    if (type === SET) {
        const fields = assignments(params, base);
        if (fields) {
            item.step = { type: 'set', id, fields };
            item.review = 'Check field types and item counts. Literal text and executable expressions are excluded.';
            return output;
        }
        item.review = 'Rebuild assignments containing unsupported expressions, literal text or merged input fields.';
    }
    if (type === CONDITION) {
        const expr = condition(params, base);
        if (expr) {
            item.step = { type: 'condition', id, expr };
            item.review = 'Compare both branches with the original workflow using the same sample values.';
            // n8n passes the incoming item through either branch.
            return base;
        }
    }
    return null;
}

function mapTree(root: Node, count: number) {
    root.item.trigger = true;
    if (root.type !== MANUAL) root.item.review = 'Configure the start event in Bee Flow. The imported draft starts manually.';
    const pending: Array<{ node: Node; base: string | null }> = [{ node: root, base: 'trigger.output' }];
    const seen = new Set<Node>();
    while (pending.length) {
        const current = pending.pop()!;
        const { node, base } = current;
        if (seen.has(node)) return false;
        seen.add(node);
        const nextBase = node === root ? base : convert(node, base);
        if (node.type === CONDITION && node.item.step?.type !== 'condition') return false;
        for (const next of node.next) pending.push({ node: next, base: nextBase });
    }
    return seen.size === count;
}

export function n8nFlow(flow: Row, ordinal: number) {
    const source = list(flow.nodes);
    if (source.length < 1 || source.length > MAX_ITEMS) throw new InputError();
    const nodes = source.map(nodeOf);
    const roots = nodes.filter(node => STARTS.has(node.type));
    const valid = wire(nodes, obj(flow.connections)) && roots.length === 1 && !roots[0].raw.disabled && mapTree(roots[0], nodes.length);
    return assemble('n8n', ordinal, nodes.map(n => n.item), !valid);
}
