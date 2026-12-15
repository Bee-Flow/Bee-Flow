import type { ServerSetting, ServerSettings } from '@/api/queries/serverSettings';
import { currentValue, inherited } from './values';

interface Definition {
    id: 'notes' | 'templates' | 'paper' | 'files' | 'chat' | 'search' | 'mcpIntegrations' | 'mcpStudio' | 'mcpAutomations' | 'mcpCms';
    fields: string[];
    options: Record<string, (number | 'default')[]>;
}

const toggle = { off: [0], on: [1] };
const mib = 1024 ** 2;
// Each option describes a complete, explicit set of targets. Opening the page
// never normalises an installation's existing limits or writes a preset name.
const definitions: Definition[] = [
    { id: 'mcpIntegrations', fields: ['INTEGRATIONS_MCP_ENABLED'], options: toggle },
    { id: 'mcpStudio', fields: ['STUDIO_MCP_ENABLED'], options: toggle },
    { id: 'mcpAutomations', fields: ['AUTOMATION_MCP_ENABLED'], options: toggle },
    { id: 'mcpCms', fields: ['CMS_MCP_ENABLED'], options: toggle },
    { id: 'notes', fields: ['ENABLE_MEETING_NOTES'], options: toggle },
    { id: 'templates', fields: ['ENABLE_TEMPLATES'], options: toggle },
    { id: 'paper', fields: ['DOCUMENT_PAGE_SIZE'], options: { A4: [0], Letter: [1] } },
    {
        id: 'files', fields: ['CHAT_DRAFT_FILE_MAX_BYTES', 'DOCUMENTS_FILE_MAX_MB', 'DRIVE_OPEN_MAX_MB'],
        options: { small: [5 * mib, 25, 50], normal: ['default', 'default', 'default'], large: [25 * mib, 100, 200] },
    },
    {
        id: 'chat', fields: ['DIRECT_CHAT_RPM', 'IMAGE_GEN_RPM', 'CHAT_DRAFT_FILE_RPM'],
        options: { low: [30, 15, 15], normal: ['default', 'default', 'default'], high: [120, 60, 60] },
    },
    {
        id: 'search', fields: ['WEB_SEARCH_IMAGES_PER_SEARCH', 'WEB_SEARCH_SITE_ICONS'],
        options: { text: [0, 0], icons: [0, 1], pictures: ['default', 'default'] },
    },
];

export const basicIdByField: ReadonlyMap<string, BasicId> = new Map(
    definitions.flatMap(def => def.fields.map(name => [name, def.id] as const)),
);

export type BasicId = Definition['id'];
export type Selections = Partial<Record<BasicId, string>>;

function choice(def: Definition, rows: ServerSetting[], pick: string | undefined) {
    const saved = rows.map(row => row.override ?? inherited(row));
    const active = rows.map(currentValue);
    const options = Object.entries(def.options).map(([id, targets]) => ({
        id, values: targets.map((v, i) => v === 'default' ? rows[i].defaultValue : v),
    })).filter(({ values }) => values.length === rows.length &&
        values.every((v, i) => v >= rows[i].min && v <= rows[i].max));
    const selected = options.find(o => o.id === pick);
    const restoring = pick === 'reset';
    const values = restoring ? rows.map(inherited) : selected?.values ?? saved;
    const match = options.find(o => o.values.every((v, i) => v === values[i]));
    const changes = rows.flatMap((row, i) => {
        if (!restoring && saved[i] === values[i]) return [];
        // Never pin an inherited value by creating an unnecessary override.
        const value = restoring || values[i] === inherited(row) ? null : values[i];
        if (row.override === value) return [];
        return [{ row, value, before: saved[i], after: values[i], restart: row.restart && row.active !== value }];
    });
    return { id: def.id, rows, options, selected: match?.id, active, values, changes, restoring };
}

export type BasicChoice = ReturnType<typeof choice>;

function basicChoices(data: ServerSettings, picks: Selections) {
    const index = new Map(data.settings.map(s => [s.name, s]));
    return definitions.flatMap(def => {
        const rows = def.fields.map(name => index.get(name)).filter((s): s is ServerSetting => !!s);
        // Never offer a partial preset when a replica is still being upgraded.
        if (rows.length !== def.fields.length) return [];
        return [choice(def, rows, picks[def.id])];
    });
}

export function selection(data: ServerSettings, picks: Selections) {
    const choices = basicChoices(data, picks);
    const changes = choices.flatMap(c => c.changes);
    const edits = changes.map(({ row, value }) => ({ name: row.name, value }));
    return { choices, changes, edits };
}
