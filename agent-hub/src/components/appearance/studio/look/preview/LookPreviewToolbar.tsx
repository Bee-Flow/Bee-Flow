import { RotateCw, ExternalLink } from 'lucide-react';
import { PREVIEW_SURFACES } from './previewSurfaces';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';
import { SegmentedControl } from '@/ui/SegmentedControl';

/**
 * Toolbar above the preview iframe — the surface choice on the left (one
 * view of the same theme, so the kit's segmented control), refresh and
 * open-in-new-tab actions on the right.
 */
interface Props {
    activeId: string;
    onChange: (id: string) => void;
    onReload: () => void;
    surfaceUrl: string;
}

export default function LookPreviewToolbar({ activeId, onChange, onReload, surfaceUrl }: Props) {
    const { t } = useTranslation();
    const openLabel = t('appearance.look_preview_toolbar_open_preview_in_new_tab', 'Open preview in new tab');
    return (
        <div className="flex items-center gap-2 border-b border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-3 py-2">
            <div className="min-w-0">
                <SegmentedControl
                    label={t('appearance.look_preview_toolbar_preview_surface', 'Preview surface')}
                    options={PREVIEW_SURFACES.map(({ id, label, icon }) => ({ id, label, icon }))}
                    value={activeId}
                    onChange={onChange}
                    iconOnly
                />
            </div>

            <div className="ml-auto flex items-center gap-1">
                <IconButton
                    icon={RotateCw}
                    size="sm"
                    label={t('appearance.look_preview_toolbar_refresh_preview', 'Refresh preview')}
                    onClick={onReload}
                />
                {surfaceUrl && (
                    <a
                        href={surfaceUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={openLabel}
                        title={openLabel}
                        className={cx(
                            'grid size-8 place-items-center rounded-[var(--ui-radius-md)] text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]',
                            FOCUS_RING,
                        )}
                    >
                        <ExternalLink className="size-4" aria-hidden="true" />
                    </a>
                )}
            </div>
        </div>
    );
}
