import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING } from './cx';

const LOOK = 'min-w-0 max-w-full rounded-[var(--ui-radius-sm)] border px-1.5 font-semibold text-[var(--ui-text)] text-[length:inherit] leading-[inherit]';

/** The field while the name is edited; Enter and leaving the field save, Escape keeps the old name. */
function TitleField({ title, maxLength, onDone }: { title: string; maxLength: number; onDone: (next: string | null) => void }) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState(title);
    const ref = useRef<HTMLInputElement>(null);
    const done = useRef(false);
    useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
    const finish = (next: string | null) => {
        if (done.current) return;
        done.current = true;
        onDone(next);
    };
    return (
        <input
            ref={ref}
            value={draft}
            maxLength={maxLength}
            size={Math.min(48, Math.max(12, draft.length + 1))}
            aria-label={t('documents_editor.title.name', 'Name')}
            data-testid="editable-title-input"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => finish(draft)}
            onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') { e.preventDefault(); finish(draft); }
                else if (e.key === 'Escape') { e.preventDefault(); finish(null); }
            }}
            className={cx(LOOK, 'm-0 border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] py-0.5 outline-none focus:border-[var(--ui-accent)]')}
        />
    );
}

/** A page's name that is edited where it stands: a click opens the field in its place. */
export function EditableTitle({ title, onRename, maxLength = 200 }: { title: string; onRename: (name: string) => void; maxLength?: number }) {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    if (editing) {
        return <TitleField title={title} maxLength={maxLength} onDone={(value) => {
            setEditing(false);
            const next = (value ?? '').replace(/\s+/g, ' ').trim();
            if (next && next !== title) onRename(next);
        }} />;
    }
    return (
        <button
            type="button"
            onClick={() => setEditing(true)}
            title={t('documents_editor.title.rename', 'Click to rename')}
            data-testid="editable-title"
            className={cx(LOOK, 'block cursor-text truncate border-transparent bg-transparent py-0.5 text-left hover:border-[var(--ui-border)] hover:bg-[var(--ui-bg-subtle)]', FOCUS_RING)}
        >
            {title}
        </button>
    );
}
