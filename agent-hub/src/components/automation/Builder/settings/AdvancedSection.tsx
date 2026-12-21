import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { RetentionSetting } from './RetentionSetting';
import WebhookPanel from '../WebhookPanel';
import { Choice, FieldGrid, ReadOnlyFieldset, SELECT, useDebouncedSave, withDefinition } from './settingsUi';
import type { SaveFn, SettingsAutomation } from './settingsUi';
import { messageOf } from '@/utils/caughtError';
import { isAgentCalled } from './agentCallFacts';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';

/** `definition.runPolicy` (server: core/automationRunner/runPolicy.js). */
export interface RunPolicy {
    retry?: { max?: number; then?: 'stop_notify' | 'continue' };
    maxDurationMin?: number | null;
    concurrency?: 'serial' | 'parallel';
    maxConcurrentRuns?: number | null;
    retentionDays?: number | null;
    /** Whose integration connections a run started by someone else uses (default 'owner'); set in Who can do what. */
    connections?: 'owner' | 'caller';
}

function readRunPolicy(a: SettingsAutomation | null | undefined): RunPolicy {
    const raw = a?.definition?.runPolicy;
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as RunPolicy : {};
}

/** Match runDeadline.js and shared.js, including older automation-specific timeouts. */
function durationText(input: string, row: SettingsAutomation | null, t: TranslateFn) {
    const ms = row?.runTimeoutMs;
    const fallback = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.min(ms, 3_600_000) : 300_000;
    const override = parseDuration(input);
    const budget = override ? override * 60_000 : fallback;
    const time = budget % 60_000 === 0
        ? t('automation_edits.duration_min', '{count} min', { count: budget / 60_000 })
        : t('automation_edits.duration_sec', '{count} s', { count: budget / 1000 });
    return t('automation_edits.work_budget', 'Work time limit: {time}.', { time });
}

/** Clamp a typed duration into the server's 1..60 range; empty uses the default. */
export function parseDuration(value: string): number | null {
    if (!value.trim()) return null;
    const n = Math.trunc(Number(value));
    if (!Number.isFinite(n)) return null;
    return Math.min(Math.max(n, 1), 60);
}

interface Props {
    automation: SettingsAutomation | null;
    onSave: SaveFn;
    /** Open on mount (a deep link to #advanced). */
    defaultOpen?: boolean;
    expandRequest?: number;
    /** The viewer may only look (a view or run share). */
    readOnly?: boolean;
}

/**
 * Settings › Advanced (artboard 5e-7), collapsed by default: what happens when
 * a step fails, the time budget, parallel runs, how long runs are kept, and
 * the webhooks. Every choice has a safe default and saves by itself.
 */
