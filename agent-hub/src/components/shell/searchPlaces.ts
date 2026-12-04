// The places of the menu, for the search: typing "settings" finds Settings, "wachtwoord" finds Account (the
// search found chats that mentioned settings and not the page itself). One list for the start of the
// overlay ("Go to") and for the matches above the results.
import { Bell, Bot, CheckSquare, CodeXml, FileText, FolderOpen, Handshake, LayoutGrid, LifeBuoy, Lightbulb, Link2, type LucideIcon, Mic, Palette, PenLine, Settings, Shield, UserRound } from 'lucide-react';
import { morePlaces, type MoreAccess, type MoreId } from '@/authedApp/morePlaces';

type Translate = (key: string, fallback?: string) => string;

export interface SearchPlace {
    id: string;
    label: string;
    /** Where it is, when its name alone does not say ("Settings", "More"). */
    where?: string;
    Icon: LucideIcon;
    /** A page name or an address the hub's navigation takes. */
    page: string;
    /** Words people look for it by, in English and Dutch, next to its label. */
    words: readonly string[];
    /** The line that says what it is for, in the reader's language; a query of three letters or more matches inside it. */
    description?: string;
}

/** What this person has: their More (nothing of it but Help without one), and whether they have the other gated places. */
export interface PlaceAccess {
    more?: MoreAccess | null;
    /** Where Studio opens for them, or null for someone without it. */
    studioPage?: string | null;
    admin?: boolean;
    /** False only for someone who has no projects. */
    projects?: boolean;
}

interface Def {
    id: string;
    key: string;
    label: string;
    where?: 'settings';
    Icon: LucideIcon;
    page: string;
    words: readonly string[];
    needs?: 'projects' | 'admin' | 'meetings';
}

const PLACES: readonly Def[] = [
    { id: 'new-chat', key: 'shell.new_chat', label: 'New chat', Icon: PenLine, page: 'agents', words: ['chat', 'nieuw', 'gesprek', 'bee'] },
    { id: 'agents', key: 'shell.places.agents', label: 'Agents', Icon: Bot, page: '/app/agents', words: ['agent', 'skills', 'assistent', 'vaardigheden'] },
    { id: 'cowork', key: 'shell.places.cowork', label: 'Cowork', Icon: Handshake, page: 'cowork', words: ['assignment', 'opdracht', 'taak', 'schedule', 'planning', 'approval', 'goedkeuring'] },
    { id: 'documents', key: 'shell.places.documents', label: 'Documents', Icon: FileText, page: 'documents', words: ['document', 'template', 'sjabloon', 'notebook', 'spreadsheet', 'presentation', 'presentatie'] },
    { id: 'projects', key: 'shell.places.projects', label: 'Projects', Icon: FolderOpen, page: 'projects', words: ['project', 'team'], needs: 'projects' },
    { id: 'tasks', key: 'my_work.title', label: 'Tasks', Icon: CheckSquare, page: 'tasks', words: ['task', 'tasks', 'taak', 'todo', 'to-do', 'my work', 'mijn werk', 'deadline'], needs: 'projects' },
    // A place of the menu itself (not behind More), for whoever has the right and not the person's own Simple Mode.
    { id: 'meetings', key: 'shell.places.meetings', label: 'Meetings', Icon: Mic, page: 'meetings', words: ['meeting', 'vergadering', 'notes', 'notulen', 'transcript', 'opname', 'record'], needs: 'meetings' },
];

