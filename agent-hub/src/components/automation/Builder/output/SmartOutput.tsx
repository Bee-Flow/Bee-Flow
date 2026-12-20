import FieldKindIconJs from '../mapping/FieldKindIcon';
import { kindOfValue as kindOfValueJs } from '../mapping/fieldKinds';
import { humanizeFieldKey as humanizeFieldKeyJs } from '../flow/displayHelpers';
import { cellText } from './cellSummary';
import { isPagedResponse, soleRecordListKey } from './envelope';
import { runNoteOf } from './perItem';
import { routeNoteOf } from './routeNote';
import RunNote from './RunNote';
import SmartTable from './SmartTable';
import type { OutputColumnsState } from './useOutputColumns';
import { isPlainObject, type PlainObject } from './valueHelpers';

const FieldKindIcon = FieldKindIconJs;
const kindOfValue = kindOfValueJs as (v: unknown) => string;
const humanizeFieldKey = humanizeFieldKeyJs as (key: string) => string;

/**
 * The rows the smart table shows for this value, or null when it is not a
 * table: an array of records, or a record holding exactly one such list
 * beside plain values (`{ files: […], count: 23, folder: '/' }`).
 */
export function smartRowsOf(value: unknown): unknown[] | null {
    if (Array.isArray(value)) {
        const objects = value.filter(isPlainObject);
        return objects.length && objects.length >= value.length / 2 && objects.some(o => Object.keys(o).length) ? value : null;
    }
    const key = soleRecordListKey(value);
    return key ? ((value as PlainObject)[key] as unknown[]) : null;
}

/** The numbers of a per-item step that the run sentence (RunNote) says in words. */
const RUN_KEYS = new Set(['iterations', 'succeeded', 'failed', 'skippedCount', 'truncated', 'totalItems']);
const PAGE_KEYS = new Set(['body', 'complete', 'pageCount', 'itemCount', 'truncated']);

/** The numbers of a filter that the route sentence ("Kept 3 of 4 messages", RunNote) says in words. */
const ROUTE_KEYS = new Set(['count', 'inputCount', 'rejectedCount', 'emptyCount']);

/** The keys whose chips say again what a sentence already says. */
function sentenceKeys(value: unknown): Set<string> | null {
    if (isPagedResponse(value)) return PAGE_KEYS;
    if (runNoteOf(value) != null) return RUN_KEYS;
    return routeNoteOf(value) != null ? ROUTE_KEYS : null;
}

interface SmartOutputProps {
    value: unknown;
    rows: unknown[];
    cols: OutputColumnsState;
    /**
     * Open the large view: at the top (no arguments), on one row's details,
     * or with `listKey` straight on the list that row holds in that column.
     */
    onExpand: (rowIndex?: number, listKey?: string) => void;
}

/**
 * A list in the drawer's "Continues on" column (artboard 4b): the table, and
 * under it the plain values that came with it ("Count 23", "Folder /"). A
 * step that ran once per item says how that went in one sentence instead of
 * its Iterations / Succeeded / Failed numbers, and a filter's Count / Input
 * count / Rejected count are left to the route sentence above the output.
 */
export default function SmartOutput({ value, rows, cols, onExpand }: SmartOutputProps) {
    const listKey = soleRecordListKey(value);
    const hasSummary = runNoteOf(value) != null || isPagedResponse(value);
    const said = sentenceKeys(value);
    const plain = (k: string, v: unknown) => k !== listKey && (v === null || typeof v !== 'object');
    const scalars = listKey && isPlainObject(value)
        ? Object.entries(value).filter(([k, v]) => plain(k, v) && !said?.has(k))
        : [];
    return (
        <div className="flex flex-col gap-2.5">
            <SmartTable rows={rows} cols={cols} onExpand={onExpand} />
            {hasSummary && (
                <div className="px-1 text-xs">
                    <RunNote value={value} />
                </div>
            )}
            {scalars.length > 0 && (
                <div className="flex flex-wrap gap-1.5" data-testid="output-smart-scalars">
                    {scalars.map(([k, v]) => (
                        <div key={k} className="flex-1 min-w-[120px] flex items-center gap-2 px-2.5 py-[7px] rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)]">
                            <FieldKindIcon kind={kindOfValue(v)} size={13} className="shrink-0 text-[var(--text-secondary)]" />
                            <span className="font-medium truncate">{humanizeFieldKey(k)}</span>
                            <span className="ml-auto text-[var(--text-tertiary)] truncate">{cellText(v) || '—'}</span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
