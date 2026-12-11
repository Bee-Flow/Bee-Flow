/**
 * What a test load found, as the wizard's last step and the panel's Test tab show it: how many rows
 * it read, would load and would refuse, why (per column and reason, in the reader's language), and
 * the rows that would load. When none would load it says so in a sentence instead of an empty grid
 * (an empty grid read as "no columns were read" beside "read 50 rows").
 */
import useTranslation from '@/hooks/useTranslation';
import type { TrialResult } from '@/api/studioWarehouse';
import PreviewGrid, { profilesOfRows } from './query/PreviewGrid';
import { rejectText } from './sourcesModel';

/** Where the owner changes the columns' types: the wizard's columns step, or the panel's Settings tab. */
export type TrialWhere = 'wizard' | 'panel';

export default function TrialSummary({ trial, where }: { trial: Pick<TrialResult, 'trial' | 'rows' | 'personalColumns'>; where: TrialWhere }) {
    const { t } = useTranslation();
    const c = trial.trial;
    const none = c.read > 0 && c.rows === 0;
    const noneNote = where === 'wizard'
        ? t('studio_warehouse.wizard.nothing_loads_wizard', 'None of the rows would load, so there are no rows to show. Go back to the columns step, change their type or how they write dates and numbers, and test again.')
        : t('studio_warehouse.panel.nothing_loads_panel', 'None of the rows would load, so there are no rows to show. Change the type of the columns under Settings, or how they write dates and numbers, and test again.');
    return (
        <>
            <p className="text-sm text-[var(--text-primary)]">{t('studio_warehouse.wizard.trial_counts', 'A test load read {read} rows: {ok} would load, {rejected} would be refused. Nothing was saved.', { read: c.read, ok: c.rows, rejected: c.rejected })}</p>
            {c.missingKey.length ? <p className="text-xs text-[var(--text-secondary)]" role="alert">{t('studio_warehouse.wizard.missing_key', 'The rows have no {fields}: a load that uses these columns to identify a row fails.', { fields: c.missingKey.join(', ') })}</p> : null}
            {c.rejects.length ? (
                <ul className="text-xs text-[var(--text-secondary)]">
                    {c.rejects.map((r) => <li key={`${r.field}-${r.reason}`}>{rejectText(r, t)}</li>)}
                </ul>
            ) : null}
            {none
                ? <p className="text-xs text-[var(--text-secondary)]" role="status">{noneNote}</p>
                : <PreviewGrid columns={profilesOfRows(trial.rows, trial.personalColumns)} rows={trial.rows} maxRows={20} />}
        </>
    );
}
