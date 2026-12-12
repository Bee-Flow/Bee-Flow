// @typecheck strict
'use strict';

/**
 * A word that makes a column a number or code OF something (`customer_no`, `klant nr`, `contact_id`,
 * `supplier code`): an identifier, not the person. It only overrules the kinds that name WHO someone
 * is (a name, a customer or supplier); `phone_number`, `id_number` and `account_number` stay personal
 * (personalColumns.js kindFromName).
 */
const IDENTIFIER_WORD = /\b(no|nr|nummer|number|num|id|code|key|ref)\b/i;
const WHO_KINDS = new Set(['name', 'supplier']);

/**
 * A name split into the words it was written from: `email_address` and
 * `phoneNumber` become "email address" and "phone Number".
 *
 * PERSONAL_PATTERNS (personalColumns.js) are word-anchored (`\bname\b`), and in
 * snake_case the underscore is a word character, in camelCase the hump is no
 * boundary at all, so `first_name`, `email_address` and `phoneNumber` all read as
 * "no personal data". A Studio table whose columns carry only such keys then
 * passed Art. 30(1)(d) as holding none.
 * @param {unknown} s
 * @returns {string}
 */
function words(s) {
    return String(s || '').replace(/[_\-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

/**
 * Whether a column named so is an identifier of the person rather than who they are, for this kind.
 * @param {string} kind
 * @param {string} key
 * @param {string} name
 * @returns {boolean}
 */
function identifiesOnly(kind, key, name) {
    return WHO_KINDS.has(kind) && IDENTIFIER_WORD.test(`${words(key)} ${words(name)}`);
}

module.exports = { identifiesOnly, words };
