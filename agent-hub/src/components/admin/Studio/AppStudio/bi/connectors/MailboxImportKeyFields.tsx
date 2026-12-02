import useTranslation from '@/hooks/useTranslation';
import type { ModelTable } from '../../tables/tablesManagerModel';
import { LABEL } from './connectorModel';
import { importableFields } from './mailboxFileImport';
import type { FileImportSetting } from './mailboxFileImport';

type Update = (key: keyof FileImportSetting, value: unknown) => void;

/**
 * "Rows are matched on" and "The file is the whole list": how a file that comes again (a weekly
 * price list) lands on the rows an earlier one brought. Without a match every row is added.
 */
export default function MailboxImportKeyFields({ setting, table, update, disabled }: { setting: FileImportSetting; table: ModelTable | null; update: Update; disabled?: boolean }) {
    const { t } = useTranslation();
    if (!table) return null;
    const keys = setting.matchOn || [];
    const toggle = (field: string) => update('matchOn', keys.includes(field) ? keys.filter((k) => k !== field) : [...keys, field]);
    return (
        <div className="flex flex-col gap-1.5">
            <fieldset className="flex flex-col gap-1">
                <legend className={LABEL}>{t('studio_mail_import.match_on', 'Rows are matched on')}</legend>
                <div className="flex flex-wrap gap-3">
                    {importableFields(table).map((f) => (
                        <label key={f.key} className="inline-flex items-center gap-1 text-sm text-[var(--text-primary)]">
                            <input type="checkbox" checked={keys.includes(f.key as string)} onChange={() => toggle(f.key as string)} disabled={disabled} />
                            {f.name || f.key}
                        </label>
                    ))}
                </div>
                <span className="text-xs text-[var(--text-tertiary)]">
                    {t('studio_mail_import.match_on_hint', 'Leave all unticked to add every row of every file. Tick the field (or fields) that identify a row, such as an article number: a row whose value is already in the table is then updated, a new value is added, and nothing is added twice. Values are compared exactly as written: “00000010” is not “10”, and capitals count.')}
                </span>
            </fieldset>
            <label className="inline-flex items-center gap-2 text-sm text-[var(--text-primary)]">
                <input type="checkbox" checked={!!setting.removeMissing} onChange={(e) => update('removeMissing', e.target.checked ? true : undefined)} disabled={disabled} />
                {t('studio_mail_import.remove_missing', 'The file is the whole list: remove rows that are no longer in it')}
            </label>
            <span className="text-xs text-[var(--text-tertiary)]">
                {t('studio_mail_import.remove_missing_hint', 'Only rows an earlier file of this import added are removed, never rows people added themselves, and only when the new file was read completely.')}
            </span>
        </div>
    );
}
