import useTranslation from '@/hooks/useTranslation';
import { Pencil } from 'lucide-react';
import { formatSpeakerLabel } from '../lib/format';
import { speakerColor } from '../lib/playerData';

interface LegendSpeaker {
    id: string;
    speakingTime?: string;
}

interface SpeakerLegendProps {
    speakers?: LegendSpeaker[];
    colorMap?: Record<string, string>;
    activeId?: string | null;
    onSelect?: (id: string | null) => void;
    onEdit?: () => void;
}

export default function SpeakerLegend({ speakers = [], colorMap = {}, activeId, onSelect, onEdit }: SpeakerLegendProps) {
    const { t } = useTranslation();
    if (!speakers.length) return null;
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            {speakers.map((s: LegendSpeaker) => {
                const color = speakerColor(colorMap, s.id);
                const active = activeId === s.id;
                return (
                    <button
                        key={s.id}
                        type="button"
                        onClick={() => onSelect?.(active ? null : s.id)}
                        aria-pressed={active}
                        className="inline-flex h-7 items-center gap-1.5 px-2.5 rounded-full text-[length:var(--ui-text-sm)] font-medium border transition-colors hover:bg-[var(--ui-bg-subtle)]"
                        style={{
                            background: active ? `color-mix(in srgb, ${color} 18%, transparent)` : 'transparent',
                            borderColor: active ? color : 'var(--ui-border)',
                            color: 'var(--ui-text)',
                        }}
                    >
                        <span className="w-2 h-2 rounded-full" style={{ background: color }} />
                        {formatSpeakerLabel(s.id, t)}
                        {s.speakingTime && (
                            <span className="opacity-60">· {s.speakingTime}</span>
                        )}
                    </button>
                );
            })}
            {/* Diarization guesses who is who and gets it wrong often enough that
                correcting it has to be one click from the names themselves. The
                rename/merge editor already existed, buried in an overflow menu —
                nobody found it. */}
            {onEdit && (
                <button
                    type="button"
                    onClick={() => onEdit()}
                    title={t('meeting_notes.legend_fix_title', 'Rename or merge speakers')}
                    className="inline-flex h-7 items-center gap-1 px-2.5 rounded-full text-[length:var(--ui-text-sm)] font-medium border border-dashed transition-colors border-[var(--ui-border-strong)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]"
                >
                    <Pencil className="w-3 h-3" />
                    {t('meeting_notes.legend_fix', 'Fix names')}
                </button>
            )}
        </div>
    );
}
