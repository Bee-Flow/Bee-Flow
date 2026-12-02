/**
 * The user and organisation context handed to the session-skill bootstrap, so
 * it can tailor language and tone. An organisation name that is only an
 * instance label ("Nextcloud (host)") is left out (utils/displayNames.mts).
 */
import { realOrgName } from '../../../utils/displayNames.mts';

interface UserLike {
    language?: string | null;
    locale?: string | null;
    orgRole?: string | null;
    role?: string | null;
    organizationId?: string | null;
}

interface OrgLike {
    id?: unknown;
    name?: unknown;
    tagline?: string | null;
}

interface UserStoreLike {
    getUser(userId: string): Promise<UserLike | null | undefined>;
    getOrganization(orgId: string): Promise<OrgLike | null | undefined>;
}

export interface BootstrapUserContext {
    language: string | null;
    role: string | null;
    orgName?: string | null;
    orgTagline?: string | null;
}

/** Null when the user is unknown. */
export async function loadBootstrapUserContext(
    userStore: UserStoreLike,
    userId: string,
    sessionLanguage?: unknown,
): Promise<BootstrapUserContext | null> {
    const u = await userStore.getUser(userId);
    if (!u) return null;
    const context: BootstrapUserContext = {
        language: u.language || u.locale || (typeof sessionLanguage === 'string' && sessionLanguage) || null,
        role: u.orgRole || u.role || null,
    };
    if (u.organizationId) {
        const org = await userStore.getOrganization(u.organizationId);
        if (org) {
            context.orgName = realOrgName(org.name, org.id ?? u.organizationId) || null;
            context.orgTagline = org.tagline || null;
        }
    }
    return context;
}
