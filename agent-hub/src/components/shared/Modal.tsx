import React, { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    DEFAULT_Z_INDEX, ParentDialog, closeDialog, openDialog, setDialogEscape, setDialogFloor, stackLevel, useDialogStack,
    type DialogEntry,
} from './dialogStack';
import { usePortalRoot } from './portalRoot';

/**
 * Modal — accessible dialog with backdrop, focus trap, ESC-to-close, and
 * focus restoration on unmount.
 *
 * Replaces the ad-hoc inline "[showX, setShowX] + fixed div + click-outside"
 * patterns across the admin panels and chat pickers. Drive it with plain
 * open/close state from the caller:
 *
 *   const [open, setOpen] = useState(false);
 *   <Modal open={open} onClose={() => setOpen(false)} title="Edit">
 *     ...body
 *   </Modal>
 *
 * Three size presets cover the common cases; pass className to escape the
 * preset when you need a custom width.
 *
 * Open Modals form a stack (see dialogStack.ts): the one opened last renders
 * above the others, so a confirmation asked for by a dialog lands on top of
 * it whatever z-index that dialog needed, and Escape closes that one only.
 */

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | 'full' | 'auto';
export type ModalPlacement = 'center' | 'top' | 'left' | 'right' | 'bottom';
type ModalVariant = 'panel' | 'bare';

export interface ModalProps {
    open: boolean;
    onClose: () => void;
    title?: React.ReactNode;
    description?: React.ReactNode;
    /** Optional element rendered in the header's right slot (e.g. close X). */
    headerActions?: React.ReactNode;
    /** Optional footer slot (typically action buttons). */
    footer?: React.ReactNode;
    size?: ModalSize;
    /**
     * Where the panel sits. 'center' (default) is the classic dialog — every
     * existing caller renders exactly as before. 'top' drops it a fifth of the
     * way down the viewport, where a command palette belongs; 'left'/'right'
     * make it a full-height panel against that edge (width still follows
     * `size`); 'bottom' makes it a sheet (the MobileNav drawer pattern,
     * formalised).
     */
    placement?: ModalPlacement;
    /**
     * 'panel' (default) draws the standard surface: border, background,
     * shadow, padded body. 'bare' draws none of it, for the dialogs whose
     * content IS the surface — an image lightbox, a full-bleed preview. They
     * come through here for the focus trap and the ESC key, not for the
     * chrome.
     */
    variant?: ModalVariant;
    /**
     * 'alertdialog' for the dialogs that interrupt with a consequence — a
     * delete confirmation, a save conflict. Assistive technology announces
     * those differently, and the hand-rolled overlays that already claimed
     * the role keep it here.
     */
    role?: 'dialog' | 'alertdialog';
    /**
     * Stacking level, as an inline style so it beats the default z-50 class
     * without depending on which Tailwind utility the stylesheet happens to
     * emit last. Needed where a dialog opens above app chrome that is itself
     * positioned high — the studio shells sit at z-[1000] and up. A floor, not
     * a fixed number: a dialog opened on top of a higher one goes above it.
     */
    zIndex?: number;
    /** false leaves the page behind undimmed (a click on it still closes): for a panel that stands beside the menu as its extension. */
    veil?: boolean;
    /** false: a panel beside the page, not over it: no veil, no focus trap, clicks reach the page; Escape and close still close it. */
    modal?: boolean;
    /** Disables backdrop-click-to-close (use for destructive confirmations). */
    disableBackdropClose?: boolean;
    /**
     * Disables ESC-to-close, for a dialog that must be answered or is busy.
     * Only the top dialog hears Escape, so a nested one needs no help: while
     * this one is on top and holding Escape back, the ones below stay open.
     */
    disableEscapeClose?: boolean;
    /**
     * The element that gets the focus when the dialog opens, for a dialog
     * whose main field is not its first control (a search field below the
     * close button). Without it, a field inside with autoFocus keeps the
     * focus it took, and otherwise the first control gets it.
     */
    initialFocus?: React.RefObject<HTMLElement | null>;
    children?: React.ReactNode;
    /** Extra classes for the panel container. */
    className?: string;
    /** ID of the element that labels the dialog. Falls back to internal id. */
    labelledBy?: string;
    /** Accessible name for a dialog that shows no visible title. */
    label?: string;
    /** Forwarded to the panel, for tests and deep links that query it. */
    'data-testid'?: string;
}

