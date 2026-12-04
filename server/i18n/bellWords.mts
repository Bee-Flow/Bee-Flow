/**
 * The words of a bell notification in the language of the person who gets it: their account's language, else the
 * language the instance is set to, else English. The caller passes the English sentence too, so a catalogue id that
 * has no entry still says something readable.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** A catalogue id and the values its `{placeholders}` take. */
export interface Words { id: string; vars?: Record<string, unknown> }
export interface BellWords { title?: Words; message?: Words }

export interface BellWordsDeps {
    /** The user row, for its preferredLocale. */
    getUser?: (userId: string) => Promise<{ preferredLocale?: string | null } | null | undefined>;
    /** The language the instance is set to, as a two-letter code. */
    instanceLocale?: () => Promise<string>;
    translate?: (locale: string, id: string, vars?: Record<string, unknown>) => Promise<string>;
}

async function instanceDefault(): Promise<string> {
    try {
        const store = nodeRequire('../stores/languageStore.js') as { getAvailableLocales: () => Promise<Array<{ code?: unknown; isDefault?: boolean } | null>> };
        const def = (await store.getAvailableLocales()).find((l) => l?.isDefault);
        return typeof def?.code === 'string' && def.code ? def.code.toLowerCase().slice(0, 2) : 'en';
    } catch {
        return 'en';
    }
}

/** The language a person reads Bee Flow in. */
export async function localeOfPerson(userId: string, deps: BellWordsDeps = {}): Promise<string> {
    const getUser = deps.getUser ?? (nodeRequire('../stores/userStore.js') as { getUser: NonNullable<BellWordsDeps['getUser']> }).getUser;
    const user = await getUser(userId).catch(() => null);
    return user?.preferredLocale || await (deps.instanceLocale ?? instanceDefault)();
}

/** The title and message of a notification for this person; `english` is used for a part that has no words. */
export async function bellTexts(
    userId: string,
    words: BellWords,
    english: { title: string; message?: string },
    deps: BellWordsDeps = {},
): Promise<{ title: string; message: string }> {
    const translate = deps.translate ?? (nodeRequire('./translate.js') as { translate: NonNullable<BellWordsDeps['translate']> }).translate;
    const locale = await localeOfPerson(userId, deps);
    const say = async (w: Words | undefined, fallback: string) => {
        if (!w) return fallback;
        const text = await translate(locale, w.id, w.vars ?? {});
        return text && text !== w.id ? text : fallback;
    };
    return { title: await say(words.title, english.title), message: await say(words.message, english.message ?? '') };
}
