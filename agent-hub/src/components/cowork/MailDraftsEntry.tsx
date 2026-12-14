/**
 * The Outlook template and its form. If access changes while the owner is typing,
 * leave their text in place and let the form explain which access is missing.
 */
import { useState } from 'react';
import { ChevronRight, MailCheck } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { CoworkItem } from '@/api/cowork.types';
import MailDraftSetup from './MailDraftSetup';
import { emptySetup } from './mailDraftSetupModel';
import { isMailTriggerItem } from './mailTrigger';
import { useDraftMailbox } from './useDraftMailbox';
import { PanelSection } from './panels/panelParts';
import { CARD, LIST_ROW, META } from './coworkUi';

interface Props {
    items: CoworkItem[];
    onOpenTask: (id: string) => void;
}

export default function MailDraftsEntry({ items, onOpenTask }: Props) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const mailbox = useDraftMailbox();
    if (!open && !mailbox.providers.length) return null;
    return (
        <PanelSection section="mail-drafts" title={t('cowork.mail_drafts.heading', 'Mail drafts')}>
            {open ? (
                <div className={`${CARD} min-w-0 p-4`}>
                    <MailDraftSetup initial={emptySetup(t)} items={items} onCancel={() => setOpen(false)}
                        onCreated={(item) => { setOpen(false); onOpenTask(item.id); }} />
                </div>
            ) : <DraftButton items={items} onOpen={() => setOpen(true)} />}
        </PanelSection>
    );
}

function DraftButton({ items, onOpen }: { items: CoworkItem[]; onOpen: () => void }) {
    const { t } = useTranslation();
    const labels = items.filter(i => isMailTriggerItem(i) && i.trigger?.provider === 'msgraph').length;
    return (
        <button type="button" onClick={onOpen} data-testid="cowork-mail-drafts" className={`${CARD} ${LIST_ROW} flex items-center gap-3`}>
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
