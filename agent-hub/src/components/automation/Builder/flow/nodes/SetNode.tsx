import { useTranslation } from '@/hooks/useTranslation';
import { Pencil } from 'lucide-react';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import StepNodeBase, { ForEachBadge } from './StepNodeBase';
import { summariseSetStep } from '../setOperations';
import type { StepNodeProps } from './nodeProps';

export default function SetNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    // One line for both modes: "3 fields: name, email, …" (single) or
    // "Each row: +2 fields · number rows · shared ID by Subject" (list).
    const summary = summariseSetStep(step, t);
    const empty = summary === t('automation_canvas.empty_set', 'No fields yet') || summary === t('automation_canvas.no_work', 'Nothing to do yet');
    return (
        <StepNodeBase
            icon={<Pencil size={14} />}
            typeLabel={nodeTypeLabel('set', t)}
            help={nodeHelp('set', t)}
            name={step.label || nodeDefaultLabel('set', t)}
            sub={empty ? { muted: summary } : summary}
            badges={<ForEachBadge step={step} />}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
