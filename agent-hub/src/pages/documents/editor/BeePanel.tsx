// The head of a notebook's "Ask Bee" chat, and the ways to start one. (Other
// documents have no chat of their own: their Edit opens the regular chat.)

import { Sparkles, SquarePen, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

export interface BeePanelHeadProps {
    onClose: () => void;
    /** Starts over; absent where there is nothing to start over yet. */
    onNewChat?: (() => void) | null;
    /** What "new chat" does, when it does more than start over. */
    newChatHint?: string;
    disabled?: boolean;
}

export function BeePanelHead({ onClose, onNewChat, newChatHint, disabled }: BeePanelHeadProps) {
    const { t } = useTranslation();
    return (
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--ui-border)] pl-4 pr-2" data-testid="bee-panel-head">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--ui-accent-soft)] text-[var(--ui-accent-ink)]" aria-hidden="true">
                <Sparkles className="size-4" />
            </span>
            <h2 className={cx('m-0 min-w-0 flex-1 truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t('documents_editor.bee.title', 'Ask Bee')}</h2>
            {onNewChat && (
                <IconButton icon={SquarePen} label={newChatHint || t('documents_editor.bee.new_chat', 'New chat')} onClick={onNewChat} disabled={disabled} data-testid="bee-new-chat" />
            )}
            <IconButton icon={X} label={t('documents_editor.bee.close', 'Close Ask Bee')} onClick={onClose} data-testid="bee-close" />
        </div>
    );
}

/** Before the first question: what Bee can do here, and a few ways to start. */
export function BeeStart({ intro, prompts, onPick, disabled }: { intro: string; prompts: string[]; onPick: (text: string) => void; disabled?: boolean }) {
    return (
        <div className="flex flex-col gap-2" data-testid="bee-start">
            <p className={cx('m-0 mb-1 text-[var(--ui-text-muted)]', TEXT_MD)}>{intro}</p>
            {prompts.map((text) => (
                <button key={text} type="button" onClick={() => onPick(text)} disabled={disabled}
                    className={cx('rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-transparent px-3 py-2.5 text-left text-[var(--ui-text)] transition-colors hover:border-[var(--ui-border-strong)] hover:bg-[var(--ui-bg-subtle)] disabled:opacity-50', TEXT_SM)}>
                    {text}
                </button>
            ))}
        </div>
    );
}
