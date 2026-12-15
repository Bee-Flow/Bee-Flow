import { useTranslation } from '@/hooks/useTranslation';
import { VenetianMask } from 'lucide-react';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import StepNodeBase from './StepNodeBase';
import { humanizeExpression } from '../displayHelpers';
import type { HumanizeExpression, StepNodeProps } from './nodeProps';

/**
 * "Hide personal data" on the canvas.
 *
 * One output, unlike the guard's two: there is nothing to decide, and no
 * restore step to wire — the real values come back on their own wherever the
 * run uses them again.
 */
export default function TokenizeNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter, stepLabelById } = data;
    const source = (humanizeExpression as HumanizeExpression)(step.sourceRef || '', stepLabelById);
    const hidden = runStep?.output?.count;
    const outcome = Number.isInteger(hidden)
        ? (hidden === 0 ? t('automation_canvas.nothing_found', 'nothing found') : hidden === 1 ? t('automation_canvas.one_hidden', '1 value hidden') : t('automation_canvas.hidden', '{n} values hidden', { n: hidden }))
        : null;
    const sub = source
        ? [source, outcome].filter(Boolean).join(' · ')
        : { muted: t('automation_canvas.no_hide', 'nothing to hide yet') };

    return (
        <StepNodeBase
            icon={<VenetianMask size={14} />}
            typeLabel={nodeTypeLabel('tokenize', t)}
            help={nodeHelp('tokenize', t)}
            name={step.label || nodeDefaultLabel('tokenize', t)}
            sub={sub}
            subTitle={step.sourceRef || undefined}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
