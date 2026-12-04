import { ArrowLeft, ArrowRight, Save, Trash2, Settings, Sparkles, Euro, CalendarPlus, Eye } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ComponentType } from 'react';
import { usePlanForm } from './usePlanForm';
import type { PlanForm, PlanRecord, PlanSectionProps } from './usePlanForm';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { LucideIcon } from 'lucide-react';
import { Dot } from '../ui/Badge';
import { BasicsSection }     from './sections/BasicsSection';
import { FeaturesSection }   from './sections/FeaturesSection';
import { PricingSection }    from './sections/PricingSection';
import { TrialSection }      from './sections/TrialSection';
import { VisibilitySection } from './sections/VisibilitySection';

const SECTIONS: { id: string; label: string; icon: LucideIcon }[] = [
    { id: 'basics',     label: 'Basics',     icon: Settings },
    { id: 'features',   label: 'Features',   icon: Sparkles },
    { id: 'pricing',    label: 'Pricing',    icon: Euro },
    { id: 'trial',      label: 'Trial',      icon: CalendarPlus },
    { id: 'visibility', label: 'Visibility', icon: Eye },
];

const SECTION_COMPONENTS: Record<string, ComponentType<PlanSectionProps>> = {
    basics:     BasicsSection,
    features:   FeaturesSection,
    pricing:    PricingSection,
    trial:      TrialSection,
    visibility: VisibilitySection,
};

function isSectionValid(id: string, form: PlanForm) {
    switch (id) {
        case 'basics':  return form.name.trim().length > 0;
        case 'pricing': return form.billing_model === 'metered' || form.price != null || form.price === 0;
        default:        return true;
    }
}

interface PlanEditorProps {
    plan?: PlanRecord | null;
    onSave: (form: PlanForm) => void;
    onDelete?: () => void;
    onBack: () => void;
    saving?: boolean;
    isNew?: boolean;
}

