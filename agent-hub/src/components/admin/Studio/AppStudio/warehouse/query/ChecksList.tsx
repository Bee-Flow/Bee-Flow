/**
 * The checks of a model table, under its steps: each a sentence about the result and whether it warns
 * or holds the refresh. Every kind the server knows (warehouse/modelChecks.mts CHECK_KINDS) has its
 * sentence: never empty, unique, what one row is, one of a list, a row count between two numbers, a
 * rule every row meets, every value found in another table.
 */
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { CheckView } from '@/api/studioWarehouseModels';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';

/** What one row is: "One row per order no.: every order no. occurs once", with the person's words for a row when given. */
function grainText(c: CheckView, t: T): string {
    const fields = c.fields.join(', ');
    return c.label
        ? t('studio_table.check.grain_label', 'One row is {label}: every {fields} occurs once', { label: c.label, fields })
        : t('studio_table.check.grain', 'One row per {fields}: every {fields} occurs once', { fields });
}

function rowCountText(c: CheckView, format: (n: number) => string, t: T): string {
    if (c.min !== null && c.max !== null) return t('studio_table.check.rows_between', 'Between {min} and {max} rows', { min: format(c.min), max: format(c.max) });
    if (c.min !== null) return t('studio_table.check.rows_min', 'At least {min} rows', { min: format(c.min) });
    return t('studio_table.check.rows_max', 'At most {max} rows', { max: format(c.max ?? 0) });
}

/** A check as a sentence; `tableName` names another table by its id or key. */
export function checkText(c: CheckView, tableName: (ref: string) => string, format: (n: number) => string, t: T): string {
    const field = c.field ?? '';
    if (c.kind === 'not_null') return t('studio_table.check.not_null', '{field} is never empty', { field });
    if (c.kind === 'unique') return t('studio_table.check.unique', '{fields} is unique', { fields: c.fields.join(', ') });
    if (c.kind === 'grain') return grainText(c, t);
    if (c.kind === 'allowed_values') return t('studio_table.check.allowed_values', '{field} is one of {values}', { field, values: c.values.map(String).join(', ') });
    if (c.kind === 'row_count') return rowCountText(c, format, t);
    if (c.kind === 'expression') return t('studio_table.check.expression', 'Every row meets {expr}', { expr: c.expr ?? '' });
    if (c.kind === 'relationship') return t('studio_table.check.relationship', 'Every {field} is found in {toField} of {table}', { field, toField: c.toField ?? '', table: tableName(c.table ?? '') });
    return t('studio_table.check.unknown', 'A check this screen cannot show');
}

export interface ChecksListProps {
    checks: CheckView[];
    actions?: (c: CheckView, i: number) => ReactNode;
    tableName: (ref: string) => string;
    format: (n: number) => string;
}

export default function ChecksList({ checks, tableName, format, actions }: ChecksListProps) {
    const { t } = useTranslation();
    return (
        <section className="flex flex-col gap-1" data-testid="checks" aria-label={t('studio_table.checks.title', 'Checks')}>
            <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_table.checks.title', 'Checks')}</h3>
            {checks.length ? (
                <ul className="flex flex-col gap-1">
                    {checks.map((c, i) => (
                        <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 text-sm text-[var(--text-primary)]" data-check-kind={c.kind}>
                            <span className="flex min-w-0 flex-col wrap-anywhere">
                                {c.name ? <strong>{c.name}</strong> : null}
                                {checkText(c, tableName, format, t)}
                            </span>
                            <span className={MUTED}>{c.severity === 'block' ? t('studio_table.check.holds', 'holds the refresh') : t('studio_table.check.warns', 'warns')}</span>
                            {actions?.(c, i)}
                        </li>
                    ))}
                </ul>
            ) : <p className={MUTED}>{t('studio_workspace.noChecks', 'No checks yet. Open Quality checks to test for missing values or duplicate keys.')}</p>}
        </section>
    );
}
