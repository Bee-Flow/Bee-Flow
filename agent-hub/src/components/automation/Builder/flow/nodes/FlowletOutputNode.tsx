import { useTranslation } from '@/hooks/useTranslation';
import { LogOut } from 'lucide-react';
import { nodeHelp, nodeTypeLabel } from '../nodeDefs';
import StepNodeBase from './StepNodeBase';
import type { StepNodeProps } from './nodeProps';

/**
 * Terminal node inside a Flowlet declaring what the flowlet returns. Its
 * resolved `fields` become the flowlet's output (see execCallLayer/execLayerOutput).
 */
export default function FlowletOutputNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    const fields = step.fields && typeof step.fields === 'object' ? Object.keys(step.fields) : [];
    const sub = fields.length === 0
        ? { muted: t('automation_canvas.no_outputs', 'no output fields') }
        : t('automation_canvas.outputs', 'returns: {fields}', { fields: fields.slice(0, 4).join(', ') + (fields.length > 4 ? '…' : '') });
    return (
        <StepNodeBase
            icon={<LogOut size={14} />}
            typeLabel={nodeTypeLabel('layer_output', t)}
            help={nodeHelp('layer_output', t)}
            name={step.label || t('automation_canvas.output_step', 'Return')}
            sub={sub}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
