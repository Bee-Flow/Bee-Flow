/**
 * What the server says of the formula a person is typing for a new column: the sentence of what is
 * wrong with it (the step's own check), or how many rows it gives a value for, counted over the whole
 * step. Read a moment after the last key; nothing is saved by looking.
 */
import { useMemo } from 'react';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import useTranslation from '@/hooks/useTranslation';
import type { ModelTablesApi, RecipeStep } from '@/api/studioWarehouseModels';
import { columnNameOf } from '../models/modelTablesModel';
import { useColumnCheck } from '../models/modelTableQueries';
import { formulaProblem } from './columnProposalModel';
import type { StepDraft } from './stepModel';

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const WAIT_MS = 500;

export interface FormulaCheckProps {
    api: ModelTablesApi;
    appId: string;
    tableId: string;
    /** The steps of the recipe, and the step the new column goes after. */
    steps: RecipeStep[];
    after: number;
    draft: StepDraft;
    format: (n: number) => string;
}

/** The first formula of the form that has a name and a text: the one the server checks. */
function wanted(draft: StepDraft): { name: string; expr: string } | null {
    if (draft.kind !== 'derive') return null;
    const item = draft.items.find((i) => columnNameOf(i.name) && i.formula.trim());
    return item ? { name: columnNameOf(item.name), expr: item.formula.trim() } : null;
}

export default function FormulaCheck({ api, appId, tableId, steps, after, draft, format }: FormulaCheckProps) {
    const { t } = useTranslation();
    const typed = useDebouncedValue(JSON.stringify(wanted(draft)), WAIT_MS);
    const input = useMemo(() => JSON.parse(typed) as { name: string; expr: string } | null, [typed]);
    const check = useColumnCheck(api, appId, { tableId, steps, upTo: after }, input);
    if (!input) return null;
    if (check.isFetching && !check.data) return <p className={MUTED} role="status">{t('studio_query.formula.checking', 'Checking the formula…')}</p>;
    if (!check.data) return null;
    const c = check.data;
    if (!c.ok) return <p className="text-xs text-[var(--text-secondary)]" role="status">{formulaProblem(t, c.errors[0])}</p>;
    const values = { filled: format(c.filled ?? 0), rows: format(c.rows ?? 0) };
    const text = c.capped
        ? t('studio_query.formula.ok_capped', 'This formula gives a value for {filled} of the first {rows} rows.', values)
        : t('studio_query.formula.ok', 'This formula gives a value for {filled} of {rows} rows.', values);
    return <p className={MUTED} role="status">{text}</p>;
}
