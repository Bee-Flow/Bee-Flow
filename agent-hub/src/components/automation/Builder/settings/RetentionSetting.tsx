import { useState } from 'react';
import { previewRetention, type RetentionImpact } from '@/api/queries/automation/runSettings';
import { useTranslation } from '@/hooks/useTranslation';
import { PRIMARY_BTN, SECONDARY_BTN, SELECT } from './settingsUi';

interface Props {
    id?: string;
    value: number | null;
    onChange: (days: number | null) => void;
}

const CHOICES = [7, 30, 90, 180, 365];

export function RetentionSetting({ id, value, onChange }: Props) {
    const { t } = useTranslation();
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const [proposal, setProposal] = useState<{ requested: number; impact: RetentionImpact } | null>(null);
    const options = value && !CHOICES.includes(value) ? [...CHOICES, value].sort((a, b) => a - b) : CHOICES;
    const select = async (requested: number | null) => {
        setFailed(false);
        setProposal(null);
        if (!id || !requested || (value && requested >= value)) return onChange(requested);
        setLoading(true);
        try {
            setProposal({ requested, impact: await previewRetention(id, requested) });
        } catch {
            setFailed(true);
        } finally {
            setLoading(false);
        }
    };
    return (
        <>
            <label htmlFor="automation-settings-retention" className="pt-1 font-medium">{t('automations.settings.retention', 'Keep runs')}</label>
            <div className="flex flex-col items-start gap-2">
                <select
                    id="automation-settings-retention"
                    className={SELECT}
                    value={proposal?.requested ?? value ?? ''}
                    disabled={loading}
                    aria-describedby="automation-retention-hint"
                    onChange={e => void select(e.target.value ? Number(e.target.value) : null)}
                >
                    <option value="">{t('automations.settings.retention_default', 'As long as the organisation allows')}</option>
                    {options.map(d => <option key={d} value={d}>{t('automations.settings.retention_days', '{n} days', { n: d })}</option>)}
                </select>
                <span id="automation-retention-hint" className="text-[var(--text-tertiary)]">
                    {t('automations.settings.retention_hint', 'organisation policy · the shorter period wins')}
                </span>
                {loading && <span role="status">{t('automation_control.checking', 'Checking which runs would be deleted…')}</span>}
                {failed && <p role="alert" className="text-[var(--error)]">{t('automation_control.retention_failed', 'Could not check the impact. Your retention setting is unchanged. Try again.')}</p>}
                {proposal && (
                    <div className="rounded-lg border border-[var(--border-default)] p-3 space-y-2">
                        <div role="status">
                            <p>{t('automation_control.retention_impact', 'The next cleanup permanently deletes completed runs older than {days} days. Currently affected runs: {runs}.', { ...proposal.impact })}</p>
                            <p>{t('automation_control.retention_data', 'Golden runs: {goldens}. Form scenarios: {scenarios}. Saved test inputs: {fixtures}.', { ...proposal.impact })}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <button type="button" className={PRIMARY_BTN} onClick={() => { setProposal(null); onChange(proposal.requested); }}>
                                {t('automation_control.retention_apply', 'Apply retention period')}
                            </button>
                            <button type="button" className={SECONDARY_BTN} onClick={() => setProposal(null)}>{t('automation_control.cancel', 'Cancel')}</button>
                        </div>
                    </div>
                )}
            </div>
        </>
    );
}
