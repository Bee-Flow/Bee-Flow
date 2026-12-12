/**
 * Try a mail task with an example mail: the agent writes the draft it would save, without a mailbox. Nothing is read
 * from or saved in Outlook, nothing is sent: the run may use the knowledge bases only (a tool ceiling, as a follow-up
 * run has, core/cowork/runActivity.mts), and its answer IS the draft. It lands in the task's runs like any other run,
 * marked as a try (`trigger_kind` 'mail_test').
 *
 * The example mail is the person's own text, but it is treated exactly as a received mail: marked as untrusted data in
 * the prompt (core/cowork/mailTriggerRun.mts buildMailPrompt), so a try shows what a real mail would get.
 */

import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { buildMailPrompt, type MailMessage } from '../core/cowork/mailTriggerRun.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const log = nodeRequire('../telemetry/log.js') as { warn: (...a: unknown[]) => void };

/** The tools a try may use: the knowledge bases, and the skills that only add text. */
export const TRY_TOOLS: readonly string[] = ['kb_search', 'kb_fetch', 'activate_skill'];

export const TRY_NOTE = [
    'THIS IS A TRY with an example email: no mailbox is connected to this run. Do not look for mail tools.',
    'Write the answer you would save as a draft, and only that, as your reply: the text the colleague would read in the draft.',
].join('\n');

type Schedule = { id: string; userId: string; agentId?: string | null; planId?: string | null; triggerKind?: string | null; prompt?: string | null; isActive?: boolean | null; conversationId?: string | null };

export type Deps = {
    claim: (p: { scheduleId: string; userId: string; triggerRef: string; triggerKind: string }) => Promise<string | null>;
    execute: (task: Schedule, opts: { trigger: unknown }) => Promise<void>;
};

function defaultDeps(): Deps {
    const triggerStore = nodeRequire('../stores/coworkTriggerStore.js') as { claimEventRun: Deps['claim'] };
    return {
        claim: (p) => triggerStore.claimEventRun(p),
        execute: (task, opts) => nodeRequire('../core/cowork/coworkRunner.js').executeCowork(task, opts),
    };
}

export type ExampleMail = { from?: string; subject: string; body: string };

/** The example as the run sees a received mail. */
export function exampleMessage(mail: ExampleMail): MailMessage {
    return {
        from: (mail.from || 'customer@example.com').slice(0, 300),
        to: '', cc: '',
        subject: mail.subject.slice(0, 300) || '(no subject)',
        date: new Date().toISOString(),
        body: mail.body.slice(0, 20_000),
        messageId: 'example', threadId: '', mailbox: null, bodyAvailable: true,
    };
}

/** Start a try of a task (its owner was checked by the route). Answers at once with the run; the run goes on. */
export async function tryMailDraft(schedule: Schedule, userId: string, mail: ExampleMail, deps: Deps = defaultDeps()): Promise<{ runId: string }> {
    if (schedule.triggerKind !== 'app_event' || !schedule.agentId || schedule.planId) {
        throw new HttpError(409, 'not_a_mail_agent_task', 'Only a task that answers mail with an agent can be tried with an example mail.');
    }
    const runId = await deps.claim({ scheduleId: schedule.id, userId, triggerRef: `try:${crypto.randomUUID()}`, triggerKind: 'mail_test' });
    if (!runId) throw new HttpError(409, 'try_refused', 'The try could not start. Try again in a moment.');
    const message = exampleMessage(mail);
    const trigger = {
        runId,
        mailSubject: message.subject,
        prompt: buildMailPrompt(`${String(schedule.prompt || '').trim()}\n\n${TRY_NOTE}`, message),
        scheduleText: 'This is a try of a task that answers mail; it was started by its owner with an example email.',
        metadata: { unattended: true },
        toolCeiling: [...TRY_TOOLS],
        outsideText: true,
        notification: ({ agentName }: { agentName: string }) => ({
            title: `${agentName}: try finished for "${message.subject.slice(0, 80)}"`,
            message: 'The draft it would save is in the run. Nothing was saved in the mailbox or sent.',
        }),
    };
    void deps.execute({ ...schedule, conversationId: null }, { trigger })
        .catch((e: Error) => log.warn(`[CoworkMailDraftTry] try of ${schedule.id} failed: ${e.message}`));
    return { runId };
}
