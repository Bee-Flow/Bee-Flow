import { useTranslation } from '@/hooks/useTranslation';
import { ShieldAlert } from 'lucide-react';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import StepNodeBase from './StepNodeBase';
import { humanizeExpression } from '../displayHelpers';
import type { HumanizeExpression, StepNodeProps } from './nodeProps';

/**
 * The guard step on the canvas — "does this contain personal data?".
 *
 * Two output ports, the same then/else the runtime routes on, but named for
 * what this step actually decided. A guard whose ports read "match" /
 * "otherwise" tells a reader nothing about which line carries the alert.
 */
export default function GuardNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter, stepLabelById } = data;
    const source = (humanizeExpression as HumanizeExpression)(step.sourceRef || '', stepLabelById);
    const onFound = step.onFound || {};
    const consequences = [onFound.stop ? t('automation_canvas.stops', 'stops the run') : null, onFound.mask ? t('automation_canvas.masks', 'masks a copy') : null].filter(Boolean);
    const sub = source
        ? [source, ...consequences].join(' · ')
        : { muted: t('automation_canvas.no_scan', 'nothing to scan yet') };

    const sourceHandles = [
        { id: 'then', label: t('automation_canvas.personal_data', 'personal data'), tone: 'else' },
        { id: 'else', label: t('automation_canvas.clean', 'clean'), tone: 'then' },
    ];

    return (
        <StepNodeBase
            icon={<ShieldAlert size={14} />}
            typeLabel={nodeTypeLabel('guard', t)}
            help={nodeHelp('guard', t)}
            name={step.label || nodeDefaultLabel('guard', t)}
            sub={sub}
            subTitle={step.sourceRef || undefined}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
            sourceHandles={sourceHandles}
        />
    );
}
