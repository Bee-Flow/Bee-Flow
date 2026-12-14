/**
 * A step the assistant proposed, drawn dashed in the step list at the place it would be inserted, in
 * the words of a real step, with what it gives over the whole column. Nothing changes until "Apply",
 * which adds it to the draft; "Dismiss" drops it. It never shows the tool's own text.
 */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import type { RecipeStep } from '@/api/studioWarehouseModels';
import { stepText } from '../models/modelTablesModel';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

interface ProposedStepView {
    step: RecipeStep;
    /** The step it goes after (from 0). */
    after: number;
    rows: number | null;
    filled: number | null;
    capped: boolean;
}

export interface ProposedStepProps {
    proposal: ProposedStepView;
    rawName: (id: string) => string;
    format: (n: number) => string;
    disabled?: boolean;
    onApply: () => void;
    onDismiss: () => void;
}

export default function ProposedStep({ proposal: p, rawName, format, disabled = false, onApply, onDismiss }: ProposedStepProps) {
    const { t } = useTranslation();
    const over = p.rows === null || p.filled === null ? null : (p.capped
        ? t('studio_query.example.over_all_capped', 'It gives a value for {filled} of the first {rows} rows.', { filled: format(p.filled), rows: format(p.rows) })
        : t('studio_query.example.over_all', 'It gives a value for {filled} of {rows} rows.', { filled: format(p.filled), rows: format(p.rows) }));
    return (
        <li className="flex flex-col gap-1 rounded-lg border border-dashed px-3 py-2 border-[var(--accent-primary)]" data-testid="proposed-step">
            <span className={MUTED}>{t('studio_table.proposal.label', 'Proposed step, after step {n}', { n: p.after + 1 })}</span>
            <span className="text-sm text-[var(--text-primary)]">{stepText(p.step, rawName, t)}</span>
            {over ? <span className={MUTED}>{over}</span> : null}
            <div className="flex gap-2">
                <Button size="sm" variant="primary" disabled={disabled} onClick={onApply}>{t('studio_table.proposal.apply', 'Apply')}</Button>
                <Button size="sm" variant="ghost" onClick={onDismiss}>{t('studio_table.proposal.dismiss', 'Dismiss')}</Button>
            </div>
        </li>
    );
}
