// @typecheck strict
/** Names used in local-file definitions and screen tests. Shared by the
 * editor, the validator and the isolated renderer. */

/** @param {unknown} name @returns {name is string} */
export function validWorkspace(name) {
    return typeof name === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,59}$/.test(name) && !Object.hasOwn(Object.prototype, name);
}

/** @param {unknown} name @returns {name is string} */
export function validFixture(name) {
    return typeof name === 'string' && /^[a-z0-9][a-z0-9 _-]{0,69}\.(txt|csv|json|pdf)$/i.test(name);
}

/** @param {unknown} name @returns {name is string} */
export function validArchive(name) {
    return typeof name === 'string' && /^[a-z0-9][a-z0-9 _-]{0,75}\.zip$/i.test(name);
}