const SIZE: Record<ModalSize, string> = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
    full: 'max-w-[95vw] max-h-[95vh]',
    // No width at all: the caller's className decides. Two max-w utilities on
    // one element is a coin toss decided by stylesheet order, so a caller with
    // its own width says so here instead of stacking a second one on top.
    auto: '',
};

// Overlay layout per placement; the edge placements drop the p-4 so the panel
// touches its edge. The veil is the token's scrim, with no blur: the page
// stays readable behind a dialog (GUI review 2026-11-30).
const OVERLAY: Record<ModalPlacement, string> = {
    center: 'fixed inset-0 z-50 flex items-center justify-center bg-[var(--ui-scrim)] modal-scrim-in p-4',
    top: 'fixed inset-0 z-50 flex items-start justify-center bg-[var(--ui-scrim)] modal-scrim-in p-4 pt-[15vh]',
    left: 'fixed inset-0 z-50 flex items-stretch justify-start bg-[var(--ui-scrim)] modal-scrim-in',
    right: 'fixed inset-0 z-50 flex items-stretch justify-end bg-[var(--ui-scrim)] modal-scrim-in',
    bottom: 'fixed inset-0 z-50 flex flex-col justify-end bg-[var(--ui-scrim)] modal-scrim-in',
};

const VEIL = ' bg-[var(--ui-scrim)] modal-scrim-in';

// Panel shape per placement: corners rounded away from the attached edge. A
// centred dialog comes up softly, an edge panel slides in; the classes live
// in app.css (and are zeroed under reduced motion).
const PANEL_SHAPE: Record<ModalPlacement, string> = {
    center: 'rounded-2xl max-h-[90vh] modal-pop-in',
    top: 'rounded-2xl max-h-[70vh] modal-pop-in',
    left: 'h-full max-h-full rounded-r-xl modal-slide-in-left',
    right: 'h-full max-h-full rounded-l-xl modal-slide-in-right',
    bottom: 'mx-auto rounded-t-2xl max-h-[85vh] modal-slide-in-up',
};

const PANEL_CHROME: Record<ModalVariant, string> = {
    panel: 'border border-[var(--border-subtle)] bg-[var(--ui-bg-surface)] text-[var(--text-primary)] shadow-[var(--ui-shadow-float)]',
    bare: '',
};

const BODY_CHROME: Record<ModalVariant, string> = {
    panel: 'flex-1 overflow-y-auto px-5 py-4',
    bare: 'flex-1 min-h-0 flex flex-col',
};

/**
 * The caller's className names a width of its own (w-[480px]). Then the panel
 * leaves out its w-full: two width utilities on one element are a coin toss
 * decided by stylesheet order, and w-full won it, so a 480 px side panel
 * covered the whole screen.
 */
function ownWidth(className: string): boolean {
    return className.split(/\s+/).some((c) => c.startsWith('w-'));
}

const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * This dialog's place in the stack of open ones. Registered in a layout
 * effect, so the level is right before the browser paints. The stack listens
 * for Escape on the document, so the dialog closes whichever inner element
 * has focus, and only while it is the top one.
 */
function useStackEntry(open: boolean, zIndex: number | undefined, onEscape: (() => void) | null, doc: Document | undefined): DialogEntry {
    const parent = useContext(ParentDialog);
    const floor = zIndex ?? DEFAULT_Z_INDEX;
    const [entry] = useState<DialogEntry>(() => ({ parent, floor, onEscape: null }));
    useDialogStack(open);
    useLayoutEffect(() => { setDialogFloor(entry, floor); }, [entry, floor]);
    useLayoutEffect(() => { setDialogEscape(entry, onEscape); }, [entry, onEscape]);
    useLayoutEffect(() => {
        if (!open) return undefined;
        openDialog(entry, doc);
        return () => closeDialog(entry);
    }, [open, entry, doc]);
    return entry;
}

