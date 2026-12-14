/**
 * The preview grid: a few rows under a profile head per column (ProfileHeader). A person column
 * comes from the server as a profile only, so its cells say "hidden" instead of a value. Built once
 * for the source wizard and panel, and reused by the model table and the query editor.
 */
import { useState, type ReactNode } from 'react';
import { Checkbox, SearchField } from '@/ui/fields';
import './previewGrid.css';
import useTranslation from '@/hooks/useTranslation';
import type { InspectColumn, PersonalProfile, Row } from '@/api/studioWarehouse';
import ProfileHeader from './ProfileHeader';
import type { ColumnProfile } from './ProfileHeader';

export interface PreviewGridProps {
    columns: ColumnProfile[];
    rows: Row[];
    /** At most this many rows are drawn. */
    maxRows?: number;
    caption?: string;
    /** A click on a column's name opens its panel. */
    onOpenColumn?: (key: string) => void;
    columnMenu?: (column: ColumnProfile, rows: Row[]) => ReactNode;
}

const CELL = 'max-w-[14rem] truncate px-2 py-1 text-left align-top';

/**
 * The profile heads of an inspection: its columns, the person columns' counts, the rows read. A
 * column the scan could not check (`unchecked`) says so instead of naming a kind.
 */
export function profilesOf(columns: readonly InspectColumn[], personal: readonly PersonalProfile[] | undefined, rowsRead: number, unchecked: readonly string[] = []): ColumnProfile[] {
    const byKey = new Map((personal ?? []).map((p) => [p.key, p]));
    return columns.map((c) => {
        const p = byKey.get(c.key);
        const kind = unchecked.includes(c.key) ? 'unchecked' : c.personal ?? p?.kind;
        return {
            key: c.key, type: c.type, filled: c.filled, distinct: c.distinct, rows: rowsRead,
            ...(kind ? { personal: kind } : {}),
            keyCandidate: c.keyCandidate, cursorCandidate: c.cursorCandidate,
        };
    });
}

/** Profile heads for rows without an inspection (a trial): the row keys, and the person columns' profiles. */
export function profilesOfRows(rows: readonly Row[], personal: readonly PersonalProfile[] | undefined): ColumnProfile[] {
    const keys: string[] = [];
    for (const r of rows) for (const k of Object.keys(r)) if (!keys.includes(k)) keys.push(k);
    const shown: ColumnProfile[] = keys.map((key) => ({ key }));
    return [...shown, ...(personal ?? []).filter((p) => !keys.includes(p.key)).map((p) => ({ key: p.key, personal: p.kind, filled: p.filled, distinct: p.distinct, rows: p.rows }))];
}

function cellText(v: unknown): string {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
}

function PreviewCell({ c, row, hidden }: { c: ColumnProfile; row: Row; hidden: string }) {
    const present = Object.hasOwn(row, c.key);
    if (!present && c.personal) return <td className={CELL}><span className="italic text-[var(--text-tertiary)]">{hidden}</span></td>;
    const text = present ? cellText(row[c.key]) : '';
    return <td className={CELL} data-type={c.type} title={text}>{text}</td>;
}

function ProfileControls({ profiles, toggle, search, setSearch, many }: {
    profiles: boolean; toggle: (show: boolean) => void; search: string; setSearch: (q: string) => void; many: boolean;
}) {
    const { t } = useTranslation();
    return (
        <div className="studio-preview-controls">
            {many ? (
                <SearchField wrapperClassName="studio-search" value={search} onChange={setSearch} label={t('studio_workspace.column_search', 'Find a column')} />
            ) : null}
            <label className="flex items-center gap-2">
                <Checkbox checked={profiles} onChange={(e) => toggle(e.target.checked)} />
                {t('studio_workspace.profile', 'Column profiles')}
            </label>
        </div>
    );
}

export default function PreviewGrid({ columns, rows, maxRows = 50, caption, onOpenColumn, columnMenu }: PreviewGridProps) {
    const { t } = useTranslation();
    const [profiles, toggle] = useState(true);
    const [search, setSearch] = useState('');
    const many = columns.length > 5;
    const shown = many && search ? columns.filter((c) => c.key.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) : columns;
    if (!columns.length) return <p className="text-xs text-[var(--text-tertiary)]">{t('studio_warehouse.grid.empty', 'No columns were read.')}</p>;
    const hidden = t('studio_warehouse.grid.hidden', 'hidden');
    return (
        <>
            <ProfileControls {...{ profiles, toggle, search, setSearch, many }} />
            {shown.length ? (
                <div className="studio-preview-grid" data-testid="preview-grid" data-profiles={profiles}>
                    <table className="w-full text-xs text-[var(--text-secondary)]">
                        {caption ? <caption className="px-2 py-1 text-left text-[var(--text-tertiary)]">{caption}</caption> : null}
                        <thead>
                            <tr className="border-b border-[var(--border-default)]">
                                {shown.map((c) => (
                                    <th key={c.key} scope="col" className="px-2 py-1.5 align-bottom">
                                        <ProfileHeader profile={c} menu={columnMenu?.(c, rows.slice(0, maxRows))}
                                            onOpen={onOpenColumn ? () => onOpenColumn(c.key) : undefined} />
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.slice(0, maxRows).map((r, i) => (
                                <tr key={i} className="border-t border-[var(--border-default)]">
                                    {shown.map((c) => <PreviewCell key={c.key} c={c} row={r} hidden={hidden} />)}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : <p className="p-3 text-sm" role="status">{t('studio_workspace.no_fields', 'No matching columns')}</p>}
        </>
    );
}
