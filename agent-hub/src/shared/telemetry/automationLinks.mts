/**
 * A form address, receipt URL or webhook address can be embedded in a
 * stack line, the login return URL, a referrer or a raw pathname. Keep
 * the route for aggregation, never its opaque credential. Older webhook
 * slugs have 24 hex digits. The receipt also travels as ?s= on reload.
 */
const LINK_SEGMENT = /((?:\/|%2f)(?:forms?|f|webhook|s|file)(?:\/|%2f))[a-f0-9]{24,64}/gi;
const SESSION_QUERY = /((?:[?&]|%3f|%26)s(?:=|%3d))[a-f0-9]{24,64}/gi;

export function redactAutomationLinks(input: string): string {
    return input.replace(LINK_SEGMENT, '$1:token').replace(SESSION_QUERY, '$1:token');
}
