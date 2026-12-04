import { useState } from 'react';
import type { CatalogEntry } from './useLanguages';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';
import { SearchField, TextField } from '@/ui/fields';

interface AddLanguageModalProps {
    available: CatalogEntry[];
    onAdd: (code: string, name: string) => void;
    onClose: () => void;
}

/**
 * Pick a catalogue language (a press on a row adds it) or add a custom one
 * (the dialog's Add). Through the kit Dialog: Escape and Cancel close it, Tab
 * stays inside. The search field is the first control, so the initial focus
 * lands where autoFocus put it.
 */
export default function AddLanguageModal({ available, onAdd, onClose }: AddLanguageModalProps) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const [customCode, setCustomCode] = useState('');
    const [customName, setCustomName] = useState('');

    const filtered = available.filter(l =>
        l.name.toLowerCase().includes(search.toLowerCase()) ||
        l.code.toLowerCase().includes(search.toLowerCase())
    );
    const addCustom = () => { if (customCode && customName) onAdd(customCode, customName); };

    return (
        <Dialog
            open
            onClose={onClose}
            title={t('admin_languages.add_language', 'Add Language')}
            cancelLabel={t('admin_languages.cancel', 'Cancel')}
            primary={{ label: t('admin_languages.add', 'Add'), onClick: addCustom, disabled: !customCode || !customName }}
        >
            <div className="flex flex-col gap-3">
                <SearchField value={search} onChange={setSearch} label={t('admin_languages.search_languages', 'Search languages...')} autoFocus />

                <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto [scrollbar-width:thin]">
                    {filtered.map(l => (
                        <button
                            type="button"
                            key={l.code}
                            onClick={() => onAdd(l.code, l.name)}
                            className={cx('flex h-[34px] w-full shrink-0 items-center justify-between rounded-[var(--ui-radius-md)] px-3 text-left text-[var(--ui-text)] transition-colors hover:bg-[var(--ui-bg-hover)]', TEXT_MD, FOCUS_RING)}
                        >
                            <span>{l.name}</span>
                            <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>{l.code}</span>
                        </button>
                    ))}
                    {filtered.length === 0 && (
                        <p className={cx('m-0 py-4 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_languages.no_match_languages', 'No matching languages. Use custom below.')}</p>
                    )}
                </div>

                <div className="flex flex-col gap-2 border-t border-[var(--ui-border)] pt-3">
                    <p className={cx('m-0 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_languages.or_custom', 'Or add custom:')}</p>
                    <div className="flex gap-2">
                        <TextField value={customCode} onChange={e => setCustomCode(e.target.value.toLowerCase())} placeholder={t('admin_languages.code_placeholder', 'Code (e.g. pt-br)')} aria-label={t('admin_languages.code_placeholder', 'Code (e.g. pt-br)')} className="w-32" />
                        <TextField value={customName} onChange={e => setCustomName(e.target.value)} placeholder={t('admin_languages.name_placeholder', 'Language name')} aria-label={t('admin_languages.name_placeholder', 'Language name')} className="flex-1" />
                    </div>
                </div>
            </div>
        </Dialog>
    );
}
