/**
 * What the settings need to know about an automation an agent starts, read off
 * its definition. Pure.
 */

/** Steps that send mail from the mailbox of the account the run uses (server: callerRequirements MAIL_SEND_TOOLS). */
const MAIL_SEND_TOOLS = new Set(['outlook_compose', 'outlook_reply_in_thread', 'gmail_compose', 'gmail_reply_in_thread']);
const MAX_NODES = 5000;

type Definition = Record<string, unknown> | null | undefined;

/** The saved trigger is an agent tool (trigger.kind 'agent_call'). */
export function isAgentCalled(definition: Definition): boolean {
    const trigger = definition && typeof definition === 'object' ? (definition as { trigger?: { kind?: unknown } }).trigger : null;
    return !!trigger && trigger.kind === 'agent_call';
}

/** A step anywhere in the flow (nested bodies included) sends mail. */
function sendsMail(definition: Definition): boolean {
    const queue: unknown[] = [definition];
    let seen = 0;
    while (queue.length && seen < MAX_NODES) {
        const node = queue.pop();
        seen += 1;
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node)) { queue.push(...node); continue; }
        const n = node as Record<string, unknown>;
        if (n.type === 'integration_action' && typeof n.tool === 'string' && MAIL_SEND_TOOLS.has(n.tool)) return true;
        queue.push(...Object.values(n));
    }
    return false;
}

/** `runPolicy.connections` as stored, or undefined when the automation never chose. */
export function storedConnections(definition: Definition): 'owner' | 'caller' | undefined {
    const policy = definition && typeof definition === 'object' ? (definition as { runPolicy?: { connections?: unknown } }).runPolicy : null;
    const v = policy && typeof policy === 'object' ? policy.connections : undefined;
    return v === 'owner' || v === 'caller' ? v : undefined;
}

/**
 * A new automation that an agent starts and that sends mail goes out from the
 * colleague who asks, so the owner's mailbox is not lent to everyone who can use
 * the agent. "New": it never went live and never chose.
 */
export function wantsCallerDefault(definition: Definition, { neverLive }: { neverLive: boolean }): boolean {
    return neverLive && storedConnections(definition) === undefined && isAgentCalled(definition) && sendsMail(definition);
}
