// The places of the menu, for the search: typing "settings" finds Settings, "wachtwoord" finds Account (Tom,
// 2026-11-30: the search found chats that mentioned settings and not the page itself). One list for the start of the
// overlay ("Go to") and for the matches above the results.
import { Bell, Bot, BookOpen, ClipboardList, FileText, FolderOpen, Handshake, Home, LayoutGrid, LifeBuoy, Lightbulb, Link2, type LucideIcon, Mic, Palette, PenLine, Settings, UserRound } from 'lucide-react';

type Translate = (key: string, fallback?: string) => string;

export interface SearchPlace {
    id: string;
    label: string;
    /** Where it is, when its name alone does not say ("Settings", "Apps"). */
    where?: string;
    Icon: LucideIcon;
    /** A page name or an address the hub's navigation takes. */
    page: string;
    /** Words people look for it by, in English and Dutch, next to its label. */
    words: readonly string[];
}

/** What of the gated sides this person has. */
export interface PlaceAccess {
    apps?: boolean;
    forms?: boolean;
    meetings?: boolean;
    studio?: boolean;
}

interface Def {
    id: string;
    key: string;
    label: string;
    where?: 'settings' | 'apps';
    Icon: LucideIcon;
    page: string;
    words: readonly string[];
    needs?: keyof PlaceAccess;
}

const DEFS: readonly Def[] = [
    { id: 'new-chat', key: 'shell.new_chat', label: 'New chat', Icon: PenLine, page: 'agents', words: ['chat', 'nieuw', 'gesprek', 'bee'] },
    { id: 'agents', key: 'shell.places.agents', label: 'Agents', Icon: Bot, page: '/app/agents', words: ['agent', 'skills', 'assistent', 'vaardigheden'] },
    { id: 'cowork', key: 'shell.places.cowork', label: 'Cowork', Icon: Handshake, page: 'cowork', words: ['assignment', 'opdracht', 'taak', 'schedule', 'planning', 'approval', 'goedkeuring'] },
    { id: 'documents', key: 'shell.places.documents', label: 'Documents', Icon: FileText, page: 'documents', words: ['document', 'template', 'sjabloon', 'notebook', 'spreadsheet', 'presentation', 'presentatie'] },
    { id: 'projects', key: 'shell.places.projects', label: 'Projects', Icon: FolderOpen, page: 'projects', words: ['project', 'tasks', 'taken', 'team'] },
    { id: 'apps', key: 'toolbox.title', label: 'Apps', Icon: LayoutGrid, page: 'toolbox', words: ['apps', 'applications', 'toepassingen', 'forms', 'formulieren', 'webpages'], needs: 'apps' },
    { id: 'forms', key: 'toolbox.tab.forms', label: 'Forms', where: 'apps', Icon: ClipboardList, page: 'forms', words: ['form', 'formulier'], needs: 'forms' },
    { id: 'meetings', key: 'shell.places.meetings', label: 'Meetings', where: 'apps', Icon: Mic, page: 'meetings', words: ['meeting', 'vergadering', 'notes', 'notulen', 'transcript', 'opname', 'record'], needs: 'meetings' },
    { id: 'studio', key: 'studio.sidebar_link', label: 'Studio', Icon: Home, page: 'studio/start', words: ['studio', 'build', 'bouwen', 'automation', 'automatisering', 'datatable', 'knowledge', 'kennis'], needs: 'studio' },
    { id: 'settings', key: 'sidebar.settings', label: 'Settings', Icon: Settings, page: 'settings', words: ['settings', 'instellingen', 'preferences', 'voorkeuren'] },
    { id: 'settings-account', key: 'member_settings.account', label: 'Account', where: 'settings', Icon: UserRound, page: 'settings/preferences', words: ['account', 'password', 'wachtwoord', 'language', 'taal', 'photo', 'foto', 'name', 'naam', 'two-factor', '2fa', 'security', 'beveiliging', 'sign in', 'inloggen'] },
    { id: 'settings-appearance', key: 'settings.appearance', label: 'Appearance', where: 'settings', Icon: Palette, page: 'settings/appearance', words: ['appearance', 'weergave', 'theme', 'thema', 'dark', 'donker', 'light', 'licht', 'contrast', 'colour', 'kleur'] },
    { id: 'settings-memory', key: 'member_settings.bee_privacy', label: 'Memory', where: 'settings', Icon: Lightbulb, page: 'settings/memory', words: ['memory', 'geheugen', 'remember', 'onthouden', 'voice profile', 'stemprofiel', 'privacy'] },
    { id: 'settings-notifications', key: 'settings.notifications', label: 'Notifications', where: 'settings', Icon: Bell, page: 'settings/notifications', words: ['notifications', 'meldingen', 'e-mail', 'email', 'bell', 'bel'] },
    { id: 'settings-connections', key: 'settings.connections', label: 'Connections', where: 'settings', Icon: Link2, page: 'settings/integrations', words: ['connections', 'koppelingen', 'integrations', 'integraties', 'gmail', 'outlook', 'google', 'microsoft', 'nextcloud', 'calendar', 'agenda', 'mail'] },
    { id: 'help', key: 'member_settings.help_title', label: 'Help', where: 'settings', Icon: LifeBuoy, page: 'settings/help_support', words: ['help', 'support', 'hulp', 'contact', 'problem', 'probleem', 'shortcuts', 'sneltoetsen'] },
    { id: 'learn', key: 'shell.learn', label: 'Learn', Icon: BookOpen, page: 'settings/learning', words: ['learn', 'leren', 'lessons', 'lessen', 'course', 'cursus', 'training'] },
];

/** The ones offered before anything is typed: where a member goes most. */
const START_IDS: readonly string[] = ['new-chat', 'documents', 'projects', 'cowork', 'settings'];

/** The places this person has, named in their language. */
export function searchPlaces(t: Translate, access: PlaceAccess = {}): SearchPlace[] {
    const where = { settings: t('sidebar.settings', 'Settings'), apps: t('toolbox.title', 'Apps') };
    return DEFS.filter((d) => !d.needs || !!access[d.needs]).map((d) => ({
        id: d.id, label: t(d.key, d.label), where: d.where ? where[d.where] : undefined, Icon: d.Icon, page: d.page, words: d.words,
    }));
}

export const startPlaces = (places: readonly SearchPlace[]): SearchPlace[] => START_IDS.flatMap((id) => places.filter((p) => p.id === id));

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/**
 * The places a query names, best first: a label that starts with it, a label that holds it, then one of its words.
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
        if (score) scored.push({ place, score });
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.place);
}
