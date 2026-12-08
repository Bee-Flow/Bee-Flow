// GENERATED from agent-hub/src/components/chat/MessageItem/integrationSteps.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * The sentence of a step taken in a connected app, for the many tools that have no sentence of their own: the app's
 * name and what was done there ("Looked in Nextcloud Calendar", "Added to Nextcloud Deck"), in the reader's language,
 * instead of the tool's id in title case ("Nextcloud Calendar List Events").
 *
 * What was done is read from the words of the tool's name (list, create, update, delete, send). Where the server
 * sent the step's effect, the effect has the last word: a tool that only reads is never said to have changed
 * something, and the other way round. A name no rule reads says only that the app was used.
 */
import type { TranslateFn } from '@/core/i18n';
import { INTEGRATION_META, resolveIntegrationFromTool } from './integrationMeta';
import { say } from './stepText';

type Verb = 'looked' | 'added' | 'changed' | 'removed' | 'sent' | 'used';

const VERB_WORDS: Record<Exclude<Verb, 'used'>, readonly string[]> = {
    looked: ['list', 'search', 'get', 'read', 'find', 'query', 'fetch', 'show', 'view', 'check', 'lookup', 'export', 'download', 'status', 'summary'],
    added: ['create', 'add', 'insert', 'upload', 'append', 'new'],
    changed: ['update', 'set', 'edit', 'write', 'patch', 'replace', 'move', 'rename', 'assign', 'archive', 'complete', 'restore', 'mark', 'tag', 'untag', 'copy', 'convert', 'close', 'vote'],
    removed: ['delete', 'remove', 'trash', 'dismiss', 'clear'],
    sent: ['send', 'share', 'reply', 'compose', 'post', 'notify'],
};

const WORD_VERB = new Map<string, Verb>(
    (Object.entries(VERB_WORDS) as [Verb, readonly string[]][]).flatMap(([verb, words]) => words.map((word): [string, Verb] => [word, verb])),
);

const SENTENCES: Record<Verb, [done: string, doneFallback: string, doing: string, doingFallback: string]> = {
    looked: ['chat_steps.app.looked', 'Looked in {app}', 'chat_steps.app.looking', 'Looking in {app}'],
    added: ['chat_steps.app.added', 'Added to {app}', 'chat_steps.app.adding', 'Adding to {app}'],
    changed: ['chat_steps.app.changed', 'Changed in {app}', 'chat_steps.app.changing', 'Changing in {app}'],
    removed: ['chat_steps.app.removed', 'Removed from {app}', 'chat_steps.app.removing', 'Removing from {app}'],
    sent: ['chat_steps.app.sent', 'Sent with {app}', 'chat_steps.app.sending', 'Sending with {app}'],
    used: ['chat_steps.app.used', 'Used {app}', 'chat_steps.app.using', 'Using {app}'],
};

/** What the name says was done: the first of its words a rule knows. */
function verbOfName(name: string): Verb {
    for (const word of name.toLowerCase().split('_')) {
        const verb = WORD_VERB.get(word);
        if (verb) return verb;
    }
    return 'used';
}

/** The verb of a step: the name's, unless the server's effect says otherwise. */
export function integrationVerb(name: string, effect?: unknown): Verb {
    const verb = verbOfName(name);
    if (effect === 'reads') return 'looked';
    if ((effect === 'writes' || effect === 'sends') && verb === 'looked') return 'used';
    return verb;
}

/** "Looked in Nextcloud Calendar"; said as going on while the step runs. */
export function integrationStepTitle(name: string, app: string, t: TranslateFn | null, { running = false, effect }: { running?: boolean; effect?: unknown } = {}): string {
    const [done, doneFallback, doing, doingFallback] = SENTENCES[integrationVerb(name, effect)];
    return running ? say(t, doing, doingFallback, { app }) : say(t, done, doneFallback, { app });
}

/** The app a tool belongs to, by the name people know it ("Nextcloud Calendar"), or null for a tool of no known app. */
export function appOfTool(name: string | null | undefined): string | null {
    const id = resolveIntegrationFromTool(name);
    // "MCP" is a protocol, not an app a person knows: such a tool keeps its own name.
    return (id && id !== 'mcp' && INTEGRATION_META[id]?.label) || null;
}
