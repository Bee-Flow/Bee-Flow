import { useTranslation } from '@/hooks/useTranslation';
import { Presentation } from 'lucide-react';
import StepNodeBase from './StepNodeBase';
import { presentationSummary } from '../nodeSummaries';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import type { StepNodeProps } from './nodeProps';

export default function PresentationNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    return (
        <StepNodeBase
            icon={<Presentation size={14} />}
            typeLabel={nodeTypeLabel('presentation', t)}
            help={nodeHelp('presentation', t)}
            name={step.label || nodeDefaultLabel('presentation', t)}
            sub={presentationSummary(step, { t })}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
