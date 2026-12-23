import { referenceServices } from './referenceServices.mts';
import { workServices } from './workServices.mts';
import { dataServices } from './dataServices.mts';

/**
 * Reviewed Streamable HTTP endpoints, shared by the two installation screens.
 * Only the server's copy is authoritative for identities, URLs and headers.
 * Never put secrets, access tokens or account-specific URLs in this file.
 * Preserve existing IDs and credential keys when updating a service.
 */
export const CATEGORIES = Object.freeze(['development', 'data', 'docs', 'payments', 'automation', 'observability', 'communication', 'productivity', 'search', 'maps', 'visual'] as const);

export interface RemoteEntry {
    id: string;
    name: string;
    description: string;
    category: typeof CATEGORIES[number];
    url: string;
    selfHosted?: boolean;
    /** An administrator supplies the organisation-specific path on a reviewed host. */
    organizationUrl?: boolean;
    auth: {
        style: 'none' | 'bearer' | 'header';
        header?: string;
        prefix?: string;
        signIn?: boolean;
        /** Reviewed OAuth issuer when it differs from the service origin. */
        signInIssuer?: string;
        credential?: { key: string; label: string; help: string; helpUrl?: string };
    };
    publicHeaders?: Record<string, string>;
    homepage: string;
    docsUrl: string;
    repository?: string;
    safetyNote?: string;
}

// Group maintenance by subject. Present one directory with the templates
// for an organisation's own deployment after the hosted services.
export const REMOTE_CATALOG: readonly RemoteEntry[] = Object.freeze([
    ...workServices, ...dataServices, ...referenceServices,
].sort((a, b) => Number(!!a.selfHosted) - Number(!!b.selfHosted) || a.name.localeCompare(b.name, 'en')));

/** Only this reviewed path may vary by organisation, never the issuer or host. */
export function isZenvoicesUrl(url: string): boolean {
    return url.length <= 2048 && /^https:\/\/app\.zenvoices\.com\/mcp(?:\/[a-zA-Z0-9_~-][a-zA-Z0-9_.~-]*)+\/?$/.test(url);
}
