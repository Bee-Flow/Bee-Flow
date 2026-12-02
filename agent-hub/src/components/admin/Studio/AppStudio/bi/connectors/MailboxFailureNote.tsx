import { AlertTriangle } from 'lucide-react';
import Disclosure from '@/components/shared/Disclosure';
import useTranslation from '@/hooks/useTranslation';

/**
 * A mailbox failure: one plain sentence, and the provider's own code under "Technical details"
 * when there is one (mailboxErrors.ts). Never the provider's raw answer.
 */
export default function MailboxFailureNote({ message, technical }: { message: string; technical?: string | null }) {
    const { t } = useTranslation();
    return (
        <div
            role="alert"
            className="flex flex-col gap-1 rounded-md border px-2 py-1.5 text-xs [border-color:color-mix(in_srgb,var(--error)_40%,transparent)] [background:color-mix(in_srgb,var(--error)_10%,transparent)]"
        >
            <p className="flex items-start gap-1.5 text-[var(--error)]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{message}</span>
            </p>
            {technical ? (
                <Disclosure title={t('studio_mail_import.technical_details', 'Technical details')}>
                    <code className="text-[11px] text-[var(--text-secondary)]">{technical}</code>
                </Disclosure>
            ) : null}
        </div>
    );
}
