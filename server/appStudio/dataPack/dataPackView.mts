/**
 * Which view of the Data area is in front of the person, and the small tool pack the assistant gets
 * there instead of the whole builder menu.
 *
 *   const view = dataViewOf(editorContext);          // null outside the Data area
 *   const names = dataPackToolNames(view, message);  // the view's pack, plus one routed by the words of the request
 *   const tools = dataPackMenu(TOOL_SCHEMAS, names); // the schemas of those tools, one frozen array per pack
 *
 * The packs are selections of the builder's existing tools (each a read, a check or a change the
 * person confirms). The editor tells the server where it is with `context.dataView` (the Data
 * area's tab: tables, sources, models, map, variables); without it the turn is the builder's as
 * before. Within the Data area the query editor's "Edit" on a step adds kind 'recipeStep' with the
 * table. Variables belong to the screens, so that tab keeps the whole builder.
 *
 * ROUTING. A request that reaches beyond the view ("revenue per month" asked on the Tables tab)
 * adds one more pack, chosen by its words; the menu never grows past DATA_PACK_MAX_TOOLS. A route
 * may belong to some views only: the speed tools (how fast a model table answers, a proposed index)
 * join only in front of a model table, and they come first so the words of a speed question win.
 *
 * Prompt-cache discipline: the same pack is the same frozen array every turn, in the order of the
 * full menu, so the tools part of the cached front stays byte-stable while the person stays in a view.
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The views of the Data area that have their own pack. */
export type DataView = 'tables' | 'table' | 'measures' | 'links' | 'sources';

/** The Data area's tabs as the editor names them (agent-hub EditorViews.tsx DataView). */
export const DATA_TABS: ReadonlySet<string> = new Set(['tables', 'sources', 'models', 'map', 'variables']);

/** The ceiling of tools in one data turn. */
export const DATA_PACK_MAX_TOOLS = 8;

const READ = 'app_get_data_model';

/** Each view's pack, most important first. */
export const DATA_PACKS: Readonly<Record<DataView, readonly string[]>> = Object.freeze({
    tables: Object.freeze([READ, 'app_query_data', 'app_upsert_table', 'app_set_recipe', 'app_list_data_runs']),
    table: Object.freeze([READ, 'app_preview_recipe', 'app_propose_column', 'app_set_recipe', 'app_query_data', 'app_upsert_table', 'app_model_shape', 'app_propose_model']),
    measures: Object.freeze([READ, 'app_query_measures', 'app_upsert_measure', 'app_set_calendar', 'app_upsert_measure_dataset']),
    links: Object.freeze([READ, 'app_query_data', 'app_upsert_table', 'app_preview_recipe', 'app_propose_column']),
    sources: Object.freeze([READ, 'app_inspect_source', 'app_upsert_source', 'app_run_data_job', 'app_list_data_runs', 'app_query_data']),
});

