import { Webhook } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import StepNodeBase from './StepNodeBase';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import type { StepNodeProps } from './nodeProps';

export default function WebhookResponseNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    const status = Number(step.replyStatus) || 200;
    const summary = status === 204 ? '204' : [status, step.replyCode].filter(Boolean).join(' · ');
    return <StepNodeBase
        icon={<Webhook size={14} />}
        typeLabel={nodeTypeLabel('webhook_response', t)}
        help={nodeHelp('webhook_response', t)}
        name={step.label || nodeDefaultLabel('webhook_response', t)}
        sub={summary}
        runStep={runStep}
        issues={issues}
        nodeId={id}
        onAddAfter={onAddAfter}
    />;
}
