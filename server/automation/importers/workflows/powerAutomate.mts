/** Power Automate cloud definitions. Nested scopes and non-success runAfter
 * rules remain an inventory; flattening them into an executable chain would
 * discard their control semantics. Connector IDs are matched to known labels.
 * The raw identifiers can name people, environments and connection accounts. */
import { assemble, fieldName, isRow, list, mapRequest, obj } from './review.mts';
import type { Item, Row } from './review.mts';
import { InputError, MAX_ITEMS } from './read.mts';

const CONNECTORS = new Map([
    ['shared_sharepointonline', 'SharePoint'], ['shared_teams', 'Microsoft Teams'],
    ['shared_office365', 'Office 365 Outlook'], ['shared_office365users', 'Office 365 Users'],
    ['shared_onedriveforbusiness', 'OneDrive for Business'], ['shared_excelonlinebusiness', 'Excel Online'],
    ['shared_commondataserviceforapps', 'Dataverse'], ['shared_commondataservice', 'Dataverse'],
    ['shared_approvals', 'Approvals'], ['shared_planner', 'Planner'], ['shared_sql', 'SQL Server'],
    ['shared_microsoftforms', 'Microsoft Forms'], ['shared_gmail', 'Gmail'], ['shared_slack', 'Slack'],
    ['shared_trello', 'Trello'], ['shared_salesforce', 'Salesforce'], ['shared_outlook', 'Outlook.com'],
]);

const TYPES = new Map<unknown, string>([
    ['If', 'Condition'], ['Foreach', 'Apply to each'], ['Until', 'Do until'], ['Scope', 'Scope'],
    ['Compose', 'Compose'], ['Switch', 'Switch'], ['Http', 'HTTP'], ['Request', 'Request'],
    ['InitializeVariable', 'Initialize variable'], ['SetVariable', 'Set variable'], ['Wait', 'Delay'],
    ['Recurrence', 'Recurrence'], ['Response', 'Response'], ['ParseJson', 'Parse JSON'],
    ['Select', 'Select'], ['Query', 'Filter array'], ['Workflow', 'Child flow'], ['Terminate', 'Terminate'],
]);

function connectionFor(raw: Row): string | undefined {
    const host = obj(obj(raw.inputs).host);
    if (!raw.type || typeof raw.type !== 'string') return undefined;
    if (!raw.type.includes('Connection') && !host.apiId) return undefined;
    for (const candidate of [host.apiId, host.connectionName, host.connectionReferenceName]) {
        if (typeof candidate !== 'string') continue;
        const key = candidate.toLowerCase().split('/').at(-1) ?? '';
        const match = CONNECTORS.get(key);
        if (match) return match;
    }
    return 'Other connector';
}

function composeField(input: unknown): string | null {
    if (typeof input !== 'string' || input.length > 100) return null;
    const prefix = "@triggerBody()?['";
    if (!input.startsWith(prefix) || !input.endsWith("']")) return null;
    const key = input.slice(prefix.length, -2);
    return fieldName(key) ? key : null;
}

function mapAction(item: Item, raw: Row) {
    if (raw.type === 'Http') mapRequest(item, obj(raw.inputs).method);
    if (raw.type === 'Compose') {
        const field = composeField(raw.inputs);
        if (field) {
            item.step = { type: 'set', id: item.id, fields: { value: { kind: 'ref', path: 'trigger.output.' + field } } };
            item.review = 'Check the manual input. This Compose result is available as value.';
        }
    }
    if (item.connection) item.review = 'Choose a Bee Flow action and connect the account again.';
}

interface Context { items: Item[]; inventory: boolean; outgoing: Set<string> }

function add(ctx: Context, raw: Row, trigger = false): Item {
    if (ctx.items.length >= MAX_ITEMS) throw new InputError();
    const connection = connectionFor(raw);
    const source = connection ?? TYPES.get(raw.type) ?? 'Other action';
    const item: Item = { id: 'a' + (ctx.items.length + 1), source, after: [] };
    if (connection) item.connection = connection;
    if (trigger) {
        item.trigger = true;
        item.source += ' trigger';
        if (raw.type !== 'Request' || raw.kind !== 'Button') item.review = 'Rebuild this trigger. The draft starts manually.';
    } else mapAction(item, raw);
    ctx.items.push(item);
    return item;
}

function dependencies(ctx: Context, item: Item, raw: Row, siblings: Map<string, Item>, parent: Item) {
    const after = Object.entries(obj(raw.runAfter));
    if (!after.length) item.after.push({ id: parent.id });
    if (after.length > MAX_ITEMS) throw new InputError();
    if (after.length > 1 || (raw.runAfter !== undefined && !isRow(raw.runAfter))) ctx.inventory = true;
    for (const [name, statuses] of after) {
        const dependency = siblings.get(name);
        if (dependency) item.after.push({ id: dependency.id });
        const on = list(statuses);
        if (!dependency || on.length !== 1 || on[0] !== 'Succeeded') {
            ctx.inventory = true;
            item.review = 'Rebuild and verify the run-after conditions, including any error or timeout handling.';
        }
    }
    for (const ref of item.after) {
        if (ctx.outgoing.has(ref.id)) ctx.inventory = true;
        ctx.outgoing.add(ref.id);
    }
}

function nested(raw: Row): unknown[] {
    const result = [raw.actions, obj(raw.else).actions, obj(raw.default).actions];
    for (const branch of Object.values(obj(raw.cases))) {
        if (result.length > MAX_ITEMS) throw new InputError();
        result.push(obj(branch).actions);
    }
    return result.filter(actions => actions !== undefined);
}

function visit(ctx: Context, actions: Row, parent: Item, depth: number) {
    if (depth > 20) throw new InputError();
    const entries = Object.entries(actions);
    if (entries.length > MAX_ITEMS) throw new InputError();
    const siblings = new Map<string, Item>();
    for (const [name, value] of entries) {
        if (!isRow(value) || typeof value.type !== 'string') throw new InputError();
        siblings.set(name, add(ctx, value));
    }
    for (const [name, value] of entries) {
        const item = siblings.get(name)!;
        const raw = obj(value);
        dependencies(ctx, item, raw, siblings, parent);
        for (const branch of nested(raw)) {
            ctx.inventory = true;
            if (!isRow(branch)) throw new InputError();
            visit(ctx, branch, item, depth + 1);
        }
    }
}

export function powerFlow(flow: Row, ordinal: number) {
    const triggers = Object.values(obj(flow.triggers));
    if (!triggers.length || triggers.length > MAX_ITEMS) throw new InputError();
    const ctx: Context = { items: [], inventory: triggers.length !== 1, outgoing: new Set() };
    for (const trigger of triggers) {
        if (!isRow(trigger) || typeof trigger.type !== 'string') throw new InputError();
        add(ctx, trigger, true);
    }
    visit(ctx, obj(flow.actions), ctx.items[0], 0);
    return assemble('power_automate', ordinal, ctx.items, ctx.inventory);
}