export default function AdvancedSection({ automation, onSave, defaultOpen = false, expandRequest = 0, readOnly = false }: Props) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(defaultOpen);
    // A deep link to #advanced while the page is already open unfolds it too.
    useAdjustOnChange([defaultOpen], () => { if (defaultOpen) setOpen(true); });
    useAdjustOnChange([expandRequest], () => { if (expandRequest > 0) setOpen(true); });
    const policy = readRunPolicy(automation);
    const [duration, setDuration] = useState(policy.maxDurationMin ? String(policy.maxDurationMin) : '');
    const [error, setError] = useState<string | null>(null);
    useAdjustOnChange([policy.maxDurationMin], () => setDuration(policy.maxDurationMin ? String(policy.maxDurationMin) : ''));

    const savePolicy = async (patch: Partial<RunPolicy>) => {
        setError(null);
        const next: RunPolicy = { ...readRunPolicy(automation), ...patch };
        try { await onSave(withDefinition(automation, 'runPolicy', next)); } catch (e) { setError(messageOf(e, t('automations.settings.save_failed', 'Could not save this change.'))); }
    };
    const durationSave = useDebouncedSave<string>((v) => void savePolicy({ maxDurationMin: parseDuration(v) }));

    const concurrency = policy.concurrency ?? (isAgentCalled(automation?.definition) ? 'parallel' : 'serial');
    const retryMax = policy.retry?.max ?? 0;
    const retryThen = policy.retry?.then ?? 'stop_notify';

    return (
        <div className="flex flex-col gap-3">
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                className="flex items-center gap-2 text-left text-[var(--text-secondary)] flex-wrap"
            >
                <ChevronRight size={14} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
                <h2 className="text-base font-semibold text-[var(--text-primary)]">{t('automations.settings.advanced', 'Advanced')}</h2>
                {!open && <span className="text-[12px]">{t('automations.settings.advanced_summary', 'error handling · maximum duration · keeping runs · webhooks')}</span>}
            </button>
            {open && (
                <ReadOnlyFieldset readOnly={readOnly} className="flex flex-col gap-3">
                    <FieldGrid>
                        <span className="pt-1 font-medium">{t('automations.settings.retry_label', 'If a step fails')}</span>
                        <div className="flex items-center gap-2 flex-wrap">
                            <select
                                aria-label={t('automations.settings.retry_times', 'Retries')}
                                className={SELECT}
                                value={retryMax}
                                onChange={(e) => void savePolicy({ retry: { max: Number(e.target.value), then: retryThen } })}
                            >
                                <option value={0}>{t('automations.settings.retry_none', 'Do not retry')}</option>
                                {[1, 2, 3, 4, 5].map((n) => (
                                    <option key={n} value={n}>{t('automations.settings.retry_n', 'Try {n}× more', { n })}</option>
                                ))}
                            </select>
                            <span>{t('automations.settings.retry_then', 'then')}</span>
                            <select
                                aria-label={t('automations.settings.retry_after', 'After the last attempt')}
                                className={SELECT}
                                value={retryThen}
                                onChange={(e) => void savePolicy({ retry: { max: retryMax, then: e.target.value as 'stop_notify' | 'continue' } })}
                            >
                                <option value="stop_notify">{t('automations.settings.retry_stop', 'stop and notify')}</option>
                                <option value="continue">{t('automations.settings.retry_continue', 'carry on with the next step')}</option>
                            </select>
                        </div>

                        <label htmlFor="automation-settings-duration" className="pt-1 font-medium">{t('automations.settings.max_duration', 'Maximum duration')}</label>
                        <div className="flex items-center gap-2 flex-wrap">
                            <input
                                id="automation-settings-duration"
                                type="number"
                                min={1}
                                max={60}
                                placeholder={t('automation_edits.use_default', 'Use default')}
                                aria-describedby="automation-duration-hint"
                                className={`${SELECT} w-32`}
                                value={duration}
                                onChange={(e) => { setDuration(e.target.value); durationSave.schedule(e.target.value); }}
                                onBlur={durationSave.flush}
                            />
                            <span>{t('automations.settings.minutes', 'minutes')}</span>
                            <span id="automation-duration-hint" className="text-[var(--text-tertiary)]">
                                {durationText(duration, automation, t)}{' '}
                                <span>{t('automations.settings.max_duration_hint', 'waiting for people does not count')}</span>
                            </span>
                        </div>

                        <span className="pt-1 font-medium">{t('automations.settings.concurrency', 'Run at the same time')}</span>
                        <div>
                            <Choice
                                label={t('automations.settings.concurrency', 'Run at the same time')}
                                // An automation an agent starts runs in parallel unless set (server: runPolicy.js).
                                value={concurrency}
                                onChange={(v) => void savePolicy({ concurrency: v })}
                                options={[
                                    { value: 'serial', label: t('automations.settings.concurrency_serial', 'One at a time') },
                                    { value: 'parallel', label: t('automations.settings.concurrency_parallel', 'Allowed at the same time') },
                                ]}
                            />
                        </div>

                        {concurrency === 'parallel' && (
                            <>
                                <label htmlFor="automation-run-limit" className="pt-1 font-medium">{t('automation_control.cap', 'Maximum parallel runs')}</label>
                                <div className="flex flex-col items-start gap-1">
                                    <select
                                        id="automation-run-limit"
                                        className={SELECT}
                                        value={policy.maxConcurrentRuns ?? ''}
                                        onChange={e => void savePolicy({ maxConcurrentRuns: e.target.value ? Number(e.target.value) : null })}
                                        aria-describedby={policy.maxConcurrentRuns ? 'automation-run-limit-note' : undefined}
                                    >
                                        <option value="">{t('automation_control.unbounded', 'No per-automation limit')}</option>
                                        {Array.from({ length: 100 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
                                    </select>
                                    {policy.maxConcurrentRuns && <p className="text-[var(--text-tertiary)]" id="automation-run-limit-note">
                                        {t('automation_control.cap_hint', 'New live runs wait in order. When 100 are waiting, new requests are refused and queued events can retry. Paused runs release their place and wait again on resume.')}
                                    </p>}
                                </div>
                            </>
                        )}

                        <RetentionSetting
                            key={JSON.stringify([automation?.id, policy.retentionDays])}
                            id={automation?.id}
                            value={policy.retentionDays ?? null}
                            onChange={retentionDays => void savePolicy({ retentionDays })}
                        />
                    </FieldGrid>
                    {automation?.liveVersion != null && !readOnly && (
                        <p className="text-[var(--text-tertiary)]">
                            {t('automation_control.live_note', 'Saved settings apply to new live runs immediately. Changes to steps still need to be published.')}
                        </p>
                    )}
                    {error && <div role="alert" className="text-[12px] text-[var(--error)]">{error}</div>}
                    {automation?.id && (
                        <div className="pt-3 border-t border-[var(--border-default)]">
                            <WebhookPanel automation={automation} />
                        </div>
                    )}
                </ReadOnlyFieldset>
            )}
        </div>
    );
}
