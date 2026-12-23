import { useId, type ReactNode, type Ref } from 'react';
import { Building2, CircleAlert, Info, LockKeyhole, SlidersHorizontal, ShieldCheck, ShieldOff, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Switch } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

const tones = {
    success: 'bg-[var(--ui-success-soft)] text-[color:color-mix(in_srgb,var(--ui-success)_87%,var(--ui-text))]',
    warning: 'bg-[var(--ui-warning-soft)] text-[color:color-mix(in_srgb,var(--ui-warning)_83%,var(--ui-text))]',
    neutral: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text)]',
};

interface StatusProps {
    enabled: boolean;
    label: string;
    tone?: keyof typeof tones;
    compact?: boolean;
    detail?: ReactNode;
    children?: ReactNode;
}

/** Always describe the published policy here. Form switches can be a draft. */
export function PolicyStatus({ enabled, label, tone, detail, children, compact }: StatusProps) {
    const state = tone ?? (enabled ? 'success' : 'neutral');
    const Icon = state === 'warning' ? TriangleAlert : enabled ? ShieldCheck : ShieldOff;
    return (
        <div className={cx('flex flex-wrap items-center justify-between gap-x-4 gap-y-3', !compact && 'pt-5 pb-1')}>
            <div className="flex min-w-0 items-center gap-3">
                <span aria-hidden="true" className={cx(
                    'grid shrink-0 place-items-center rounded-full forced-colors:border',
                    compact ? 'size-8' : 'size-11',
                    tones[state],
                )}>
                    <Icon size={compact ? 17 : 24} strokeWidth={1.8} />
                </span>
                <div className={cx('min-w-0 text-[var(--ui-text-muted)]', TEXT_SM, compact && 'flex flex-wrap items-center gap-x-3')}>
                    <div role="status" className={cx('font-semibold text-[var(--ui-text)]',
                        compact ? TEXT_MD : 'text-[length:var(--ui-text-xl)] leading-[var(--ui-leading-xl)] tracking-tight')}>
                        {label}
                    </div>
                    {detail}
                </div>
            </div>
            {children && <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>}
        </div>
    );
}

export function ManagePolicyButton({ onClick, buttonRef }: { onClick: () => void; buttonRef?: Ref<HTMLButtonElement> }) {
    const { t } = useTranslation();
    return (
        <Button ref={buttonRef} variant="primary" icon={SlidersHorizontal} onClick={onClick} className="max-sm:min-h-11">
            {t('privacy_compliance.manage', 'Manage settings')}
        </Button>
    );
}

/** Use the width of the panel so this also fits beside an open admin rail. */
export function PolicyOverview({ primary, summary, scores }: { primary: ReactNode; summary: ReactNode; scores?: ReactNode }) {
    return (
        <div className="@container/policy">
            <div className={cx('grid min-w-0 grid-cols-1 items-start gap-5',
                !!summary && '@min-[48rem]/policy:grid-cols-[minmax(0,1.8fr)_minmax(17rem,1fr)]')}>
                {scores && <div className="order-1 col-span-full min-w-0 @min-[48rem]/policy:order-none">{scores}</div>}
                <div className="@container/tasks min-w-0">{primary}</div>
                {summary && <div className="order-2 min-w-0 space-y-5">{summary}</div>}
            </div>
        </div>
    );
}

export function PolicyHeading({ title, children }: { title: string; children?: ReactNode }) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-3">
            <h2 className="m-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                {title}
            </h2>
            {children}
        </div>
    );
}

const rowTones = {
    danger: 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]',
    warning: 'bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]',
    info: 'bg-[var(--ui-info-soft)] text-[var(--ui-info)]',
    positive: 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]',
};
interface ActionProps {
    title: string;
    tone?: keyof typeof rowTones;
    icon?: LucideIcon;
    detail?: ReactNode;
    action?: ReactNode;
}

