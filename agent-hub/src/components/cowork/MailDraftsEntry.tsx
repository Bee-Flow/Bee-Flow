/**
 * "Mail drafts" on the Cowork home: what it is for, and the form that sets up one label (./MailDraftSetup.tsx). A
 * saved label is a task like any other; it opens once it is made.
 */
import { useState } from 'react';
import { ChevronRight, MailCheck } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { useCoworkMailProvidersQuery } from '@/api/queries/coworkReads';
import type { CoworkItem } from '@/api/cowork.types';
import { useCoworkCatalog } from './coworkExampleAccess';
import MailDraftSetup from './MailDraftSetup';
import { emptySetup } from './mailDraftSetupModel';
import { isMailTriggerItem } from './mailTrigger';
import { CARD, LIST_ROW, META } from './coworkUi';

/** Drafts need write access to Outlook today, including when a previous assignment still exists. */
export function useMailDraftsOffered(): boolean {
    const connected = useCoworkMailProvidersQuery();
    const { apps, readOnly } = useCoworkCatalog(true);
    return connected.isSuccess && connected.data.includes('msgraph') && readOnly === false && apps.some(a => a.id === 'outlook');
}

export default function MailDraftsEntry({ items, onOpenTask }: { items: CoworkItem[]; onOpenTask: (id: string) => void }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const labels = items.filter(i => isMailTriggerItem(i) && i.trigger?.provider === 'msgraph').length;
    if (open) {
        return (
            <div className={CARD}>
                <MailDraftSetup initial={emptySetup(t)} items={items} onCancel={() => setOpen(false)}
                    onCreated={(item) => { setOpen(false); onOpenTask(item.id); }} />
            </div>
        );
    }
    return (
        <button type="button" onClick={() => setOpen(true)} data-testid="cowork-mail-drafts" className={`${CARD} ${LIST_ROW} flex items-center gap-3`}>
            <MailCheck aria-hidden="true" size={16} className="flex-shrink-0 text-[var(--text-tertiary)]" />
            <span className="flex-1 min-w-0 flex flex-col">
                <span className="font-medium text-[var(--text-primary)]">{t('cowork.mail_drafts.entry', 'Prepare answers to customer mail')}</span>
                <span className={META}>
                    {labels > 0
                        ? t('cowork.mail_drafts.entry_some', '{count} mail assignments set up. Add one for another label.', { count: labels })
                        : t('cowork.mail_drafts.entry_none', 'Per label: a draft in Outlook for every mail you choose. You check and send it yourself.')}
                </span>
            </span>
            <ChevronRight aria-hidden="true" size={16} className="flex-shrink-0 text-[var(--text-tertiary)]" />
        </button>
    );
}
