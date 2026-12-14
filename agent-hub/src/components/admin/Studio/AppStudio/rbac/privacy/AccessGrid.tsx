/**
 * The app's tables against its roles: each cell says in words what the role reads (all rows, own
 * rows, rows where a rule holds, no access, and how many columns are hidden). There is no second
 * access model here: a cell opens where that access is saved today.
 *
 *   an app table's cell     the Row rules tab on that table and role (`onOpenAppRule`), saved there
 *   a model table's cell    the right panel with ModelAccessForm, the confirmed and audited save of
 *                           model table access
 *   loaded data             no cell to open: it is read by the owner alone
 *
 * With View as on, a column of counts shows what that role or person reads of each table.
 */
import { useState } from 'react';
import { Drawer } from '@/ui/Drawer';
import type { AccessGrid as Grid, GridRow, ViewAsAnswer, ViewAsTable } from '@/api/studioWarehousePrivacy';
import type { ModelTablesApi } from '@/api/studioWarehouseModels';
import ModelAccessForm from '../../warehouse/models/ModelAccessForm';
import { useModelTables } from '../../warehouse/models/modelTableQueries';
import { cellText, viewAsText } from './privacyWords';
import type { T } from './privacyWords';

const countText = (x: ViewAsTable | undefined, t: T): string => (x ? viewAsText(x, t) : '–');
const MUTED = 'text-xs text-[var(--text-tertiary)]';
const TH = 'border-b px-2 py-1.5 text-left text-xs font-medium text-[var(--text-secondary)] border-[var(--border-default)]';
const TD = 'border-b px-2 py-1.5 align-top border-[var(--border-default)]';

export interface AccessGridProps {
    appId: string;
    grid: Grid;
    modelsApi: ModelTablesApi;
    t: T;
    disabled?: boolean;
    viewAs: ViewAsAnswer | null;
    /** Opens the Row rules tab on this app table and role. */
    onOpenAppRule: (tableId: string, roleKey: string) => void;
    /** After access changed, so the grid is read again. */
    onChanged: () => void;
}

function Cell({ row, roleKey, t, onOpen }: { row: GridRow; roleKey: string; t: T; onOpen: (row: GridRow, roleKey: string) => void }) {
    const cell = row.cells[roleKey];
    const text = cellText(cell, t);
    const title = cell?.ruleText ?? (cell?.hidden.length ? cell.hidden.join(', ') : undefined);
    if (row.kind === 'raw') return <td className={`${TD} ${MUTED}`}>{text}</td>;
    return (
        <td className={TD}>
            <button type="button" className="text-left text-sm text-[var(--text-primary)] underline decoration-dotted underline-offset-2" title={title}
                onClick={() => onOpen(row, roleKey)} data-cell={`${row.tableId}:${roleKey}`}>{text}</button>
        </td>
    );
}

function ModelCellPanel({ appId, api, tableId, roleName, disabled, t, onClose, onSaved }: { appId: string; api: ModelTablesApi; tableId: string; roleName: string; disabled: boolean; t: T; onClose: () => void; onSaved: () => void }) {
    const q = useModelTables(api, appId);
    const table = q.data?.tables.find((x) => x.id === tableId);
    return (
        <Drawer open onClose={onClose} title={table ? t('studio_privacy.grid.panel_title', '{role} · {table}', { role: roleName, table: table.name }) : roleName}>
            {q.data && table ? <ModelAccessForm api={api} appId={appId} view={q.data} table={table} disabled={disabled} onSaved={onSaved} />
                : <p className={MUTED}>{q.isError ? t('studio_privacy.grid.panel_failed', 'Who reads this table could not be read.') : t('studio_privacy.loading', 'Reading…')}</p>}
        </Drawer>
    );
}

export default function AccessGrid({ appId, grid, modelsApi, t, disabled = false, viewAs, onOpenAppRule, onChanged }: AccessGridProps) {
    const [open, setOpen] = useState<{ tableId: string; roleKey: string } | null>(null);
    const counted = new Map((viewAs?.tables ?? []).map((x) => [x.tableId, x]));
    const onOpen = (row: GridRow, roleKey: string) => {
        if (row.kind === 'app') onOpenAppRule(row.tableId, roleKey);
        else setOpen({ tableId: row.tableId, roleKey });
    };
    if (!grid.roles.length) return <p className={MUTED}>{t('studio_privacy.grid.no_roles', 'This app has no roles yet: only you read its tables. Add roles on the Roles tab.')}</p>;
    const roleName = (key: string) => grid.roles.find((r) => r.key === key)?.name ?? key;
    return (
        <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm" data-testid="access-grid">
                <thead>
                    <tr>
                        <th className={TH}>{t('studio_privacy.grid.table', 'Table')}</th>
                        {grid.roles.map((r) => <th key={r.key} className={TH}>{r.name}</th>)}
                        {viewAs ? <th className={TH}>{t('studio_privacy.grid.view_as', 'What they read')}</th> : null}
                    </tr>
                </thead>
                <tbody>
                    {grid.tables.map((row) => (
                        <tr key={row.tableId} data-table={row.tableId}>
                            <th scope="row" className={`${TD} text-left font-medium text-[var(--text-primary)]`}>
                                {row.name}
                                {row.kind === 'raw' ? <span className={`ml-2 ${MUTED}`}>{t('studio_privacy.grid.raw', 'loaded data, only you')}</span> : null}
                            </th>
                            {grid.roles.map((r) => <Cell key={r.key} row={row} roleKey={r.key} t={t} onOpen={onOpen} />)}
                            {viewAs ? <td className={`${TD} text-[var(--text-primary)]`} data-view-as={row.tableId}>{countText(counted.get(row.tableId), t)}</td> : null}
                        </tr>
                    ))}
                </tbody>
            </table>
            {open ? <ModelCellPanel appId={appId} api={modelsApi} tableId={open.tableId} roleName={roleName(open.roleKey)} disabled={disabled} t={t}
                onClose={() => setOpen(null)} onSaved={() => { setOpen(null); onChanged(); }} /> : null}
        </div>
    );
}
