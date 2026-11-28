import { useRef, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING } from '@/ui/cx';

interface TagRowProps {
    tags?: string[];
    canEdit?: boolean;
    onAddTag?: (tag: string) => void;
    onRemoveTag?: (tag: string) => void;
    busy?: boolean;
    /** How many tags show before "+N" (a click shows them all). */
    maxVisible?: number;
}

/**
 * The note's tag chips with add/remove (Meeting Notes artboard 1a, line 52:
 * `dataweging · spelersmonitor · … · + tag`). Lived inside MeetingHeader
 * until the header became the shared 48px StudioSectionHeader, which has no
 * second row; the artboard draws the tags at the top of the content column.
 */
export default function TagRow({ tags = [], canEdit = false, onAddTag, onRemoveTag, busy = false, maxVisible = 3 }: TagRowProps) {
    const { t } = useTranslation();
    const [showAll, setShowAll] = useState<boolean>(false);
    const hidden = Math.max(0, tags.length - maxVisible);
    const visible = showAll ? tags : tags.slice(0, maxVisible);
    const [draft, setDraft] = useState<string>('');
    const [showInput, setShowInput] = useState<boolean>(false);
    // Set once Enter, Escape or a blur has dealt with this draft. Closing the
    // field can fire a blur of its own, which still sees the old draft in its
    // closure: without this, Escape would save after all and Enter twice.
    const settled = useRef(false);

    const open = () => { settled.current = false; setShowInput(true); };
    const close = () => { settled.current = true; setDraft(''); setShowInput(false); };
    const commit = () => {
        if (settled.current) return;
        const next = draft.trim();
        if (next && !tags.includes(next)) onAddTag?.(next);
        close();
    };

    return (
        <div className="flex flex-wrap items-center gap-1.5 text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)]" data-testid="meeting-tags">
            {visible.map((tag: string) => (
                <span
                    key={tag}
                    className="group inline-flex h-6 items-center gap-1 px-2 rounded-full border bg-[var(--ui-bg-surface)] border-[var(--ui-border)] text-[var(--ui-text-muted)]"
                >
                    {tag}
                    {canEdit && (
                        <button
                            type="button"
                            onClick={() => onRemoveTag?.(tag)}
                            aria-label={t('meetings.remove_tag', 'Remove tag {tag}', { tag })}
                            // Quiet until the tag is hovered or focused (a touch screen has no hover: it stays faintly visible).
                            className={cx('rounded-full opacity-0 pointer-coarse:opacity-60 group-hover:opacity-100 group-focus-within:opacity-100', FOCUS_RING)}
                        >
                            <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                    )}
                </span>
            ))}
            {hidden > 0 && (
                <button
                    type="button"
                    onClick={() => setShowAll((v) => !v)}
                    aria-expanded={showAll}
                    aria-label={showAll
                        ? t('meetings_v2.tags_show_fewer', 'Show fewer tags')
                        : t('meetings_v2.tags_show_all', 'Show all {count} tags', { count: tags.length })}
                    className={cx('h-6 rounded-full px-2 text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]', FOCUS_RING)}
                >
                    {showAll ? '−' : `+${hidden}`}
                </button>
            )}
            {showInput ? (
                <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    // Clicking or tapping away keeps what was typed, like the
                    // action items' inline editor; only Escape cancels.
                    onBlur={commit}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); commit(); }
                        if (e.key === 'Escape') { e.preventDefault(); close(); }
                    }}
                    autoFocus
                    placeholder={t('meetings.add_tag_placeholder', 'Add tag…')}
                    aria-label={t('meetings.add_tag', 'Add tag')}
                    className="h-6 px-2 rounded-full border outline-none bg-[var(--ui-bg-surface)] border-[var(--ui-border-strong)] text-[var(--ui-text)]"
                />
            ) : (
                canEdit && (
                    <IconButton icon={Plus} size="sm" label={t('meetings.add_tag', 'Add tag')} onClick={open} />
                )
            )}
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin ml-1 text-[var(--ui-text-subtle)]" aria-hidden="true" />}
        </div>
    );
}
