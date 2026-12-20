import { webhookReply, type Reply } from '../automationModel/webhookResponse.mts';

export type ReplyToSender = (stepId: string, reply: Reply) => boolean;
type Context = {
    onWebhookResponse?: ReplyToSender | null;
    layerStack?: unknown[];
    stepRecord?: { parentStepId?: string | null; suppress?: boolean };
    _branchIndex?: number;
};

export function execWebhookResponse(step: { id: string; replyStatus?: unknown; replyCode?: unknown; forEach?: unknown }, ctx: Context, mode: string) {
    if (step.forEach || ctx.layerStack?.length || ctx.stepRecord?.parentStepId || ctx.stepRecord?.suppress || ctx._branchIndex != null) {
        throw new Error('Respond to a webhook in the main flow.');
    }
    const reply = webhookReply(step);
    if (!reply) throw new Error('Choose a supported webhook status and a short public code.');
    const sent = mode === 'live' && !!ctx.onWebhookResponse?.(step.id, reply);
    return { output: { ...reply, sent, ...(mode === 'dry_run' ? { _dryRun: true } : {}) } };
}
