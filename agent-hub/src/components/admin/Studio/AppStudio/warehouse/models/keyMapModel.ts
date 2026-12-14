/**
 * One table of things from several sources, without React: the choices of the key map panel and the
 * request they make (server: appStudio/warehouse/modelKeyMap.mts). The first source names the columns
 * of the thing (they keep its column names); every other source says which of its columns fills each,
 * or leaves it empty.
 */
import type { KeyMapInput } from '@/api/studioWarehouseModelPlan';

export interface KeyMapTable { id: string; name: string; fields: Array<{ key: string; name: string; type: string }> }

export interface KeyMapSourceDraft {
    table: string;
    key: string;
    label: string;
    /** Per column of the thing, the column of this source that fills it ('' leaves it empty). */
    columns: Record<string, string>;
    /** A mapping table from this source's key to the key of the thing, or null. */
    map: { table: string; from: string; to: string } | null;
}

export interface KeyMapDraft {
    name: string;
    /** The columns of the thing: columns of the first source. */
    columns: string[];
    sources: KeyMapSourceDraft[];
    match: 'same' | 'clean';
    unknown: string;
}

const MAX_SOURCES = 4;

/** A source on a table: its first column the key, its label the table's name. */
export function sourceOn(table: KeyMapTable | undefined): KeyMapSourceDraft {
    return { table: table?.id ?? '', key: table?.fields[0]?.key ?? '', label: (table?.name ?? '').replace(/\s*\(raw\)\s*$/i, '').slice(0, 60), columns: {}, map: null };
}

/** Two sources on the first two tables. */
export function firstDraft(tables: readonly KeyMapTable[], unknown: string): KeyMapDraft {
    return { name: '', columns: [], sources: [sourceOn(tables[0]), sourceOn(tables[1])], match: 'clean', unknown };
}

export function canAddSource(d: KeyMapDraft): boolean {
    return d.sources.length < MAX_SOURCES;
}

/** A column of another source that has the same name as a column of the thing fills it by default. */
export function filledBy(s: KeyMapSourceDraft, column: string, table: KeyMapTable | undefined): string {
    if (Object.hasOwn(s.columns, column)) return s.columns[column];
    return table?.fields.some((f) => f.key === column) && column !== s.key ? column : '';
}

/** The request of a draft, or null while it is not complete (no name, a source without a table, key or label). */
export function inputOfKeyMap(d: KeyMapDraft, tables: readonly KeyMapTable[]): KeyMapInput | null {
    if (!d.name.trim() || d.sources.length < 2 || d.sources.some((s) => !s.table || !s.key || !s.label.trim())) return null;
    const byId = (id: string) => tables.find((t) => t.id === id);
    const sources = d.sources.map((s, i) => {
        const columns: Record<string, string> = {};
        for (const c of d.columns) {
            const there = i === 0 ? c : filledBy(s, c, byId(s.table));
            if (there) columns[c] = there;
        }
        const map = s.map && s.map.table && s.map.from && s.map.to ? { map: s.map } : {};
        return { table: s.table, key: s.key, label: s.label.trim(), ...(Object.keys(columns).length ? { columns } : {}), ...map };
    });
    return { name: d.name.trim(), sources, columns: d.columns, match: d.match, ...(d.unknown.trim() ? { unknown: d.unknown.trim() } : {}) };
}
