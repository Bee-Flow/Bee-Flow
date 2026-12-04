import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx, TEXT_XS } from '@/ui/cx';

// The console's status chip, on the kit's tone tokens: the soft tone behind
// the word, the word in the text colour (readable in every theme), an icon in
// the tone. The tone names stay as the callers know them; `sky` and `teal`
// were extra hues for "info" and now read as info.
const TONES = {
    neutral: { box: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]', icon: 'text-[var(--ui-text-subtle)]' },
    info:    { box: 'bg-[var(--ui-info-soft)] text-[var(--ui-text)]', icon: 'text-[var(--ui-info)]' },
    sky:     { box: 'bg-[var(--ui-info-soft)] text-[var(--ui-text)]', icon: 'text-[var(--ui-info)]' },
    success: { box: 'bg-[var(--ui-success-soft)] text-[var(--ui-text)]', icon: 'text-[var(--ui-success)]' },
    warning: { box: 'bg-[var(--ui-warning-soft)] text-[var(--ui-text)]', icon: 'text-[var(--ui-warning)]' },
    danger:  { box: 'bg-[var(--ui-danger-soft)] text-[var(--ui-text)]', icon: 'text-[var(--ui-danger)]' },
    teal:    { box: 'bg-[var(--ui-info-soft)] text-[var(--ui-text)]', icon: 'text-[var(--ui-info)]' },
};

export type BadgeTone = keyof typeof TONES;

interface BadgeProps {
    tone?: BadgeTone;
    icon?: LucideIcon;
    children?: ReactNode;
    className?: string;
    size?: 'sm' | 'md';
}

export function Badge({ tone = 'neutral', icon: Icon, children, className = '', size = 'md' }: BadgeProps) {
    const { box, icon } = TONES[tone];
    return (
        <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full font-medium', size === 'sm' ? 'px-1.5' : 'px-2 py-0.5', TEXT_XS, box, className)}>
            {Icon && <Icon className={cx('size-3 shrink-0', icon)} aria-hidden="true" />}
            {children}
        </span>
    );
}

const DOTS: Record<BadgeTone, string> = {
    neutral: 'bg-[var(--ui-text-subtle)]',
    info: 'bg-[var(--ui-info)]',
    sky: 'bg-[var(--ui-info)]',
    success: 'bg-[var(--ui-success)]',
    warning: 'bg-[var(--ui-warning)]',
    danger: 'bg-[var(--ui-danger)]',
    teal: 'bg-[var(--ui-info)]',
};

export function Dot({ tone = 'neutral', className = '' }: { tone?: BadgeTone; className?: string }) {
    return <span className={cx('inline-block size-2 shrink-0 rounded-full', DOTS[tone], className)} />;
}
