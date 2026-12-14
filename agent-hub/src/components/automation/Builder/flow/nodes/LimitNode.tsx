import { useTranslation } from '@/hooks/useTranslation';
import { ChevronsDown } from 'lucide-react';
import StepNodeBase from './StepNodeBase';
import { limitSummary } from '../nodeSummaries';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import type { StepNodeProps } from './nodeProps';

export default function LimitNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter, stepLabelById } = data;
    return (
        <StepNodeBase
            icon={<ChevronsDown size={14} />}
            typeLabel={nodeTypeLabel('limit', t)}
            help={nodeHelp('limit', t)}
            name={step.label || nodeDefaultLabel('limit', t)}
            sub={limitSummary(step, { stepLabelById, t })}
            subTitle={step.arrayRef}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
