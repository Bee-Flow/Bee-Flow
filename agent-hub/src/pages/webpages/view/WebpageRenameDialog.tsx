import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';

/** Rename a webpage: one field, Enter or "Rename" saves, an empty name is no name. */
export default function WebpageRenameDialog({ name, onClose, onRename }: {
    name: string;
    onClose: () => void;
    onRename: (next: string) => void;
}) {
    const { t } = useTranslation();
    const [value, setValue] = useState(name);
    const inputRef = useRef<HTMLInputElement | null>(null);
    // The field is the only thing in the dialog: put the caret in it, with the old name selected.
    useEffect(() => { inputRef.current?.select(); }, []);
    const next = value.trim();
    const save = () => {
        if (next && next !== name) onRename(next);
        onClose();
    };
    return (
        <Dialog
            open
            onClose={onClose}
            title={t('toolbox.webpages.rename.title', 'Rename this page')}
            primary={{ label: t('toolbox.webpages.rename.save', 'Rename'), onClick: save, disabled: !next }}
        >
            <form onSubmit={(e) => { e.preventDefault(); if (next) save(); }}>
                <input
                    ref={inputRef}
                    value={value}
                    maxLength={200}
                    onChange={(e) => setValue(e.target.value)}
                    aria-label={t('toolbox.webpages.rename.label', 'Name')}
                    className={cx('h-[var(--ui-height-control)] w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]', TEXT_MD, FOCUS_RING)}
                />
            </form>
        </Dialog>
    );
}
