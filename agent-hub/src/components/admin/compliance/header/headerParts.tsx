/**
 * headerParts: the controls of the Compliance section header. ComplianceHeader
 * and header/registerSpecs compose every section's header from these four:
 *
 *   PrimaryButton    the one filled action: the kit's primary Button
 *   SecondaryButton  a kit secondary Button (or a link in its shape); its label
 *                    folds below 1180px and stays the button's aria-label and
 *                    title. Without a handler or a link it renders NOTHING,
 *                    never a dead button
 *   InfoChip         quiet 12 px meta text (a legal reference, the last run),
 *                    no box, so it never reads as a button. Below 1180px only
 *                    the icon remains, as a focusable trigger of the shared
 *                    Tooltip carrying the full text
 *   ExportMenu       a primary "Export" button with a menu of download links,
 *                    or a disabled one that says why when downloads are off
 *
 * The header holds these at the header size (28 px, ControlSizeContext).
 * Folding. These sit inside the header's `@container/objhead` (the name the
 * shared StudioSectionHeader uses too, so the phone header folds the same), and
 * the fold classes are its literals (OBJHEAD_FOLD). On the phone the header's
 * action row sits OUTSIDE that container, so every label shows in full there.
 */
import { ChevronDown } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import AnchoredMenuJs from '@/components/shared/AnchoredMenu';
import { OBJHEAD_FOLD } from '@/components/shared/StudioSectionHeader';
import Tooltip from '@/components/shared/Tooltip';
import { Button, BUTTON_VARIANT_CLASSES } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

const AnchoredMenu = AnchoredMenuJs;

/** A link drawn as the kit's small secondary Button (the kit has no link button). */
const SECONDARY_LINK = cx(
    'inline-flex h-[var(--ui-height-control-sm)] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[var(--ui-radius-md)] px-3 font-medium transition-colors [text-decoration:none]!',
    TEXT_SM, FOCUS_RING, BUTTON_VARIANT_CLASSES.secondary,
);
/** aria-disabled keeps a button focusable; it looks like the kit's disabled one. */
const ARIA_DISABLED = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50';
const INFO = `inline-flex items-center gap-1 min-w-0 text-[var(--ui-text-muted)] ${TEXT_XS}`;
/** The inverse of OBJHEAD_FOLD.action: painted only once the header has folded. */
const FOLDED_ONLY = 'hidden @max-[1180px]/objhead:inline-flex';
const ICON = 'size-4 shrink-0';
const INFO_ICON = 'size-3.5 shrink-0';

export interface PrimaryButtonProps {
    onClick?: () => void;
    disabled?: boolean;
    icon?: LucideIcon;
    children: ReactNode;
    title?: string;
    testId?: string;
}

export function PrimaryButton({ onClick, disabled, icon: Icon, children, title, testId = 'header-primary' }: PrimaryButtonProps) {
    return (
        <Button variant="primary" onClick={onClick} disabled={disabled} title={title} data-testid={testId} icon={Icon}>
            {children}
        </Button>
    );
}

export interface SecondaryButtonProps {
    onClick?: (() => void) | null;
    href?: string | null;
    download?: boolean;
    icon?: LucideIcon;
    /** The visible label; it folds to the icon below 1180px. */
    children?: string;
    /** The accessible name of an icon-only button (defaults to the label). */
    ariaLabel?: string;
    testId?: string;
}

export function SecondaryButton({ onClick, href, download, icon: Icon, children, ariaLabel, testId = 'header-secondary' }: SecondaryButtonProps) {
    if (!href && !onClick) return null;
    const name = ariaLabel || children || undefined;
    const label = children ? <span className={OBJHEAD_FOLD.action}>{children}</span> : null;
    if (href) {
        return (
            <a href={href} download={download} className={SECONDARY_LINK} data-testid={testId} aria-label={name} title={name}>
                {Icon && <Icon className={ICON} aria-hidden="true" />}{label}
            </a>
        );
    }
    return (
        <Button variant="secondary" onClick={onClick || undefined} icon={Icon} data-testid={testId} aria-label={name} title={name}>{label}</Button>
    );
}