const AFTER_MORE: readonly Def[] = [
    { id: 'more', key: 'more_menu.title', label: 'More', Icon: LayoutGrid, page: 'toolbox', words: ['more', 'meer', 'everything', 'alles', 'apps', 'toolbox', 'overview', 'overzicht'] },
    { id: 'admin', key: 'sidebar.admin_dashboard', label: 'Admin dashboard', Icon: Shield, page: 'admin', words: ['admin', 'beheer', 'dashboard', 'users', 'gebruikers'], needs: 'admin' },
    { id: 'settings', key: 'sidebar.settings', label: 'Settings', Icon: Settings, page: 'settings', words: ['settings', 'instellingen', 'preferences', 'voorkeuren'] },
    { id: 'help', key: 'member_settings.help_title', label: 'Help', where: 'settings', Icon: LifeBuoy, page: 'settings/help_support', words: ['help', 'support', 'hulp', 'contact', 'problem', 'probleem', 'shortcuts', 'sneltoetsen'] },
    { id: 'settings-account', key: 'member_settings.account', label: 'Account', where: 'settings', Icon: UserRound, page: 'settings/preferences', words: ['account', 'password', 'wachtwoord', 'language', 'taal', 'photo', 'foto', 'name', 'naam', 'two-factor', '2fa', 'security', 'beveiliging', 'sign in', 'inloggen'] },
    { id: 'settings-appearance', key: 'settings.appearance', label: 'Appearance', where: 'settings', Icon: Palette, page: 'settings/appearance', words: ['appearance', 'weergave', 'theme', 'thema', 'dark', 'donker', 'light', 'licht', 'contrast', 'colour', 'kleur'] },
    { id: 'settings-memory', key: 'member_settings.bee_privacy', label: 'Memory', where: 'settings', Icon: Lightbulb, page: 'settings/memory', words: ['memory', 'geheugen', 'remember', 'onthouden', 'voice profile', 'stemprofiel', 'privacy'] },
    { id: 'settings-notifications', key: 'settings.notifications', label: 'Notifications', where: 'settings', Icon: Bell, page: 'settings/notifications', words: ['notifications', 'meldingen', 'e-mail', 'email', 'bell', 'bel'] },
    { id: 'settings-connections', key: 'settings.connections', label: 'Connections', where: 'settings', Icon: Link2, page: 'settings/integrations', words: ['connections', 'koppelingen', 'integrations', 'integraties', 'gmail', 'outlook', 'google', 'microsoft', 'nextcloud', 'calendar', 'agenda', 'mail'] },
];

/** Words people look for a place behind More by, in English and Dutch, next to its label. */
const MORE_WORDS: Readonly<Record<MoreId, readonly string[]>> = {
    apps: ['apps', 'applications', 'toepassingen', 'tools'],
    forms: ['form', 'formulier', 'fill in', 'invullen'],
    webpages: ['webpage', 'webpagina', 'page', 'pagina', 'website'],
    approvals: ['approval', 'approve', 'goedkeuring', 'goedkeuren', 'akkoord', 'decide', 'beslissen'],
    learning: ['learn', 'learning center', 'leercentrum', 'leren', 'lessons', 'lessen', 'course', 'cursus', 'training', 'academy', 'uitleg'],
};

const NO_MORE: MoreAccess = { meetings: false, apps: false, forms: false, webpages: false, approvals: false, learning: false, simpleMode: false, isMobile: false };

/** The ones offered before anything is typed: where a member goes most. */
const START_IDS: readonly string[] = ['new-chat', 'documents', 'projects', 'meetings', 'learning', 'cowork', 'settings'];

/** The places this person has, named in their language. What is behind More comes from its own list (morePlaces). */
export function searchPlaces(t: Translate, access: PlaceAccess = {}): SearchPlace[] {
    const { more, studioPage, admin = false, projects = true } = access;
    const has = { admin, projects, meetings: !!more?.meetings && !more.simpleMode };
    const named = (defs: readonly Def[]): SearchPlace[] => defs.filter((d) => !d.needs || has[d.needs]).map(({ id, key, label, where, Icon, page, words }) => ({
        id, label: t(key, label), where: where && t('sidebar.settings', 'Settings'), Icon, page, words,
    }));
    const behindMore = morePlaces(t, more ?? NO_MORE).map(({ id, label, Icon, page }) => ({
        id, label, where: t('more_menu.title', 'More'), Icon, page, words: MORE_WORDS[id],
    }));
    const studio: SearchPlace[] = studioPage ? [{
        id: 'studio', label: t('studio.sidebar_link', 'Studio'), Icon: CodeXml, page: studioPage,
        words: ['studio', 'build', 'bouwen', 'automation', 'automatisering', 'datatable', 'knowledge', 'kennis'],
    }] : [];
    return [...named(PLACES), ...behindMore, ...studio, ...named(AFTER_MORE)];
}

export const startPlaces = (places: readonly SearchPlace[]): SearchPlace[] => START_IDS.flatMap((id) => places.filter((p) => p.id === id));

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/**
 * The places a query names, best first: a label that starts with it, a label that holds it, then one of its words
 * or its description.
 * A query of one letter matches nothing: every place would.
 */
export function matchPlaces(places: readonly SearchPlace[], query: string, limit = 4): SearchPlace[] {
    const q = norm(query);
    if (q.length < 2) return [];
    const scored: { place: SearchPlace; score: number }[] = [];
    for (const place of places) {
        const label = norm(place.label);
        let score = 0;
        if (label.startsWith(q)) score = 3;
        else if (label.includes(q)) score = 2;
        else if (place.words.some((w) => norm(w).startsWith(q) || (q.length >= 4 && q.includes(norm(w)) && norm(w).length >= 4))) score = 1;
        else if (q.length >= 3 && place.description && norm(place.description).includes(q)) score = 1;
        if (score) scored.push({ place, score });
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.place);
}