function focusedElement(doc: Document | undefined): HTMLElement | null {
    return doc ? (doc.activeElement as HTMLElement | null) : null;
}

/**
 * The element that had the focus when the dialog opened. Read while the
 * dialog renders open, before any child mounts: a child with autoFocus takes
 * the focus during the commit, ahead of every effect of the Modal, so an
 * effect would record that child (gone once the dialog closes) and the focus
 * would land on <body> instead of back on the opener.
 */
function useOpener(open: boolean, doc: Document | undefined): HTMLElement | null {
    const [opener, setOpener] = useState(() => (open ? focusedElement(doc) : null));
    const [wasOpen, setWasOpen] = useState(open);
    if (open !== wasOpen) {
        setWasOpen(open);
        setOpener(open ? focusedElement(doc) : null);
    }
    return opener;
}

/**
 * Where the focus goes on open: the element the caller named, else wherever
 * a child already put it (autoFocus, or a focus call in the child's own
 * effect, which runs before this one), else the first interactive element
 * (or the panel itself if there is none).
 */
function focusInitial(panel: HTMLElement, initialFocus: React.RefObject<HTMLElement | null> | undefined): void {
    const named = initialFocus?.current;
    if (named) {
        named.focus();
        return;
    }
    if (panel.contains(panel.ownerDocument.activeElement)) return;
    (panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? panel).focus();
}

/** How long restoreFocus waits for a remounted opener: 20 tries, 50 ms apart. */
const STAND_IN_RETRIES = 20;
const STAND_IN_RETRY_MS = 50;

/** An attribute selector that finds an element again by an id or test id it carries, or null when it has neither. */
function standInSelector(el: HTMLElement): string | null {
    const quote = (v: string) => `"${v.replace(/["\\]/g, '\\$&')}"`;
    const testId = el.getAttribute('data-testid');
    if (testId) return `[data-testid=${quote(testId)}]`;
    if (el.id) return `[id=${quote(el.id)}]`;
    return null;
}

/**
 * Give the focus back to the opener. A route change behind the dialog (New
 * project opens at /projects/new) can remount the page, so the opener may be
 * gone by the time the dialog closes: then the element that took its place
 * (same test id or id) gets the focus, once it has mounted, as long as
 * nothing else took the focus meanwhile. Otherwise the focus fell to <body>
 * and a keyboard user started over at the top of the page.
 */
function restoreFocus(opener: HTMLElement | null): void {
    if (!opener) return;
    if (opener.isConnected) {
        opener.focus?.();
        return;
    }
    const selector = standInSelector(opener);
    const doc = opener.ownerDocument;
    if (!selector || !doc) return;
    const view = doc.defaultView ?? window;
    // The page behind may still be loading (a lazy route): look again for a short while.
    const attempt = (left: number) => {
        const active = doc.activeElement;
        if (active && active !== doc.body) return;
        const standIn = doc.querySelector<HTMLElement>(selector);
        if (standIn) standIn.focus?.();
        else if (left > 0) view.setTimeout(() => attempt(left - 1), STAND_IN_RETRY_MS);
    };
    view.setTimeout(() => attempt(STAND_IN_RETRIES), 0);
}


/** Place the focus on open, and give it back to the opener on close. */
function useDialogFocus(
    open: boolean,
    panelRef: React.RefObject<HTMLDivElement | null>,
    initialFocus: React.RefObject<HTMLElement | null> | undefined,
    doc: Document | undefined,
): void {
    const opener = useOpener(open, doc);
    useEffect(() => {
        if (!open) return undefined;
        if (panelRef.current) focusInitial(panelRef.current, initialFocus);
        return () => restoreFocus(opener);
    }, [open, opener, panelRef, initialFocus]);
}

