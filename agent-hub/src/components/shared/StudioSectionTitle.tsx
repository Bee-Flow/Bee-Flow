import { useEffect, useRef, useState } from 'react';
import type { TitleProps } from './StudioSectionHeader.types';

export default function StudioSectionTitle({ title, onRename, renameRequest = 0, as: Heading = 'h1', t }: TitleProps) {
    const display = (title || '').trim();
    const shown = display || t('studio.header.untitled', 'Untitled');
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(display);
    const inputRef = useRef<HTMLInputElement>(null);

    // A caller's "Rename…" menu item opens the SAME inline edit rather than
    // growing a second rename UI: it bumps `renameRequest`, and the title
    // enters editing on the change (never on mount).
    const lastRequest = useRef(renameRequest);
    useEffect(() => {
        if (renameRequest !== lastRequest.current) {
            lastRequest.current = renameRequest;
            // eslint-disable-next-line react-hooks/set-state-in-effect
            if (onRename) setEditing(true);
        }
    }, [renameRequest, onRename]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (!editing) setDraft(display);
    }, [display, editing]);

    useEffect(() => {
        if (editing) { inputRef.current?.focus(); inputRef.current?.select(); }
    }, [editing]);

    const commit = () => {
        const next = (draft || '').trim();
        setEditing(false);
        if (!next || next === display) { setDraft(display); return; }
        onRename?.(next);
    };
    const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        else if (e.key === 'Escape') { e.preventDefault(); setDraft(display); setEditing(false); }
    };

    const textClass = 'text-[14px] font-semibold text-[var(--text-primary)] truncate';

    if (!onRename) {
        return <Heading className={`${textClass} m-0`} data-testid="studio-section-title">{shown}</Heading>;
    }
    if (editing) {
        return (
            <>
                <Heading className="sr-only">{shown}</Heading>
                <input
                    ref={inputRef}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={commit}
                    onKeyDown={onKey}
                    aria-label={t('studio.header.rename', 'Rename')}
                    data-testid="studio-section-title-input"
                    className="flex-1 min-w-0 text-[14px] font-semibold bg-transparent border-b border-[var(--accent-primary)] outline-none text-[var(--text-primary)]"
                />
            </>
        );
    }
    return (
        <Heading className="m-0 flex min-w-0">
            <button
                type="button"
                onClick={() => setEditing(true)}
                title={t('studio.header.rename_hint', 'Click to rename')}
                data-testid="studio-section-title"
                className={`${textClass} hover:bg-[var(--bg-tertiary)] rounded px-1 -mx-1 transition text-left`}
            >
                {shown}
            </button>
        </Heading>
    );
}
