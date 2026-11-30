/**
 * The source bar above the composer: every file of this chat, with what it is
 * worth to the next answer. Files stay listed for the whole conversation, so
 * "the chat forgot my documents" is visible before it can happen.
 *
 * A chip opens the Sources drawer at that file; the plus adds another file.
 * Nothing to show, nothing rendered.
 */
import { Plus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';
import { STATUS_DOT, statusWord } from './sourceWords';
import type { ChatSourceItem } from './chatSources';

export interface SourceBarProps {
    sources: readonly ChatSourceItem[];
    /** Open the Sources drawer, at one file when given. */
    onOpen: (name?: string) => void;
    /** Add another file (the composer's file picker); no plus without it. */
    onAdd?: (() => void) | null;
}

export default function SourceBar({ sources, onOpen, onAdd = null }: SourceBarProps) {
    const { t } = useTranslation();
    if (sources.length === 0) return null;
    return (
        <div className="mb-2 flex min-w-0 items-center gap-2" data-testid="chat-source-bar">
            <button
                type="button"
                onClick={() => onOpen()}
                className={cx('shrink-0 rounded-[var(--ui-radius-sm)] font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', TEXT_XS, FOCUS_RING)}
            >
                {t('chat_state.sources_count', 'Sources ({count})', { count: sources.length })}
            </button>
            <ul className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:thin]" aria-label={t('chat_state.sources_title', 'Sources in this chat')}>
                {sources.map(s => (
                    <li key={s.key} className="shrink-0">
                        <button
                            type="button"
                            onClick={() => onOpen(s.name)}
                            data-testid="chat-source-chip"
                            data-status={s.status}
                            className={cx(
                                'inline-flex max-w-[220px] items-center gap-1.5 rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-2.5 py-1 text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]',
                                TEXT_XS, FOCUS_RING,
                            )}
                        >
                            {s.status !== 'ready' && <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full', STATUS_DOT[s.status])} />}
                            <span className="truncate font-medium">{s.name}</span>
                            <span className="shrink-0 text-[var(--ui-text-muted)]">{s.word ?? statusWord(t, s.status)}</span>
                        </button>
                    </li>
                ))}
            </ul>
            {onAdd && <IconButton icon={Plus} size="sm" label={t('chat_state.sources_add', 'Add a file')} onClick={onAdd} />}
        </div>
    );
}
