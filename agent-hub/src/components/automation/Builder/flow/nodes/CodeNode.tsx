import { Code2, Lock } from 'lucide-react';
import { nodeHelp, nodeTypeLabel } from '../nodeDefs';
import StepNodeBase, { NodeChip, ForEachBadge } from './StepNodeBase';
import { useTranslation } from '@/hooks/useTranslation';
import type { StepNodeProps } from './nodeProps';

export default function CodeNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    const code = step.code || '';
    const lineCount = code ? code.split('\n').length : 0;
    const hashShort = (step.codeHash || '').slice(0, 8);
    const lines = lineCount === 1 ? t('automation_canvas.one_line', '1 line') : t('automation_canvas.lines', '{count} lines', { count: lineCount });
    const sub = lineCount === 0
        ? { muted: t('automation_canvas.no_code', 'no code yet') }
        : hashShort ? `${lines} · ${hashShort}` : lines;

    const badges = (
        <>
            <ForEachBadge step={step} />
            <NodeChip title={t('automations.code_node.sandboxed_isolated_vm_no_node_bindings', 'Sandboxed isolated-vm — no Node bindings, HTTPS-only fetch.')}>
                <Lock size={10} />
            </NodeChip>
        </>
    );

    return (
        <StepNodeBase
            icon={<Code2 size={14} />}
            typeLabel={nodeTypeLabel('code', t)}
            help={nodeHelp('code', t)}
            name={step.label || t('automation_canvas.code_name', 'Code step')}
            sub={sub}
            subTitle={hashShort ? `sha256:${hashShort}` : undefined}
            badges={badges}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
