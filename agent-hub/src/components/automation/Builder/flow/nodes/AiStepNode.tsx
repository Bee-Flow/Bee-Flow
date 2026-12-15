import { Sparkles, Hammer, Bot, Zap, type LucideIcon } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { TOOL_HANDLE_ID, toolStateOf, aiStepPortCounts, aiStepCardText } from '../aiToolNodes';
import { nodeHelp, nodeTypeLabel } from '../nodeDefs';
import { useNodeRuntime } from '../NodeRuntimeContext';
import AiStepPorts from './AiStepPorts';
import StepNodeBase, { NodeChip, ForEachBadge } from './StepNodeBase';
import type { TranslateParams } from '@/hooks/useTranslation';
import type { StepNodeData } from './nodeProps';

const VARIANT_ICON: Record<string, LucideIcon> = { agent: Bot, skill: Zap, instruction: Sparkles };

type Tools = ReturnType<typeof toolStateOf>;
type Translate = (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;

function toolPortLabel({ mode, tools }: Tools, variant: string, t: Translate) {
    if (tools.length) return t('automation_canvas.tool_count', 'tools · {count}', { count: tools.length });
    if (mode === 'all') return t('automation_canvas.all_tools', 'tools · all');
    return variant === 'instruction' ? t('automation_canvas.drop_tool', 'Drop an app here to give it a tool') : t('automations.card.port_tools_none', 'tools');
}

function ToolBadge({ tools, mode }: Tools) {
    const { t } = useTranslation();
    if (!tools.length && mode !== 'all') return null;
    const title = tools.length ? t('automation_canvas.tool_limit', 'Selected tools: {count}', { count: tools.length })
        : t('automation_canvas.tool_scope', 'Can use all permitted tools');
    return <NodeChip tone="warn" title={title}><Hammer size={10} />{tools.length || null}</NodeChip>;
}

/**
 * The AI step card in its three variants (handoff 5, round 3, artboard 3b):
 * a loose instruction (sparkles, the prompt as summary), an agent (bot tile,
 * "AI step · agent", "<agent> · n skills · n tools") and a skill without an
 * agent (zap tile in the skill colour, "AI step · skill"). The agent and
 * skill variants show what they bring as ports under the card.
 */
interface AiStepNodeProps {
    id: string | null;
    data: StepNodeData;
}

export default function AiStepNode({ id, data }: AiStepNodeProps) {
    const { t } = useTranslation();
    const { canAttachTools } = useNodeRuntime();
    const { step, runStep, issues, onAddAfter, toolPortActive = false, agentNameById } = data;
    const tier = step.modelTier || 'auto';
    const toolState = toolStateOf(step);
    const ports = aiStepPortCounts(step);
    const agentName = ports.agentId ? (agentNameById?.[ports.agentId] || null) : null;
    const card = aiStepCardText(step, { t, agentName, typeLabel: nodeTypeLabel('ai_step', t) });
    const variant = card.variant;
    const Icon = VARIANT_ICON[variant];

    const badges = (
        <>
            <ForEachBadge step={step} />
            <NodeChip tone="accent" title={t('automation_canvas.model_tier', 'Model tier: {tier}', { tier })}>{tier}</NodeChip>
            <ToolBadge {...toolState} />
        </>
    );

    return (
        <StepNodeBase
            icon={<Icon size={14} />}
            typeLabel={card.typeLabel}
            help={nodeHelp('ai_step', t)}
            name={step.label || nodeTypeLabel('ai_step', t)}
            sub={card.sub}
            subTitle={card.subTitle}
            badges={badges}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
            tileColor={variant === 'skill' ? 'var(--kind-skill)' : null}
            portsRow={variant === 'instruction' ? null : (
                <AiStepPorts
                    agentId={ports.agentId}
                    agentName={agentName}
                    skillIds={ports.skillIds}
                    knowledgeBaseIds={ports.knowledgeBaseIds}
                />
            )}
            // The tools port. An AI step is the one node whose capabilities are
            // configuration rather than flow, so it gets a second output that
            // says so — and accepts an app dragged straight from the ribbon.
            bottomPort={!canAttachTools && !toolState.tools.length && toolState.mode !== 'all' ? null : {
                handleId: TOOL_HANDLE_ID,
                label: toolPortLabel(toolState, variant, t),
                hint: canAttachTools ? t('automation_canvas.tool_hint', 'Drag an app from the ribbon onto this port to let the AI use it.') : null,
                active: toolPortActive,
            }}
        />
    );
}
