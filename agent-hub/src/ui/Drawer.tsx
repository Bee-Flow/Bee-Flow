import type React from 'react';
import { useId } from 'react';
import { X } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import { useTranslation } from '@/hooks/useTranslation';
import { IconButton } from './IconButton';

/**
 * Drawer: a panel on the right, 400 px at most (the full width on a phone), for
 * notifications, the sources of a chat, Ask Bee next to a meeting or
 * document, the details of an item. Escape and the close button close it,
 * and the focus goes back to what opened it.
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
}

export function Drawer({ open, onClose, title, children, footer, size = 'default' }: DrawerProps) {
    const { t } = useTranslation();
    const titleId = useId();
    return (
        <Modal open={open} onClose={onClose} variant="bare" size="auto" placement="right" labelledBy={titleId} className={size === 'wide' ? 'max-w-[480px]' : 'max-w-[400px]'}>
            <div className="flex h-full flex-col border-l border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)] shadow-[var(--ui-shadow-float)]">
                <header className="flex h-[var(--ui-height-header)] shrink-0 items-center justify-between gap-2 border-b border-[var(--ui-border)] pl-4 pr-2">
                    <h2 id={titleId} className="truncate text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)]">{title}</h2>
                    <IconButton icon={X} label={t('ui_kit.close', 'Close')} onClick={onClose} />
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
                {footer && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-[var(--ui-border)] p-4">{footer}</footer>}
            </div>
        </Modal>
    );
}
