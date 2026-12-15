import { useTranslation } from '@/hooks/useTranslation';
import { Sigma } from 'lucide-react';
import StepNodeBase from './StepNodeBase';
import { summarizeSummary } from '../nodeSummaries';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import type { StepNodeProps } from './nodeProps';

export default function SummarizeNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter, stepLabelById } = data;
    return (
        <StepNodeBase
            icon={<Sigma size={14} />}
            typeLabel={nodeTypeLabel('summarize', t)}
            help={nodeHelp('summarize', t)}
            name={step.label || nodeDefaultLabel('summarize', t)}
            sub={summarizeSummary(step, { stepLabelById, t })}
            subTitle={step.arrayRef}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
