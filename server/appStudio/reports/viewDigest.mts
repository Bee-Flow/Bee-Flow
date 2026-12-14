/**
 * What a mailed report says: for one recipient, the totals of the measures the visuals of a screen
 * show, read AS THAT RECIPIENT (appStudio/measureRead.mts under their role and row rules), as plain
 * lines of text. Never a row of data, never a split by a field (a split by customer is a list of
 * people): one number per measure per visual, and the link to the app.
 *
 *   screenDigest(def, screenId, who, deps)   the lines of a screen: the visuals that read measures, with their own filters
 *   thresholdDigest(...)                     the one line of a crossed threshold: the measure's name and its value
 *
 * A visual is read only when everything that decides its numbers is written out in its binding (a
 * measure list, literal filters, a range): one whose filters come from a formula or the filter bar
 * is not in the mail, because its number on the screen depends on something the mail cannot know.
 * The mail then says so with the link.
 */

import { hiddenMeasureKeys } from '../../core/dataEngine/measures/measureAccess.mts';
import { cellOf, type ExportOpts } from './exportTable.mts';
import { runMeasureRead, type MeasureReadCtx, type MeasureReadDeps, type MeasureAnswer } from '../measureRead.mts';
import { walkNodes, isObject, listOf, type Obj } from '../goLive/defWalk.mts';

/** One line of a digest: a visual's title, a measure's name and its value as the recipient reads it. */
export type DigestLine = { title: string; name: string; value: string };
export type Digest = { lines: DigestLine[]; skipped: number };

const MEASURE_NODE_TYPES = new Set(['stat', 'chart', 'pivot', 'data_grid', 'gauge', 'progress']);
/** The most visuals and the most lines one mail carries. */
const MAX_VISUALS = 30;

/** A filter value the mail can know: a fixed one, not a formula, a field or a variable. */
const fixedValue = (v: unknown): boolean => v === null || ['string', 'number', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.every(fixedValue)) || (isObject(v) && v.kind === 'static');
const filterIsFixed = (f: unknown): boolean => isObject(f) && Object.entries(f).every(([k, v]) => (k === 'value' || k === 'values' || k === 'from' || k === 'to' ? fixedValue(v) : true));

type Visual = { title: string; query: Obj };

/** The query of a visual a mail can repeat: its measures, filters, parameters and range as written; null when its numbers depend on more (a formula, the filter bar, a picked cell). */
function repeatableQuery(source: Obj): Obj | null {
    const filters = listOf(source.filters);
    const params = isObject(source.params) ? source.params : {};
    if (!filters.every(filterIsFixed) || !Object.values(params).every(fixedValue) || isObject(source.pick)) return null;
    // One number per measure: the splits of the visual are left out, they would list rows.
    return {
        kind: 'measures', measures: source.measures,
        ...(filters.length ? { filters } : {}), ...(Object.keys(params).length ? { params } : {}), ...(source.range !== undefined ? { range: source.range } : {}),
    };
}

const titleOf = (props: Obj): string => {
    const title = [props.title, props.label, props.heading].find((t) => typeof t === 'string' && t.trim());
    return typeof title === 'string' ? title.trim().slice(0, 120) : '';
};

/** The visuals of a screen that read measures and that a mail can repeat, with the query of each. */
export function visualsOf(def: unknown, screenId: string, role: string | null, sees: (o: unknown, role: string | null) => boolean): { visuals: Visual[]; skipped: number } {
    const visuals: Visual[] = [];
    let skipped = 0;
    const screen = listOf(isObject(def) ? def.screens : []).find((s) => isObject(s) && s.id === screenId);
    walkNodes(def, ({ screenId: at, node, parents }) => {
        if (at !== screenId || !MEASURE_NODE_TYPES.has(String(node.type))) return;
        const props = isObject(node.props) ? node.props : {};
        const source = props.source ?? props.value;
        if (!isObject(source) || source.kind !== 'measures' || !Array.isArray(source.measures)) return;
        if (![screen, ...parents, node].every((x) => !x || sees(x, role))) return;
        const query = repeatableQuery(source);
        if (!query || visuals.length >= MAX_VISUALS) skipped += 1;
        else visuals.push({ title: titleOf(props), query });
    });
    return { visuals, skipped };
}

const columnsOf = (answer: MeasureAnswer) => answer.columns.filter((c) => c.kind === 'measure');

/** The digest of a screen for one recipient. A visual that fails to read is left out of the mail: the rest still goes. */
export async function screenDigest(
    def: unknown, screenId: string, ctx: MeasureReadCtx, opts: ExportOpts & { deps?: MeasureReadDeps; sees: (o: unknown, role: string | null) => boolean },
): Promise<Digest> {
    const { visuals, skipped } = visualsOf(def, screenId, ctx.role ?? null, opts.sees);
    const lines: DigestLine[] = [];
    let failed = 0;
    for (const visual of visuals) {
        try {
            const answer = await runMeasureRead(ctx, visual.query, { deps: opts.deps });
            const row = answer.rows[0] ?? {};
            for (const col of columnsOf(answer)) lines.push({ title: visual.title, name: col.name ?? col.key, value: cellOf(row[col.key], { key: col.key, label: col.name ?? col.key, ...(col.format !== undefined ? { format: col.format } : {}), ...(col.show ? { show: col.show } : {}) }, opts).text });
        } catch {
            failed += 1;
        }
    }
    return { lines, skipped: skipped + failed };
}

/** The line of a crossed threshold for one recipient: the measure's name and its value, or null when this recipient may not see the measure. */
export async function thresholdDigest(model: unknown, measure: string, ctx: MeasureReadCtx, opts: ExportOpts & { deps?: MeasureReadDeps; query?: Obj }): Promise<DigestLine | null> {
    if (hiddenMeasureKeys(model, ctx.role ?? null).has(measure)) return null;
    const answer = await runMeasureRead(ctx, { kind: 'measures', ...(opts.query ?? {}), measures: [measure] }, { deps: opts.deps });
    const col = columnsOf(answer)[0];
    if (!col) return null;
    const row = answer.rows[0] ?? {};
    return { title: '', name: col.name ?? col.key, value: cellOf(row[col.key], { key: col.key, label: col.name ?? col.key, ...(col.format !== undefined ? { format: col.format } : {}), ...(col.show ? { show: col.show } : {}) }, opts).text };
}

