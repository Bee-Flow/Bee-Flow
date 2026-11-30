import { useId, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { pictureForField, type PictureResult } from '@/utils/imageFieldPicture';

interface ImageFieldInputProps {
    id?: string;
    /** The field's picture: an embedded data: URL, or nothing yet. */
    value: unknown;
    onChange: (next: string | undefined) => void;
    /** Makes the chosen file small enough for the document; injectable for tests. */
    prepare?: (file: File) => Promise<PictureResult>;
    'aria-describedby'?: string;
    'aria-invalid'?: boolean;
}

const isPicture = (v: unknown): v is string => typeof v === 'string' && v.startsWith('data:image/');

/**
 * The input of an `image` field of a document template: choose a picture (it
 * is made smaller here, then embedded in the document), see it, replace or
 * remove it. In the chat the assistant can also fill it with an image it made
 * or the person uploaded.
 */
export default function ImageFieldInput({ id, value, onChange, prepare = pictureForField, ...aria }: ImageFieldInputProps) {
    const { t } = useTranslation();
    const fallbackId = useId();
    const inputId = id ?? fallbackId;
    const fileRef = useRef<HTMLInputElement>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const choose = async (file: File | undefined) => {
        if (!file) return;
        setBusy(true);
        setProblem(null);
        try {
            const out = await prepare(file);
            if ('dataUrl' in out) onChange(out.dataUrl);
            else setProblem(out.error === 'not_image'
                ? t('image_gen.param_not_image', 'Choose a PNG, JPEG, WebP or GIF image.')
                : t('image_gen.param_too_large', 'This image is too large, even after making it smaller. Choose a smaller one.'));
        } finally {
            setBusy(false);
            if (fileRef.current) fileRef.current.value = '';
        }
    };

    const button = 'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs border border-[var(--border-default)] bg-[var(--bg-primary)] text-[var(--text-primary)] hover:bg-[var(--item-hover-bg)] disabled:opacity-50';
    return (
        <div className="flex flex-col gap-1.5">
            {isPicture(value) && (
                <img src={value} alt={t('image_gen.param_preview_alt', 'The chosen image')} className="max-h-32 max-w-full self-start rounded border border-[var(--border-subtle)] object-contain" />
            )}
            <input ref={fileRef} id={inputId} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only"
                onChange={(e) => void choose(e.target.files?.[0])} {...aria} />
            <div className="flex items-center gap-2">
                <label htmlFor={inputId} className={`${button} cursor-pointer`}>
                    <ImagePlus size={13} aria-hidden="true" />
                    {busy ? '...' : isPicture(value) ? t('image_gen.param_replace', 'Other image') : t('image_gen.param_choose', 'Choose an image')}
                </label>
                {isPicture(value) && (
                    <button type="button" className={button} onClick={() => onChange(undefined)}>{t('image_gen.param_remove', 'Remove')}</button>
                )}
            </div>
            {problem && <p role="alert" className="text-xs text-[var(--error)]">{problem}</p>}
        </div>
    );
}
