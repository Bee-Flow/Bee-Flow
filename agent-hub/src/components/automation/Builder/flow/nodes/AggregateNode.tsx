import { useTranslation } from '@/hooks/useTranslation';
import { Layers } from 'lucide-react';
import StepNodeBase from './StepNodeBase';
import { aggregateSummary } from '../nodeSummaries';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import type { StepNodeProps } from './nodeProps';

export default function AggregateNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter, stepLabelById } = data;
    return (
        <StepNodeBase
            icon={<Layers size={14} />}
            typeLabel={nodeTypeLabel('aggregate', t)}
            help={nodeHelp('aggregate', t)}
            name={step.label || nodeDefaultLabel('aggregate', t)}
            sub={aggregateSummary(step, { stepLabelById, t })}
            subTitle={step.arrayRef}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
