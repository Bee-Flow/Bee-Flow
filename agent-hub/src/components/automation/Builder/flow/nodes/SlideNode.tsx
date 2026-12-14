import { useTranslation } from '@/hooks/useTranslation';
import { RectangleHorizontal } from 'lucide-react';
import StepNodeBase from './StepNodeBase';
import { slideSummary } from '../nodeSummaries';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import type { StepNodeProps } from './nodeProps';

export default function SlideNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    return (
        <StepNodeBase
            icon={<RectangleHorizontal size={14} />}
            typeLabel={nodeTypeLabel('slide', t)}
            help={nodeHelp('slide', t)}
            name={step.label || nodeDefaultLabel('slide', t)}
            sub={slideSummary(step, { t })}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
