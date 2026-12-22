import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { TextField } from '@/ui/fields';
import { PolicyHeading, PolicyToggle } from '@/components/admin/privacyCompliance/PolicyControls';

const MIN_DAYS = 60;
const DEFAULT_DAYS = 365;

type Props = {
    settings: Record<string, unknown>;
    canManage: boolean;
    save?: (patch: Record<string, unknown>) => unknown;
};

function validPeriod(value: string, enabled: boolean) {
    const days = Number(value);
    return value !== '' && Number.isInteger(days) && days >= (enabled ? MIN_DAYS : 0) && days <= 36500;
}

function retentionDraft(settings: Props['settings'], enabled: boolean | undefined, days: string | undefined) {
    const storedOn = settings.memory_retention_enabled === true;
    const declared = typeof settings.default_retention_days === 'number' ? settings.default_retention_days : null;
    const effective = declared != null && declared >= MIN_DAYS ? declared : DEFAULT_DAYS;
    const nextEnabled = enabled ?? storedOn;
    const nextDays = days ?? (declared != null ? String(declared) : storedOn ? String(effective) : '');
    const period = Number(nextDays);
    const valid = days === undefined && !nextEnabled || validPeriod(nextDays, nextEnabled);
    const dirty = storedOn !== nextEnabled || days !== undefined;
    const confirmationNeeded = nextEnabled && (!storedOn || period < effective);

    return { storedOn, effective, nextEnabled, nextDays, period, valid, dirty, confirmationNeeded };
}

export default function MemoryRetentionControls({ settings, canManage, save }: Props) {
    const { t } = useTranslation();
    const [enabled, setEnabled] = useState<boolean | undefined>(undefined);
    const [days, setDays] = useState<string | undefined>(undefined);
    const [confirm, setConfirm] = useState(false);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const { storedOn, effective, nextEnabled, nextDays, period, valid, dirty, confirmationNeeded } = retentionDraft(settings, enabled, days);

    const submit = async () => {
        if (!save || !canManage || !valid || !dirty || saving) return;
        setSaving(true);
        setFailed(false);
        try {
            await save({
                memory_retention_enabled: nextEnabled,
                ...(nextDays !== '' ? { default_retention_days: period } : {}),
                ...(confirmationNeeded ? { confirm_memory_retention: true } : {}),
            });
            setEnabled(undefined);
            setDays(undefined);
            setConfirm(false);
        } catch { setFailed(true); }
        finally { setSaving(false); }
    };

    return <section className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-4">
        <PolicyHeading title={t('compliance.retention_title', 'Automated memory deletion')} />
        <p className="m-0 pb-2 text-[var(--ui-text-muted)]">
            {storedOn ? t('compliance.retention_effective', 'Stored memories without their own deadline are eligible for deletion after {n} days.', { n: effective })
                : t('compliance.retention_inactive', 'Deletion based on this retention window is off. Existing memory deadlines still apply.')}
        </p>
        <PolicyToggle title={t('compliance.retention_switch', 'Delete stored memories automatically')} checked={nextEnabled}
            disabled={!canManage || saving} onChange={setEnabled} />
        {canManage && <>
            <label className="block font-medium" htmlFor="compliance-memory-days">{t('compliance.default_retention_days', 'Memory retention (days)')}</label>
            <TextField id="compliance-memory-days" type="number" min={nextEnabled ? MIN_DAYS : 0} max={36500}
                value={nextDays} onChange={event => setDays(event.target.value)} aria-invalid={!valid} className="my-1 max-w-36" />
            <p className="m-0 pb-2 text-[var(--ui-text-muted)]">{t('compliance.retention_minimum', 'Enter at least 60 days to turn on automated deletion.')}</p>
            <Button variant="secondary" disabled={!valid || !dirty || saving || !save} onClick={() => {
                if (confirmationNeeded) setConfirm(true);
                else void submit();
            }}>{t('compliance.retention_save', 'Save memory retention')}</Button>
        </>}
        {failed && !confirm && <p role="alert">{t('compliance.controls_save_failed', 'Could not save your settings. Try again.')}</p>}
        <Dialog open={confirm} onClose={() => { if (!saving) setConfirm(false); }}
            title={t('compliance.retention_confirm', 'Confirm automated memory deletion')}
            primary={{ label: t('compliance.retention_confirm_action', 'Confirm deletion policy'), onClick: () => void submit(), busy: saving, tone: 'danger' }}>
            <p>{t('compliance.retention_confirm_detail', 'Stored memories without their own deadline can be deleted after {n} days. Permanently deleted memories cannot be recovered.', { n: period })}</p>
            {failed && <p role="alert">{t('compliance.controls_save_failed', 'Could not save your settings. Try again.')}</p>}
        </Dialog>
    </section>;
}
