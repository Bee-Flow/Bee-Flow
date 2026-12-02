// What the next message is about, shown above the composer as removable chips: a piece of a webpage
// open beside the chat (one chip with the selected text under its label), or objects selected in a
// file beside the chat ("Slide 3 · Title", one pill each). A sent message shows the same chips
// without the ×.
import { X } from 'lucide-react';

interface SelectionChip {
    id: string;
    label: string;
    /** The selected text itself, shown under the label (a webpage selection). */
    detail?: string;
    /** The ×'s name for a screen reader and its tooltip; no × without it. */
    removeLabel?: string;
}

interface SelectionChipsProps {
    chips: SelectionChip[];
    onRemove?: (id: string) => void;
    /** Over a user bubble in the history: the bubble's own colours. */
    onBubble?: boolean;
    className?: string;
}

const DETAIL_CHARS = 140;

function RemoveButton({ chip, onRemove }: { chip: SelectionChip; onRemove?: (id: string) => void }) {
    if (!onRemove || !chip.removeLabel) return null;
    return (
        <button
            type="button"
            onClick={() => onRemove(chip.id)}
            className="p-0.5 rounded hover:bg-[var(--bg-tertiary)]"
            title={chip.removeLabel}
            aria-label={chip.removeLabel}
        >
            <X className="w-3.5 h-3.5 text-[var(--text-tertiary)]" />
        </button>
    );
}

export default function SelectionChips({ chips, onRemove, onBubble = false, className = '' }: SelectionChipsProps) {
    if (chips.length === 0) return null;
    if (chips.some((c) => c.detail)) {
        return (
            <div className={`flex flex-col gap-2 ${className}`} data-testid="selection-chips">
                {chips.map((chip) => (
                    <div key={chip.id} className="px-3 py-2 rounded-lg border flex items-start gap-2 [border-color:var(--border-subtle)] [background:var(--bg-secondary)]">
                        <div className="text-[11px] mt-0.5 text-[var(--accent-primary)]">↳</div>
                        <div className="flex-1 min-w-0">
                            <div className="text-[11px] font-medium mb-0.5 text-[var(--text-secondary)]">{chip.label}</div>
                            {chip.detail && (
                                <div className="text-[12px] truncate text-[var(--text-primary)]">
                                    {chip.detail.length > DETAIL_CHARS ? `${chip.detail.slice(0, DETAIL_CHARS)}…` : chip.detail}
                                </div>
                            )}
                        </div>
                        <RemoveButton chip={chip} onRemove={onRemove} />
                    </div>
                ))}
            </div>
        );
    }
    const pill = onBubble
        ? 'bg-white/15 border-white/30'
        : 'bg-[var(--accent-subtle,var(--bg-secondary))] border-[var(--accent-primary)]/40';
    return (
        <div className={`flex flex-wrap gap-1.5 ${className}`} data-testid="selection-chips">
            {chips.map((chip) => (
                <span key={chip.id} className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${pill}`} data-selection-chip={chip.id}>
                    {chip.label}
                    <RemoveButton chip={chip} onRemove={onRemove} />
                </span>
            ))}
        </div>
    );
}
