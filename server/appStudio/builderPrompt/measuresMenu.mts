/**
 * What the AI builder is offered for the numbers of the data model in one turn: the measure tools
 * (app_upsert_measure, app_remove_measure, app_query_measures, app_upsert_measure_dataset) and the
 * calendar tool (app_set_calendar).
 *
 *   const tools = measureToolMenu(menu, TOOL_SCHEMAS, toolset);
 *
 * Why it exists: the small band's menu (builderModelProfiles.js APP_CORE_TOOL_NAMES) had none of
 * them, and its prompt listed five binding kinds without `measures`. A person who asked a small
 * model for a calendar and a measure "Revenue" with the variants "previous year" and "share of the
 * total" was told that this builder has no such object, and the model changed the app's language
 * and date format instead, the one setting on its menu that sounded like a calendar. Now every
 * band carries those tools plus schema inspection and local analysis; the full menu already listed them, so it is returned unchanged.
 *
 * Prompt-cache discipline: the menu for a given input list and toolset is one frozen array, the
 * same object every turn.
 */

/** Every builder tool that defines, reads or saves the numbers of the data model, the calendar included. */
export const MEASURE_TOOL_NAMES: readonly string[] = Object.freeze([
    'app_upsert_measure', 'app_remove_measure', 'app_query_measures', 'app_upsert_measure_dataset', 'app_set_calendar',
]);

type Tool = { function?: { name?: string } };

const nameOf = (t: unknown): string => String((t as Tool | null)?.function?.name ?? '');

// The same compact-model upgrade carries the local numerical tools, even without code components.
export const ANALYSIS_TOOL_NAMES = Object.freeze(['app_preview_analysis', 'app_add_analysis']);
export const NUMERICAL_TOOL_NAMES = Object.freeze([...MEASURE_TOOL_NAMES, ...ANALYSIS_TOOL_NAMES, 'app_get_data_model']);

const menus = new WeakMap<readonly unknown[], Map<string, readonly unknown[]>>();

/**
 * The turn's tool menu with the measure tools: `menu` is what the profile picked (selectToolMenu),
 * `all` the full schema list they are taken from. Core: the numerical tools appended once. Full:
 * `menu` unchanged (it is the whole list).
 */
export function measureToolMenu<T>(menu: readonly T[], all: readonly T[], toolset: 'core' | 'full'): readonly T[] {
    if (toolset !== 'core') return menu;
    let byKey = menus.get(menu);
    const hit = byKey?.get(toolset);
    if (hit) return hit as readonly T[];
    const have = new Set(menu.map(nameOf));
    const frozen = Object.freeze([...menu, ...all.filter((t) => NUMERICAL_TOOL_NAMES.includes(nameOf(t)) && !have.has(nameOf(t)))]);
    if (!byKey) {
        byKey = new Map();
        menus.set(menu, byKey);
    }
    byKey.set(toolset, frozen);
    return frozen;
}

/**
 * The paragraph both system prompts carry about measures, the calendar and variants: that they
 * exist, which tool makes each, and that a calendar is never the app's language or date format.
 * Byte-stable (it is part of the cached system prompt).
 */
export const MEASURES_PROMPT_LINE = 'MEASURES, the CALENDAR and VARIANTS are part of this builder. A measure is a total, count or ratio defined once in the data model (app_upsert_measure; app_remove_measure; check its numbers with app_query_measures) that a stat, chart or grid binds with {kind:"measures",measures:["<key>"],by?}. '
    + 'The calendar (app_set_calendar: fiscalYearStartMonth, weekStart, timeZone) is what measures split dates by: fiscal years, every month of a year, ranges such as last year. '
    + 'Variants are period comparisons and shares of one measure (previous year, previous period, year to date, rolling, share of the total). Last year, month to date, year to date, the change against last year and the last 12 months are switches on the measure (app_upsert_measure variants), read as { measure, time }; '
    + 'other comparisons and shares are an entry { measure, variant } or { measure, share } in a measures binding. '
    + 'When the user asks for any of these, make them with these tools and never say they do not exist. A calendar is NOT the app\'s language or date format: never call app_set_meta for it, and change nothing the user did not ask for. '
    + 'Read app_inspect_catalog {components:["topic:measures"]} before you define or bind one.';

/** The same for the small band's prompt, which counts its characters (builderPrompt.test.js). */
export const MEASURES_CORE_LINE = 'MEASURES, the CALENDAR and VARIANTS exist here, never say they do not exist: app_upsert_measure defines a total or count once (app_query_measures checks it); app_set_calendar sets the fiscal year; a variant (previous year, year to date, share of the total) is an entry {measure,variant|share} of a measures binding. Read topic:measures first. A calendar is NOT the app\'s language or date format: never call app_set_meta for it.';
