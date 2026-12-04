import type { ReactNode } from 'react';
import { Info, AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cx, TEXT_MD } from '@/ui/cx';

// A notice with an optional bold title over its text, in the look of the kit's
// Banner (ui/Banner: the soft tone behind it, no border, the icon in the tone),
// which takes a plain message only and has no title slot. `teal` reads as info.
const TONES = {
    info:    { box: 'bg-[var(--ui-info-soft)]', tint: 'text-[var(--ui-info)]', icon: Info },
    success: { box: 'bg-[var(--ui-success-soft)]', tint: 'text-[var(--ui-success)]', icon: CheckCircle2 },
    warning: { box: 'bg-[var(--ui-warning-soft)]', tint: 'text-[var(--ui-warning)]', icon: AlertTriangle },
    danger:  { box: 'bg-[var(--ui-danger-soft)]', tint: 'text-[var(--ui-danger)]', icon: XCircle },
    teal:    { box: 'bg-[var(--ui-info-soft)]', tint: 'text-[var(--ui-info)]', icon: Info },
};

interface BannerProps {
    tone?: keyof typeof TONES;
    icon?: LucideIcon;
    title?: ReactNode;
    children?: ReactNode;
    className?: string;
}

export function Banner({ tone = 'info', icon: IconOverride, title, children, className = '' }: BannerProps) {
    const t = TONES[tone] || TONES.info;
    const Icon = IconOverride || t.icon;
    return (
        <div className={cx('flex items-start gap-3 rounded-[var(--ui-radius-md)] px-4 py-3 text-[var(--ui-text)]', TEXT_MD, t.box, className)}>
            <Icon className={cx('mt-0.5 size-4 shrink-0', t.tint)} aria-hidden="true" />
            <div className="min-w-0">
                {title && <div className="mb-0.5 font-semibold">{title}</div>}
                {children}
            </div>
        </div>
    );
}
