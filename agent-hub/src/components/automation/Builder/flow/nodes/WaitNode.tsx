import { useTranslation } from '@/hooks/useTranslation';
import { Hourglass } from 'lucide-react';
import StepNodeBase from './StepNodeBase';
import { waitSummary } from '../nodeSummaries';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import type { StepNodeProps } from './nodeProps';

export default function WaitNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    // Used to print the stored value raw — "7200s" for a Wait the user set to
    // "2 hours" in an editor that has offered hours all along. Both sides now
    // read flow/waitDuration.js, so they cannot disagree about the unit.
    return (
        <StepNodeBase
            icon={<Hourglass size={14} />}
            typeLabel={nodeTypeLabel('wait', t)}
            help={nodeHelp('wait', t)}
            name={step.label || nodeDefaultLabel('wait', t)}
            sub={waitSummary(step, { t })}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
