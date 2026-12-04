import React from 'react';
import type { ComponentType, CSSProperties, ReactElement, ReactNode } from 'react';
import type { Tone } from '@/components/shared/statusTone';
import { TEXT_XS } from '@/ui/cx';

type PillIcon = ComponentType<{ style?: CSSProperties; className?: string; 'aria-hidden'?: 'true' }> | ReactElement;

interface StatusPillProps {
    tone?: Tone;
    icon?: PillIcon | null;
    children?: ReactNode;
    className?: string;
    testId?: string;
    title?: string;
}

/** The pill of each tone: the kit's soft tone as the fill, its ink as the text (adminUi CHIP_*). Literal for Tailwind. */
const TONE_CLASS: Record<Tone, string> = {
    success: 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]',
    warning: 'bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]',
    error: 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]',
    neutral: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
};

/**
 * StatusPill — the toned status chip of the Compliance Center: the header's
 * "Een paar punten vragen aandacht · 7 open", the attention card's "7", a
 * framework card's "vanaf 9 dec 2026 · over 86 dagen". Passed as the
 * `statusChip` ELEMENT to `StudioSectionHeader`, or used inline in a card.
 *
 * Drawn as the member kit draws a chip: a 12 px medium pill on the soft tone
 * of its status with the tone's ink as the text, no border. `neutral` is the
 * "nothing to say" pill: the subtle fill and muted text, never a status
 * colour.
 *
 * Props
 *   tone      'success' | 'warning' | 'error' | 'neutral' (default neutral)
 *   icon      a lucide component (drawn at 12 px) or a ready element
 *   children  the words
 *   className / testId / title  pass-through
 */
export default function StatusPill({ tone = 'neutral', icon, children, className = '', testId = 'status-pill', title }: StatusPillProps) {
    const key: Tone = Object.hasOwn(TONE_CLASS, tone) ? tone : 'neutral';
    return (
        <span
            data-testid={testId}
            data-tone={key}
            title={title}
            className={`inline-flex items-center gap-1.5 font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${TEXT_XS} ${TONE_CLASS[key]} ${className}`}
        >
            {renderIcon(icon)}
            {children}
        </span>
    );
}

function renderIcon(icon: PillIcon | null | undefined) {
    if (!icon) return null;
    if (React.isValidElement(icon)) return icon;
    const Icon = icon;
    return <Icon className="size-3 shrink-0" aria-hidden="true" />;
}
