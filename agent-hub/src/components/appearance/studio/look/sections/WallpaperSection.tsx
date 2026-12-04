import { Upload, Trash2, Loader2, Image as ImageIcon, AlertCircle } from 'lucide-react';
import React, { useCallback, useRef, useState } from 'react';
import { API_BASE } from '@/utils/helpers';
import WallpaperPresets from '@/components/appearance/WallpaperPresets';
import Slider from '@/components/shared/Slider';
import { toast } from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import { useTheme } from '@/components/appearance/ThemeContext';
import { SECTION_IDS } from '../useLookForm';
import LookSectionHeader from './LookSectionHeader';
import { ALERT_WARNING } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type { LookForm, LookSectionProps } from '../useLookForm';
import { useTranslation } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';

const MAX_BYTES = 5 * 1024 * 1024;

/**
 * WallpaperSection — image uploader, overlay slider, and mood (wallpaper-preset)
 * picker, merged from the old standalone Wallpaper tab. Wallpaper image is
 * applied across every preset (not glass-only) thanks to the index.css change
 * that moved the gate to [data-wallpaper-on="image"].
 *
 * Mood presets only matter for Glass themes but we still show them under flat
 * presets so admins can pre-pick a mood before switching back to Glass.
 */
export default function WallpaperSection({ form, setForm, saving }: LookSectionProps) {
    const { t } = useTranslation();
    const theme = useTheme();
    const fileRef = useRef<HTMLInputElement>(null);
    const [uploading, setUploading] = useState(false);
    const [dragging, setDragging] = useState(false);
    const { confirm, confirmDialog } = useConfirm();

    const handleUpload = useCallback(async (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            toast.error('Only image files are supported.');
            return;
        }
        if (file.size > MAX_BYTES) {
            toast.error('Image is larger than 5 MB.');
            return;
        }
        setUploading(true);
        try {
            await theme.uploadWallpaper(file);
            toast.success('Wallpaper uploaded');
        } catch (e) {
            toast.error(messageOf(e, 'Upload failed'));
        } finally {
            setUploading(false);
        }
    }, [theme]);

    const handleDelete = useCallback(async () => {
        if (!(await confirm({ title: 'Remove the current wallpaper?', confirmLabel: 'Remove', destructive: true }))) return;
        try {
            await theme.deleteWallpaper();
            toast.success('Wallpaper removed');
        } catch (e) {
            toast.error(messageOf(e, 'Delete failed'));
        }
    }, [theme, confirm]);

    const onDrop = (e: React.DragEvent<HTMLButtonElement>) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleUpload(file);
    };

    const wallpaperFullUrl = theme.wallpaperUrl
        ? (theme.wallpaperUrl.startsWith('http') ? theme.wallpaperUrl : `${API_BASE}${theme.wallpaperUrl}`)
        : null;

    return (
        <section
            id={SECTION_IDS.wallpaper}
            aria-labelledby={`${SECTION_IDS.wallpaper}-heading`}
            className="space-y-5"
        >
            <LookSectionHeader
                id={`${SECTION_IDS.wallpaper}-heading`}
                title={t('appearance.wallpaper_wallpaper', 'Wallpaper')}
                description={t('appearance.wallpaper_optional_photo_background_plus_a', 'Optional photo background, plus a curated mood palette. The image renders behind every preset, not just Glass.')}
            />

            {wallpaperFullUrl ? (
                <div className="overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
                    <div className="relative aspect-[16/9] bg-[var(--ui-bg-subtle)]">
                        <img
                            src={wallpaperFullUrl}
                            alt={t('appearance.wallpaper_current_wallpaper', 'Current wallpaper')}
                            className="absolute inset-0 w-full h-full object-cover"
                        />
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3">
                        <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {t('appearance.wallpaper_active_across_every_theme', 'Active across every theme.')}
                        </span>
                        <div className="flex items-center gap-2">
                            <Button size="sm" icon={Upload} busy={uploading} onClick={() => fileRef.current?.click()} disabled={uploading || saving}>
                                {t('appearance.wallpaper_replace', 'Replace')}
                            </Button>
                            <Button size="sm" variant="ghost" icon={Trash2} onClick={handleDelete} disabled={uploading || saving}>
                                {t('appearance.wallpaper_remove', 'Remove')}
                            </Button>
                        </div>
                    </div>
                </div>
            ) : (
                <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    onDragEnter={() => setDragging(true)}
                    onDragLeave={() => setDragging(false)}
                    onDragOver={(e: React.DragEvent<HTMLButtonElement>) => { e.preventDefault(); setDragging(true); }}
                    onDrop={onDrop}
                    disabled={uploading || saving}
                    className={cx(
                        'flex w-full flex-col items-center justify-center gap-2 rounded-[var(--ui-radius-lg)] border border-dashed px-6 py-10 text-[var(--ui-text-muted)] transition-colors disabled:cursor-not-allowed',
                        dragging ? 'border-[var(--ui-text)] bg-[var(--ui-bg-subtle)]' : 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] hover:bg-[var(--ui-bg-hover)]',
                        FOCUS_RING,
                    )}
                >
                    {uploading ? <Loader2 className="size-6 animate-spin" aria-hidden="true" /> : <ImageIcon className="size-6" aria-hidden="true" />}
                    <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>
                        {t('appearance.wallpaper_drop_an_image_or_click_to_choose', 'Drop an image, or click to choose')}
                    </div>
                    <div className={TEXT_SM}>{t('appearance.wallpaper_jpg_png_or_webp_up_to_5_mb', 'JPG, PNG, or WebP — up to 5 MB')}</div>
                </button>
            )}
            <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleUpload(e.target.files?.[0])}
            />

            <Slider
                label="Overlay opacity"
                hint="Lighten busy photos so glass surfaces stay readable."
                value={form.wallpaperOverlay ?? 0.1}
                onChange={(v: number) => setForm((f: LookForm | null) => ({ ...(f as LookForm), wallpaperOverlay: v }))}
                min={0}
                max={0.6}
                step={0.02}
                valueFormatter={(v: number) => `${Math.round(v * 100)}%`}
                disabled={saving}
            />

            <div>
                <div className="mb-3 flex items-baseline gap-2">
                    <h3 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                        {t('appearance.wallpaper_mood', 'Mood')}
                    </h3>
                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('appearance.wallpaper_curated_colour_backdrop_for_glass', '— curated colour backdrop for Glass surfaces')}
                    </span>
                </div>
                <WallpaperPresets
                    value={form.wallpaperPreset}
                    onChange={(id: string) => setForm
((f: LookForm | null) => ({ ...(f as LookForm), wallpaperPreset: id }))}
                    disabled={saving}
                />
                {!wallpaperFullUrl && !form.preset.startsWith('glass') && (
                    <p className={cx(ALERT_WARNING, 'mt-3 items-center')}>
                        <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                        {t('appearance.wallpaper_moods_only_show_under_glass_themes', 'Moods only show under Glass themes. Pick one anyway — it activates when you switch.')}
                    </p>
                )}
            </div>
            {confirmDialog}
        </section>
    );
}
