import { ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';

interface AdvancedDisclosureProps {
    /** data-testid of the block. */
    testId: string;
    /** The row's title: "Advanced" when not given. */
    label?: string;
    /** One line under "Advanced" that says what is behind it. */
    hint: string;
    /** The address fragments (without '#') that open the block and scroll to it, e.g. 'mcp-tokens'. */
    openOn: readonly string[];
    /** The id of the block: the first fragment of `openOn` when not given. */
    id?: string;
    /** Rendered only once the block is open (most people never need it), unless `eager`. */
    children: ReactNode;
    /** Render the content while folded too (it loads nothing of its own). */
    eager?: boolean;
}

/** The fragment of the current address, without '#'. */
function currentHash(): string {
    const hash = typeof window === 'undefined' ? '' : window.location.hash;
    return hash.startsWith('#') ? hash.slice(1) : hash;
}

/**
 * "Advanced" in a settings page: a folded block with a hint line saying what
 * it holds and a chevron that shows it folds. An address that names it
 * (`/app/settings/security#mcp-tokens`, a link from the automation builder)
 * opens it and scrolls to it, so a link never lands on a closed row.
 */
export default function AdvancedDisclosure({ testId, label, hint, openOn, id, children, eager = false }: AdvancedDisclosureProps) {
    const { t } = useTranslation();
    const ref = useRef<HTMLDetailsElement>(null);
    const [open, setOpen] = useState(() => openOn.includes(currentHash()));

    useEffect(() => {
        const follow = () => {
            if (!openOn.includes(currentHash())) return;
            setOpen(true);
            // The page around it loads first; scroll a moment later.
            window.setTimeout(() => ref.current?.scrollIntoView({ block: 'start' }), 300);
        };
        follow();
        window.addEventListener('hashchange', follow);
        return () => window.removeEventListener('hashchange', follow);
    }, [openOn]);

    return (
        <details
            ref={ref}
            id={id ?? openOn[0]}
            open={open}
            onToggle={(e) => setOpen(e.currentTarget.open)}
            className="group rounded-[var(--ui-radius-md)] border border-[var(--ui-border)]"
            data-testid={testId}
        >
            <summary className={cx('flex cursor-pointer list-none items-start gap-2 rounded-[var(--ui-radius-md)] px-4 py-3 [&::-webkit-details-marker]:hidden', FOCUS_RING)}>
                <ChevronRight aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ui-text-subtle)] transition-transform group-open:rotate-90" />
                <span className="min-w-0">
                    <span className="block text-sm font-medium text-[var(--ui-text)]">{label ?? t('member_settings.advanced', 'Advanced')}</span>
                    <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{hint}</span>
                </span>
            </summary>
            {(open || eager) && <div className="px-4 pb-4">{children}</div>}
        </details>
    );
}
