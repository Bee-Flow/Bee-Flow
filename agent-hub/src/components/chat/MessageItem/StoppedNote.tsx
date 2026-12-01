import { useTranslation } from '@/hooks/useTranslation';

/**
 * Under an answer the person stopped: it ends where it was cut off, so it says
 * so and offers to pick up from there.
 */
export default function StoppedNote({ onContinue }: { onContinue?: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="mt-2 flex items-center gap-2 text-[length:var(--ui-text-sm,0.8125rem)] text-[var(--text-tertiary)]" data-testid="answer-stopped">
            <span>{t('chat_flow.stopped', 'Stopped')}</span>
            {onContinue && (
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
