import type React from 'react';
import { useId } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import { useTranslation } from '@/hooks/useTranslation';
import { IconButton } from './IconButton';
import { usePhone } from './usePhone';

/**
 * Drawer: a panel on the right, 400 px at most (the full width on a phone), for
 * the sources of a chat, Ask Bee next to a meeting or document, the details of
 * an item, the notifications included: every panel opens on the right, the same
 * way everywhere. Escape and the close button close it, and the focus goes back
 * to what opened it.
 */
interface DrawerProps {
    open: boolean;
    onClose: () => void;
    title: string;
    children?: React.ReactNode;
    /** Pinned under the content: the actions of the drawer. */
    footer?: React.ReactNode;
    /** In the head, after the title: the panel's own action (such as its one AI button). */
    headerActions?: React.ReactNode;
    /** `wide`: 480 px at most, for a panel with lists. */
    size?: 'default' | 'wide';
    /** On a phone (where it fills the screen) the close is a back arrow with this name ("Back to the chat"). */
    backLabel?: string;
    /** false: the drawer works beside the page, not over it (no veil, the page stays usable); Modal `modal`. */
    modal?: boolean;
}

export function Drawer({ open, onClose, title, children, footer, headerActions, size = 'default', backLabel, modal = true }: DrawerProps) {
    const { t } = useTranslation();
    const titleId = useId();
    const back = usePhone() && !!backLabel;
    return (
        <Modal open={open} onClose={onClose} variant="bare" size="auto" placement="right" modal={modal} labelledBy={titleId} className={size === 'wide' ? 'max-w-[480px]' : 'max-w-[400px]'}>
            <div data-side="right" className="flex h-full flex-col border-l border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)] shadow-[var(--ui-shadow-float)]">
                <header className={`flex h-[var(--ui-height-header)] shrink-0 items-center justify-between gap-2 border-b border-[var(--ui-border)] pr-2 ${back ? 'pl-2' : 'pl-4'}`}>
                    {back && <IconButton icon={ArrowLeft} label={backLabel as string} onClick={onClose} />}
                    <h2 id={titleId} className="min-w-0 flex-1 truncate text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)]">{title}</h2>
                    {headerActions}
                    {!back && <IconButton icon={X} label={t('ui_kit.close', 'Close')} onClick={onClose} />}
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
                {footer && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-[var(--ui-border)] p-4">{footer}</footer>}
            </div>
        </Modal>
    );
}
