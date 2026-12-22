// The admin dashboard's pages and tabs as places of the one search
// (shell/searchPlaces): built from the menu's own pages (adminPages), so the
// search never offers a page the menu would not. Every page is a place under
// "Admin"; on a page with more than one tab every tab is a place too, under
// "Admin · <page>". A query matches the name, the description and the words
// below (English and Dutch).

import type { TranslateFn } from '@/hooks/useTranslation';
import type { SearchPlace } from '@/components/shell/searchPlaces';
import { menuPages, pagePath, type AdminMenuSide } from './adminPages';

/** Words people look for a page by, next to its name and description, by page id. */
const PAGE_WORDS: Readonly<Record<string, readonly string[]>> = {
    organisation: ['organisation', 'organisatie', 'company', 'bedrijf', 'licence', 'licentie', 'plan', 'abonnement', 'seats', 'details', 'gegevens'],
    people: ['users', 'gebruikers', 'members', 'leden', 'mensen', 'invite', 'uitnodigen', 'groups', 'groepen', 'roles', 'rollen'],
    monitoring: ['usage', 'gebruik', 'costs', 'kosten', 'spend', 'uitgaven', 'feedback', 'activity', 'activiteit', 'reports', 'meldingen', 'problems', 'problemen'],
    'chat-models': ['models', 'modellen', 'tiers', 'memory', 'geheugen', 'conversations', 'gesprekken', 'context'],
    'org-security': ['sign in', 'inloggen', 'login', 'encryption', 'versleuteling', 'keys', 'sleutels', 'beveiliging'],
    'org-integrations': ['integrations', 'koppelingen', 'integraties', 'folders', 'mappen', 'onedrive', 'nextcloud', 'automations', 'automatiseringen'],
    'org-mcp': ['mcp', 'servers', 'tools', 'clients'],
    access: ['access', 'toegang', 'permissions', 'rechten', 'grants', 'features', 'functies'],
    'security/guardrails': ['privacy', 'pii', 'guardrails', 'masking', 'maskeren', 'privacyschild'],
    compliance: ['gdpr', 'avg', 'audit', 'naleving'],
    'ai-config': ['providers', 'aanbieders', 'models', 'modellen', 'api key', 'sleutel', 'retrieval', 'zoeken'],
    roles: ['roles', 'rollen', 'permissions', 'rechten'],
    organisations: ['organisations', 'organisaties', 'tenants'],
    licenses: ['licence', 'license', 'licentie', 'features', 'functies', 'switches'],
    appearance: ['theme', 'thema', 'logo', 'colours', 'kleuren', 'branding', 'huisstijl', 'icons', 'iconen'],
    languages: ['languages', 'talen', 'translations', 'vertalingen'],
    support: ['support', 'tickets', 'inbox', 'klantvragen'],
    subscriptions: ['plans', 'abonnementen', 'promo', 'billing', 'facturering'],
    integrations: ['email', 'e-mail', 'smtp', 'transcription', 'transcriptie', 'maps', 'sanctions', 'sancties'],
    'server-mcp-access': ['mcp', 'app studio', 'apps bouwen', 'automations', 'tokens', 'cms', 'integraties'],
    'server-settings': [
        'meeting notes', 'vergadernotities', 'templates', 'sjablonen', 'paper size', 'papierformaat', 'file size', 'bestandsgrootte',
        'chat usage', 'chatgebruik', 'web search', 'webzoeken', 'limits', 'limieten', 'time-outs', 'bewaartermijnen',
        'env', '.env', 'environment variables', 'omgevingsvariabelen',
    ],
    modules: ['modules', 'marketplace', 'uitbreidingen', 'app libraries', 'app-bibliotheken', 'npm', 'App Studio'],
};

/** Every page and tab of the menu as a place of the search, pages first, in menu order. */
export function adminSearchPlaces(sides: readonly AdminMenuSide[], t: TranslateFn): SearchPlace[] {
    const where = t('admin_shell.search_where', 'Admin');
    const pages = menuPages(sides);
    const pagePlaces = pages.map((page): SearchPlace => ({
        id: `admin-page:${page.id}`, label: page.label, where, Icon: page.icon, page: `admin/${pagePath(page)}`,
        words: Object.hasOwn(PAGE_WORDS, page.id) ? PAGE_WORDS[page.id] : [],
        ...(page.description ? { description: page.description } : {}),
    }));
    const tabPlaces = pages.filter(page => page.tabs.length > 1).flatMap(page => page.tabs.map((tab): SearchPlace => ({
        id: `admin-tab:${tab.id}`, label: tab.label, where: t('admin_shell.search_where_page', 'Admin · {page}', { page: page.label }),
        Icon: tab.icon, page: `admin/${tab.id}`, words: Object.hasOwn(PAGE_WORDS, tab.id) ? PAGE_WORDS[tab.id] : [],
        ...(tab.description ? { description: tab.description } : {}),
    })));
    return [...pagePlaces, ...tabPlaces];
}
