/**
 * The card shell and small type the "What happened" pane is built from, so
 * every card has the same border, radius and header rhythm (a border only).
 */

import type { LucideIcon } from 'lucide-react';
import React from 'react';

import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

export function Panel({ className = '', children, label }: { className?: string; children: React.ReactNode; label?: string }) {
    return (
        <section
            aria-label={label}
            className={cx('min-w-0 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]', className)}
        >
            {children}
        </section>
    );
}

interface HeadProps {
    icon?: LucideIcon;
    title: React.ReactNode;
    hint?: React.ReactNode;
    right?: React.ReactNode;
    className?: string;
}

/** Icon, title, a dim hint, and whatever sits on the right. */
export function PanelHead({ icon: Icon, title, hint, right, className = 'px-4 pt-4 pb-3' }: HeadProps) {
    return (
        <div className={cx('flex flex-wrap items-center gap-x-2 gap-y-1', className)}>
            {Icon && <Icon className="size-4 shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />}
            <h3 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</h3>
            {hint && <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{hint}</span>}
            {right && <span className={cx('ml-auto text-[var(--ui-text-subtle)]', TEXT_XS)}>{right}</span>}
        </div>
    );
}

/** The quiet group label above a block ("In short", "Worth a look"): sentence case, muted. */
export function Eyebrow({ children }: { children: React.ReactNode }) {
    return (
        <span className={cx('font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>{children}</span>
    );
}