export function PolicyActionRow({ title, tone = 'info', icon, detail, action }: ActionProps) {
    const Icon = icon ?? (tone === 'danger' ? CircleAlert : tone === 'warning' ? TriangleAlert : Info);
    return (
        <article className={cx(
            'grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 border-t border-[var(--ui-border)] py-4',
            !!action && '@min-[30rem]/tasks:grid-cols-[auto_minmax(0,1fr)_auto]',
        )}>
            <span className={cx('grid size-9 shrink-0 place-items-center rounded-[var(--ui-radius-md)]', rowTones[tone])}>
                <Icon size={18} aria-hidden="true" />
            </span>
            <div className="min-w-0 [overflow-wrap:anywhere]">
                <h3 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</h3>
                {detail && <div className={cx('mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{detail}</div>}
            </div>
            {action && <div className="col-start-2 max-w-full justify-self-start @min-[30rem]/tasks:col-start-3">{action}</div>}
        </article>
    );
}

interface ToggleProps {
    title: string;
    description?: ReactNode;
    checked: boolean;
    onChange: (value: boolean) => void;
    disabled?: boolean;
    testId?: string;
    icon?: LucideIcon;
    primary?: boolean;
    className?: string;
}

/** The entire labelled row is the touch target. Text conveys the state in high contrast. */
export function PolicyToggle({ title, description, checked, onChange, disabled, testId, icon: Icon, primary, className }: ToggleProps) {
    const { t } = useTranslation();
    const id = useId();
    return (
        <label htmlFor={id} className={cx(
            'flex min-h-11 items-center gap-3 [overflow-wrap:anywhere]',
            primary ? cx('rounded-[var(--ui-radius-md)] px-4 py-4 max-sm:px-3 forced-colors:border',
                checked ? 'bg-[var(--ui-success-soft)]' : 'bg-[var(--ui-bg-subtle)]')
                : 'border-t border-[var(--ui-border)] py-3 max-sm:py-1',
            disabled ? 'cursor-default' : 'cursor-pointer',
            className,
        )}>
            {Icon && <Icon aria-hidden="true" size={primary ? 22 : 17}
                className={cx('shrink-0', primary && 'max-sm:hidden', primary && checked ? 'text-[var(--ui-success)]' : 'text-[var(--ui-text-muted)]')} />}
            <span className="min-w-0 flex-1">
                <span id={id + '-title'} className={cx('block font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</span>
                {description && <span id={id + '-reason'} className={cx('mt-0.5 block text-[var(--ui-text-muted)]', TEXT_SM)}>{description}</span>}
            </span>
            <span aria-hidden="true" className={cx('font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>
                {checked ? t('common.on', 'On') : t('common.off', 'Off')}
            </span>
            <Switch touchTarget id={id} aria-labelledby={id + '-title'} aria-describedby={description ? id + '-reason' : undefined}
                checked={checked} onChange={onChange} disabled={disabled} data-testid={testId} />
        </label>
    );
}

export function PolicyLock({ title, reason }: { title: string; reason?: string }) {
    const { t } = useTranslation();
    return (
        <div className="border-t border-[var(--ui-border)] py-3">
            <p className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</p>
            <p className={cx('m-0 mt-1 flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                <LockKeyhole className="size-3.5 shrink-0" aria-hidden="true" />
                {reason ?? t('privacy_compliance.not_in_plan', 'Not included in this plan')}
            </p>
        </div>
    );
}

interface ReviewProps {
    open: boolean;
    title: string;
    organisation: string;
    changes: readonly string[];
    confirmLabel: string;
    busy: boolean;
    danger?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    children: ReactNode;
}

/** Callers supply plain-language change descriptions, never raw policy values or samples. */
export function PolicyReview({ open, title, organisation, changes, confirmLabel, busy, onConfirm, onCancel, danger, children }: ReviewProps) {
    return (
        <Dialog
            open={open}
            title={title}
            onClose={() => { if (!busy) onCancel(); }}
            primary={{ label: confirmLabel, onClick: onConfirm, busy, tone: danger ? 'danger' : 'primary' }}
        >
            <div className="flex flex-col gap-3 [overflow-wrap:anywhere]">
                <p className={cx('m-0 flex items-center gap-2 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <Building2 aria-hidden="true" className="size-4 shrink-0" />{organisation}
                </p>
                {changes.length > 0 && (
                    <ul className="m-0 list-disc space-y-1 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] py-3 pr-3 pl-7">
                        {changes.map(change => <li key={change}>{change}</li>)}
                    </ul>
                )}
                {children}
            </div>
        </Dialog>
    );
}
