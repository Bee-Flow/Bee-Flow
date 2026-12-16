import { Check, CloudUpload } from 'lucide-react';
import Button from '@/components/shared/Button';
import { useTranslation } from '@/hooks/useTranslation';
import type { Copy } from './oneSpaceDocument';

/** The Nextcloud host knows the destination. Only the version on this button can go there. */
export default function OneSpaceCopy({ item }: { item: Copy }) {
    const { t } = useTranslation();
    const saved = item.status === 'saved';
    const saving = item.status === 'saving';
    const label = saved ? t('chat.composer.nextcloud_saved', 'Copy saved in Nextcloud')
        : saving ? t('chat.composer.nextcloud_saving', 'Saving a copy…')
            : t('chat.composer.save_nextcloud_copy', 'Save a copy to Nextcloud');
    return (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2 text-xs">
            <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]" title={item.name}>{item.name}</span>
            <span className="text-[var(--text-secondary)]">{t('chat_file_viewer.version', 'Version {version}', { version: item.version })}</span>
            <Button data-testid="onespace-save-copy" icon={saved ? Check : CloudUpload} variant="secondary" size="sm"
                disabled={saved} busy={saving} onClick={event => {
                    if (event.isTrusted && !event.currentTarget.ownerDocument.hidden) item.save(event.nativeEvent);
                }}>{label}</Button>
            {item.status === 'failed' && <span role="alert">{t('chat.composer.nextcloud_failed', 'Could not save this copy to Nextcloud.')}</span>}
        </div>
    );
}
