import { useId, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { ModelTable } from '../../tables/tablesManagerModel';
import { LABEL } from './connectorModel';
import { REPEAT_MODES, importableFields, repeatModeOf, withImportKey, withRepeatMode } from './mailboxFileImport';
import type { FileImportSetting, RepeatMode } from './mailboxFileImport';

type Translate = ReturnType<typeof useTranslation>['t'];

/** What each choice is called, and what it does in one sentence. */
function modeTexts(t: Translate): Record<RepeatMode, { label: string; hint: string }> {
    return {
        add: {
            label: t('studio_mail_import.repeat_add', 'Add every row'),
            hint: t('studio_mail_import.repeat_add_hint', 'Each file adds all of its rows. A file that comes twice is in the table twice.'),
        },
        update: {
            label: t('studio_mail_import.repeat_update', 'Update the rows that are already there'),
            hint: t('studio_mail_import.repeat_update_hint', 'A row that is already in the table gets the new values, a new row is added, and nothing is added twice.'),
        },
        replace: {
            label: t('studio_mail_import.repeat_replace', 'The file is the whole list'),
            hint: t('studio_mail_import.repeat_replace_hint', 'Like updating, and rows an earlier file brought that are no longer in the file are removed. Rows people added themselves always stay.'),
        },
    };
}

/** What to say under the fields to match on: what is missing, or how values are compared. */
function matchNote(mode: RepeatMode, hasKey: boolean, t: Translate): { text: string; warn: boolean } {
    if (hasKey) return { text: t('studio_mail_import.match_exact', 'Values are compared exactly as written: “00000010” is not “10”, and capitals count.'), warn: false };
    if (mode === 'replace') return { text: t('studio_mail_import.match_none_replace', 'No field ticked: each file replaces the rows of the file before it.'), warn: false };
    return { text: t('studio_mail_import.match_none_update', 'Tick the field that identifies a row, such as an article number. Until one is ticked, every row is added.'), warn: true };
}

interface MatchFieldsProps {
    table: ModelTable;
    keys: string[];
    mode: RepeatMode;
    onToggle: (field: string) => void;
    disabled?: boolean;
}

/** The fields whose values identify a row. */
function MatchFields({ table, keys, mode, onToggle, disabled }: MatchFieldsProps) {
    const { t } = useTranslation();
    const note = matchNote(mode, keys.length > 0, t);
    return (
        <fieldset className="ml-6 flex flex-col gap-1">
            <legend className={LABEL}>{t('studio_mail_import.match_on', 'Rows are matched on')}</legend>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
                {importableFields(table).map((f) => (
                    <label key={f.key} className="inline-flex items-center gap-1 text-sm text-[var(--text-primary)]">
                        <input type="checkbox" checked={keys.includes(f.key as string)} onChange={() => onToggle(f.key as string)} disabled={disabled} />
                        {f.name || f.key}
                    </label>
                ))}
            </div>
            <span className={`text-xs ${note.warn ? 'text-[var(--warning)]' : 'text-[var(--text-tertiary)]'}`}>{note.text}</span>
        </fieldset>
    );
}

interface MailboxImportKeyFieldsProps {
    setting: FileImportSetting;
    table: ModelTable | null;
    /** Writes the whole setting: a choice here may change two of its keys at once. */
    onSetting: (next: FileImportSetting) => void;
    disabled?: boolean;
}

/**
 * "When a file comes again": how a file that arrives more than once (a weekly price list) lands
 * on the rows an earlier one brought. One of three choices; the two that compare rows also ask
 * which field identifies a row.
 */
export default function MailboxImportKeyFields({ setting, table, onSetting, disabled }: MailboxImportKeyFieldsProps) {
    const { t } = useTranslation();
    const group = useId();
    // "Update" before a field is ticked: the setting cannot say it yet, so the choice is remembered here.
    const [picked, setPicked] = useState<RepeatMode | null>(null);
    if (!table) return null;
    const keys = setting.matchOn || [];
    const mode = repeatModeOf(setting, picked);
    const texts = modeTexts(t);
    const choose = (next: RepeatMode) => { setPicked(next); onSetting(withRepeatMode(setting, next)); };
    const toggle = (field: string) => onSetting(withImportKey(setting, 'matchOn', keys.includes(field) ? keys.filter((k) => k !== field) : [...keys, field]));
    return (
        <div className="flex flex-col gap-2">
            <div role="radiogroup" aria-label={t('studio_mail_import.repeat_title', 'When a file comes again')} className="flex flex-col gap-1.5">
                {REPEAT_MODES.map((m) => (
                    <label key={m} className="flex items-start gap-2">
                        <input type="radio" name={group} className="mt-1" checked={mode === m} onChange={() => choose(m)} disabled={disabled} aria-label={texts[m].label} />
                        <span className="flex flex-col">
                            <span className="text-sm text-[var(--text-primary)]">{texts[m].label}</span>
                            <span className="text-xs text-[var(--text-tertiary)]">{texts[m].hint}</span>
                        </span>
                    </label>
                ))}
            </div>
            {mode === 'add' ? null : <MatchFields table={table} keys={keys} mode={mode} onToggle={toggle} disabled={disabled} />}
        </div>
    );
}
