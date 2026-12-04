import { useMemo, useState } from 'react';
import LookPreviewIframe from './LookPreviewIframe';
import LookPreviewToolbar from './LookPreviewToolbar';
import { PREVIEW_SURFACES } from './previewSurfaces';
import { useTranslation } from '@/hooks/useTranslation';
import type { DraftPayload } from '../useLookForm';
import type { PreviewSurface } from './previewSurfaces';
import { CHIP_INFO } from '@/components/mcpLibrary/ui';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

interface Props {
    draftPayload: DraftPayload | null;
}

/**
 * Right-rail preview chrome. Wraps the iframe in a soft rounded card so the
 * preview reads as "your app inside a frame" rather than "broken layout".
 *
 *   draftPayload — theme payload sent to the iframe (form + saved wallpaper)
 */
export default function LookPreview({ draftPayload }: Props) {
    const { t } = useTranslation();
    const [activeId, setActiveId] = useState(PREVIEW_SURFACES[0].id);
    const [reloadCount, setReloadCount] = useState(0);
    const surface = useMemo(
        () => PREVIEW_SURFACES.find((s: PreviewSurface) => s.id === activeId) || PREVIEW_SURFACES[0],
        [activeId],
    );

    const liveUrl = `${surface.path}${surface.extraQuery ? `?${surface.extraQuery.slice(1)}` : ''}`;

    return (
        <aside
            className="flex h-full flex-col gap-3 border-l border-[var(--ui-border)] p-4"
            aria-label={t('appearance.look_preview_live_theme_preview', 'Live theme preview')}
        >
            <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <h2 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                        {t('appearance.look_preview_live_preview', 'Live preview')}
                    </h2>
                    <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('appearance.look_preview_real_app_signed_in_as_you_clicks_hit', 'Real app, signed in as you. Clicks hit the backend.')}
                    </p>
                </div>
                <span
                    className={CHIP_INFO}
                >
                    <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
                    {t('appearance.look_preview_live', 'Live')}
                </span>
            </div>

            <div
                className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]"
                data-surface="opaque"
            >
                <LookPreviewToolbar
                    activeId={activeId}
                    onChange={setActiveId}
                    onReload={() => setReloadCount((n: number) => n + 1)}
                    surfaceUrl={liveUrl}
                />
                <div className="min-h-0 flex-1">
                    <LookPreviewIframe
                        key={`${surface.id}:${reloadCount}`}
                        surface={surface}
                        draftPayload={draftPayload}
                    />
                </div>
            </div>
        </aside>
    );
}