/** The packs a request may add, and the words (English and Dutch) that call for each. */
const ROUTES: ReadonlyArray<{ tools: readonly string[]; words: readonly string[]; views?: readonly DataView[]; replaceTail?: boolean }> = Object.freeze([
    {
        // How fast a model table answers: only where a model table is in front (its Speed panel is there).
        tools: ['app_table_speed', 'app_propose_speed'],
        words: ['slow', 'fast', 'speed', 'index', 'takes long', 'traag', 'snel', 'snelheid', 'duurt lang'],
        views: ['table'],
        // The table pack is already full. Trade the last two modelling tools for the speed pair.
        replaceTail: true,
    },
    {
        // Offer the existing owner tool only for sample rows requested in the app table views.
        tools: ['app_seed_records'],
        views: ['tables', 'links'],
        words: ['example row', 'sample row', 'demo row', 'test row', 'example record', 'sample record', 'demo record',
            'sample data', 'test data', 'demo data', 'example data', 'fictional', 'seed data', 'mock data', 'dummy data',
            'voorbeeldrij', 'voorbeeldregel', 'voorbeeldrecord', 'voorbeelddata', 'voorbeeldgegevens', 'voorbeelden in', 'testrij',
            'demogegevens', 'testgegevens', 'demodata', 'testdata', 'fictie', 'nepdata'],
    },
    {
        tools: ['app_inspect_source', 'app_upsert_source', 'app_run_data_job'],
        views: ['tables'],
        words: ['data source', 'connect a', 'load a file', 'import csv', 'gegevensbron', 'bron koppelen', 'bestand laden', 'bron toevoegen'],
    },
    {
        tools: ['app_query_measures', 'app_upsert_measure', 'app_set_calendar'],
        words: ['measure', 'revenue', 'total', 'per month', 'per week', 'per year', 'last year', 'year to date', 'average', 'kpi', 'calendar',
            'maatstaf', 'omzet', 'totaal', 'per maand', 'per week', 'per jaar', 'vorig jaar', 'gemiddeld', 'kalender'],
    },
    {
        tools: ['app_preview_recipe', 'app_propose_column', 'app_set_recipe'],
        words: ['column', 'step', 'formula', 'split', 'clean', 'tidy', 'without vat', 'excl', 'kolom', 'stap', 'formule', 'splits', 'opschonen', 'zonder btw'],
    },
    {
        tools: ['app_query_data', 'app_upsert_table'],
        words: ['table', 'link', 'relation', 'match', 'tabel', 'koppel', 'relatie'],
    },
    {
        // On the list of tables the pair that makes a flat table into a model joins when asked for.
        tools: ['app_model_shape', 'app_propose_model'],
        views: ['tables'],
        words: ['model', 'flat', 'normali', 'dimension', 'repeat', 'plat', 'dimensie', 'herhaal'],
    },
]);

/**
 * The view of the Data area the context points at, or null when the person is not in the Data
 * area (or on its Variables tab, which belongs to the screens).
 */
export function dataViewOf(context: unknown): DataView | null {
    if (!isObject(context)) return null;
    const tab = typeof context.dataView === 'string' && DATA_TABS.has(context.dataView) ? context.dataView : null;
    if (tab === null || tab === 'variables') return null;
    if (context.kind === 'recipeStep' || typeof context.tableId === 'string') return 'table';
    if (typeof context.measureId === 'string' || tab === 'models') return 'measures';
    if (typeof context.sourceId === 'string' || tab === 'sources') return 'sources';
    if (tab === 'map') return 'links';
    return 'tables';
}

const lower = (v: unknown): string => (typeof v === 'string' ? v.toLowerCase() : '');

/** The tool names of a turn in `view`: its pack, then the packs the request's words call for, at most DATA_PACK_MAX_TOOLS. */
export function dataPackToolNames(view: DataView, message: unknown = ''): string[] {
    const text = lower(message);
    const names = [...DATA_PACKS[view]];
    for (const route of ROUTES) {
        if ((route.views && !route.views.includes(view)) || !route.words.some((w) => text.includes(w))) continue;
        if (route.replaceTail) names.splice(DATA_PACK_MAX_TOOLS - route.tools.length);
        for (const n of route.tools) if (!names.includes(n) && names.length < DATA_PACK_MAX_TOOLS) names.push(n);
    }
    return names;
}

type Tool = { function?: { name?: string } };
const nameOf = (t: unknown): string => String((t as Tool | null)?.function?.name ?? '');

const packs = new WeakMap<readonly unknown[], Map<string, readonly unknown[]>>();

/**
 * The schemas of `names` out of `all`, in the order of `all`: one frozen array per (list, names),
 * the same object every turn. A name `all` does not have (a switch took it off the menu) is left out.
 */
export function dataPackMenu<T>(all: readonly T[], names: readonly string[]): readonly T[] {
    const key = [...names].sort().join(',');
    let byKey = packs.get(all);
    const hit = byKey?.get(key);
    if (hit) return hit as readonly T[];
    const wanted = new Set(names);
    const frozen = Object.freeze(all.filter((t) => wanted.has(nameOf(t))));
    if (!byKey) {
        byKey = new Map();
        packs.set(all, byKey);
    }
    byKey.set(key, frozen);
    return frozen;
}
