// The round button over the composer that brings a conversation back to its latest message. It shows once
// the reader has scrolled more than a screenful's edge away from the end, and never on an empty chat.
import { ArrowDown } from 'lucide-react';
import { useEffect, useState, type RefObject } from 'react';
import useTranslation from '@/hooks/useTranslation';

/** How far from the end the reader must be before the button shows. */
export const JUMP_THRESHOLD = 200;

/** Whether the scroller is further than the threshold from its end. */
export function isAwayFromEnd(el: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>): boolean {
    return el.scrollHeight - el.scrollTop - el.clientHeight > JUMP_THRESHOLD;
}

interface JumpToLatestProps {
    /** The element that scrolls the messages. */
    containerRef: RefObject<HTMLElement | null>;
    /** The marker after the last message. */
    endRef: RefObject<HTMLElement | null>;
}

export default function JumpToLatest({ containerRef, endRef }: JumpToLatestProps) {
    const { t } = useTranslation();
    const [away, setAway] = useState(false);
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return undefined;
        const onScroll = () => setAway(isAwayFromEnd(el));
        onScroll();
        el.addEventListener('scroll', onScroll, { passive: true });
        return () => el.removeEventListener('scroll', onScroll);
    }, [containerRef]);
    if (!away) return null;
    const label = t('chat.jump_latest', 'Go to the latest message');
    return (
        <button
            type="button"
            onClick={() => endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })}
            aria-label={label}
            title={label}
            data-testid="jump-to-latest"
            className="absolute -top-11 left-1/2 z-30 grid size-8 -translate-x-1/2 place-items-center rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[var(--ui-text-muted)] shadow-[var(--ui-shadow-float)] transition-colors duration-[var(--ui-motion-fast)] hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]"
        >
            <ArrowDown className="size-4" aria-hidden="true" />
        </button>
    );
}
