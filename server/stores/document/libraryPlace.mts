/**
 * Whose and where a library row is, as the list's `place` filter asks it: the reader's own (`mine`), shared with the
 * reader by somebody else (`shared`), or filed in a project (`projects`). The same clause for both halves of the
 * library list (documents and notebooks); `$2` is the reader.
 */
export function placeClauses(alias: string, place: unknown): string[] {
    if (place === 'mine') return [`${alias}.user_id = $2`];
    if (place === 'shared') return [`${alias}.user_id <> $2`];
    if (place === 'projects') return [`${alias}.project_id IS NOT NULL`];
    return [];
}
