import type { HTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

// The console's bordered surface and its header row (icon, title, subtitle,
// an action on the right): a kit card (the card radius, one border, no
// shadow), with the header row the shared Section has no icon slot for.

interface CardProps extends HTMLAttributes<HTMLDivElement> {
    padded?: boolean;
    hover?: boolean;
}

export function Card({ children, className = '', padded = true, hover = false, ...rest }: CardProps) {
    return (
        <div
            className={cx(
                'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]',
                padded && 'p-4',
                hover && 'transition-colors hover:border-[var(--ui-border-strong)] hover:bg-[var(--ui-bg-hover)]',
                className,
            )}
            {...rest}
        >
            {children}
        </div>
    );
}

interface CardHeaderProps {
    icon?: LucideIcon;
    title?: ReactNode;
    subtitle?: ReactNode;
    action?: ReactNode;
    className?: string;
}

export function CardHeader({ icon: Icon, title, subtitle, action, className = '' }: CardHeaderProps) {
    return (
        <div className={cx('mb-3 flex items-start justify-between gap-4', className)}>
            <div className="flex min-w-0 items-center gap-3">
                {Icon && <Icon className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />}
                <div className="min-w-0">
                    {title && <h3 className={cx('m-0 truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</h3>}
                    {subtitle && <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{subtitle}</p>}
                </div>
            </div>
            {action && <div className="shrink-0">{action}</div>}
        </div>
    );
}