export function PlanEditor({ plan, onSave, onDelete, onBack, saving, isNew: isNewProp }: PlanEditorProps) {
    const { t } = useTranslation();
    const sectionLabels: Record<string, string> = {
        basics:     t('admin_subscriptions.plan_editor_sec_basics', 'Basics'),
        features:   t('admin_subscriptions.plan_editor_sec_features', 'Features'),
        pricing:    t('admin_subscriptions.plan_editor_sec_pricing', 'Pricing'),
        trial:      t('admin_subscriptions.plan_editor_sec_trial', 'Trial'),
        visibility: t('admin_subscriptions.plan_editor_sec_visibility', 'Visibility'),
    };
    const { form, update, valid } = usePlanForm(plan);
    const [activeIdx, setActiveIdx] = useState(0);

    const active     = SECTIONS[activeIdx];
    const isFirst    = activeIdx === 0;
    const isLast     = activeIdx === SECTIONS.length - 1;
    const ActiveSec  = SECTION_COMPONENTS[active.id];

    const validStates = useMemo(
        () => Object.fromEntries(SECTIONS.map(s => [s.id, isSectionValid(s.id, form)])),
        [form]
    );
    const canAdvance = validStates[active.id];

    // Template gallery seeds `plan` with a full payload but still wants the
    // editor to behave as "create new" — explicit prop wins over the truthy
    // plan inference.
    const isNew = isNewProp ?? !plan;
    const title = isNew ? (form.name || t('admin_subscriptions.plan_editor_new_plan', 'New Plan')) : (form.name || plan?.name || t('admin_subscriptions.plan_editor_plan', 'Plan'));

    const goTo  = (idx: number) => setActiveIdx(Math.max(0, Math.min(SECTIONS.length - 1, idx)));
    const next  = () => goTo(activeIdx + 1);
    const prev  = () => goTo(activeIdx - 1);

    return (
        <div className="absolute inset-0 flex flex-col bg-[var(--ui-bg-surface)]">
            {/* Top bar */}
            <header className="flex shrink-0 items-center gap-3 border-b border-[var(--ui-border)] px-6 py-3">
                <IconButton icon={ArrowLeft} size="sm" onClick={onBack} label={t('admin_subscriptions.plan_editor_back', 'Back to plans')} />
                <div className="min-w-0">
                    <div className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {isNew ? t('admin_subscriptions.plan_editor_new_title', 'New subscription plan') : t('admin_subscriptions.plan_editor_edit_title', 'Edit subscription plan')}
                        <span className="ml-2">
                            {t('admin_subscriptions.plan_editor_step', '· Step {n} of {total} · {label}', { n: activeIdx + 1, total: SECTIONS.length, label: sectionLabels[active.id] })}
                        </span>
                    </div>
                    <h2 className="truncate text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{title || t('admin_subscriptions.plan_editor_untitled', 'Untitled plan')}</h2>
                </div>
            </header>

            {/* Body */}
            <div className="flex min-h-0 flex-1">
                {/* Left section nav */}
                <nav className="hidden w-[220px] shrink-0 flex-col gap-0.5 border-r border-[var(--ui-border)] px-3 py-4 md:flex">
                    {SECTIONS.map((s, idx) => {
                        const isActive = activeIdx === idx;
                        const ok       = validStates[s.id];
                        const Icon     = s.icon;
                        return (
                            <button
                                key={s.id}
                                type="button"
                                onClick={() => goTo(idx)}
                                className={cx(
                                    'relative flex h-9 items-center gap-3 rounded-[var(--ui-radius-md)] pl-2 pr-2 text-left transition-colors',
                                    isActive
                                        ? 'bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)]'
                                        : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]',
                                    TEXT_MD,
                                    FOCUS_RING,
                                )}
                            >
                                <span className={cx(
                                    'inline-flex size-5 shrink-0 items-center justify-center rounded-[var(--ui-radius-sm)] font-semibold tabular-nums',
                                    isActive ? 'bg-[var(--ui-primary)] text-[var(--ui-on-primary)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
                                    TEXT_XS,
                                )}>
                                    {idx + 1}
                                </span>
                                <Icon className={cx('size-4 shrink-0', isActive ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-subtle)]')} strokeWidth={1.75} />
                                <span className="flex-1">{sectionLabels[s.id]}</span>
                                <Dot tone={ok ? 'success' : 'neutral'} />
                            </button>
                        );
                    })}
                </nav>

                {/* Right content — one section at a time */}
                <div className="flex-1 overflow-y-auto">
                    <div key={active.id} className="mx-auto max-w-2xl px-6 py-8 pb-32">
                        <ActiveSec form={form} update={update} />
                    </div>
                </div>
            </div>

            {/* Sticky save bar */}
            <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--ui-border)] px-6 py-3">
                <div>
                    {!isNew && (
                        <Button variant="secondary" icon={Trash2} onClick={onDelete} size="sm">
                            {t('admin_subscriptions.plan_editor_delete', 'Delete plan')}
                        </Button>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    <Button variant="ghost" onClick={onBack}>{t('admin_subscriptions.plan_editor_cancel', 'Cancel')}</Button>
                    <Button variant="secondary" icon={ArrowLeft} onClick={prev} disabled={isFirst}>
                        {t('admin_subscriptions.plan_editor_previous', 'Previous')}
                    </Button>
                    {isLast ? (
                        <Button
                            variant="primary"
                            icon={Save}
                            onClick={() => onSave(form)}
                            disabled={!valid || saving}
                            busy={saving}
                        >
                            {saving ? t('admin_subscriptions.plan_editor_saving', 'Saving…') : isNew ? t('admin_subscriptions.plan_editor_create', 'Create plan') : t('admin_subscriptions.plan_editor_save', 'Save changes')}
                        </Button>
                    ) : (
                        <Button
                            variant="primary"
                            onClick={next}
                            disabled={!canAdvance}
                        >
                            {t('admin_subscriptions.plan_editor_next', 'Next')}
                            <ArrowRight aria-hidden="true" className="size-4" />
                        </Button>
                    )}
                </div>
            </footer>
        </div>
    );
}
