/**
 * The words of a bell notification in the language of the person who gets it: their account's language, else the
 * default language of the organisation, else the default of the install's language list, else English. The caller
 * passes the English sentence too, so a catalogue id that has no entry still says something readable.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** A catalogue id and the values its `{placeholders}` take. */
export interface Words { id: string; vars?: Record<string, unknown> }
export interface BellWords { title?: Words; message?: Words }

export interface BellWordsDeps {
    /** The user row, for its preferredLocale. */
    getUser?: (userId: string) => Promise<{ preferredLocale?: string | null } | null | undefined>;
    /** The language the instance is set to, as a two-letter code; replaces the two readers below. */
    instanceLocale?: () => Promise<string>;
    /** The default language set for the organisation (configStore 'org_default_locale'), or null. */
    orgDefaultLocale?: () => Promise<string | null | undefined>;
    /** The languages the install offers (languageStore.getAvailableLocales), one of them marked as the default. */
    availableLocales?: () => Promise<Array<{ code?: unknown; isDefault?: boolean } | null>>;
    translate?: (locale: string, id: string, vars?: Record<string, unknown>) => Promise<string>;
}

/**
 * The language of a person without one of their own, in the order the screen uses (hooks/useTranslation):
 * the organisation's default, then the default of the install's language list, then English.
 */
async function instanceDefault(deps: BellWordsDeps): Promise<string> {
    const orgDefault = deps.orgDefaultLocale ?? (() => (nodeRequire('../stores/configStore') as { getConfig: (k: string) => Promise<unknown> }).getConfig('org_default_locale') as Promise<string | null>);
    const own = await orgDefault().catch(() => null);
    if (typeof own === 'string' && own.trim()) return own.trim().toLowerCase();
    const available = deps.availableLocales ?? (() => (nodeRequire('../stores/languageStore.js') as { getAvailableLocales: NonNullable<BellWordsDeps['availableLocales']> }).getAvailableLocales());
    const def = (await available().catch(() => [])).find((l) => l?.isDefault);
    return typeof def?.code === 'string' && def.code ? def.code.toLowerCase().slice(0, 2) : 'en';
}

/** The language a person reads Bee Flow in. */
export async function localeOfPerson(userId: string, deps: BellWordsDeps = {}): Promise<string> {
    const getUser = deps.getUser ?? (nodeRequire('../stores/userStore.js') as { getUser: NonNullable<BellWordsDeps['getUser']> }).getUser;
    const user = await getUser(userId).catch(() => null);
    return user?.preferredLocale || await (deps.instanceLocale ? deps.instanceLocale() : instanceDefault(deps));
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
