import { useId } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { StepEffect } from '@/api/studioWarehouseModels';
import { JOIN_ROWS } from '../stepModel';
import type { JoinDraft } from '../joinModel';

type Choice = typeof JOIN_ROWS[number];

function Diagram({ choice }: { choice: Choice }) {
    const id = useId();
    return (
        <svg viewBox="0 0 34 24" width="30" height="22" aria-hidden="true" fill="none">
            <defs><clipPath id={id}><circle cx="22" cy="12" r="10" /></clipPath></defs>
            {choice === 'both' ? <circle cx="22" cy="12" r="10" fill="currentColor" /> : null}
            {choice === 'unmatched'
                ? <path d="M17 3.34a10 10 0 1 0 0 17.32a10 10 0 0 1 0 -17.32Z" fill="currentColor" />
                : <circle cx="12" cy="12" r="10" fill="currentColor" clipPath={choice === 'matched' ? `url(#${id})` : undefined} />}
            <g stroke="currentColor"><circle cx="12" cy="12" r="10" /><circle cx="22" cy="12" r="10" /></g>
        </svg>
    );
}

interface Props {
    effect?: StepEffect;
    draft: JoinDraft;
    onChange: (draft: JoinDraft) => void;
    disabled?: boolean;
    format: (n: number) => string;
}

export default function JoinChoices({ effect, format, draft, onChange, disabled }: Props) {
    const { t } = useTranslation();
    const id = useId();
    const names = {
        all: t('studio_workspace.leftJoin', 'All left rows'),
        matched: t('studio_workspace.innerJoin', 'Matches only'),
        unmatched: t('studio_workspace.antiJoin', 'No match'),
        both: t('studio_workspace.fullJoin', 'Both tables'),
    };
    const help = {
        all: t('studio_query.join.rows_all', 'All rows here; a row without a match gets empty columns'),
        matched: t('studio_query.join.rows_matched', 'Only the rows here with a match'),
        unmatched: t('studio_query.join.rows_unmatched', 'Only the rows here without a match (the list to repair)'),
        both: t('studio_query.join.rows_both', 'All rows here and all rows there'),
    };
    const chosen = JOIN_ROWS.find((r) => draft.rows === r) ?? 'all';
    return (
        <fieldset className="studio-join-choices" disabled={disabled}>
            <legend>{t('studio_query.join.rows', 'Which rows do you want to keep?')}</legend>
            <div className="studio-join-grid" data-testid={effect?.outcomes ? 'join-outcomes' : undefined}>
                {JOIN_ROWS.map((r) => (
                    <label key={r} title={help[r]}>
                        <input type="radio" aria-label={names[r]} aria-describedby={effect?.outcomes ? id + r : undefined} name={id} value={r} className="sr-only" checked={chosen === r} onChange={() => onChange({ ...draft, rows: r })} />
                        <Diagram choice={r} />
                        <span>{names[r]}</span>
                        {effect?.outcomes ? <strong id={id + r}>{t('studio_workspace.joinRows', '{n} rows', { n: format(effect.outcomes[r]) })}</strong> : null}
                    </label>
                ))}
            </div>
            <p role="status">{help[chosen]} {effect?.capped ? t('studio_query.effect.capped', 'Counted over the first rows only.') : null}</p>
        </fieldset>
    );
}
