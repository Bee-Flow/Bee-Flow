import { Eye } from 'lucide-react';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import StepNodeBase, { NodeChip } from './StepNodeBase';
import { humanizeExpression } from '../displayHelpers';
import { useTranslation } from '@/hooks/useTranslation';
import type { HumanizeExpression, StepNodeProps } from './nodeProps';

/**
 * "Show real values again".
 *
 * The counterpart to Hide personal data, for the values the runner does not
 * restore on its own — anything that never came back through an AI reply, a
 * tool result or an HTTP response.
 *
 * The node reports what it could NOT resolve, because that is the failure worth
 * seeing: a leftover `[person_5]` reads as ordinary text and travels onward
 * looking deliberate.
 */
export default function UntokenizeNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter, stepLabelById } = data;
    const source = (humanizeExpression as HumanizeExpression)(step.sourceRef || '', stepLabelById);
    const out = runStep?.output;
    const outcome = out
        ? (out.unresolved ? t('automation_canvas.unresolved', '{n} back · {m} unresolved', { n: out.restored || 0, m: out.unresolved }) : t('automation_canvas.restored', '{n} put back', { n: out.restored || 0 }))
        : null;
    const sub = source
        ? [source, outcome].filter(Boolean).join(' · ')
        : { muted: t('automation_canvas.no_restore', 'nothing to restore yet') };

    const badges = out?.unresolved ? (
        <NodeChip tone="warn" title={`${out.unresolved} placeholder${out.unresolved === 1 ? '' : 's'} this run cannot account for${out.unresolvedTokens?.length ? `: ${out.unresolvedTokens.slice(0, 3).join(', ')}` : ''}`}>
            {out.unresolved} {t('automations.untokenize_node.unresolved', 'unresolved')}
        </NodeChip>
    ) : null;

    return (
        <StepNodeBase
            icon={<Eye size={14} />}
            typeLabel={nodeTypeLabel('untokenize', t)}
            help={nodeHelp('untokenize', t)}
            name={step.label || nodeDefaultLabel('untokenize', t)}
            sub={sub}
            subTitle={step.sourceRef || undefined}
            badges={badges}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
