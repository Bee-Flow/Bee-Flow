/** A subset of the tools the private chat already offers this person.
 * No general request, external services, subprocesses, browser or file upload.
 * Never use a schema description that says an action was already approved. */
import { createRequire } from 'node:module';
import { z } from 'zod';
import { prerequisites } from './oneSpaceDestination.mts';
import { EXTRA_FIELDS } from './oneSpaceFields.mts';
import { pageLine, type ToolPage } from '../../../core/conversation/oneSpacePage.mts';

const nodeRequire = createRequire(import.meta.url);
type Shape = { type?: string; description?: string; enum?: unknown[] };
type Fields = Record<string, Shape>;
type FunctionTool = {
    name: string;
    description?: string;
    parameters?: { properties?: Fields; required?: string[] };
};
type NativeTool = { function?: FunctionTool };

export const changeLabels = new Map([
    ['nextcloud_talk_send_message', 'Send a Talk message'],
    ['nextcloud_notes_create', 'Create a note'], ['nextcloud_notes_append', 'Append to a note'],
    ['nextcloud_notes_update', 'Update a note'], ['nextcloud_notes_delete', 'Delete a note'],
    ['nextcloud_tasks_create', 'Create a task'], ['nextcloud_tasks_update', 'Update a task'],
    ['nextcloud_tasks_complete', 'Complete a task'], ['nextcloud_tasks_delete', 'Delete a task'],
    ['nextcloud_deck_create_card', 'Create a card'], ['nextcloud_deck_update_card', 'Update a card'],
    ['nextcloud_deck_create_stack', 'Create a list'], ['nextcloud_deck_archive_card', 'Archive a card'],
    ['nextcloud_deck_delete_card', 'Delete a card'], ['nextcloud_deck_add_comment', 'Comment on a card'],
    ['nextcloud_calendar_create_event', 'Create an event without invitations'], ['nextcloud_create_folder', 'Create a folder'],
    ['nextcloud_mail_set_flags', 'Update a message flag'], ['nextcloud_mail_move', 'Move a message'],
]);
// A read classification alone is insufficient. nextcloud_direct_link, for
// example, creates a temporary download grant. List only reviewed operations.
const readable = new Set([
    'list_files', 'search_files', 'read_file', 'file_info', 'folder_tree', 'list_file_comments',
    'list_tags', 'find_files_by_tag', 'list_trash', 'list_versions', 'search', 'list_groups', 'get_user',
    'talk_list_rooms', 'talk_get_room', 'talk_list_messages', 'talk_search_messages',
    'activity_list', 'activity_list_for_file', 'notifications_list', 'status_get',
    'mail_list_accounts', 'mail_list_mailboxes', 'mail_search', 'mail_read',
    'calendar_list', 'calendar_list_events', 'calendar_search_events', 'calendar_get_event',
    'contacts_list_addressbooks', 'contacts_list', 'contacts_search', 'contacts_get',
    'deck_list_boards', 'deck_get_board', 'deck_list_stacks', 'deck_list_cards',
    'deck_search_cards', 'deck_get_card', 'deck_list_comments',
    'tasks_list_lists', 'tasks_list', 'tasks_search', 'tasks_get',
    'tables_list', 'tables_list_columns', 'tables_list_rows',
    'notes_list', 'notes_search', 'notes_get', 'notes_list_categories',
    'forms_list', 'forms_get', 'forms_get_submissions', 'teams_list', 'teams_get', 'teams_list_members',
].map(suffix => 'nextcloud_' + suffix));

function allowed(name: string): boolean {
    if (changeLabels.has(name)) return true;
    if (!readable.has(name)) return false;
    const { effectOf } = nodeRequire('../../../core/automationModel/sideEffectMap.js') as typeof import('../../../core/automationModel/sideEffectMap.js');
    return effectOf(name) === 'reads';
}

const text = { type: 'string' };
const askApproval = {
    type: 'boolean',
    description: 'Set true to request a fresh human decision for this step, even with Full access. Use for uncertain or unexpected consequences.',
};
const room = { ...text, description: 'Private room reference returned by nextcloud_talk_list_rooms this turn.' };
const talkFields: Record<string, Fields> = {
    nextcloud_talk_list_rooms: { query: { ...text, description: 'Optional name or part of a name to find.' } },
    nextcloud_talk_get_room: { token: room },
    nextcloud_talk_list_messages: { token: room, limit: { type: 'integer' } },
    nextcloud_talk_search_messages: { query: text, limit: { type: 'integer' } },
    nextcloud_talk_send_message: { token: room, message: { ...text, description: 'Exact plain text for review, up to 300 characters.' } },
};

function definition(name: string, description: string, properties: Fields, required: string[] = []) {
    const parameters = { type: 'object', additionalProperties: false, properties, required };
    return { type: 'function', function: { name, description, parameters } };
}
export type Tool = ReturnType<typeof definition>;

