import type React from 'react';
import { useId, useSyncExternalStore } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import { useTranslation } from '@/hooks/useTranslation';
import { IconButton } from './IconButton';

/**
 * Drawer: a panel on the right, 400 px at most (the full width on a phone), for
 * the sources of a chat, Ask Bee next to a meeting or document, the details of
 * an item. `side="left"` opens it on the left, for what is opened from the
 * menu there (the notifications: the bell is at the menu's foot), and `beside`
 * puts it right next to the menu instead of over it. Escape and the close
 * button close it, and the focus goes back to what opened it.
 */
interface DrawerProps {
    open: boolean;
    onClose: () => void;
    title: string;
    children?: React.ReactNode;
    /** Pinned under the content: the actions of the drawer. */
    footer?: React.ReactNode;
    /** `wide`: 480 px at most, for a panel with lists. */
    size?: 'default' | 'wide';
    /** The edge it opens from: the side of the control that opened it. */
    side?: 'right' | 'left';
    /** With `side="left"`: what it stands beside, the open menu (260 px) or its icon rail (56 px), as the sidebar draws them. */
    beside?: 'menu' | 'rail' | null;
    /** On a phone (where it fills the screen) the close is a back arrow with this name ("Back to the chat"). */
    backLabel?: string;
}

const BESIDE = { menu: 'ml-[260px]', rail: 'ml-14' } as const;

/** Below the `sm` breakpoint, where a drawer fills the screen. */
const PHONE = '(max-width: 639.98px)';
const phoneQuery = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(PHONE) : null);
const subscribePhone = (on: () => void) => {
    const query = phoneQuery();
    query?.addEventListener?.('change', on);
    return () => query?.removeEventListener?.('change', on);
};
const usePhone = (): boolean => useSyncExternalStore(subscribePhone, () => phoneQuery()?.matches ?? false, () => false);

export function Drawer({ open, onClose, title, children, footer, size = 'default', side = 'right', beside = null, backLabel }: DrawerProps) {
    const { t } = useTranslation();
    const titleId = useId();
    const back = usePhone() && !!backLabel;
    // Beside the menu it is the menu's extension: the menu's own tone, and the page behind it undimmed, so it keeps
    // the colours of the reader's theme.
    const standsBeside = side === 'left' && !!beside;
    return (
        <Modal open={open} onClose={onClose} variant="bare" size="auto" placement={side} labelledBy={titleId} veil={!standsBeside} className={`${size === 'wide' ? 'max-w-[480px]' : 'max-w-[400px]'} ${standsBeside && beside ? BESIDE[beside] : ''}`}>
            <div data-side={side} className={`flex h-full flex-col ${side === 'left' ? 'border-r' : 'border-l'} border-[var(--ui-border)] ${standsBeside ? 'bg-[var(--ui-bg-app)]' : 'bg-[var(--ui-bg-surface)]'} text-[var(--ui-text)] shadow-[var(--ui-shadow-float)]`}>
                <header className={`flex h-[var(--ui-height-header)] shrink-0 items-center justify-between gap-2 border-b border-[var(--ui-border)] pr-2 ${back ? 'pl-2' : 'pl-4'}`}>
                    {back && <IconButton icon={ArrowLeft} label={backLabel as string} onClick={onClose} />}
                    <h2 id={titleId} className="min-w-0 flex-1 truncate text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)]">{title}</h2>
                    {!back && <IconButton icon={X} label={t('ui_kit.close', 'Close')} onClick={onClose} />}
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
                {footer && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-[var(--ui-border)] p-4">{footer}</footer>}
            </div>
        </Modal>
    );
}
