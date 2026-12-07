import { useTranslation } from '@/hooks/useTranslation';
import type { ChatMessage } from './messageTypes';

interface StoppedNoteProps {
    msg: ChatMessage;
    allMessages?: ChatMessage[];
    onContinue?: () => void;
}

/**
 * Under an answer that ends where it was cut off (the person stopped it, or it
 * reached the model's output length limit): it says so, and the last one
 * offers to pick up from there.
 */
export default function StoppedNote({ msg, allMessages, onContinue }: StoppedNoteProps) {
    const { t } = useTranslation();
    if (!(msg.stopped || msg.lengthLimited) || msg.isStreaming || msg.isError) return null;
    const isLast = allMessages?.at(-1)?.id === msg.id;
    return (
        <div className="mt-2 flex items-center gap-2 text-[length:var(--ui-text-sm,0.8125rem)] text-[var(--text-tertiary)]" data-testid="answer-stopped">
            <span>{msg.stopped ? t('chat_flow.stopped', 'Stopped') : t('output_limit.cut_off', 'This answer stopped at the length limit.')}</span>
            {onContinue && isLast && (
                <button
                    type="button"
                    onClick={onContinue}
                    className="rounded-md px-2 py-0.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]"
                >
                    {t('chat_flow.continue', 'Continue')}
                </button>
            )}
        </div>
    );
}
