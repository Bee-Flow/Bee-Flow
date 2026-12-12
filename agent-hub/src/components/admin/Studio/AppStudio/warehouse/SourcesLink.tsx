/**
 * The line at the top of the table designer's Connectors tab that opens the Sources subtab of the
 * Data view, where the sources that load raw tables and every run of them are.
 */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';

export default function SourcesLink({ onOpen }: { onOpen: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 border-[var(--border-default)]" data-testid="sources-link">
            <p className="min-w-0 flex-1 text-xs text-[var(--text-secondary)]">
                {t('studio_warehouse.connectors_link', 'Sources that load many rows into your app, and every time they loaded, are on the Sources tab.')}
            </p>
            <Button size="sm" onClick={onOpen}>{t('studio_warehouse.connectors_link_open', 'Open Sources')}</Button>
        </div>
    );
}
