/**
 * A version's timestamp as an instant. The server writes `created_at` as a UTC
 * time without a zone ("2026-12-04 10:00:00"), so a bare one is read as UTC by
 * appending "Z". A string that already names its zone ("…Z", "…+01:00") is
 * left as it is: appending again made "…ZZ", which no browser reads. A Date or
 * a number is already an instant.
 */
export function asUtcInstant<T extends string | number | Date | null>(value: T): T | string {
    if (typeof value !== 'string' || value === '') return value;
    // An offset counts only after a time, so the day of a bare date ("2026-12-04") is not taken for one.
    return /(?:z|:\d{2}(?:\.\d+)?[+-]\d{2}(?::?\d{2})?)$/i.test(value.trim()) ? value : `${value}Z`;
}
