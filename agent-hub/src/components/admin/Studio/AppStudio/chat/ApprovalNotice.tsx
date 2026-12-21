import { CircleAlert } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

/** Never invite approval of a proposal whose consequences the pane cannot display. */
export default function ApprovalNotice({ discuss, disabled }: { discuss: () => void; disabled: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="space-y-2 text-[13px] leading-5 text-[var(--text-primary)]">
            <p role="alert" className="flex items-start gap-2">
                <CircleAlert aria-hidden size={15} className="mt-0.5 shrink-0 text-[var(--ui-warning)]" />
                {t('studio_conversation.rephrase', 'I couldn’t show every part of this proposal clearly. Ask for a version in plain language before approving it.')}
            </p>
            <button type="button" disabled={disabled} onClick={discuss}
                className="min-h-8 rounded-md border border-[var(--border-default)] px-2 font-medium hover:bg-[var(--bg-tertiary)] disabled:opacity-50">
                {t('studio_conversation.discuss', 'Discuss the proposal')}
            </button>
        </div>
    );
}
