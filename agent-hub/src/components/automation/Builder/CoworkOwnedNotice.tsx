import { Sparkles } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

interface Props {
    /** The Cowork task these steps belong to; '' when the server named none (a viewer who is not its owner). */
    itemId: string;
    onBack: (() => void) | null;
}

/**
 * What Studio shows instead of the builder when the automation it was asked to open holds the steps of a Cowork task.
 * Cowork and Automations are separate for the person: those steps are seen and changed in the task, so this names
 * where they live and links there.
 */
export default function CoworkOwnedNotice({ itemId, onBack }: Props) {
    const { t } = useTranslation();
    return (
        <div role="note" data-testid="cowork-owned-notice" className="mx-auto max-w-md px-4 py-24 text-center">
            <Sparkles size={20} className="mx-auto text-[var(--text-secondary)]" aria-hidden="true" />
            <h1 className="mt-3 text-lg font-semibold text-[var(--text-primary)]">{t('automation_cowork_owned.title', 'These steps belong to a Cowork task')}</h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
                {t('automation_cowork_owned.text', 'Cowork made them for one of its tasks, so they are not among your automations. You see and change them in the task.')}
            </p>
            <div className="mt-4 flex justify-center gap-2">
                {itemId && (
                    <a href={`/app/cowork/${encodeURIComponent(itemId)}`} className="inline-block rounded-md border border-[var(--border-default)] px-3 py-1.5 text-sm text-[var(--text-primary)]">
                        {t('automation_cowork_owned.open_task', 'Open the task')}
                    </a>
                )}
                {onBack && (
                    <button type="button" onClick={onBack} className="rounded-md px-3 py-1.5 text-sm text-[var(--text-secondary)]">
                        {t('automation_cowork_owned.back', 'Back to automations')}
                    </button>
                )}
            </div>
        </div>
    );
}