export default function Modal({
    open,
    onClose,
    title,
    description,
    headerActions,
    footer,
    size = 'md',
    placement = 'center',
    variant = 'panel',
    role = 'dialog',
    zIndex,
    veil = true, modal = true,
    disableBackdropClose = false,
    disableEscapeClose = false,
    initialFocus,
    children,
    className = '',
    labelledBy,
    label,
    'data-testid': testId,
}: ModalProps) {
    const panelRef = useRef<HTMLDivElement | null>(null);
    const internalLabelId = useId();
    const titleId = labelledBy ?? (title != null ? internalLabelId : undefined);
    // The device preview renders the app in an iframe and hands its body in
    // here; everywhere else this is document.body, as it always was.
    const portalRoot = usePortalRoot();
    const hostDoc = portalRoot?.ownerDocument;
    const entry = useStackEntry(open, zIndex, disableEscapeClose ? null : onClose, hostDoc);
    useDialogFocus(open, panelRef, initialFocus, hostDoc);

    // Minimal focus trap: keep Tab/Shift+Tab inside the panel (a modal one only).
    const onPanelKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.key !== 'Tab' || !modal) return;
        const panel = panelRef.current; if (!panel) return;
        const items = panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        if (items.length === 0) {
            e.preventDefault();
            return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const active = panel.ownerDocument.activeElement as HTMLElement | null;
        if (e.shiftKey && active === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && active === last) {
            e.preventDefault();
            first.focus();
        }
    }, [modal]);

    if (!open) return null;
    if (typeof document === 'undefined' || !portalRoot) return null;

    const onBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
        if (disableBackdropClose) return;
        // Only close on direct clicks of the backdrop itself.
        if (e.target === e.currentTarget) onClose();
    };

    // Inline only when it differs from the class, so a lone dialog that asked
    // for no level renders exactly as it always has.
    const level = stackLevel(entry);

    return createPortal(
        <ParentDialog.Provider value={entry}>
            <div
                role="presentation"
                onMouseDown={modal ? onBackdropClick : undefined}
                className={`${veil && modal ? (OVERLAY[placement] ?? OVERLAY.center) : (OVERLAY[placement] ?? OVERLAY.center).replace(VEIL, '')}${modal ? '' : ' pointer-events-none'}`}
                style={zIndex == null && level === DEFAULT_Z_INDEX ? undefined : { zIndex: level }}
            >
                <div
                    ref={panelRef}
                    role={role}
                    aria-modal={modal ? 'true' : undefined}
                    aria-labelledby={titleId}
                    aria-label={titleId == null ? label : undefined}
                    data-testid={testId}
                    tabIndex={-1}
                    onKeyDown={onPanelKeyDown}
                    className={
                        `relative ${ownWidth(className) ? '' : 'w-full '}${SIZE[size]} ${PANEL_CHROME[variant]} outline-none ` +
                        `flex flex-col ${PANEL_SHAPE[placement] ?? PANEL_SHAPE.center} ${modal ? '' : 'pointer-events-auto '}` +
                        className
                    }
                >
                    {(title != null || description != null || headerActions != null) && (
                        <header className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)]">
                            <div className="min-w-0">
                                {title != null && (
                                    <h2 id={titleId} className="text-base font-semibold">{title}</h2>
                                )}
                                {description != null && (
                                    // A string is a sentence; a node may hold blocks (a list), which a <p> cannot.
                                    typeof description === 'string'
                                        ? <p className="text-xs text-[var(--text-tertiary)] mt-0.5">{description}</p>
                                        : <div className="text-xs text-[var(--text-tertiary)] mt-0.5">{description}</div>
                                )}
                            </div>
                            {headerActions != null && (
                                <div className="flex-shrink-0">{headerActions}</div>
                            )}
                        </header>
                    )}
                    {/* No body when there is nothing in it: its padding was an empty band between the title and the buttons. */}
                    {(variant === 'bare' || (children != null && children !== false && children !== '')) && <div className={BODY_CHROME[variant]}>{children}</div>}
                    {footer != null && (
                        <footer className="px-5 py-3 border-t border-[var(--border-subtle)] flex items-center justify-end gap-2">
                            {footer}
                        </footer>
                    )}
                </div>
            </div>
        </ParentDialog.Provider>,
        portalRoot,
    );
}
