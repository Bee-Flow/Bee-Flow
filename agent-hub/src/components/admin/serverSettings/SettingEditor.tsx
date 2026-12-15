import { useEffect, useId, useRef, useState } from 'react';
import { RotateCcw, RotateCw, Undo2 } from 'lucide-react';
import { ApiError } from '@/api/client';
import { type ServerSetting, useSaveServerSettings } from '@/api/queries/serverSettings';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Select, Switch, TextField } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';
import { VariableName } from './SettingRows';
import { asInput, currentValue, formatValue, inherited, parseInput, suitableUnit, unitsFor, type Unit, valueSource } from './values';

interface Props {
    setting: ServerSetting;
    revision: number;
    detail: string;
    refreshSeconds: number;
    close: () => void;
    saved: (pending: boolean) => void;
    reload: () => Promise<boolean>;
}

interface Entry {
    unit: Unit;
    text: string;
}

function initialEntry(s: ServerSetting, locale: string) {
    const value = s.override ?? inherited(s);
    const unit = suitableUnit(s, value ?? s.defaultValue);
    return { unit, text: value === null ? '' : asInput(value, unit, locale) };
}

function NumberEntry({ setting, entry, change, disabled }: {
    setting: ServerSetting; entry: Entry; change: (entry: Entry) => void; disabled: boolean;
}) {
    const { t, resolvedLocale } = useTranslation();
    const id = useId();
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => { input.current?.select(); }, []);
    const units = unitsFor(setting);
    const value = parseInput(entry.text, entry.unit, setting);
    const display = (n: number) => formatValue(setting, n, t, resolvedLocale);
    const raw = units[0];
    const hint = t(setting.kind === 'integer' && entry.unit.factor === 1 ? 'server_settings.whole_range' : 'server_settings.range',
        { min: display(setting.min), max: display(setting.max) });
    function switchUnit(unit: Unit) {
        change({ unit, text: value === null ? entry.text : asInput(value, unit, resolvedLocale) });
    }
    return (
        <div className="space-y-1.5">
            <label htmlFor={id} className="block font-medium">{t('server_settings.new_value')}</label>
            <div className="flex items-center gap-2">
                <TextField id={id} value={entry.text} inputMode="decimal" autoComplete="off" disabled={disabled}
                    className="w-full flex-1 tabular-nums" ref={input} maxLength={32}
                    onChange={event => change({ ...entry, text: event.target.value })}
                    aria-invalid={value === null} aria-describedby={id + '-range'} />
                {units.length > 1
                    ? <Select aria-label={t('server_settings.unit_label')} disabled={disabled} value={entry.unit.id}
                        onChange={event => switchUnit(units.find(u => u.id === event.target.value) ?? raw)}>
                        {units.map(u => <option key={u.id} value={u.id}>{t('server_settings.unit.' + u.id)}</option>)}
                    </Select>
                    : raw.id && <span>{t('server_settings.unit.' + raw.id)}</span>}
            </div>
            <p id={id + '-range'} className={cx(TEXT_SM, value === null ? 'text-[var(--ui-danger)]' : 'text-[var(--ui-text-muted)]')}>
                {value === null ? t('server_settings.invalid', { range: hint }) : hint}
            </p>
        </div>
    );
}

function Sources({ setting: s }: { setting: ServerSetting }) {
    const { t, resolvedLocale } = useTranslation();
    const display = (n: number | null) => formatValue(s, n, t, resolvedLocale);
    const entries = [[t('server_settings.now', { source: valueSource(s, t) }), display(currentValue(s))]];
    if (s.active !== null || s.environment !== null || s.invalidEnvironment) {
        entries.push([t('server_settings.source.default'), display(s.defaultValue)]);
    }
    if (s.active !== null && s.environment !== null) entries.push([t('server_settings.source.installation'), display(s.environment)]);
    if (s.pending) entries.push([t('server_settings.waiting'), display(s.override ?? inherited(s))]);
    return (
        <div className="space-y-1.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2">
            {entries.map(([key, value]) => (
                <div key={key} className={cx('flex flex-wrap justify-between gap-x-3', TEXT_SM)}>
                    <span className="text-[var(--ui-text-muted)]">{key}</span>
                    <span className="font-medium tabular-nums">{value}</span>
                </div>
            ))}
        </div>
    );
}

function SaveProblem({ conflict, retry, reloadFailed }: { conflict: boolean; retry: () => void; reloadFailed: boolean }) {
    const { t } = useTranslation();
    return conflict
        ? <Banner tone="warning" message={t(reloadFailed ? 'server_settings.refresh_error' : 'server_settings.conflict')}
            action={<Button size="sm" onClick={retry}>{t('server_settings.refresh')}</Button>} />
        : <Banner tone="danger" message={t('server_settings.save_error')} />;
}

