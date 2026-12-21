import { english } from '../timeSummary';
import { GitFork } from 'lucide-react';
import { hasParallelErrorPort } from '../branchEdges';
import StepNodeBase, { NodeChip } from './StepNodeBase';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import { useTranslation } from '@/hooks/useTranslation';
import type { NodeStep, StepNodeProps, SummaryText, TFn } from './nodeProps';

// A branch is an ordered list inside the group. Only the continuation and
// an optional group error handler have connections on the canvas.
// How many branch names fit on one 240px card before the line starts truncating
// mid-word. Three names plus a "+n" tail is what the summary lines on the other
// list-shaped cards (Extract data's fields) settled on.
const MAX_NAMED_BRANCHES = 3;

/** The declared branches, as an array — never null, whatever the JSON holds. */
export function parallelBranches(step: NodeStep | null | undefined): unknown[] {
    return Array.isArray(step?.branches) ? step.branches : [];
}

/**
 * How many steps this node holds in total, across every branch.
 *
 * A branch that is not an array holds nothing as far as the runner is
 * concerned (execParallel passes `branchSteps || []` into runDag), so it
 * contributes zero rather than making the count unreadable.
 */
export function parallelStepCount(step: NodeStep | null | undefined): number {
    return parallelBranches(step).reduce((n: number, branch: unknown) => n + (Array.isArray(branch) ? branch.length : 0), 0);
}

/**
 * The summary line: what the branches hold, then the fact that they run at the
 * same time. The name of the first step of each branch that actually RUNS is
 * what identifies it — a branch has no name of its own, and the step it starts
 * with is how the author thinks of it ("create the folder", "send the
 * welcome").
 *
 * Falls back to the step type's own default label (nodeDefaultLabel) rather
 * than the raw type name, so an unnamed branch head reads "Send a message"
 * instead of "integration_action" — the same jargon nodeDefs exists to keep
 * off the screen.
 */
export function parallelSummary(step: NodeStep | null | undefined, t: TFn = english): SummaryText {
    const branches = parallelBranches(step);
    if (branches.length === 0) return { muted: t('automation_canvas.branches_none', 'no branches yet — nothing runs here') };

    const names = branches.map((branch: unknown) => {
        // The head is the first step that RUNS, so a `note` is skipped rather
        // than named. A branch is one of the two places (with a loop body)
        // where edges are synthesized instead of drawn, and execFlow's
        // buildLinearEdges drops notes from that chain on purpose (BFSF-411) —
        // a canvas annotation at the top of a branch is never dispatched. A
        // card that named it would promise "this runs at the same time" about
        // the one step in the branch that never runs at all. The step COUNT
        // below stays raw: it says what the branch HOLDS, the same thing
        // LoopNode's "n steps inside" counts.
        const head = Array.isArray(branch) ? branch.find((s: NodeStep) => s && s.type !== 'note') : null;
        if (!head) return t('automation_canvas.empty', 'empty');
        const label = typeof head.label === 'string' ? head.label.trim() : '';
        return label || nodeDefaultLabel(head.type, t) || t('automation_canvas.step', 'step');
    });
    const shown = names.slice(0, MAX_NAMED_BRANCHES);
    const rest = names.length - shown.length;
    const held = [...shown, ...(rest > 0 ? [`+${rest}`] : [])].join(' · ');
    if (step?.joinMode === 'firstSuccess') return t('automation_parallel.first_summary', '{names} — first accepted response', { names: held });
    return t('automation_canvas.together', '{names} — all at the same time', { names: held });
}

function parallelPolicy(step: NodeStep, count: number, stepCount: number, t: TFn) {
    if (!count) return t('automation_parallel.no_branches', 'Add branches to start independent work at the same time.');
    if (step.joinMode === 'firstSuccess') return t('automation_parallel.early_tip', 'The first accepted response stops the other reads. If all fail, the group fails.');
    const total = stepCount === 1
        ? t('automation_parallel.one_step', '1 step')
        : t('automation_parallel.steps', '{count} steps', { count: stepCount });
    if (step.failOnAnyBranchError) return t('automation_parallel.strict_tip', 'Branches run together, holding {total}. If any branch fails, this step fails.', { total });
    return t('automation_parallel.partial_tip', 'Branches run together, holding {total}. A branch that fails does not stop the others. The run carries on.', { total });
}

export default function ParallelNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    const branches = parallelBranches(step);
    const stepCount = parallelStepCount(step);

    const ports = hasParallelErrorPort(step) ? [
        { id: 'done', label: t('automations.canvas.loop_port_done', 'Done'), tone: 'then' },
        { id: 'on_error', label: t('automations.canvas.loop_port_on_error', 'On error'), tone: 'error' },
    ] : null;
    const count = branches.length;
    const title = parallelPolicy(step, count, stepCount, t);
    const badges = (
        <NodeChip tone={ports ? 'warn' : 'neutral'} title={title}>
            ⇉ {count === 1 ? t('automation_parallel.one_branch', '1 branch') : t('automation_parallel.branch_count', '{count} branches', { count })}
        </NodeChip>
    );

    return (
        <StepNodeBase
            sourceHandles={ports}
            icon={<GitFork size={14} />}
            typeLabel={nodeTypeLabel('parallel', t)}
            help={step.joinMode === 'firstSuccess' ? title : nodeHelp('parallel', t)}
            name={step.label || nodeDefaultLabel('parallel', t)}
            sub={parallelSummary(step, t)}
            badges={badges}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
