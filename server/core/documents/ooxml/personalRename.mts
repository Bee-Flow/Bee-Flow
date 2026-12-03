/**
 * Names inside an Office file's content made anonymous: who wrote comments, who
 * made tracked changes, the people lists Office keeps for them.
 *
 *   renameNames(pkg, scan)   every name found by ./peopleScan.mts becomes "Author" (initials "A",
 *                            account ids "Author" and "None"); Word's people part is removed
 *
 * Every author maps to the same "Author", so the file stays consistent: a comment and the
 * tracked change next to it carry the same name. The people lists of PowerPoint and Excel are
 * referred to by id from the comments, so they stay and hold the new names; Word's people part
 * is only a cache of names and account ids, so it goes. Only the values change (splices on the
 * attribute or element text); dates and text of comments and changes are not touched.
 */
import type { OoxmlPackage } from './package.mts';
import type { NameHit, NameRole, PeopleScan } from './peopleScan.mts';
import { replaceSpan, type Splice } from './xmlSpans.mts';

export const ANONYMOUS_NAME = 'Author';
export const ANONYMOUS_INITIALS = 'A';

const REPLACEMENT: Readonly<Record<NameRole, string>> = {
    comment_author: ANONYMOUS_NAME,
    comment_initials: ANONYMOUS_INITIALS,
    tracked_author: ANONYMOUS_NAME,
    permission_editor: ANONYMOUS_NAME,
    person_name: ANONYMOUS_NAME,
    person_initials: ANONYMOUS_INITIALS,
    person_user_id: ANONYMOUS_NAME,
    person_provider: 'None',
    workbook_user: ANONYMOUS_NAME,
    revision_user: ANONYMOUS_NAME,
};

export interface RenameOutcome {
    removed: string[];
    commentAuthors: number;
    trackedChangeAuthors: number;
    /** Names (and initials, ids) rewritten in all, counted by place. */
    places: number;
    peoplePartsRemoved: string[];
}

function distinct(hits: NameHit[], role: NameRole): number {
    return new Set(hits.filter((h) => h.role === role).map((h) => h.value)).size;
}

function plural(n: number, one: string, many: string): string {
    return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

function sentences(changed: NameHit[]): string[] {
    const out: string[] = [];
    const comments = distinct(changed, 'comment_author');
    if (comments) out.push(`Renamed ${plural(comments, 'comment author', 'comment authors')} to "${ANONYMOUS_NAME}" (and their initials to "${ANONYMOUS_INITIALS}").`);
    const tracked = distinct(changed, 'tracked_author');
    if (tracked) out.push(`Renamed ${plural(tracked, 'author of tracked changes', 'authors of tracked changes')} to "${ANONYMOUS_NAME}".`);
    const has = (...roles: NameRole[]): boolean => changed.some((h) => roles.includes(h.role));
    if (has('person_name', 'person_initials', 'person_user_id', 'person_provider')) out.push('Made the list of people behind comments anonymous (names, initials and account ids).');
    if (has('workbook_user')) out.push('Renamed the user name in the workbook\'s file-sharing settings.');
    if (has('permission_editor')) out.push('Renamed the editors named in editing permissions.');
    if (has('revision_user')) out.push('Renamed the users in the workbook\'s revision history.');
    return out;
}

/** Rewrite the names; each part is changed once, with all its splices together. */
export function renameNames(pkg: OoxmlPackage, scan: PeopleScan): RenameOutcome {
    const dropped = new Set(scan.peopleParts);
    const changed = scan.hits.filter((h) => !dropped.has(h.part) && h.value !== REPLACEMENT[h.role]);
    const byPart = new Map<string, Splice[]>();
    for (const h of changed) byPart.set(h.part, [...(byPart.get(h.part) ?? []), replaceSpan(h.span, REPLACEMENT[h.role])]);
    for (const [part, splices] of byPart) pkg.spliceText(part, splices);
    const removed = sentences(changed);
    const peoplePartsRemoved = [...dropped].filter((part) => pkg.hasPart(part));
    for (const part of peoplePartsRemoved) {
        pkg.removePart(part);
        removed.push(`Removed the list of people that Word keeps for comments and changes (${part}).`);
    }
    return {
        removed,
        commentAuthors: distinct(changed, 'comment_author'),
        trackedChangeAuthors: distinct(changed, 'tracked_author'),
        places: changed.length,
        peoplePartsRemoved,
    };
}
