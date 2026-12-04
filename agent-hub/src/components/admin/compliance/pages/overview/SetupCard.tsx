import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { toneInkClass } from '../../shared/toneClasses';
import SetupStepBody, {
    LEGAL_BASES, SETUP_STEPS, SETUP_STEP_COUNT,
    applyAutoDetect, canProceed, firstOpenStep, initialSetupData, setupBody, stepIsComplete,
} from '../../setup/SetupSteps';
import type { SetupBody, SetupData, SetupSettings } from '../../setup/SetupSteps';
import type { OrgUser } from '../../shared/UserPicker';
import type { TranslateFn } from '@/hooks/useTranslation';
import { logger } from '@/utils/logger';

interface SetupCardProps {
    settings?: SetupSettings | null;
    orgUsers?: OrgUser[] | null;
    onAutoDetect?: () => SetupSettings | null | undefined | Promise<SetupSettings | null | undefined>;
    onFinish?: (body: SetupBody) => unknown;
    onStepChange?: (step: number) => void;
    className?: string;
    testId?: string;
}

/**
 * SetupCard — the ONE not-set-up path (artboard 1g, PLAN-FRONTEND C13).
 *
 * No banner, no hero, no modal: the four steps live inline at the top of the
 * Overview, pre-filled from `onAutoDetect()` and saved in one call to
 * `onFinish(setupBody(data))`. Auto-detect never overwrites a setting the org
 * already saved (that rule lives in `applyAutoDetect`), and a failing
 * auto-detect endpoint is invisible — the card still works, just without the
 * "from your configuration" hints.
 *
 *   settings        core.settings (the saved compliance settings, may be null)
 *   orgUsers        [] | null — the directory for the DPO / recipient pickers
 *   onAutoDetect()  core.autoDetect — POST /auto-detect-settings
 *   onFinish(body)  core.finishSetup
 *   onStepChange(n) reports the 1-based active step (the header pill)
 */
