/**
 * Two pieces of the composer that only appear now and then: the drop target
 * while files are dragged over the box, and the "Replying to" banner of a
 * thread reply.
 */
import { Image, MessageCircle, X } from 'lucide-react';
import type React from 'react';
import useTranslation from '@/hooks/useTranslation';

/** "Drop files here", over the whole composer while a drag is on it. */
export function DropOverlay() {
    const { t } = useTranslation();
    return (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[var(--accent-primary)]/10 border-2 border-dashed border-[var(--accent-primary)] rounded-xl backdrop-blur-sm pointer-events-none [margin:8px]">
            <div className="flex flex-col items-center gap-2 text-[var(--accent-primary)]">
                <Image className="w-8 h-8" />
                <span className="text-sm font-medium">{t('chat.composer.drop_files', 'Drop files here')}</span>
            </div>
        </div>
    );
}

/** "Replying to <thread>", with the way out of the thread. */
export function ThreadBanner({ title, onExit }: { title?: string; onExit?: React.MouseEventHandler<HTMLButtonElement> }) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center justify-between bg-[var(--bg-secondary)] px-4 py-2 rounded-t-lg border-x border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] animate-slide-up">
            <div className="flex items-center gap-2">
                <MessageCircle className="w-3 h-3 text-[var(--accent-primary)]" />
                <span>{t('chat.composer.replying_to', 'Replying to')} <span className="font-medium text-[var(--text-primary)]">{title || t('chat.composer.thread_fallback', 'Thread')}</span></span>
            </div>
            <button onClick={onExit} aria-label={t('chat.composer.exit_thread', 'Leave this thread')} title={t('chat.composer.exit_thread', 'Leave this thread')} className="hover:text-[var(--text-primary)] p-1 rounded hover:bg-[var(--bg-tertiary)] transition-colors">
                <X className="w-3 h-3" />
            </button>
        </div>
    );
}
