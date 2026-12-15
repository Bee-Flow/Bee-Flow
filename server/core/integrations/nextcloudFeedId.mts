/** Nextcloud sends feed positions as numbers or decimal strings. Only a
 * stored cursor can be zero. Reject ambiguous forms and lossy conversions. */
export function nextcloudFeedId(value: unknown, minimum = 1): number | null {
    const n = typeof value === 'string' && value.length > 0 && value.length <= 16
        && [...value].every(c => c >= '0' && c <= '9')
        ? Number(value) : value;
    return typeof n === 'number' && Number.isSafeInteger(n) && n >= minimum ? n : null;
}