function SavePreview({ setting, next, refreshSeconds, reset }: {
    setting: ServerSetting; next: number | null; refreshSeconds: number; reset: boolean;
}) {
    const { t, resolvedLocale } = useTranslation();
    const pending = setting.restart && (reset ? null : next) !== setting.active;
    const value = next === null ? t('server_settings.installation_value') : formatValue(setting, next, t, resolvedLocale);
    const retention = setting.name.includes('_RETENTION_') || setting.name.endsWith('RESTORE_POINT_DAYS')
        || setting.name.endsWith('_TTL_HOURS') || setting.name.endsWith('_TTL_DAYS');
    const cancelling = setting.pending && setting.restart && !pending;
    return (
        <div className="space-y-2" aria-live="polite">
            <p className={cx('flex items-start gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {pending && <RotateCw aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
                {cancelling ? t('server_settings.cancel_pending') : pending
                    ? t('server_settings.restart_notice', { value }) : t('server_settings.live_notice', { value, seconds: refreshSeconds })}
            </p>
            {retention && <Banner tone="warning" message={t('server_settings.retention_notice')} />}
        </div>
    );
}

function ValueEntry({ setting, entry, change, disabled, restoring, next }: {
    setting: ServerSetting; entry: Entry; change: (entry: Entry) => void; disabled: boolean; restoring: boolean; next: number | null;
}) {
    const { t, resolvedLocale } = useTranslation();
    if (restoring) {
        if (setting.invalidEnvironment) return <Banner message={t('server_settings.reset_unreadable')} />;
        const label = setting.environment !== null ? 'server_settings.reset_installation' : 'server_settings.reset_default';
        return <Banner message={t(label, { value: formatValue(setting, next, t, resolvedLocale) })} />;
    }
    if (setting.kind === 'choice' || (setting.kind === 'switch' && setting.invalidEnvironment && setting.override === null)) return (
        <label className="flex flex-col gap-1.5">
            <span className="font-medium">{t('server_settings.new_value')}</span>
            <Select value={entry.text} disabled={disabled} onChange={event => change({ ...entry, text: event.target.value })}>
                {entry.text === '' && <option value="" disabled>{t('server_settings.choose')}</option>}
                {(setting.options ?? ['0', '1']).map((option, index) => (
                    <option key={option} value={index}>{formatValue(setting, index, t, resolvedLocale)}</option>
                ))}
            </Select>
        </label>
    );
    if (setting.kind !== 'switch') return <NumberEntry setting={setting} entry={entry} change={change} disabled={disabled} />;
    return (
        <div className="flex items-center justify-between gap-2">
            <span>{t('server_settings.new_value')}</span>
            <span className="flex items-center gap-2">
                {t(next ? 'server_settings.on' : 'server_settings.off')}
                <Switch label={t('server_settings.new_value')} checked={next === 1} disabled={disabled}
                    onChange={on => change({ ...entry, text: on ? '1' : '0' })} />
            </span>
        </div>
    );
}

function useEdit(s: ServerSetting, revision: number, saved: Props['saved'], reload: Props['reload']) {
    const { resolvedLocale } = useTranslation();
    const [entry, setEntry] = useState(() => initialEntry(s, resolvedLocale));
    const [reset, setReset] = useState(false);
    const [reloading, setReloading] = useState(false);
    const [refreshStatus, setRefreshStatus] = useState<'idle' | 'review' | 'failed'>('idle');
    const save = useSaveServerSettings();
    const busy = save.isPending || reloading;
    const conflict = save.error instanceof ApiError && save.error.status === 409;
    const restoring = reset && s.override !== null;
    const next = restoring ? inherited(s) : parseInput(entry.text, entry.unit, s);
    const changed = restoring || (next !== null && next !== (s.override ?? inherited(s)));
    const disabled = busy || !changed || conflict;
    const submit = () => {
        if (disabled) return;
        save.mutate({ revision, changes: [{ name: s.name, value: restoring ? null : next }] }, {
            onSuccess: data => saved(!!data.settings.find(row => row.name === s.name)?.pending),
        });
    };
    async function refresh() {
        if (busy) return;
        setReloading(true);
        const updated = await reload();
        if (updated) save.reset();
        setRefreshStatus(updated ? 'review' : 'failed');
        setReloading(false);
    }
    return { entry, setEntry, reset, setReset, restoring, next, busy, changed, disabled, submit,
        refreshStatus, conflict, failed: save.isError, refresh };
}

export function SettingEditor({ setting: s, revision, detail, refreshSeconds, close, saved, reload }: Props) {
    const { t } = useTranslation();
    const { entry, setEntry, reset, setReset, restoring, next, busy, changed, disabled, submit,
        refreshStatus, conflict, failed, refresh } = useEdit(s, revision, saved, reload);
    return (
        <Dialog open title={t('server_settings.var.' + s.name, s.name)} description={detail}
            onClose={() => { if (!busy) close(); }}
            primary={{ label: t(restoring ? 'server_settings.confirm_reset' : 'server_settings.save'), onClick: submit, busy, disabled }}>
            <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); submit(); }}>
                <Sources setting={s} />
                {s.invalidEnvironment && <Banner tone="warning" message={t('server_settings.invalid_installation')} />}
                {refreshStatus === 'review' && !failed && <Banner message={t('server_settings.review')} />}
                <ValueEntry setting={s} entry={entry} change={setEntry} disabled={busy} restoring={restoring} next={next} />
                {s.override !== null && (
                    <Button className="self-start" size="sm" variant="ghost" icon={restoring ? Undo2 : RotateCcw}
                        onClick={() => setReset(!reset)} disabled={busy}>
                        {t(restoring ? 'server_settings.cancel_reset' : 'server_settings.reset')}
                    </Button>
                )}
                {changed ? <SavePreview setting={s} next={next} refreshSeconds={refreshSeconds} reset={restoring} />
                    : <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t(s.restart ? 'server_settings.restart_hint' : 'server_settings.next_use')}
                    </p>}
                <details className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <summary className="w-fit cursor-pointer">{t('server_settings.technical')}</summary>
                    <VariableName name={s.name} />
                    {s.environmentName !== s.name && <VariableName name={s.environmentName} />}
                </details>
                {failed && <SaveProblem conflict={conflict} retry={refresh} reloadFailed={refreshStatus === 'failed'} />}
            </form>
        </Dialog>
    );
}
