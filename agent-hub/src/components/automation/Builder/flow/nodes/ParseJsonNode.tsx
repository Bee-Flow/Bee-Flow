import { Braces, Sparkles } from 'lucide-react';
import { nodeHelp, nodeTypeLabel } from '../nodeDefs';
import StepNodeBase, { ForEachBadge, NodeChip } from './StepNodeBase';
import { useTranslation } from '@/hooks/useTranslation';
import type { StepNodeProps } from './nodeProps';

export default function ParseJsonNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    const fields = Array.isArray(step.fields) ? step.fields.filter(f => f && f.name).map(f => f.name) : [];
    const sub = fields.length === 0
        ? { muted: t('automation_canvas.no_fields', 'no fields') }
        : `${fields.length === 1 ? t('automation_canvas.fields_one', '1 field') : t('automation_canvas.fields_count', '{n} fields', { n: fields.length })}: ${fields.slice(0, 4).join(', ')}${fields.length > 4 ? '…' : ''}`;
    const badges = (
        <>
            {step.mode === 'ai' && (
                <NodeChip tone="accent" title={t('automations.parse_json_node.extracts_with_ai_on_every_run', 'Extracts with AI on every run')}>
                    <Sparkles size={10} /> {t('automations.parse_json_node.ai', 'AI')}
                </NodeChip>
            )}
            <ForEachBadge step={step} />
        </>
    );
    return (
        <StepNodeBase
            icon={<Braces size={14} />}
            typeLabel={nodeTypeLabel('parse_json', t)}
            help={nodeHelp('parse_json', t)}
            name={step.label || 'Parse JSON'}
            sub={sub}
            badges={badges}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
