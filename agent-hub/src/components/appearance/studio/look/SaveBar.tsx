import { Check, Save, Loader2, AlertCircle } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';

/**
 * SaveBar — sticky bottom action bar for the Look editor. Status on the
 * left, Discard + Reload + Save on the right (Save the one primary).
 *
 * Stays opaque even when the editor is rendering under Glass via `data-surface
 * ="opaque"` so it's always legible.
 */
interface Props {
    dirty: boolean;
    saving: boolean;
    error: string;
    onSave: () => void;
    onDiscard: () => void;
    onReload: () => void;
}

export default function SaveBar({
    dirty,
    saving,
    error,
    onSave,
    onDiscard,
    onReload,
}: Props) {
    const { t } = useTranslation();
    return (
        <div
            data-surface="opaque"
            className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border-t border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-6 py-3"
        >
            <StatusPill dirty={dirty} saving={saving} error={error} />
            <div className="ml-auto flex items-center gap-2">
                <Button variant="ghost" onClick={onDiscard} disabled={!dirty || saving}>
                    {t('appearance.save_bar_discard', 'Discard')}
                </Button>
                <Button
                    variant="secondary"
                    onClick={onReload}
                    disabled={saving}
                    title={t('appearance.save_bar_re_fetch_the_saved_theme_from_the', 'Re-fetch the saved theme from the server')}
                >
                    {t('appearance.save_bar_reload', 'Reload')}
                </Button>
                <Button variant="primary" icon={Save} busy={saving} onClick={onSave} disabled={saving || !dirty}>
                    {saving ? t('appearance.save_bar_saving', 'Saving…') : t('appearance.save_bar_save_as_server_default', 'Save as server default')}
                </Button>
            </div>
        </div>
    );
}

const STATUS = cx('inline-flex items-center gap-1.5', TEXT_SM);

function StatusPill({ dirty, saving, error }: Pick<Props, 'dirty' | 'saving' | 'error'>) {
    const { t } = useTranslation();
    if (error) {
        return (
            <span className={cx(STATUS, 'text-[var(--ui-danger)]')}>
                <AlertCircle className="size-3.5" aria-hidden="true" /> {error}
            </span>
        );
    }
    if (saving) {
        return (
            <span className={cx(STATUS, 'text-[var(--ui-text-muted)]')}>
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> {t('appearance.save_bar_saving', 'Saving…')}
            </span>
        );
    }
    if (dirty) {
        return (
            <span className={cx(STATUS, 'text-[var(--ui-warning)]')}>
                <span className="size-1.5 rounded-full bg-[var(--ui-warning)]" aria-hidden="true" />
                {t('appearance.save_bar_unsaved_changes', 'Unsaved changes')}
            </span>
        );
    }
    return (
        <span className={cx(STATUS, 'text-[var(--ui-text-muted)]')}>
            <Check className="size-3.5 text-[var(--ui-success)]" aria-hidden="true" /> {t('appearance.save_bar_all_changes_saved', 'All changes saved')}
        </span>
    );
}
