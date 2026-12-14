import { useTranslation } from '@/hooks/useTranslation';
import WebhookPanel from '../WebhookPanel';
import type { AutomationLike } from './useWebhooks';

interface Props {
    automation: AutomationLike | null | undefined;
    stepId?: string | null;
}

/** Only offer provisioning once the trigger exists on the saved draft.
 * Viewing this node, including a StrictMode mount, never creates a credential. */
export default function TriggerWebhookPanel({ automation, stepId }: Props) {
    const { t } = useTranslation();
    const def = automation?.definition;
    const trigger = [def?.trigger, ...(def?.triggers ?? [])].find(tr => tr?.id === stepId);
    if (!automation?.id || !stepId || trigger?.kind !== 'webhook') {
        return <p role="status" className="text-xs text-[var(--text-secondary)]">
            {t('automation_webhook_log.waiting', 'Save this trigger to set up its webhook.')}
        </p>;
    }
    return <WebhookPanel automation={automation} triggerStepId={stepId} />;
}
