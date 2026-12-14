import { useTranslation } from '@/hooks/useTranslation';

/**
 * The sidebar's note for a list that could not be read: an empty list is then
 * not "No automations yet", and the read is one click away.
 */
export default function LibraryLoadFailed({ onRetry, message }: { onRetry: () => unknown; message?: string }) {
    const { t } = useTranslation();
    return (
        <div role="alert" className="text-xs text-[var(--error-ink)] p-3 text-center">
            <div>{message || t('automations.library.loadFailed', 'Could not load your automations.')}</div>
            <button
                type="button"
                onClick={() => { void onRetry(); }}
                className="mt-2 px-3 py-1 min-h-8 rounded-lg border border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
            >
                {t('automations.library.retry', 'Try again')}
            </button>
        </div>
    );
}
