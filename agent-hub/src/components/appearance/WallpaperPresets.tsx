import { Check } from 'lucide-react';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';

/**
 * Six curated wallpaper presets shown as a grid of click-cards.
 *
 * All presets share a minimalist neutral aesthetic — near-white bases, low
 * saturation, blob alphas 0.18-0.55. Each tile previews its actual gradient
 * stack so admins can compare at a glance. CSS lives in index.css under
 * `[data-wallpaper="..."]` and these previews mirror those values exactly.
 *
 *   value     — currently-selected preset id (`mono|slate|sand|frost|sage|ash`)
 *   onChange  — (id) => void, called when a card is clicked
 *   disabled  — disables interaction during save
 */

interface WallpaperPreset {
    id: string;
    label: string;
    hint: string;
    bg: string;
}

interface Props {
    value?: string;
    onChange: (id: string) => void;
    disabled?: boolean;
}

const PRESETS: WallpaperPreset[] = [
    {
        id: 'mono', label: 'Mono', hint: 'Minimalist neutral (default)',
        bg: `
            radial-gradient(60% 50% at 18% 22%, rgba(148,163,184,0.55), transparent 62%),
            radial-gradient(55% 45% at 82% 18%, rgba(100,116,139,0.45), transparent 62%),
            radial-gradient(60% 55% at 25% 82%, rgba(6,182,212,0.18), transparent 65%),
            radial-gradient(50% 50% at 85% 78%, rgba(148,163,184,0.35), transparent 62%),
            linear-gradient(180deg, #fafafa, #f3f4f6)`,
    },
    {
        id: 'slate', label: 'Slate', hint: 'Cool blue-gray',
        bg: `
            radial-gradient(60% 50% at 18% 22%, rgba(148,163,184,0.55), transparent 62%),
            radial-gradient(55% 45% at 82% 18%, rgba(100,116,139,0.42), transparent 62%),
            radial-gradient(60% 55% at 25% 82%, rgba(59,130,246,0.18), transparent 65%),
            radial-gradient(50% 50% at 85% 78%, rgba(148,163,184,0.32), transparent 62%),
            linear-gradient(180deg, #f8fafc, #e2e8f0)`,
    },
    {
        id: 'sand', label: 'Sand', hint: 'Warm beige',
        bg: `
            radial-gradient(60% 50% at 18% 22%, rgba(168,162,158,0.55), transparent 62%),
            radial-gradient(55% 45% at 82% 18%, rgba(120,113,108,0.42), transparent 62%),
            radial-gradient(60% 55% at 25% 82%, rgba(245,158,11,0.18), transparent 65%),
            radial-gradient(50% 50% at 85% 78%, rgba(168,162,158,0.32), transparent 62%),
            linear-gradient(180deg, #fafaf9, #f5f5f4)`,
    },
    {
        id: 'frost', label: 'Frost', hint: 'Cool seafoam',
        bg: `
            radial-gradient(60% 50% at 18% 22%, rgba(148,163,184,0.55), transparent 62%),
            radial-gradient(55% 45% at 82% 18%, rgba(94,234,212,0.40), transparent 62%),
            radial-gradient(60% 55% at 25% 82%, rgba(20,184,166,0.18), transparent 65%),
            radial-gradient(50% 50% at 85% 78%, rgba(148,163,184,0.32), transparent 62%),
            linear-gradient(180deg, #f0fdfa, #f1f5f9)`,
    },
    {
        id: 'sage', label: 'Sage', hint: 'Muted green-gray',
        bg: `
            radial-gradient(60% 50% at 18% 22%, rgba(156,163,175,0.55), transparent 62%),
            radial-gradient(55% 45% at 82% 18%, rgba(132,169,140,0.42), transparent 62%),
            radial-gradient(60% 55% at 25% 82%, rgba(16,185,129,0.18), transparent 65%),
            radial-gradient(50% 50% at 85% 78%, rgba(156,163,175,0.32), transparent 62%),
            linear-gradient(180deg, #f7faf7, #f0f4f0)`,
    },
    {
        id: 'ash', label: 'Ash', hint: 'Darker neutral',
        bg: `
            radial-gradient(60% 50% at 18% 22%, rgba(107,114,128,0.55), transparent 62%),
            radial-gradient(55% 45% at 82% 18%, rgba(75,85,99,0.42), transparent 62%),
            radial-gradient(60% 55% at 25% 82%, rgba(100,116,139,0.18), transparent 65%),
            radial-gradient(50% 50% at 85% 78%, rgba(107,114,128,0.32), transparent 62%),
            linear-gradient(180deg, #e5e7eb, #d1d5db)`,
    },
];

export default function WallpaperPresets({ value, onChange, disabled = false }: Props) {
    return (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {PRESETS.map((p: WallpaperPreset) => {
                const active = value === p.id;
                return (
                    <button
                        key={p.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => onChange(p.id)}
                        className={cx(
                            'rounded-[var(--ui-radius-lg)] border p-2 text-left transition-colors disabled:cursor-wait disabled:opacity-60',
                            active ? 'border-[var(--ui-text)] bg-[var(--ui-bg-subtle)]' : 'border-[var(--ui-border)] bg-[var(--ui-bg-surface)] hover:border-[var(--ui-border-strong)]',
                            FOCUS_RING,
                        )}
                    >
                        {/* The preview is the preset's own gradient stack (data), whatever the current theme. */}
                        <div
                            className="h-16 overflow-hidden rounded-[var(--ui-radius-md)] border border-[var(--ui-border)]"
                            style={{
                                backgroundImage: p.bg,
                                backgroundSize: '140% 140%, 130% 130%, 150% 150%, 120% 120%, 100% 100%',
                                backgroundPosition: '0% 0%, 100% 0%, 0% 100%, 100% 100%, 0 0',
                            }}
                        />
                        <div className="mt-2 flex items-center gap-2">
                            <span className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{p.label}</span>
                            {active && <Check className="ml-auto size-4 text-[var(--ui-text)]" aria-hidden="true" />}
                        </div>
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{p.hint}</p>
                    </button>
                );
            })}
        </div>
    );
}

const WALLPAPER_PRESET_IDS = PRESETS.map((p: WallpaperPreset) => p.id);
