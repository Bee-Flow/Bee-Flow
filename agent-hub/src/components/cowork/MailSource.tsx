import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type { CoworkTriggerPayload, MailProvider } from '@/api/cowork.types';
import type { ConfirmRowProps } from './CoworkConfirmRows';
import { mailProviderLabel } from './mailTrigger';
import { FIELD, META } from './coworkUi';

/** A new mail may start any assignment. A reply is only one possible outcome. */
export function mailOutcome(payload: CoworkTriggerPayload, t: TranslateFn) {
    return payload.agentId
        ? t('cowork_guide.mail_agent', 'The selected agent handles each new message using its own tools.')
        : t('cowork_guide.mail_steps', 'Check the steps and any recipients after the test. Bee follows the steps you approve for each new message.');
}

/** Surface the source even with just one connected inbox. With two, wait for an explicit choice. */
export function MailSource({ view, onChoose }: Pick<ConfirmRowProps, 'view' | 'onChoose'>) {
    const { t } = useTranslation();
    const mail = view.mail;
    if (!mail) return null;
    if (mail.providers.length === 1) return <span className="block font-medium">{mailProviderLabel(mail.providers[0], t)}</span>;
    return <MailboxChoice providers={mail.providers} selected={mail.selected} onSelect={mailProvider => onChoose({ mailProvider })} />;
}

export function MailboxChoice({ providers, selected, onSelect, disabled }: {
    providers: readonly MailProvider[]; selected?: MailProvider | null; onSelect: (provider: MailProvider) => void; disabled?: boolean;
}) {
    const { t } = useTranslation();
    return <label className="mt-1 flex flex-wrap items-center gap-2">
        <span className={META}>{t('cowork_guide.mailbox', 'Mailbox')}</span>
        <select className={FIELD} value={selected ?? ''} disabled={disabled} required onChange={event => {
            const provider = providers.find(p => p === event.target.value);
            if (provider) onSelect(provider);
        }}>
            <option value="" disabled>{t('cowork_guide.choose_mailbox', 'Choose a mailbox')}</option>
            {providers.map(p => <option key={p} value={p}>{mailProviderLabel(p, t)}</option>)}
        </select>
    </label>;
}
