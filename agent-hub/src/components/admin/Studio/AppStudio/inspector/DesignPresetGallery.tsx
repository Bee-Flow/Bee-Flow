import DesignPreview from '../creation/DesignPreview';
import { APP_DESIGN_PRESETS } from '../runtime/appDesignPresets';
import { FONT_STACKS } from '../runtime/appDesign';
import useTranslation from '@/hooks/useTranslation';
import { presetDescription } from './designPresetText';

/**
 * The one-click path to a designed app.
 *
 * One card per preset, each a COMPLETE look (colour, corners, density, typeface,
 * surfaces, motion and navigation style). Clicking one materializes its values
 * into theme + design + nav in a single commit — presets are never stored as a
 * reference, so editing a preset later can't silently restyle an app somebody
 * already shipped.
 *
 * The layout thumbnail shares its visual language with the AI brief.
 */

export type DesignPreset = (typeof APP_DESIGN_PRESETS)[number];

export interface DesignPresetGalleryProps {
    activePreset: string | null | undefined;
    onApply: (preset: DesignPreset) => void;
    disabled?: boolean;
}

export default function DesignPresetGallery({ activePreset, onApply, disabled = false }: DesignPresetGalleryProps) {
    const { t } = useTranslation();
    return (
        <div className="grid grid-cols-2 gap-2" data-testid="design-preset-gallery">
            {APP_DESIGN_PRESETS.map((preset) => {
                const isActive = activePreset === preset.id;
                return (
                    <button
                        key={preset.id}
                        type="button"
                        onClick={() => onApply(preset)}
                        disabled={disabled}
                        aria-pressed={isActive}
                        title={presetDescription(preset, t)}
                        className="flex min-w-0 flex-col gap-1.5 border rounded-lg p-1.5 text-left transition-colors disabled:opacity-50 hover:bg-[var(--bg-tertiary)] aria-pressed:bg-[var(--bg-tertiary)] aria-pressed:border-[var(--text-primary)] border-[var(--border-default)]"
                    >
                        <DesignPreview preset={preset} />
                        <span className="flex w-full items-center gap-1 text-xs text-[var(--text-primary)]">
                            <span className="grow truncate font-medium">{preset.name}</span>
                            <span className="shrink-0 text-[var(--text-secondary)]" style={{ fontFamily: FONT_STACKS[preset.design.font] ?? undefined }} aria-hidden>Aa</span>
                        </span>
                    </button>
                );
            })}
        </div>
    );
}
