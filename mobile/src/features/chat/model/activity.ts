/**
 * A message's tool calls as the steps the activity rules weigh (the web's activitySteps.settledActivity): each call's
 * row, the facts of the call, and each failure weighed by what it means for the answer. One reading for the activity
 * card above the answer and for the actions inside "How I got this answer" under it.
 */

import type { TranslateFn } from '@/core/i18n';
import { problemsOf, settleSteps, stepKindOf, type ActivityStep, type Problems, type StepStatus } from '@/features/chat/mirror/activityModel';
import { appOfTool } from '@/features/chat/mirror/integrationSteps';
import { isPlainObject, str } from '@/features/chat/mirror/stepText';

import { describeTool, visibleTools, type ToolRow } from './toolDisplay';
import type { ChatMessage, ToolActivity } from './types';

export interface Activity {
    tools: ToolActivity[];
    rows: ToolRow[];
    steps: ActivityStep[];
    statuses: StepStatus[];
    problems: Problems;
    streaming: boolean;
}

/** The file a step read, changed or made, as the person wrote its name (the web's stepFileName). */
function fileOf(tool: ToolActivity, row: ToolRow): string | null {
    const a = isPlainObject(tool.args) ? tool.args : {};
    const named = isPlainObject(a.file) ? str(a.file.name) : str(a.file);
    const answered = isPlainObject(tool.result) && isPlainObject(tool.result.file) ? str(tool.result.file.name) : null;
    const file = named || str(a.name) || str(a.saveAs) || str(tool.filename) || answered;
    if (file) return file;
    if (stepKindOf({ name: tool.name, app: null, effect: null }) !== 'make-file') return null;
    return (isPlainObject(tool.result) ? str(tool.result.filename) : null) || row.detail || null;
}

/** A failure weighed by what it means for the answer: made good later, still worked around, a detour. */
function settledRows(described: ToolRow[], statuses: readonly string[], recovered: Set<number>, t: TranslateFn): ToolRow[] {
    return described.map((row, i) => {
        const status = statuses[i] as ToolRow['status'];
        if (recovered.has(i)) return { ...row, status: 'done', error: null, outcome: t('chat_file_steps.after_retry', 'after a second try') };
        if (status === 'retrying') return { ...row, status, error: null, outcome: t('chat_steps.retrying', 'trying another way') };
        if (status === 'detour') return { ...row, status, error: null, outcome: t('chat_steps.detour', 'Tried another way') };
        return row;
    });
}

function stepsOf(tools: ToolActivity[], described: ToolRow[], streaming: boolean): ActivityStep[] {
    return tools.map((tool, i): ActivityStep => {
        const row = described[i] as ToolRow;
        return {
            name: tool.name,
            status: tool.preparing && streaming ? 'preparing' : row.status,
            title: row.title,
            detail: row.detail,
            error: row.error,
            file: fileOf(tool, row),
            app: appOfTool(tool.name),
            effect: tool.effect ?? null,
            sources: tool.sources ?? [],
        };
    });
}

export function activityOf(message: ChatMessage, t: TranslateFn): Activity {
    const streaming = Boolean(message.streaming);
    // A call announced while the model wrote it, in a turn that has ended, never ran: there is no step.
    const tools = visibleTools(message.tools).filter((tool) => streaming || !tool.preparing);
    const described = tools.map((tool) => describeTool(tool, { streaming, t }));
    const steps = stepsOf(tools, described, streaming);
    const { statuses, recovered } = settleSteps(steps, streaming);
    return { tools, rows: settledRows(described, statuses, recovered, t), steps, statuses, problems: problemsOf(steps, statuses, t), streaming };
}
