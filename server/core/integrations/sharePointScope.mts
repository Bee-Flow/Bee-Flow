/** SharePoint is opt-in. The normal Microsoft sign-in and connect grants
 * never request site permissions. Only the explicit choice in Connections
 * can add one of these two delegated scopes to the existing connector. */
const read = 'Sites.Read.All';
const write = 'Sites.ReadWrite.All';
export type SharePointGrant = 'read' | 'write';

export function requestedSitesScope(choice: unknown): string | null {
    if (choice === 'read') return read;
    return choice === 'write' ? write : null;
}

export function sharePointAccess(scope: unknown): SharePointGrant | null {
    if (typeof scope !== 'string') return null;
    const granted = new Set(scope.toLowerCase().split(/\s+/).map(s =>
        s.startsWith('https://graph.microsoft.com/') ? s.slice('https://graph.microsoft.com/'.length) : s));
    if (granted.has(write.toLowerCase())) return 'write';
    return granted.has(read.toLowerCase()) ? 'read' : null;
}

interface MicrosoftSession {
    oauthProvider?: string;
    accessToken?: string;
    oauthScope?: string;
    automationProviders?: { microsoft?: { scope?: string } };
}
type Resolver = (session: unknown, userId: string, opts: { scopeSatisfies: (scope: unknown) => boolean }) => Promise<MicrosoftSession | null>;

/** Reuse the Outlook/Teams resolver: a password or Google session never
 * lends its own token to Graph, and a narrow login can use a wider grant
 * that the same person deliberately established in Connections. */
export async function sharePointSession(resolve: Resolver, session: unknown, userId: string, needsWrite = false) {
    const scopeSatisfies = (scope: unknown) => needsWrite ? sharePointAccess(scope) === 'write' : !!sharePointAccess(scope);
    const ms = await resolve(session, userId, { scopeSatisfies });
    if (ms?.oauthProvider !== 'microsoft' || !ms.accessToken) return null;
    const grant = sharePointAccess(ms.oauthScope ?? ms.automationProviders?.microsoft?.scope);
    return grant && (!needsWrite || grant === 'write') ? { session: ms, grant } : null;
}
