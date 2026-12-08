import { AlertTriangle, Check } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { isStoredComputed, moveProblemReason, problemPlace, problemTarget } from './engineMove';
import type { EngineState, MoveProblem } from './engineMove';
import type { ModelTable } from './tablesManagerModel';

/**
 * App Studio data model: the notice above the designer while the app's data is not on the new
 * database yet (engineMove.ts). It names each field the move could not carry and why, and offers
 * the two fixes: open the field, or keep its current values as a plain field. Saving the data
 * model then moves the data (save and move).
 */

const ACTION_BTN = 'rounded-md border px-2 py-1 text-xs font-medium hover:bg-[var(--bg-tertiary)] border-[var(--border-default)] text-[var(--text-primary)] disabled:opacity-50';

/** A problem the draft no longer has: its field is gone, or no longer a stored computed field when that was the trouble. */
const EXPRESSION_REASONS = new Set(['unknown_function', 'unknown_column', 'type_mismatch', 'not_deterministic', 'generated_chain', 'division_by_zero', 'computed_expr_too_long']);

function changedInDraft(tables: ModelTable[], p: MoveProblem): boolean {
    if (!p.field) return false;
    const target = problemTarget(tables, p);
    if (!target || !target.field) return true;
    return EXPRESSION_REASONS.has(p.reasonId) && !isStoredComputed(target.field);
}

interface ProblemRowProps {
    problem: MoveProblem;
    tables: ModelTable[];
    disabled: boolean;
    onEdit: (p: MoveProblem) => void;
    onKeepValues: (p: MoveProblem) => void;
    t: TranslateFn;
}

function ProblemRow({ problem, tables, disabled, onEdit, onKeepValues, t }: ProblemRowProps) {
    const target = problemTarget(tables, problem);
    const changed = changedInDraft(tables, problem);
    return (
        <li className="flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-2 first:border-t-0 first:pt-0">
            <div className="text-xs text-[var(--text-primary)]">
                <span className="font-mono">{problemPlace(problem)}</span>: {moveProblemReason(problem, t)}
                {problem.detail ? <span className="block text-[11px] text-[var(--text-tertiary)]">{problem.detail}</span> : null}
            </div>
            {changed ? (
                <span className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)]">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('studio_app_move.changed', 'Changed. Save the data model to move the data.')}
                </span>
            ) : (
                <div className="flex flex-wrap gap-2">
                    {target?.field ? (
                        <button type="button" className={ACTION_BTN} disabled={disabled} onClick={() => onEdit(problem)}>
                            {t('studio_app_move.edit_field', 'Edit field')}
                        </button>
                    ) : null}
                    {isStoredComputed(target?.field) ? (
                        <button type="button" className={ACTION_BTN} disabled={disabled} onClick={() => onKeepValues(problem)}>
                            {t('studio_app_move.keep_values', 'Keep its current values as a plain field')}
                        </button>
                    ) : null}
                </div>
            )}
        </li>
    );
}

export interface EngineMoveNoticeProps {
    state: EngineState;
    /** The draft's tables: where the actions point, and which problems the draft already changed. */
    tables: ModelTable[];
    disabled?: boolean;
    onEdit: (p: MoveProblem) => void;
    onKeepValues: (p: MoveProblem) => void;
}

export default function EngineMoveNotice({ state, tables, disabled = false, onEdit, onKeepValues }: EngineMoveNoticeProps) {
    const { t } = useTranslation();
    if (!state.moveOnSave) return null;
    const { problems } = state;
    return (
        <section role="status" aria-label={t('studio_app_move.title', 'The data of this app is not on the new database yet')}
            className="mb-3 rounded-lg border border-[var(--border-default)] p-3 flex flex-col gap-2">
            <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--warning-ink)]" aria-hidden="true" />
                <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-[var(--text-primary)]">{t('studio_app_move.title', 'The data of this app is not on the new database yet')}</span>
                    <span className="text-xs text-[var(--text-secondary)]">
                        {problems.length
                            ? t('studio_app_move.intro_fields', 'Its rows are safe, but the app cannot read or change them until they move. Change the fields below, then save the data model: saving moves the data.')
                            : t('studio_app_move.intro', 'Its rows are safe, but the app cannot read or change them until they move. Save the data model to move them.')}
                    </span>
                    {!problems.length && state.error ? (
                        <span className="text-[11px] text-[var(--text-tertiary)]">{t('studio_app_move.last_error', 'The last attempt stopped with: {error}', { error: state.error })}</span>
                    ) : null}
                </div>
            </div>
            {problems.length ? (
                <ul className="flex flex-col gap-2 pl-6">
                    {problems.map((p, i) => (
                        <ProblemRow key={`${p.tableId}:${p.fieldId || p.field || ''}:${i}`} problem={p} tables={tables} disabled={disabled}
                            onEdit={onEdit} onKeepValues={onKeepValues} t={t} />
                    ))}
                </ul>
            ) : null}
        </section>
    );
}
