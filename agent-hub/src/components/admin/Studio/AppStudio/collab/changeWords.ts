// A line of what a builder's waiting change does (./changeLines.ts) as the owner reads it: a change of
// who may see or change the rows of a table, and of what visitors without an account can open, is
// one plain sentence with the names of the roles and screens; any other line keeps its path, with
// the ids of screens, actions and tables in its values replaced by their names.

import type { TranslateFn } from '@/hooks/useTranslation';
import type { AppDefinition } from '../inspector/appDefinition';
import { quoted } from './changeLines';
import type { ChangeLine } from './changeLines';
import type { NamedObjects } from './partText';

type Obj = Record<string, unknown>;

export interface WordsContext { t: TranslateFn; definition: AppDefinition | null; objects: NamedObjects }

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const listAt = (v: unknown, key: string): unknown[] => (isObj(v) && Array.isArray(v[key]) ? v[key] as unknown[] : []);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The name of each screen, action and table by its id: what a value that is an id reads as. */
function namesById(ctx: WordsContext): Map<string, string> {
    const out = new Map<string, string>();
    for (const s of listAt(ctx.definition, 'screens')) if (isObj(s) && text(s.id) && text(s.name)) out.set(text(s.id), text(s.name));
    const actions = isObj(ctx.definition) && isObj(ctx.definition.actions) ? ctx.definition.actions : {};
    for (const [id, a] of Object.entries(actions)) if (isObj(a) && text(a.name)) out.set(id, text(a.name));
    const tables = Array.isArray(ctx.objects) ? ctx.objects : listAt(ctx.objects, 'tables');
    for (const tb of tables) if (isObj(tb) && text(tb.id) && text(tb.name)) out.set(text(tb.id), text(tb.name));
    return out;
}

/** Who a role key of a table's access is, always as people (plural): visitors, all users, or the people with a role by its label. */
function who(role: string, ctx: WordsContext): string {
    const { t } = ctx;
    if (role === 'public') return t('studio_builders.who_public', 'Visitors without an account');
    if (role === 'app') return t('studio_builders.who_everyone', 'All users of the app');
    const found = listAt(ctx.objects, 'roles').find((r) => isObj(r) && r.key === role);
    const name = isObj(found) ? text(found.label) || text(found.name) : '';
    return name ? t('studio_builders.who_role', 'People with the role {name}', { name }) : t('studio_builders.who_role_unnamed', 'People with a role without a name');
}

const RIGHTS: Readonly<Record<string, string>> = Object.freeze({
    read_all: '{who} may see all rows.', read_own: '{who} may see only their own rows.', read_none: '{who} may not see any rows.',
    update_all: '{who} may change all rows.', update_own: '{who} may change only their own rows.', update_none: '{who} may not change any rows.',
    delete_all: '{who} may delete all rows.', delete_own: '{who} may delete only their own rows.', delete_none: '{who} may not delete any rows.',
    create_true: '{who} may add rows.', create_false: '{who} may not add rows.',
});

const DEFAULTS: Readonly<Record<string, string>> = Object.freeze({
    app: 'Without a rule of their own, everyone who uses the app may see and change all rows.',
    owner: 'Without a rule of their own, each person may see and change only their own rows.',
    role: 'Without a rule of their own, a role may not use this table.',
    none: 'Without a rule of their own, a role may not use this table.',
});

/** `access › roles › <role> › <verb>` and `access › default` of a table, as a sentence; null for any other line. */
function accessSentence(line: ChangeLine, ctx: WordsContext): string | null {
    const { segs } = line;
    const { t } = ctx;
    if (segs[0] !== 'access') return null;
    if (segs.length === 2 && segs[1] === 'default' && line.now && Object.hasOwn(DEFAULTS, line.now)) {
        return t(`studio_builders.access_default_${line.now}`, DEFAULTS[line.now]);
    }
    if (segs.length !== 4 || segs[1] !== 'roles') return null;
    const person = who(segs[2], ctx);
    if (line.kind === 'removed') return t('studio_builders.right_removed', '{who} no longer have a rule of their own here.', { who: person });
    const key = `${segs[3]}_${line.now ?? ''}`;
    return Object.hasOwn(RIGHTS, key) ? t(`studio_builders.right_${key}`, RIGHTS[key], { who: person }) : null;
}

/** `publicAccess › screenIds` and `publicAccess › entryScreenId` as a sentence with the screens' names; null otherwise. */
function publicSentence(line: ChangeLine, ctx: WordsContext, names: Map<string, string>): string | null {
    const { segs } = line;
    const { t } = ctx;
    if (segs[0] !== 'publicAccess' || segs.length !== 2) return null;
    const screens = (v: string | undefined): string => (v ?? '').split(', ').filter(Boolean).map((id) => quoted(names.get(id) ?? t('studio_builders.screen_unnamed', 'a screen without a name'))).join(', ');
    if (segs[1] === 'screenIds') {
        return line.kind === 'removed'
            ? t('studio_builders.public_screens_none', 'Visitors without an account can no longer open any screen.')
            : t('studio_builders.public_screens', 'Visitors without an account can open: {screens}.', { screens: screens(line.now) });
    }
    if (segs[1] === 'entryScreenId' && line.kind !== 'removed') {
        return t('studio_builders.public_entry', 'Visitors without an account start on {screen}.', { screen: screens(line.now) });
    }
    return null;
}

/** A value of a line with every id of a screen, action or table in it replaced by its name. */
function namedValue(value: string | undefined, names: Map<string, string>): string {
    if (value === undefined) return '';
    return quoted(value.split(', ').map((part) => names.get(part) ?? part).join(', '));
}

/** What one line says to the owner. */
export function changeSentence(line: ChangeLine, ctx: WordsContext): string {
    const names = namesById(ctx);
    const said = accessSentence(line, ctx) ?? publicSentence(line, ctx, names);
    if (said) return said;
    const { t } = ctx;
    const path = line.segs.map((s) => names.get(s) ?? s).join(' › ');
    if (line.kind === 'added') return t('studio_builders.change_line_added', '{path}: {after}', { path, after: namedValue(line.now, names) });
    if (line.kind === 'removed') return t('studio_builders.change_line_removed', '{path}: {before} goes', { path, before: namedValue(line.was, names) });
    return t('studio_builders.change_line_changed', '{path}: {before} becomes {after}', { path, before: namedValue(line.was, names), after: namedValue(line.now, names) });
}

const APP_TITLES: Readonly<Record<string, [string, string]>> = Object.freeze({
    publicAccess: ['studio_builders.part_app_public', 'What visitors without an account can open'],
    theme: ['studio_builders.part_app_look', 'The look of the app'],
    design: ['studio_builders.part_app_look', 'The look of the app'],
    roles: ['studio_builders.part_app_roles', 'The roles of the app'],
    triggers: ['studio_builders.part_app_triggers', 'What starts actions by itself'],
    nav: ['studio_builders.part_app_nav', 'The menu of the app'],
    meta: ['studio_builders.part_app_meta', 'The name and description of the app'],
});

/**
 * The title of a change of the app's settings by what it changes: one kind of setting is named
 * (what visitors can open, the look, the roles); a change of several keeps the general title.
 */
export function appPartTitle(lines: ChangeLine[], t: TranslateFn): string | null {
    const titles = new Set(lines.map((l) => (Object.hasOwn(APP_TITLES, l.segs[0]) ? APP_TITLES[l.segs[0]][0] : '')));
    if (titles.size !== 1 || titles.has('')) return null;
    const [key, fallback] = APP_TITLES[lines[0].segs[0]];
    return t(key, fallback);
}
