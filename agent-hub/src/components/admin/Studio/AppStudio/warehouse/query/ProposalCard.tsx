/**
 * One proposed column as a card: its formula, what it gives over the whole step in plain words, and
 * "Use this column", which adds it as a step of the draft (nothing is published). A formula found
 * from examples shows here; one the assistant proposed is a dashed step in the list (ProposedStep.tsx).
 */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import type { RecipeStep } from '@/api/studioWarehouseModels';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

interface ProposalView {
    name: string;
    expr: string;
    step: RecipeStep;
    rows: number | null;
    filled: number | null;
    capped: boolean;
    /** Examples the formula gives, of those typed. */
    matched?: { matched: number; of: number };
    /** How many of the examples the table itself confirmed. */
    confirmed?: { n: number; of: number };
    personal?: string | null;
}

export interface ProposalCardProps {
    proposal: ProposalView;
    format: (n: number) => string;
    onUse: () => void;
    disabled?: boolean;
}

export default function ProposalCard({ proposal: p, format, onUse, disabled }: ProposalCardProps) {
    const { t } = useTranslation();
    const over = p.rows === null || p.filled === null ? null : (p.capped
        ? t('studio_query.example.over_all_capped', 'It gives a value for {filled} of the first {rows} rows.', { filled: format(p.filled), rows: format(p.rows) })
        : t('studio_query.example.over_all', 'It gives a value for {filled} of {rows} rows.', { filled: format(p.filled), rows: format(p.rows) }));
    return (
        <li className="flex flex-col gap-1 rounded-lg border px-3 py-2 border-[var(--border-default)]" data-testid="column-proposal">
            <span className="text-xs text-[var(--text-secondary)]">{t('studio_query.example.formula', 'Formula')}: <code className="break-all text-[var(--text-primary)]">{p.name} = {p.expr}</code></span>
            {p.matched ? <span className={MUTED}>{t('studio_query.example.found', 'Gives your result for {matched} of {of} rows you typed.', { matched: format(p.matched.matched), of: format(p.matched.of) })}</span> : null}
            {p.confirmed ? <span className={MUTED}>{t('studio_query.example.confirmed', 'Checked in the table: {n} of {of}.', { n: format(p.confirmed.n), of: format(p.confirmed.of) })}</span> : null}
            {over ? <span className={MUTED}>{over}</span> : null}
            {p.personal ? <span className={MUTED}>{t('studio_query.example.personal', 'The new column holds personal data, like the column it reads.')}</span> : null}
            <div className="flex gap-2">
                <Button size="sm" variant="primary" disabled={disabled} onClick={onUse}>{t('studio_query.example.use', 'Use this column')}</Button>
            </div>
        </li>
    );
}
