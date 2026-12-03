// A button that opens a file's version timeline: beside it as a popover on a wide screen, as a sheet from the bottom
// on a phone. A line opens its version and closes it; Escape or a press outside closes it, and the focus goes back
// to the button. Used for the "N versions" badge (cards, attachments) and the file panel's version label.
import { useRef, useState, type ReactNode } from 'react';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { usePhone } from '@/ui/usePhone';
import VersionTimeline, { type VersionTimelineProps } from './VersionTimeline';

export interface VersionPopoverProps extends Omit<VersionTimelineProps, 'standalone'> {
    /** What the button shows ("5 versions", "Version 3 of 5"). */
    children: ReactNode;
    /** The button's name when its text alone does not say what it opens. */
    label?: string;
    className?: string;
    testId?: string;
}

/** The neutral "5 versions" look: a thin border, the normal text colour, no fill (here without its touch height). */
export const VERSION_BADGE_LOOK = cx(
    'inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--ui-border-strong)] px-2 leading-5 text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]',
    TEXT_XS, FOCUS_RING,
);
/** The same badge, as tall as a touch target on a touch screen. */
export const VERSION_BADGE = cx(VERSION_BADGE_LOOK, 'pointer-coarse:min-h-[var(--ui-height-control-touch)]');

export default function VersionPopover({ children, label, className = VERSION_BADGE, testId, onOpen, ...timeline }: VersionPopoverProps) {
    const { t } = useTranslation();
    const phone = usePhone();
    const [open, setOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const title = t('chat_sources.versions_title', 'Versions of {name}', { name: timeline.name });
    const close = () => { setOpen(false); buttonRef.current?.focus(); };
    const pick: VersionTimelineProps['onOpen'] = (v) => { close(); onOpen(v); };
    const body = <VersionTimeline {...timeline} onOpen={pick} standalone />;
    return (
        <>
            <button ref={buttonRef} type="button" className={className} aria-haspopup="dialog" aria-expanded={open} aria-label={label}
                onClick={() => setOpen((was) => !was)} data-testid={testId}>
                {children}
            </button>
            {open && !phone && (
                <AnchoredMenu open onClose={close} anchorRef={buttonRef} align="left" minWidth={300} role="dialog" aria-label={title}
                    className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-2 shadow-[var(--ui-shadow-float)]">
                    <p className={cx('px-1 pb-1.5 font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>{title}</p>
                    {body}
                </AnchoredMenu>
            )}
            {open && phone && (
                <Modal open onClose={close} placement="bottom" variant="bare" size="auto" label={title} className="w-full">
                    <div className="rounded-t-2xl bg-[var(--ui-bg-surface)] px-4 pb-6 pt-4 text-[var(--ui-text)]">
                        <p className={cx('pb-2 font-semibold', TEXT_SM)}>{title}</p>
                        {body}
                    </div>
                </Modal>
            )}
        </>
    );
}
