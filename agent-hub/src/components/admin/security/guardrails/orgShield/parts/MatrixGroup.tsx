import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { MatrixColumn, MatrixExceptions, MatrixGroup as Group, MatrixKind, MatrixSelection, ToolColumn } from './categoryMatrixModel';
import {
    COLUMN_NAME, GROUP_DOT, GROUP_KEYS, OTHER_GROUP_DOT, hiddenInGroup, leftWithTools,
} from './categoryMatrixModel';
import MatrixCell from './MatrixCell';

/**
 * One group of the matrix ("Personal", "Contact", …) as its own <tbody>: a
 * header row with the group's dot and how many of its kinds are hidden, then
 * one row per kind.
 */

interface MatrixGroupProps {
    group: Group;
    sel: MatrixSelection;
    canBlockExternal: boolean;
    allowPublicOrgs: boolean;
    readOnly: boolean;
    /** Canonical id → tool calls that carried it in the last 30 days; null = unknown. */
    toolKinds: Record<string, number> | null;
    days: number;
    exceptions?: MatrixExceptions | null;
    onToggle: (col: MatrixColumn, id: string, on: boolean) => void;
    t: TranslateFn;
}

type RowProps = Omit<MatrixGroupProps, 'group'> & { kind: MatrixKind };

/**
 * "33 left with tools", beside the outside-tools box. Real calls from the last
 * 30 days, not a setting: it is what the column would have held back.
 */
function LeftWithTools({ n, days, t }: { n: number; days: number; t: TranslateFn }) {
    return (
        <span
            className={cx('font-medium text-[var(--warning-ink)] whitespace-nowrap', TEXT_XS)}
            title={t('shield_management.look_left_with_tools_title', 'This data type was detected in {n} tool calls in the last {days} days.', { n, days })}
        >
            {t('shield_management.look_left_with_tools', '{n} detections', { n })}
        </span>
    );
}

/** "except Outlook" under a tool box: the apps a per-app exception releases this kind to. */
function ExceptLabel({ apps, t }: { apps: string[] | undefined; t: TranslateFn }) {
    if (!apps || apps.length === 0) return null;
    return (
        <span className={cx('text-[var(--ui-text-subtle)] whitespace-nowrap', TEXT_XS)}>
            {t('shield_exemptions.except', 'except {apps}', { apps: apps.join(', ') })}
        </span>
    );
}

function KindRow({ kind, sel, canBlockExternal, allowPublicOrgs, readOnly, toolKinds, days, exceptions, onToggle, t }: RowProps) {
    const except = (col: ToolColumn) => (sel[col].has(kind.id) ? exceptions?.[col]?.[kind.id] : undefined);
    const cell = (col: MatrixColumn) => (
        <MatrixCell
            checked={sel[col].has(kind.id)}
            disabled={readOnly}
            locked={col === 'external' && !canBlockExternal}
            name={`${kind.label} — ${t(...COLUMN_NAME[col])}`}
            onChange={on => onToggle(col, kind.id, on)}
        />
    );
    const left = leftWithTools(toolKinds, kind.id);
    return (
        <tr className="border-t border-[var(--ui-border)]">
            <th scope="row" className={cx('pl-4 pr-1.5 py-2 text-left font-normal text-[var(--ui-text)]', TEXT_SM)}>
                <span className="flex items-baseline gap-2 min-w-0 flex-wrap">
                    <span>{kind.label}</span>
                    {/* The well-known-companies list applies to exactly this
                        one kind, so it is named on its row. */}
                    {kind.id === 'Organization' && allowPublicOrgs && (
                        <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>
                            {t('shield_look.public_orgs_note', '221 well-known companies are never hidden')}
                        </span>
                    )}
                </span>
            </th>
            <td className="px-1.5 py-2">{cell('detect')}</td>
            <td className="px-1.5 py-2">
                <span className="flex items-center gap-2">
                    {cell('external')}
                    {left !== null && <LeftWithTools n={left} days={days} t={t} />}
                    <ExceptLabel apps={except('external')} t={t} />
                </span>
            </td>
            <td className="pl-1.5 pr-4 py-2">
                <span className="flex items-center gap-2">
                    {cell('internal')}
                    <ExceptLabel apps={except('internal')} t={t} />
                </span>
            </td>
        </tr>
    );
}

export default function MatrixGroup({ group, ...rest }: MatrixGroupProps) {
    const { sel, t } = rest;
    const key = GROUP_KEYS[group.name];
    return (
        <tbody>
            <tr>
                <th scope="colgroup" colSpan={4} className="px-4 pt-3 pb-1.5 text-left font-normal">
                    <span className="flex items-center gap-2">
                        <span aria-hidden="true" className={`w-[7px] h-[7px] rounded-full shrink-0 ${GROUP_DOT[group.name] || OTHER_GROUP_DOT}`} />
                        <span className={cx('font-semibold text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {key ? t(...key) : group.name}
                        </span>
                        <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>
                            {t('shield_look.group_hidden', '{n} of {total} hidden', { n: hiddenInGroup(group, sel), total: group.items.length })}
                        </span>
                    </span>
                </th>
            </tr>
            {group.items.map(kind => <KindRow key={kind.id} kind={kind} {...rest} />)}
        </tbody>
    );
}
