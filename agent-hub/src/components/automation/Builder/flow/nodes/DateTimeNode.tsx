import { useTranslation } from '@/hooks/useTranslation';
import { Clock } from 'lucide-react';
import StepNodeBase from './StepNodeBase';
import { dateTimeSummary } from '../nodeSummaries';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import type { StepNodeProps } from './nodeProps';

export default function DateTimeNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    // Used to print the raw op key in monospace — `addDays`, `diff`, `extract`.
    // The editor never shows those words, so the card named the operation in a
    // vocabulary the user had no way to have learned.
    return (
        <StepNodeBase
            icon={<Clock size={14} />}
            typeLabel={nodeTypeLabel('datetime', t)}
            help={nodeHelp('datetime', t)}
            name={step.label || nodeDefaultLabel('datetime', t)}
            sub={dateTimeSummary(step, { t })}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
