import { ListChecks } from 'lucide-react';

import { STEPS, factsForStep, stepLink, type CopyContext, type Fact, type StepDef } from './overviewCopy';
import type { GoTo, Posture } from './types';
import { QUIET_BTN } from '@/components/shared/adminUi';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/**
 * "How things stand": every posture row, grouped into the four steps a
 * message passes through. Read-only on purpose — a summary that also edits is
 * a second home for every setting, and the two drift. Each card's link opens
 * the tab that owns its settings.
 */

function FactLine({ fact }: { fact: Fact }) {
    let valueClass = 'font-normal text-[var(--ui-text)]';
    if (fact.warn) valueClass = 'font-semibold text-[var(--warning-ink)]';
    else if (fact.strong) valueClass = 'font-semibold text-[var(--ui-text)]';
    return (
        <>
            <dt className="text-[var(--ui-text-muted)] min-w-0">{fact.label}</dt>
            <dd className="m-0 min-w-0 break-words">
                <span className={valueClass}>{fact.value}</span>
                {fact.note && <span className="text-[var(--ui-text-muted)]"> {fact.note}</span>}
            </dd>
        </>
    );
}

interface CardProps {
    step: StepDef;
    posture: Posture;
    ctx: CopyContext;
    onGoTo: GoTo;
}

function StepCard({ step, posture, ctx, onGoTo }: CardProps) {
    const { t } = ctx;
    const facts = factsForStep(posture, step.n, ctx);
    const link = stepLink(step, posture, ctx);
    const titleId = `org-shield-step-${step.n}`;
    return (
        <section
            aria-labelledby={titleId}
            className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] overflow-hidden min-w-0"
        >
            <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--ui-border)]">
                <span
                    aria-hidden="true"
                    className={cx('size-5 rounded-full bg-[var(--ui-bg-subtle)] text-[var(--ui-text)] grid place-items-center font-semibold shrink-0 tabular-nums', TEXT_XS)}
                >
                    {step.n}
                </span>
                <h4 id={titleId} title={t(step.titleKey, step.fallback)} className={cx('m-0 font-semibold text-[var(--ui-text)] min-w-0 truncate', TEXT_MD)}>
                    {t(step.titleKey, step.fallback)}
                </h4>
                <button
                    type="button"
                    onClick={() => onGoTo(step.tab)}
                    aria-label={link.ariaLabel}
                    className={`${QUIET_BTN} ml-auto -my-1 shrink-0`}
                >
                    {link.text}
                </button>
            </div>
            <dl className={cx('m-0 grid grid-cols-[minmax(0,160px)_minmax(0,1fr)] gap-x-3 gap-y-1.5 px-4 py-3', TEXT_SM)}>
                {facts.map(fact => <FactLine key={fact.id} fact={fact} />)}
            </dl>
        </section>
    );
}

interface Props {
    posture: Posture;
    ctx: CopyContext;
    onGoTo: GoTo;
}

export default function StepCards({ posture, ctx, onGoTo }: Props) {
    const { t } = ctx;
    return (
        <>
            <div className="flex items-center gap-2 flex-wrap pt-2">
                <ListChecks className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <h3 className="m-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                    {t('admin.shield_posture_title', 'How things stand')}
                </h3>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('shield_overview.stand_subtitle', 'in the order a message passes through')}
                </span>
            </div>
            <div className="grid grid-cols-1 @min-[1280px]/pane:grid-cols-2 gap-3">
                {STEPS.map(step => (
                    <StepCard key={step.n} step={step} posture={posture} ctx={ctx} onGoTo={onGoTo} />
                ))}
            </div>
        </>
    );
}
