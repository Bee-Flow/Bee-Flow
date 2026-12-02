import { useId, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { FilterChip } from '@/ui/FilterChip';
import { TextField } from '@/ui/fields';

/**
 * "Generate with AI" in the avatar picker: a style chip, an optional
 * description and Generate. The server builds the prompt from those two only
 * (routes/ai/avatarGenerateRoute.mts). The result is a preview: "Use this"
 * hands it to the picker, which saves it like an uploaded photo; "Try again"
 * asks for a new image with the same choices; Cancel goes back.
 */

const AVATAR_STYLES = ['illustration', 'pixel', 'watercolour', '3d', 'line'] as const;
export type AvatarStyle = typeof AVATAR_STYLES[number];

/** Asks the server for one avatar; resolves to the image as a data: URL. */
export type GenerateAvatar = (input: { style: AvatarStyle; description?: string }) => Promise<string>;

const STYLE_LABELS: Record<AvatarStyle, [string, string]> = {
    illustration: ['avatar_gen.style_illustration', 'Illustration'],
    pixel: ['avatar_gen.style_pixel', 'Pixel art'],
    watercolour: ['avatar_gen.style_watercolour', 'Watercolour'],
    '3d': ['avatar_gen.style_3d', '3D'],
    line: ['avatar_gen.style_line', 'Minimal line'],
};

type Translate = (key: string, fallback: string) => string;

/** A plain sentence for a refused or failed generation; never the server's own words. */
function avatarErrorText(err: unknown, t: Translate): string {
    const status = (err as { status?: number } | null)?.status;
    if (status === 403) return t('avatar_gen.error_unavailable', 'Image generation is not available for your account.');
    if (status === 429) return t('avatar_gen.error_limit', 'You have reached your image limit for now. Try again later.');
    if (status === 422) return t('avatar_gen.error_blocked', 'Your organisation does not allow this description to be sent. Try other words.');
    return t('avatar_gen.error_failed', 'The avatar could not be made. Try again in a moment.');
}

interface AvatarGeneratorProps {
    generate: GenerateAvatar;
    onUse: (image: string) => void;
    onCancel: () => void;
    /** The picker is saving the chosen image. */
    saving?: boolean;
}

export default function AvatarGenerator({ generate, onUse, onCancel, saving = false }: AvatarGeneratorProps) {
    const { t } = useTranslation();
    const descriptionId = useId();
    const [style, setStyle] = useState<AvatarStyle>('illustration');
    const [description, setDescription] = useState('');
    const [busy, setBusy] = useState(false);
    const [image, setImage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const run = async () => {
        setBusy(true);
        setError(null);
        try {
            const own = description.trim();
            setImage(await generate({ style, ...(own ? { description: own } : {}) }));
        } catch (err) {
            setError(avatarErrorText(err, t));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex flex-col gap-2.5 p-2.5" data-testid="avatar-generator">
            <p className="m-0 text-sm font-medium text-[var(--text-primary)]">{t('avatar_gen.title', 'Generate an avatar')}</p>

            {image ? (
                <div className="flex justify-center">
                    <img src={image} alt={t('avatar_gen.preview_alt', 'Your new avatar')} className="h-24 w-24 rounded-full object-cover" />
                </div>
            ) : (
                <>
                    <div className="flex flex-wrap gap-1" role="group" aria-label={t('avatar_gen.style_label', 'Style')}>
                        {AVATAR_STYLES.map((s) => (
                            <FilterChip key={s} label={t(...STYLE_LABELS[s])} selected={style === s} disabled={busy} onChange={() => setStyle(s)} />
                        ))}
                    </div>
                    <label htmlFor={descriptionId} className="sr-only">{t('avatar_gen.description_label', 'Describe your avatar (optional)')}</label>
                    <TextField
                        id={descriptionId}
                        value={description}
                        maxLength={300}
                        disabled={busy}
                        onChange={(e) => setDescription(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void run(); }}
                        placeholder={t('avatar_gen.description_label', 'Describe your avatar (optional)')}
                    />
                    <p className="m-0 text-xs text-[var(--text-muted)]">{t('avatar_gen.privacy_hint', 'Only the style and what you type are sent to the image service.')}</p>
                </>
            )}

            {error && <p role="alert" className="m-0 text-xs text-[var(--error-ink)]">{error}</p>}

            <div className="flex flex-wrap justify-end gap-1.5">
                <Button size="sm" variant="ghost" onClick={onCancel} disabled={saving}>{t('avatar_gen.cancel', 'Cancel')}</Button>
                {image ? (
                    <>
                        <Button size="sm" onClick={() => void run()} busy={busy} disabled={saving}>{t('avatar_gen.try_again', 'Try again')}</Button>
                        <Button size="sm" variant="primary" onClick={() => onUse(image)} busy={saving} disabled={busy}>{t('avatar_gen.use', 'Use this')}</Button>
                    </>
                ) : (
                    <Button size="sm" variant="primary" onClick={() => void run()} busy={busy}>
                        {busy ? t('avatar_gen.generating', 'Making your avatar…') : t('avatar_gen.generate', 'Generate')}
                    </Button>
                )}
            </div>
        </div>
    );
}
