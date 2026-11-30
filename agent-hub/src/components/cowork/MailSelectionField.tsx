/**
 * Which Outlook mails start the item: every new one, the ones a person gives a category, or the ones a person moves
 * into a folder. The last two let people choose mail by mail in Outlook itself; the server then polls for them
 * (server/automation/triggerBus/pollers/msGraphMailSelection.mts).
 */
import { useTranslation } from '@/hooks/useTranslation';
import type { MailTriggerFilter } from '@/api/cowork.types';
import { mailSelectionKind, type MailSelectionKind } from './mailTrigger';

const FIELD = 'w-full px-2.5 py-1.5 rounded-lg border bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)] [border-color:var(--border-subtle)]!';
const LABEL = 'block text-[11px] mb-1 text-[var(--text-tertiary)]';

interface Props {
    filter: MailTriggerFilter;
    disabled: boolean;
    /** Replaces the selection keys of the filter (category / folder). */
    onSelection: (next: { category?: string; folder?: string }) => void;
}

export default function MailSelectionField({ filter, disabled, onSelection }: Props) {
    const { t } = useTranslation();
    const kind = mailSelectionKind(filter);
    const options: { id: MailSelectionKind; label: string }[] = [
        { id: 'all', label: t('cowork.mail_selection.all', 'Every new mail') },
        { id: 'category', label: t('cowork.mail_selection.category', 'Mails I give a category') },
        { id: 'folder', label: t('cowork.mail_selection.folder', 'Mails I move to a folder') },
    ];
    const pick = (next: MailSelectionKind) => {
        if (next === 'all') onSelection({});
        else if (next === 'category') onSelection({ category: filter.category || 'Bee' });
        else onSelection({ folder: filter.folder || 'Bee' });
    };
    const name = kind === 'category' ? filter.category || '' : filter.folder || '';
    return (
        <div data-testid="mail-selection">
            <span className={LABEL} id="mail-selection-label">{t('cowork.mail_selection.label', 'Which mails')}</span>
            <div role="radiogroup" aria-labelledby="mail-selection-label" className="flex flex-wrap gap-1.5">
                {options.map(o => (
                    <button
                        key={o.id}
                        type="button"
                        role="radio"
                        aria-checked={kind === o.id}
                        disabled={disabled}
                        onClick={() => pick(o.id)}
                        data-testid={`mail-selection-${o.id}`}
                        className={`px-3 py-1 rounded-full border text-[12px] ${kind === o.id ? 'font-semibold bg-[var(--bg-secondary)] [border-color:var(--accent-primary)]!' : 'text-[var(--text-secondary)] [border-color:var(--border-subtle)]!'}`}
                    >
                        {o.label}
                    </button>
                ))}
            </div>
            {kind !== 'all' && (
                <div className="mt-2">
                    <label className={LABEL} htmlFor="mail-selection-name">
                        {kind === 'category'
                            ? t('cowork.mail_selection.category_name', 'Category name in Outlook')
                            : t('cowork.mail_selection.folder_name', 'Folder name in Outlook (at the top or under the Inbox)')}
                    </label>
                    <input
                        id="mail-selection-name"
                        type="text"
                        value={name}
                        disabled={disabled}
                        maxLength={255}
                        onChange={(e) => onSelection(kind === 'category' ? { category: e.target.value } : { folder: e.target.value })}
                        className={FIELD}
                    />
                    <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">
                        {kind === 'category'
                            ? t('cowork.mail_selection.category_hint', 'Give a mail this category in Outlook and the agent prepares a draft for it, once per mail. Checked every few minutes.')
                            : t('cowork.mail_selection.folder_hint', 'Move a mail into this folder in Outlook and the agent prepares a draft for it, once per mail. Checked every few minutes.')}
                    </p>
                </div>
            )}
        </div>
    );
}
