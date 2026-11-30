/**
 * What an answer has to offer after an agent started an automation, read off
 * the turn's tool results (server: automation/agentCallResult.mts and
 * agentCallCaller.mts):
 *
 *   connect  the run stopped before step 1 because the person's own app is not
 *            connected: one Connect button for that app
 *   confirm  the automation runs with the person's own account and they have
 *            not confirmed that yet: one card that says whose account, with
 *            a button that records the yes
 *
 * Only the last prompt per app and per automation counts. Pure.
 */

export type ConnectProvider = 'google' | 'microsoft' | 'nextcloud' | 'withings';

interface ConnectPrompt {
    kind: 'connect';
    provider: ConnectProvider;
}

export interface ConfirmPrompt {
    kind: 'confirm';
    automationId: string;
    agentId: string | null;
    apps: string[];
    destinations: string[];
    items: string[];
}

export type AutomationCallPrompt = ConnectPrompt | ConfirmPrompt;

const PROVIDERS: ReadonlySet<string> = new Set(['google', 'microsoft', 'nextcloud', 'withings']);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function promptOf(result: unknown): AutomationCallPrompt | null {
    if (!isObject(result)) return null;
    if (result.status === 'failed' && isObject(result.connect) && typeof result.connect.provider === 'string' && PROVIDERS.has(result.connect.provider)) {
        return { kind: 'connect', provider: result.connect.provider as ConnectProvider };
    }
    if (result.status === 'needs_confirmation' && isObject(result.notice) && typeof result.notice.automationId === 'string' && result.notice.automationId) {
        const n = result.notice;
        return {
            kind: 'confirm',
            automationId: n.automationId as string,
            agentId: typeof n.agentId === 'string' && n.agentId ? n.agentId : null,
            apps: strings(n.apps),
            destinations: strings(n.destinations),
            items: strings(n.items),
        };
    }
    return null;
}

/** The prompts of one answer, from its `toolResults` ([{ name, result }]). */
export function automationCallPrompts(toolResults: unknown): AutomationCallPrompt[] {
    if (!Array.isArray(toolResults)) return [];
    const byKey = new Map<string, AutomationCallPrompt>();
    for (const entry of toolResults) {
        const prompt = promptOf(isObject(entry) ? entry.result : null);
        if (!prompt) continue;
        const key = prompt.kind === 'connect' ? `connect:${prompt.provider}` : `confirm:${prompt.automationId}`;
        byKey.delete(key);
        byKey.set(key, prompt);
    }
    return [...byKey.values()];
}
