/**
 * The line a chat turn shows when the model wrote no answer (./finalizeContent.js guardEmptyResponse), in the
 * person's language. A turn that made a new version of a file (office_edit, a restore) says which version of which
 * file is ready: the change happened, and "the model returned no response" next to a new version read as a failure.
 *
 *   madeVersions(generatedFiles)                    the newest version of each file the turn's cards name
 *   emptyAnswerText({ files, notebook?, card?, locale })   the line; `card`: the turn showed a card (A2UI), which is the answer
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Translate = (locale: string, key: string, vars?: Record<string, unknown>, deps?: TranslateDeps) => Promise<string>;
export interface TranslateDeps { getStrings?: (locale: string) => Promise<Record<string, string>> }
export interface MadeVersion { name: string; version: number }

const translate = (): Translate => (nodeRequire('../../../i18n/translate.js') as { translate: Translate }).translate;

/** The newest version of each file named by the turn's cards (those with a version: a file changed in the chat). */
export function madeVersions(files: unknown): MadeVersion[] {
    const byName = new Map<string, MadeVersion>();
    for (const raw of Array.isArray(files) ? files : []) {
        const officeOf = (raw as { officeOf?: { name?: unknown; version?: unknown } } | null)?.officeOf;
        const name = typeof officeOf?.name === 'string' ? officeOf.name : '';
        const version = typeof officeOf?.version === 'number' ? officeOf.version : 0;
        if (!name || version < 1) continue;
        const key = name.toLowerCase();
        const known = byName.get(key);
        if (!known || version >= known.version) {
            byName.delete(key);
            byName.set(key, { name, version });
        }
    }
    return [...byName.values()];
}

export async function emptyAnswerText(input: { files: unknown; notebook?: boolean; card?: boolean; locale: string }, deps: TranslateDeps = {}): Promise<string> {
    const t = (key: string, vars: Record<string, unknown> = {}): Promise<string> => translate()(input.locale, key, vars, deps);
    const made = madeVersions(input.files);
    if (made.length === 1) return t('chat_turn_answer.version_ready', { ...made[0] });
    if (made.length > 1) {
        const list = await Promise.all(made.map((m) => t('chat_turn_answer.version_item', { ...m })));
        return t('chat_turn_answer.versions_ready', { list: list.join(', ') });
    }
    if (input.card) return t('chat_turn_answer.card_below');
    return t(input.notebook ? 'chat_turn_answer.in_notebook' : 'chat_turn_answer.no_answer');
}
