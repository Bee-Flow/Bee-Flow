import { useTranslation } from '@/hooks/useTranslation';

/**
 * Whose account mail and files go out from, in one sentence. 'owner' is the
 * default; with definition.runPolicy.connections 'caller' a run someone else
 * starts uses that person's own (server: core/automationRunner/callerConnections.js).
 */
export default function ConnectionsNote({ callerMode }: { callerMode?: boolean }) {
    const { t } = useTranslation();
    return (
        <p className="text-[var(--text-secondary)] leading-4" data-testid="sharing-connections-note">
            {callerMode
                ? t('automation_agent_calls.summary_caller', 'Mail and files go out from the account of the colleague who asks.')
                : t('automation_agent_calls.summary_owner', 'Mail and files go out from the owner\'s account, whoever starts it.')}
        </p>
    );
}