export interface InfoChipProps {
    icon?: LucideIcon;
    /** The full text: shown wide, the tooltip and the trigger's name once folded. */
    children: string;
    /** A part that stays visible next to the icon once folded (the last run's time). */
    short?: string;
    title?: string;
    tone?: 'warning';
    testId?: string;
}

export function InfoChip({ icon: Icon, children, short, title, tone, testId = 'header-info' }: InfoChipProps) {
    const cls = tone === 'warning' ? `${INFO} text-[var(--ui-warning)]` : INFO;
    if (!Icon) return <span className={cls} data-testid={testId} data-tone={tone} title={title}>{children}</span>;
    return (
        <span className={cls} data-testid={testId} data-tone={tone} title={title}>
            <span className={`inline-flex items-center gap-1 min-w-0 ${OBJHEAD_FOLD.action}`}>
                <Icon className={INFO_ICON} aria-hidden="true" />
                <span className="truncate">{children}</span>
            </span>
            <span className={FOLDED_ONLY}>
                <Tooltip content={children} side="bottom">
                    <button type="button" aria-label={children} data-testid={`${testId}-trigger`}
                        className={`inline-flex cursor-default items-center gap-1 rounded-[var(--ui-radius-sm)] ${FOCUS_RING}`}>
                        <Icon className={INFO_ICON} aria-hidden="true" />
                        {short && <span aria-hidden="true">{short}</span>}
                    </button>
                </Tooltip>
            </span>
        </span>
    );
}

export interface ExportItem {
    id: string;
    href: string;
    label: string;
    icon?: LucideIcon;
}

export interface ExportMenuProps {
    label: string;
    icon?: LucideIcon;
    /** The links that are live; none → the button is disabled and says why. */
    items: ExportItem[];
    /** One sentence above the links: what the downloads contain. */
    description?: string;
    disabledReason: string;
    testId?: string;
}

export function ExportMenu({ label, icon: Icon, items, description, disabledReason, testId = 'header-primary' }: ExportMenuProps) {
    const [open, setOpen] = useState(false);
    const anchorRef = useRef<HTMLButtonElement>(null);
    const reasonId = useId();
    const descId = useId();
    const face = (
        <>
            {label}
            <ChevronDown className={ICON} aria-hidden="true" />
        </>
    );
    if (!items.length) {
        // aria-disabled, not disabled: the button stays focusable, so the
        // keyboard reaches the explanation the tooltip shows on hover. It
        // opens to the left: the primary is the row's last control, and a
        // centred tooltip would run off the right edge of the window.
        return (
            <>
                <Tooltip content={disabledReason} side="left">
                    <span className="inline-flex">
                        <Button variant="primary" aria-disabled="true" aria-describedby={reasonId} data-testid={testId}
                            icon={Icon} className={ARIA_DISABLED}>{face}</Button>
                    </span>
                </Tooltip>
                <span id={reasonId} hidden>{disabledReason}</span>
            </>
        );
    }
    return (
        <>
            <Button ref={anchorRef} variant="primary" aria-haspopup="menu" aria-expanded={open} data-testid={testId}
                icon={Icon} onClick={() => setOpen(o => !o)}>{face}</Button>
            <AnchoredMenu open={open} onClose={() => setOpen(false)} anchorRef={anchorRef} align="right" width={300}
                role="menu" aria-label={label} aria-describedby={description ? descId : undefined} className="py-1">
                {description && (
                    <p id={descId} className={`m-0 px-3 pb-2 pt-1.5 text-[var(--ui-text-muted)] ${TEXT_SM}`}>{description}</p>
                )}
                {items.map(({ id, href, label: text, icon: ItemIcon }) => (
                    <a key={id} role="menuitem" href={href} download onClick={() => setOpen(false)} data-testid={`header-export-${id}`}
                        className={`flex w-full items-center gap-2 px-3 py-2 text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] focus:bg-[var(--ui-bg-hover)] focus:outline-none ${TEXT_MD}`}>
                        {ItemIcon && <ItemIcon className={ICON} aria-hidden="true" />}
                        <span className="min-w-0 truncate">{text}</span>
                    </a>
                ))}
            </AnchoredMenu>
        </>
    );
}
