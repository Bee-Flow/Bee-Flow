/**
 * The Sources drawer: every file of this chat, what each is worth to Bee in
 * one sentence, and the original to open. Opened from the source bar or from
 * a name in an answer's "Based on" line, at that file.
 */
import { ExternalLink, FileText, Image as ImageIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Drawer } from '@/ui/Drawer';
import { resolveUrl } from '../MessageItem/messageItemHelpers';
import { STATUS_DOT, statusExplained, statusWord } from './sourceWords';
import type { ChatSourceItem } from './chatSources';

export interface SourcesDrawerProps {
    open: boolean;
    onClose: () => void;
    sources: readonly ChatSourceItem[];
    /** The file to show first (a chip or a "Based on" name), or null. */
    focusName?: string | null;
}

export default function SourcesDrawer({ open, onClose, sources, focusName = null }: SourcesDrawerProps) {
    const { t } = useTranslation();
    const focusKey = focusName ? focusName.toLowerCase() : null;
    const focusRef = useRef<HTMLLIElement>(null);
    useEffect(() => {
        if (open) focusRef.current?.scrollIntoView?.({ block: 'nearest' });
    }, [open, focusKey]);
    return (
        <Drawer open={open} onClose={onClose} title={t('chat_state.sources_title', 'Sources in this chat')}>
            {sources.length === 0 ? (
                <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('chat_state.sources_empty', 'No files in this chat yet. Add one with the plus in the message box.')}</p>
            ) : (
                <ul className="flex flex-col gap-2" data-testid="chat-sources-drawer">
                    {sources.map(s => {
                        const focused = s.key === focusKey;
                        const Icon = s.image ? ImageIcon : FileText;
                        return (
                            <li
                                key={s.key}
                                ref={focused ? focusRef : undefined}
                                data-focused={focused || undefined}
                                className={cx(
                                    'rounded-[var(--ui-radius-md)] border p-3',
                                    focused ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)]' : 'border-[var(--ui-border)]',
                                )}
                            >
                                <div className="flex items-center gap-2">
                                    <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-muted)]" />
                                    <span className={cx('min-w-0 flex-1 truncate font-medium', TEXT_SM)}>{s.name}</span>
                                    {s.url && (
                                        <a
                                            href={resolveUrl(s.url)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className={cx('inline-flex shrink-0 items-center gap-1 text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:underline', TEXT_XS, FOCUS_RING)}
                                        >
                                            <ExternalLink aria-hidden="true" className="size-3" />
                                            {t('chat_state.source_open', 'Open')}
                                        </a>
                                    )}
                                </div>
                                <div className={cx('mt-1 flex items-center gap-1.5', TEXT_XS)}>
                                    {s.status !== 'ready' && <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full', STATUS_DOT[s.status])} />}
                                    <span className="font-medium">{statusWord(t, s.status)}</span>
                                    {typeof s.pages === 'number' && s.pages > 0 && (
                                        <span className="text-[var(--ui-text-muted)]">· {t('chat_state.source_pages', '{count} pages', { count: s.pages })}</span>
                                    )}
                                </div>
                                <p className={cx('mt-1 text-[var(--ui-text-muted)]', TEXT_XS)}>{statusExplained(t, s.status)}</p>
                            </li>
                        );
                    })}
                </ul>
            )}
        </Drawer>
    );
}
