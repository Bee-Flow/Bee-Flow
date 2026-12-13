import { ArrowUpRight, ChevronRight, ExternalLink, Workflow } from 'lucide-react';
import { ImpactPills } from './LogicToolbar';
import { automationHref } from '../inspector/AutomationTile';
import { getComponentEntry } from '../runtime/componentRegistry';
import { componentTypeLabel } from './componentTypeText';
import { sayMsg } from '../tests/sayMsg';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { TFn, LogicTableRow, RevealFn, LogicRowProps, StatusCellProps, GroupHeadingProps, LogicTableProps } from './LogicaTab.types';

function LogicRow({ row, status, notices, onReveal, onInspect, t }: LogicRowProps) {
    const entry = row.nodeType ? getComponentEntry(row.nodeType) : null;
    const Icon = entry?.icon || Workflow;
    const label = row.surfaceLabel || (row.nodeType && componentTypeLabel(row.nodeType, t));
    const canInspect = !!row.actionId || !!(row.nodeId && row.event && !row.wired);
    return (
        <tr data-logic-row={row.kind} data-logic-wired={row.wired ? 'true' : 'false'}>
            <td>
                <span className="studio-logic-origin">
                    <span aria-hidden className="studio-logic-icon" data-automation={!!row.automationId}><Icon size={16} /></span>
                    <span>
                        {label && <strong>{label}</strong>}
                        <span className={label ? 'studio-logic-secondary' : ''}>{row.when}</span>
                    </span>
                </span>
            </td>
            <td>
                {canInspect ? (
                    <button type="button" className="studio-logic-inspect" onClick={() => onInspect(row)}>
                        <span>{row.what}</span>
                        <ChevronRight size={15} aria-hidden />
                    </button>
                ) : <span>{row.what}</span>}
                {row.tableNames.length > 0 && <span className="studio-logic-secondary">{row.tableNames.join(' · ')}</span>}
                {notices.map((n, i) => (
                    <span key={`${n.code}-${i}`} className="mt-1 block text-xs" data-logic-notice={n.kind}>
                        {sayMsg(t as TranslateFn, n.msg ?? null, n.message)}
                    </span>
                ))}
            </td>
            <StatusCell status={status} t={t} row={row} />
            <JumpCell row={row} onReveal={onReveal} t={t} />
        </tr>
    );
}

function StatusCell({ status, t, row }: StatusCellProps & { row: LogicTableRow }) {
    return (
        <td className="px-3 py-2" data-logic-status={status.state}>
            <ImpactPills impacts={row.impacts} />
            {status.state === 'known' ? (
                <span className="text-[var(--text-secondary)]">{status.text}</span>
            ) : null}
            {status.state === 'unknown' ? (
                // No dash and no zero: the word itself, because the difference from "there is nothing" is the whole message.
                <span className="text-[var(--text-tertiary)]">
                    {t('app_studio.logic.status_unknown', 'Not available')}
                </span>
            ) : null}
        </td>
    );
}

/**
 * ↗ means "take me there" everywhere. For a row that sits on a component that is the canvas — also when an
 * automation is behind it, because the wiring is changed at the button. Only a row WITHOUT a component (an
 * automation of this solution, an action that nothing points to) has no place on the canvas and links to the
 * Automations builder.
 */
function JumpCell({ row, onReveal, t }: { row: LogicTableRow; onReveal?: RevealFn; t: TFn }) {
    const canReveal = typeof onReveal === 'function' && !!row.screenId;
    const href = row.automationId ? automationHref(row.automationId) : null;
    return (
        <td className="px-3 py-2 text-right">
            {canReveal ? (
                <button
                    type="button"
                    onClick={() => onReveal({ screenId: row.screenId, nodeId: row.nodeId })}
                    className="inline-flex items-center rounded p-0.5 hover:bg-[var(--bg-tertiary)]"
                    aria-label={t('app_studio.logic.show_me', 'Show me')}
                >
                    <ArrowUpRight className="h-3.5 w-3.5 text-[var(--text-tertiary)]" aria-hidden="true" />
                </button>
            ) : href ? (
                <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center rounded p-0.5 hover:bg-[var(--bg-tertiary)]"
                    aria-label={t('app_studio.inspector.tile_open', 'Open')}
                >
                    <ExternalLink className="h-3.5 w-3.5 text-[var(--text-tertiary)]" aria-hidden="true" />
                </a>
            ) : null}
        </td>
    );
}

function GroupHeading({ title, hint = null }: GroupHeadingProps) {
    return (
        <tr>
            <th
                scope="colgroup"
                colSpan={4}
                className="border-t px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide border-[var(--border-default)] text-[var(--text-secondary)]"
            >
                {title}
                {hint ? (
                    <span className="block text-[11px] font-normal normal-case tracking-normal text-[var(--text-tertiary)]">
                        {hint}
                    </span>
                ) : null}
            </th>
        </tr>
    );
}

export function LogicTable({ groups, automations, statusOf, noticesByRow, onReveal, onInspect, t }: LogicTableProps) {
    return (
        <table className="studio-logic-table" data-logic-table>
            <thead>
                <tr className="text-[var(--text-tertiary)]">
                    <th scope="col" className="w-[26%] px-3 py-1.5 font-medium">
                        {t('app_studio.logic.col_when', 'When')}
                    </th>
                    <th scope="col" className="px-3 py-1.5 font-medium">
                        {t('app_studio.logic.col_happens', 'What happens')}
                    </th>
                    <th scope="col" className="w-[24%] px-3 py-1.5 font-medium">
                        {t('studio_logic.impact', 'Effect and status')}
                    </th>
                    <th scope="col" className="w-8 px-3 py-1.5 font-medium">
                        <span className="sr-only">{t('app_studio.logic.col_open', 'Open')}</span>
                    </th>
                </tr>
            </thead>

            {groups.map((group) => (
                <tbody key={group.key}>
                    <GroupHeading title={group.name || t('app_studio.logic.group_app', 'This app')} />
                    {group.rows.map((row) => (
                        <LogicRow
                            key={row.key}
                            row={row}
                            status={statusOf(row)}
                            notices={noticesByRow.get(row.key) || []}
                            onReveal={onReveal} onInspect={onInspect}
                            t={t}
                        />
                    ))}
                </tbody>
            ))}

            {automations.length ? (
                <tbody data-logic-automations>
                    {/* "Yours" is in the heading because the list says so. The rows come from GET /api/automation →
                        getAutomationsForUser (`WHERE user_id = $1`), so these are the automations the VIEWER owns.
                        A colleague's nightly automation, in the same solution and on the same table, is not in it —
                        and an empty section is not distinguishable from "there are none". Narrowing is allowed;
                        silently putting "Automations in this solution" above it is not. */}
                    <GroupHeading
                        title={t('app_studio.logic.automations_title', 'Your automations in this solution')}
                        hint={t(
                            'app_studio.logic.automations_desc',
                            'Automations you own, filed in the same solution and working on the tables this app is bound to. They are not wired to a button — they run on their own. Automations owned by someone else are not listed here.',
                        )}
                    />
                    {automations.map((row) => (
                        <LogicRow key={row.key} row={row} status={statusOf(row)} notices={[]} onReveal={onReveal} onInspect={onInspect} t={t} />
                    ))}
                </tbody>
            ) : null}
        </table>
    );
}
