import { useTranslation } from '@/hooks/useTranslation';
import { Copy } from 'lucide-react';
import StepNodeBase from './StepNodeBase';
import { dedupeSummary } from '../nodeSummaries';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import type { StepNodeProps } from './nodeProps';

export default function DedupeNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter, stepLabelById } = data;
    return (
        <StepNodeBase
            icon={<Copy size={14} />}
            typeLabel={nodeTypeLabel('dedupe', t)}
            help={nodeHelp('dedupe', t)}
            name={step.label || nodeDefaultLabel('dedupe', t)}
            sub={dedupeSummary(step, { stepLabelById, t })}
            subTitle={step.arrayRef}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
