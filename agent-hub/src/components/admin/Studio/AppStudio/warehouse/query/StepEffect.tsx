/**
 * What the server counts of the step a person is setting up, before it is added: for a merge, the
 * rows each answer to "which rows do you want to keep?" leaves; for reading columns as another type,
 * how many values per column cannot be read (they become empty). Read a moment after the last change;
 * nothing is saved by looking. Other kinds of step show nothing here.
 */
import { useMemo } from 'react';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import useTranslation from '@/hooks/useTranslation';
import type { ModelTablesApi, RecipeColumn, RecipeStep, StepEffect as Effect } from '@/api/studioWarehouseModels';
import { useStepMeasure } from '../models/modelTableQueries';
import { joinRowsText } from './settings/JoinSettings';
import { JOIN_ROWS, draftReady, stepOf, type StepDraft } from './stepModel';

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const WAIT_MS = 500;
type T = ReturnType<typeof useTranslation>['t'];

export interface StepEffectProps {
    api: ModelTablesApi;
    appId: string;
    tableId: string;
    /** The steps of the recipe, and the step the new one goes after. */
    steps: RecipeStep[];
    after: number;
    draft: StepDraft;
    columns: RecipeColumn[];
    format: (n: number) => string;
}

/** The step to count: a merge or a retype that says enough, after the steps before it; else nothing. */
function wanted(draft: StepDraft, columns: RecipeColumn[]): RecipeStep | null {
    if ((draft.kind !== 'join' && draft.kind !== 'retype') || !draftReady(draft, columns)) return null;
    return stepOf(draft, columns);
}

function JoinCounts({ effect, format, t }: { effect: Effect; format: (n: number) => string; t: T }) {
    const outcomes = effect.outcomes;
    if (!outcomes) return null;
    return (
        <ul className="flex flex-col gap-0.5" data-testid="join-outcomes" role="status">
            {JOIN_ROWS.map((r) => (
                <li key={r} className={MUTED}>{t('studio_query.effect.rows_of', '{answer}: {n} rows', { answer: joinRowsText(r, t), n: format(outcomes[r]) })}</li>
            ))}
            {effect.capped ? <li className={MUTED}>{t('studio_query.effect.capped', 'Counted over the first rows only.')}</li> : null}
        </ul>
    );
}

function UnreadableCounts({ effect, format, t }: { effect: Effect; format: (n: number) => string; t: T }) {
    const entries = Object.entries(effect.unreadable ?? {});
    if (!entries.length) return null;
    return (
        <ul className="flex flex-col gap-0.5" data-testid="retype-unreadable" role="status">
            {entries.map(([column, n]) => (
                <li key={column} className={MUTED}>
                    {n === 0
                        ? t('studio_query.effect.all_read', 'Every value of {column} can be read.', { column })
                        : t('studio_query.effect.unreadable', '{n} values of {column} cannot be read and become empty.', { n: format(n), column })}
                </li>
            ))}
        </ul>
    );
}

export default function StepEffect({ api, appId, tableId, steps, after, draft, columns, format }: StepEffectProps) {
    const { t } = useTranslation();
    const typed = useDebouncedValue(JSON.stringify(wanted(draft, columns)), WAIT_MS);
    const step = useMemo(() => JSON.parse(typed) as RecipeStep | null, [typed]);
    const probe = useMemo(() => (step ? [...steps.slice(0, after + 1), step] : []), [steps, after, step]);
    const measure = useStepMeasure(api, appId, tableId, probe);
    if (!step) return null;
    const m = measure.data?.steps.find((s) => s.index === probe.length - 1);
    if (measure.isFetching && !m) return <p className={MUTED} role="status">{t('studio_query.effect.counting', 'Counting the rows…')}</p>;
    if (!m) return null;
    if (m.problem) return <p className="text-xs text-[var(--text-secondary)]" role="status">{m.problem}</p>;
    if (!m.effect) return null;
    return draft.kind === 'join' ? <JoinCounts effect={m.effect} format={format} t={t} /> : <UnreadableCounts effect={m.effect} format={format} t={t} />;
}