function scalarProperties(fn: FunctionTool): Fields {
    const { name } = fn;
    const fields = { ...fn.parameters?.properties };
    delete fields.askApproval;
    // Tables also accept a title. Use a single numeric identity for a lookup.
    if (name.startsWith('nextcloud_tables_') && fields.tableId) fields.tableId = { type: 'integer', description: 'Numeric id from nextcloud_tables_list.' };
    if (name === 'nextcloud_calendar_create_event') fields.end = { type: 'string', description: 'Required end time with offset, or end date for an all-day event.' };
    return talkFields[name] ?? Object.fromEntries(
        Object.entries(fields).filter(([key, field]) =>
            ['string', 'integer', 'number', 'boolean'].includes(field?.type ?? '') && !/password|secret|token|url|href|html|binary|base64/i.test(key)),
    );
}

/** Only original scalar arguments. Neither links nor an alternate request
 * shape may smuggle an operation past a review of its exact arguments. */
function nativeDefinition(item: NativeTool): Tool | null {
    const fn = item.function;
    if (!fn || !allowed(fn.name)) return null;
    const name = fn.name;
    const properties = scalarProperties(fn);
    const required = name === 'nextcloud_talk_send_message' ? ['token', 'message'] : fn.parameters?.required ?? [];
    const need = name === 'nextcloud_calendar_create_event' ? ['calendar', 'summary', 'start', 'end'] : required;
    if (!need.every(key => Object.hasOwn(properties, key))) return null;
    const label = changeLabels.get(name);
    const description = label ? label + '. Prepares one change for review. It does not execute here.'
        : name === 'nextcloud_talk_list_rooms' ? 'Find accessible Talk conversations by name. Call first to obtain room references.'
        : fn.description || name.replaceAll('_', ' ');
    return definition(name, description, properties, need);
}

function addNative(tools: Map<string, Tool>, item: NativeTool, page?: ToolPage) {
    const tool = nativeDefinition(item);
    if (!tool) return;
    const { name, parameters } = tool.function;
    if (page?.app === 'planner' && name.startsWith('nextcloud_deck_')) return;
    if (page?.flow && changeLabels.has(name)) parameters.properties = { ...parameters.properties, askApproval };
    tools.set(name, tool);
}

export function nativeCatalog(eager: unknown[], lazy?: unknown, page?: ToolPage): Map<string, Tool> {
    const candidates = [...eager];
    // Lazy groups were already filtered by the ordinary tool stack.
    if (lazy instanceof Map) for (const entry of lazy.values()) if (Array.isArray(entry?.tools)) candidates.push(...entry.tools);
    const tools = new Map<string, Tool>();
    for (const candidate of candidates) addNative(tools, candidate as NativeTool, page);
    // A user must be able to verify the current recipient by room name.
    for (const [operation, read] of prerequisites) if (!tools.has(read)) tools.delete(operation);
    return tools;
}

const scalar = (type: string | undefined): z.ZodType => {
    if (type === 'integer') return z.number().int();
    if (type === 'number') return z.number().finite();
    if (type === 'boolean') return z.boolean();
    return pageLine(300);
};

export function checkedArguments(tool: Tool, value: unknown): Record<string, unknown> | null {
    const { properties, required } = tool.function.parameters;
    const shape: Record<string, z.ZodType> = {};
    for (const [key, field] of Object.entries(properties)) {
        const rule = scalar(field.type).refine(v => !field.enum || field.enum.includes(v));
        shape[key] = required.includes(key) ? rule : rule.optional();
    }
    const result = z.strictObject(shape).safeParse(value);
    if (!result.success || Object.keys(result.data).length > 12) return null;
    return result.data;
}

const nextFields = {
    type: 'array', minItems: 1, maxItems: EXTRA_FIELDS,
    description: 'Optional additional visible field_ controls from the same form, in order. Never include submit, navigation or a different form. Each change uses a separate host decision.',
    items: { type: 'object', additionalProperties: false, required: ['controlId'], properties: { controlId: text, value: text, askApproval } },
};

export function pageDefinitions(hasControls: boolean, flow = false): Tool[] {
    const tools = [definition('onespace_find', 'Find visible items and controls on the latest shared screen, including unfamiliar apps. For a card or task, locate its exact title and editor before editing or verifying. Omit query to inspect controls.', { query: text })];
    if (hasControls) tools.push(definition('onespace_action',
        'Start with a current controlId. Activate a button, tab, scroll control or choice. For fill give one plain line up to 500 characters, one checklist item, an exact visible option label, or a YYYY-MM-DD date as instructed. Omit value for focus and activate. Recheck the latest screen before editing again or claiming success.',
        { controlId: text, value: text, ...(flow ? { askApproval, nextFields } : {}) }, ['controlId']));
    return tools;
}
