import { Lock } from 'lucide-react';
import React from 'react';

import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Checkbox } from '@/ui/fields';

/**
 * Small building blocks shared by the list, the locked view and the wizard.
 * Tailwind on the theme variables only, so every colour follows the theme.
 */

/** A card: a border, or (in a tone) a soft tint and no border; never a shadow. */
export function Card({ children, className = '', tone }: { children: React.ReactNode; className?: string; tone?: 'warn' | 'info' | 'error' }) {
    const toneClass = tone === 'warn'
        ? 'bg-[var(--ui-warning-soft)] border-transparent'
        : tone === 'error'
            ? 'bg-[var(--ui-danger-soft)] border-transparent'
            : tone === 'info'
                ? 'bg-[var(--ui-info-soft)] border-transparent'
                : 'bg-[var(--ui-bg-surface)] border-[var(--ui-border)]';
    return <div className={cx('rounded-[var(--ui-radius-lg)] border', toneClass, className)}>{children}</div>;
}

/** A one-line note with an icon, in a tone. */
export function Note({
    Icon, tone = 'info', children, role,
}: {
    Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
    tone?: 'info' | 'warn' | 'error' | 'muted';
    children: React.ReactNode;
    role?: 'status' | 'alert';
}) {
    const ink = tone === 'warn'
        ? 'text-[var(--warning-ink)]'
        : tone === 'error' ? 'text-[var(--error-ink)]' : tone === 'muted' ? 'text-[var(--ui-text-subtle)]' : 'text-[var(--info-ink)]';
    return (
        <p role={role} className={cx('flex items-start gap-1.5 m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
            <Icon className={cx('size-3.5 shrink-0 mt-0.5', ink)} aria-hidden="true" />
            <span className="min-w-0">{children}</span>
        </p>
    );
}

/**
 * One switch cell of the list: a real checkbox, named by row AND column so a
 * screen reader hears "Project code names, Outside tools, checked".
 */
export function CheckCell({
    checked, disabled, locked, name, onChange,
}: { checked: boolean; disabled?: boolean; locked?: boolean; name: string; onChange: (on: boolean) => void }) {
    if (locked) {
        return (
            <span
                className="inline-grid place-items-center size-4 rounded-[4px] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-subtle)] opacity-50"
                title={name}
            >
                <Lock className="size-2.5 text-[var(--ui-text-subtle)]" aria-hidden="true" />
            </span>
        );
    }
    return (
        <Checkbox
            checked={checked}
            disabled={disabled}
            onChange={e => onChange(e.target.checked)}
            aria-label={name}
        />
    );
}

/**
 * A quiet text-style button, for an action inside a sentence ("Change",
 * "Use this"). Row actions use the kit's ghost Button instead.
 */
export function LinkButton({
    children, onClick, disabled, danger, ariaLabel, className = '',
}: {
    children: React.ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean; ariaLabel?: string; className?: string;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            aria-label={ariaLabel}
            className={cx(
                'rounded-[var(--ui-radius-sm)] font-medium whitespace-nowrap underline-offset-2 hover:underline disabled:opacity-50 disabled:no-underline',
                danger ? 'text-[var(--error-ink)]' : 'text-[var(--ui-accent-ink)]',
                TEXT_SM, FOCUS_RING, className,
            )}
        >
            {children}
        </button>
    );
}

/** The placeholder a type turns into, as the AI will read it. */
export function PlaceholderChip({ tokenKey }: { tokenKey: string }) {
    return (
        <code className={cx('px-1.5 py-px rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)] font-mono whitespace-nowrap', TEXT_XS)}>
            [{tokenKey || 'your_type'}_1]
        </code>
    );
}

export function Tag({ children, tone = 'muted' }: { children: React.ReactNode; tone?: 'muted' | 'warn' }) {
    return (
        <span
            className={cx(
                'px-1.5 py-0.5 rounded-[var(--ui-radius-sm)] whitespace-nowrap font-medium',
                tone === 'warn'
                    ? 'bg-[var(--ui-warning-soft)] text-[var(--warning-ink)]'
                    : 'border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
                TEXT_XS,
            )}
        >
            {children}
        </span>
    );
}