export default function SetupCard({
    settings = null, orgUsers = null, onAutoDetect, onFinish, onStepChange,
    className = '', testId = 'setup-card',
}: SetupCardProps) {
    const { t } = useTranslation();
    const [data, setData] = useState(() => initialSetupData(settings));
    const [detectedFields, setDetectedFields] = useState<string[]>([]);
    const [active, setActive] = useState(() => Math.min(firstOpenStep(initialSetupData(settings)), SETUP_STEP_COUNT - 1));
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const detectRan = useRef(false);
    const reported = useRef<number | null>(null);

    // Pre-fill once. A 5xx here is not an error the user needs to see: the four
    // fields are still editable, they are simply empty.
    const applyDetected = useEffectEvent((detected: SetupSettings | null | undefined) => {
        const { patch, hit } = applyAutoDetect(detected, settings);
        if (hit.length) {
            setData((prev: SetupData) => ({ ...prev, ...patch }));
            setDetectedFields(hit);
            setActive((prev: number) => (prev === 0 && !canProceed(0, { ...data, ...patch }) ? 0 : prev));
        }
    });
    useEffect(() => {
        if (detectRan.current || typeof onAutoDetect !== 'function') return;
        detectRan.current = true;
        let alive = true;
        Promise.resolve()
            .then(() => onAutoDetect())
            .then((detected: SetupSettings | null | undefined) => { if (alive) applyDetected(detected); })
            .catch(() => { /* the card works without the pre-fill */ });
        return () => { alive = false; };
    }, [onAutoDetect]);

    // The header shows "Setup · step n of 4"; the page forwards this upward.
    useEffect(() => {
        const step = active + 1;
        if (reported.current === step) return;
        reported.current = step;
        onStepChange?.(step);
    }, [active, onStepChange]);

    const update = (patch: Partial<SetupData>) => setData((prev: SetupData) => ({ ...prev, ...patch }));
    const detected = useMemo(() => new Set(detectedFields), [detectedFields]);
    const ready = canProceed(active, data);
    const last = active === SETUP_STEP_COUNT - 1;

    const openStep = (index: number) => { setActive(index); setOpen(true); };

    const advance = async () => {
        if (!ready) return;
        if (!last) { setActive(active + 1); return; }
        setSaving(true);
        try { await onFinish?.(setupBody(data)); }
        catch (err) { logger.debug('the hook toasts; the card stays open so nothing is lost', err); }
        finally { setSaving(false); }
    };

    return (
        <section
            className={cx('flex flex-col gap-4 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4', className)}
            data-testid={testId}
            data-step={active + 1}
            aria-label={t('compliance.setup_title', 'Setup — two minutes, four steps')}
        >
            <header className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                    <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                        {t('compliance.setup_title', 'Setup — two minutes, four steps')}
                    </h3>
                    <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('compliance.setup_lead', 'Pre-filled from your configuration — check it and adjust. The first scan runs straight after.')}
                    </p>
                </div>
                {!open ? (
                    <Button variant="primary" onClick={() => setOpen(true)} data-testid={`${testId}-cta`}>
                        {t('compliance.setup_continue', 'Continue with step {n}', { n: active + 1 })}
                        <ChevronRight className="size-4" aria-hidden />
                    </Button>
                ) : null}
            </header>

            <ol
                className="m-0 grid list-none grid-cols-4 gap-2 p-0 @max-[1180px]/cpage:grid-cols-2"
                data-testid={`${testId}-tiles`}
            >
                {SETUP_STEPS.map((step, index) => {
                    const done = stepIsComplete(index, data) && index !== active;
                    const isActive = index === active;
                    return (
                        <li key={step.key}>
                            <button
                                type="button"
                                onClick={() => openStep(index)}
                                aria-current={isActive ? 'step' : undefined}
                                data-testid={`${testId}-tile-${step.key}`}
                                data-state={done ? 'done' : isActive ? 'active' : 'pending'}
                                className={cx(
                                    'flex w-full flex-col gap-1.5 rounded-[var(--ui-radius-md)] border px-3 py-2.5 text-left transition-colors',
                                    isActive ? 'border-[var(--ui-text)] bg-[var(--ui-bg-subtle)]' : 'border-[var(--ui-border)] hover:bg-[var(--ui-bg-hover)]',
                                    FOCUS_RING,
                                )}
                            >
                                <span className="flex items-center gap-2">
                                    <StepDisc index={index} done={done} active={isActive} />
                                    <span className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>
                                        {t(step.titleKey)}
                                    </span>
                                </span>
                                <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)} data-testid={`${testId}-tile-value`}>
                                    {tileValue(index, data, detected, t)}
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ol>

            {open ? (
                <div className="flex flex-col gap-4 border-t border-[var(--ui-border)] pt-4" data-testid={`${testId}-body`}>
                    <SetupStepBody step={active} data={data} onChange={update} orgUsers={orgUsers} />
                    <div className="flex flex-wrap items-center gap-2">
                        {active > 0 ? (
                            <Button variant="secondary" onClick={() => setActive(active - 1)} data-testid={`${testId}-back`}>
                                {t('compliance.back', 'Back')}
                            </Button>
                        ) : null}
                        <Button variant="primary" onClick={advance} disabled={!ready} busy={saving} data-testid={`${testId}-next`}>
                            {last
                                ? t('compliance.setup_finish', 'Finish setup and run the first scan')
                                : t('compliance.next', 'Next')}
                        </Button>
                        {!ready ? (
                            <span className={cx(TEXT_SM, toneInkClass('warning'))} data-testid={`${testId}-blocked`}>
                                {active === 0
                                    ? t('compliance.setup_need_dpo', 'A name and an e-mail address are needed to continue.')
                                    : t('compliance.setup_need_legal', 'Pick at least one legal basis.')}
                            </span>
                        ) : null}
                    </div>
                </div>
            ) : null}
        </section>
    );
}

function StepDisc({ index, done, active }: { index: number; done: boolean; active: boolean }) {
    if (done) {
        return (
            <span className="inline-flex size-[22px] shrink-0 items-center justify-center rounded-full bg-[var(--ui-success-soft)] text-[var(--ui-success)]" aria-hidden>
                <Check className="size-3" />
            </span>
        );
    }
    return (
        <span
            className={cx(
                'inline-flex size-[22px] shrink-0 items-center justify-center rounded-full border font-medium tabular-nums', TEXT_XS,
                active ? 'border-[var(--ui-text)] text-[var(--ui-text)]' : 'border-[var(--ui-border-strong)] text-[var(--ui-text-muted)]',
            )}
            aria-hidden
        >
            {index + 1}
        </span>
    );
}

/** The "pre-filled value" line under a tile — the fact, plus where it came from. */
function tileValue(index: number, data: Partial<SetupData> | null | undefined, detected: ReadonlySet<string> | null | undefined, t: TranslateFn): string {
    const from = (field: string, text: string): string => (detected?.has?.(field)
        ? t('compliance.setup_from_config', '{value} · from your configuration', { value: text })
        : text);
    if (index === 0) {
        if (!data?.dpo_name && !data?.dpo_email) return t('compliance.setup_hint_dpo', 'who answers a data-subject request');
        return from('dpo_name', [data.dpo_name, data.dpo_email].filter(Boolean).join(' · '));
    }
    if (index === 1) {
        const bases = Array.isArray(data?.legal_bases) ? data.legal_bases : [];
        if (!bases.length) return t('compliance.setup_hint_legal', 'why you may process personal data');
        const names = bases.map((id: string) => {
            const lb = LEGAL_BASES.find((b: { id: string }) => b.id === id);
            return lb ? t(lb.labelKey) : id;
        }).join(', ');
        return detected?.has?.('legal_bases')
            ? t('compliance.setup_suggested', 'suggested: {values}', { values: names })
            : names;
    }
    if (index === 2) {
        const residency = t(`compliance.residency_${data?.data_residency || 'eu'}`);
        const days = data?.default_retention_days;
        const text = days != null && days !== ''
            ? t('compliance.setup_residency_value', '{residency} · {days} days', { residency, days })
            : residency;
        return from('data_residency', text);
    }
    const recipients = Array.isArray(data?.breach_recipients) ? data.breach_recipients : [];
    if (!recipients.length) return t('compliance.setup_hint_breach', 'who gets to see the 72-hour clock');
    return from('breach_recipients', t('compliance.setup_recipients_value', '{n} recipients', { n: recipients.length }));
}
