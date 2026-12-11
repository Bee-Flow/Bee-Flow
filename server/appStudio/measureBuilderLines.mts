/**
 * What the AI builder reads about the measures of an app, so it binds the ones that exist instead
 * of guessing a key from their name.
 *
 *   measureDataLines(model)          the data block's lines: every measure by key and name, with
 *                                    its table, rule and date field, and whether a calendar is set
 *   measureReadSummary(query)        a saved measure dataset (a variant) in one line: the measures
 *                                    it reads and how ("gewonnen_omzet{previousPeriod,changePct}
 *                                    by closed_on/month")
 *   knownMeasuresHint(model)         the fix hint of a refused measure key: the keys with their names
 *
 * A builder asked for "the won revenue per month with the change in %" guessed the key "Won
 * revenue" (the measure was `gewonnen_omzet`, named "Gewonnen omzet"): the data block named the
 * tables and the saved datasets, never a measure. Names come from the people who made them and are
 * quoted and cut like every other name in the block.
 */

import { measuresOf, isCalc, type Measure } from '../core/dataEngine/measures/measureCalc.mts';
import { measureLimit } from '../core/dataEngine/measures/measureLimits.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);


const quote = (s: unknown, max = 40): string => {
    const str = String(s ?? '');
    return JSON.stringify(str.length > max ? `${str.slice(0, max)}…` : str);
};

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The table a measure reads, by its key where the model knows it. */
function tableKeyOf(model: unknown, ref: unknown): string {
    const tables = isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : [];
    const table = tables.find((t) => t.id === ref || t.key === ref);
    return text(table?.key) || text(ref) || '?';
}

/** A base measure's rule in one line: "deals: sum amount, date closed_on". */
function ruleOf(model: unknown, m: Measure): string {
    if (isCalc(m)) return `calc ${quote(m.calc, 60)}`;
    const agg = isObject(m.agg) ? m.agg : {};
    const arg = text(agg.field) || (agg.expr !== undefined ? 'expr' : '');
    const date = text(m.dateField) ? `, date ${text(m.dateField)}` : '';
    return `${tableKeyOf(model, m.table)}: ${text(agg.fn) || 'count'}${arg ? ` ${arg}` : ''}${date}`;
}

const named = (m: Measure): string => `${text(m.key)}${typeof m.name === 'string' && m.name ? ` ${quote(m.name, 32)}` : ''}`;

/** The lines the data block carries about measures; none for a model without any. */
export function measureDataLines(model: unknown): string[] {
    const list = measuresOf(model).filter((m) => typeof m.key === 'string' && m.key);
    if (!list.length) return [];
    // How many the block names is a setting (STUDIO_MEASURE_BUILDER_MAX_LISTED); the rest are counted.
    const max = measureLimit('builderListed');
    const shown = list.slice(0, max).map((m) => `${named(m)} (${ruleOf(model, m)})`);
    const more = list.length > max ? `, and ${list.length - max} more` : '';
    const calendar = isObject(model) && isObject(model.calendar) ? model.calendar : null;
    const fiscal = calendar && typeof calendar.fiscalYearStartMonth === 'number' ? ` fiscalYearStartMonth=${calendar.fiscalYearStartMonth}` : '';
    return [
        `  measures (bind by key: {kind:"measures",measures:["<key>"]}): ${shown.join(', ')}${more}`,
        calendar ? `  calendar: set${fiscal} (variants that compare periods work)` : '  calendar: none (a variant that compares periods needs app_set_calendar first)',
    ];
}

/** One entry of a measures read in a few words: its key and its variant words. */
function entryWords(entry: unknown): string {
    if (typeof entry === 'string') return entry;
    if (!isObject(entry) || typeof entry.measure !== 'string') return '?';
    const variant = isObject(entry.variant) ? Object.values(entry.variant).filter((v) => typeof v === 'string' || typeof v === 'number').map(String) : [];
    const share = typeof entry.share === 'string' ? [`share ${entry.share}`] : [];
    const words = [...variant, ...share];
    return words.length ? `${entry.measure}{${words.join(',')}}` : entry.measure;
}

/** A saved measures read in one line ("gewonnen_omzet{previousPeriod,changePct} by closed_on/month"). */
export function measureReadSummary(query: unknown): string {
    if (!isObject(query)) return '';
    const entries = Array.isArray(query.measures) ? query.measures.map(entryWords) : [];
    const by = (Array.isArray(query.by) ? query.by.filter(isObject) : []).map((b) => (typeof b.date === 'string' ? `${b.date}/${text(b.level) || 'month'}` : text(b.path) || text(b.field))).filter(Boolean);
    const line = `${entries.join('+')}${by.length ? ` by ${by.join(', ')}` : ''}`;
    // A dataset can name many measures: the line is cut (STUDIO_MEASURE_BUILDER_READ_MAX_CHARS).
    const max = measureLimit('builderReadChars');
    return line.length > max ? `${line.slice(0, max)}…` : line;
}

/** The fix hint when a measure key was refused: the keys of the app's measures, each with its name. */
export function knownMeasuresHint(model: unknown): string {
    const list = measuresOf(model).filter((m) => typeof m.key === 'string' && m.key);
    if (!list.length) return 'This app has no measures yet: define one with app_upsert_measure first.';
    const max = measureLimit('builderHinted');
    const more = list.length > max ? `, and ${list.length - max} more` : '';
    return `Use a measure KEY, not its name. The measures of this app: ${list.slice(0, max).map(named).join(', ')}${more}.`;
}
