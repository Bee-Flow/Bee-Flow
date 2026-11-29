/**
 * The sidebar's nav rows as data, each a descriptor NavRow / FlyoutRow render:
 * the places, the one "Apps" row (applications, forms and webpages; the Toolbox until 2026-11-29) for people who
 * have any of them, and the Studio line of the profile menu.
 */
import { Bot, ClipboardList, FileText, FolderOpen, Globe, Handshake, LayoutGrid } from 'lucide-react';
import type { Place } from './navSelection';
import type { ComponentType, ReactNode } from 'react';
import { ICON_IDLE } from './sidebarTokens';
import { recentForms, rememberFormOpened } from '@/utils/formRecents';
import { studioLanding } from '../../admin/Studio/studioNav';
import type { StudioNavUser } from '../../admin/Studio/studioNav';
import type { StudioNavDescriptor } from '../../admin/Studio/studioGates';
import AppIconJs from '../../icons/AppIcon';

type Translate = (key: string, fallback?: string) => string;
type Navigate = ((path: string) => void) | null | undefined;

const AppIcon = AppIconJs;

/** One row descriptor, as NavRow and FlyoutRow read it. */
export interface NavItem {
    key: string;
    label: string;
    desc?: string | null;
    icon?: ComponentType<{ className?: string; strokeWidth?: number }>;
    iconNode?: ReactNode;
    iconColor?: string;
    onClick?: (() => void) | null;
    active?: boolean;
    badge?: number;
    count?: number;
    locked?: boolean;
    lockHint?: string;
    subKey?: string;
    subSegment?: string;
    subLabel?: string;
    flyout?: { groups?: FlyoutGroup[]; children?: NavItem[] };
}

/** One heading in a flyout panel; `all` is the quiet "Show all" link beside it. */
export interface FlyoutGroup {
    key: string;
    label: string;
    children: NavItem[];
    all?: { label: string; ariaLabel: string; onClick: () => void; active?: boolean };
}

type FlyoutGroups = NonNullable<NavItem['flyout']>['groups'];

/** A top-level nav row as NavRow draws it: it always has an icon, and a flyout lists groups or a flat list. */
export interface NavRowItem extends NavItem {
    icon: NonNullable<NavItem['icon']>;
    primary?: boolean;
    kbd?: string;
    flyout?: { groups: NonNullable<FlyoutGroups>; children?: undefined } | { groups?: undefined; children: NavItem[] };
}

/** A Studio section descriptor, as the registry (studioApps.jsx) declares it. */
interface StudioSection {
    id: string;
    gate: StudioNavDescriptor['gate'];
    urlSegment: string;
    Icon?: NavItem['icon'];
    kind?: string;
    runtime?: boolean;
    countKey?: string;
    locked?: string | false | null;
    descKey?: string;
    descFallback?: string;
    category?: string;
    topLevelEntrance?: boolean;
}

const go = (onNavigate: Navigate, path: string) => () => onNavigate && onNavigate(path);

export interface PlacesOptions {
    t: Translate;
    onNavigate: Navigate;
    /** The one selected place (navSelection.selectedPlace). */
    selected: Place | null;
    /** Opens the Agents page (it keeps its own address, /app/agents). */
    onOpenAgents?: (() => void) | null;
    /** What waits for this person (assignments and approvals): the only count on a place. */
    coworkWaiting: number;
    /** Projects' gate (licence and the person's feature flag). */
    showProjects: boolean;
}

/**
 * The places of the Chat side, in this order (Tom, 2026-11-29): the catalogue (Agents), delegation (Cowork), the
 * content members come back for (Documents) and teamwork (Projects). Meetings is on the Apps side (appsWorkspace.tsx). New chat and Search are not places:
 * they sit above, as a button and a field. Every place works on a phone (MOBILE_ALLOWED_PAGES).
 */
export function buildPlaces(o: PlacesOptions): NavRowItem[] {
    const { t, onNavigate, selected } = o;
    const place = (key: Place, label: string, icon: NavRowItem['icon'], onClick: NavItem['onClick'], badge?: number): NavRowItem => ({
        key, label, icon, onClick, active: selected === key, badge,
    });
    return [
        place('agents', t('shell.places.agents', 'Agents'), Bot, o.onOpenAgents),
        place('cowork', t('shell.places.cowork', 'Cowork'), Handshake, go(onNavigate, 'cowork'), o.coworkWaiting),
        place('documents', t('shell.places.documents', 'Documents'), FileText, go(onNavigate, 'documents')),
        ...(o.showProjects ? [place('projects', t('shell.places.projects', 'Projects'), FolderOpen, go(onNavigate, 'projects'))] : []),
    ];
}

interface PublishedApp { id: string; name?: string; description?: string | null; icon?: string; accentColor?: string }
export interface PublishedForm { id: string; title?: string; description?: string | null; live?: boolean }

const pathIs = (test: (path: string) => boolean) => typeof window !== 'undefined' && test(window.location.pathname);

/**
 * How many items a Toolbox group lists (Tom, 2026-11-29: the panel had grown cluttered). The rest is one
 * "Show all" away, in the group's heading; names only, no descriptions, every icon in the same muted ink.
 */
export const TOOLBOX_GROUP_LIMIT = 4;

/** The first published apps this person can open. */
function appRows(publishedApps: PublishedApp[], onNavigate: Navigate, currentPage: string | undefined, limit: number): NavItem[] {
    return publishedApps.slice(0, limit).map(app => ({
        key: `app-${app.id}`,
        label: app.name || 'Untitled app',
        iconNode: <AppIcon name={app.icon || 'LayoutGrid'} className={`w-4 h-4 flex-shrink-0 mt-0.5 ${ICON_IDLE}`} />,
        onClick: go(onNavigate, `apps/${app.id}`),
        active: currentPage === 'appRun' && pathIs(p => p.startsWith(`/app/apps/${app.id}`)),
    }));
}

/**
 * The forms THIS user opens, most recent first, then newest-published, because an organisation can publish
 * far more than a menu can hold. Rows open the form in this tab: forms are signed-in only now, so
 * /f/<token> is just a redirect back here.
 */
function formRows(publishedForms: PublishedForm[], t: Translate, onNavigate: Navigate, currentPage: string | undefined, limit: number): NavItem[] {
    return (recentForms(publishedForms, limit) as PublishedForm[]).map(form => ({
        key: `form-${form.id}`,
        label: form.title || 'Untitled form',
        // A paused or draft automation answers 404 to its visitors, so say so rather than let someone hand out a dead link.
        desc: form.live ? null : t('toolbox.nav.form_not_live', 'Not live'),
        icon: ClipboardList,
        onClick: () => {
            rememberFormOpened(form.id);
            if (onNavigate) onNavigate(`forms/${form.id}`);
        },
        active: currentPage === 'formView' && pathIs(p => p === `/app/forms/${form.id}`),
    }));
}

/** The webpages this person changed or opened most recently; with none yet, one line that says how to make one. */
function webpageRows({ rows: webpages, canCreate }: { rows: SidebarWebpage[]; canCreate: boolean }, t: Translate, onNavigate: Navigate, currentPage: string | undefined, limit: number): NavItem[] {
    if (webpages.length === 0) {
        return canCreate
            ? [{ key: 'webpages-new', label: t('toolbox.nav.all_webpages_desc', 'Describe a page and Bee builds it'), icon: Globe, onClick: go(onNavigate, 'webpages') }]
            : [];
    }
    return [...webpages]
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
        .slice(0, limit)
        .map(page => ({
            key: `webpage-${page.id}`,
            label: page.name || t('toolbox.webpages.view.untitled', 'Untitled page'),
            icon: Globe,
            onClick: go(onNavigate, `webpages/${page.id}`),
            active: currentPage === 'webpages' && pathIs(p => p === `/app/toolbox/webpages/${page.id}`),
        }));
}

/** The pages behind the Toolbox row: its tabs, an app that runs, a form being filled in, an open webpage. */
export const TOOLBOX_PAGES: ReadonlySet<string> = new Set(['toolbox', 'apps', 'appRun', 'forms', 'formView', 'webpages']);

export interface SidebarWebpage { id: string; name?: string; tagline?: unknown; updatedAt?: unknown }

interface ToolboxNavOptions {
    t: Translate;
    onNavigate: Navigate;
    currentPage?: string;
    /** app_studio + use_apps, and at least one published app to open. */
    publishedApps: PublishedApp[] | null;
    /** Forms visible, use_forms, a published form, and not a phone. */
    publishedForms: PublishedForm[] | null;
    /** The webpages licence, and either a page to open or the right to make one; not on a phone. */
    webpages: { rows: SidebarWebpage[]; canCreate: boolean } | null;
    /** How many of each kind are listed (the rest is behind "Show all"). */
    limit?: number;
}

/**
 * Apps (the Toolbox row) — ONE row for what was made to be used: the published apps, the
 * forms and the webpages (each a tab of the Toolbox page), only for someone
 * who has one of them; null otherwise. Its panel lists a few of each under a
 * heading, with "Show all" beside it for the tab. The row's own onClick (the
 * collapsed rail, a phone) opens the first tab they have.
 */
export function buildToolboxNav(o: ToolboxNavOptions): NavRowItem | null {
    const { t, onNavigate, currentPage } = o;
    const limit = o.limit ?? TOOLBOX_GROUP_LIMIT;
    const showAll = t('toolbox.nav.show_all', 'Show all');
    const kind = (key: string, page: string, label: string, children: NavItem[], onPage: boolean): FlyoutGroup & { page: string } => ({
        key, page, label, children,
        all: { label: showAll, ariaLabel: `${showAll}: ${label}`, onClick: go(onNavigate, page), active: onPage },
    });
    const kinds = [
        o.publishedApps && kind('apps', 'apps', t('toolbox.tab.apps', 'Applications'), appRows(o.publishedApps, onNavigate, currentPage, limit), currentPage === 'apps'),
        o.publishedForms && kind('forms', 'forms', t('toolbox.tab.forms', 'Forms'), formRows(o.publishedForms, t, onNavigate, currentPage, limit), currentPage === 'forms'),
        o.webpages && kind('webpages', 'webpages', t('toolbox.tab.webpages', 'Webpages'), webpageRows(o.webpages, t, onNavigate, currentPage, limit), currentPage === 'webpages' && pathIs(p => p === '/app/toolbox/webpages')),
    ].filter((k): k is FlyoutGroup & { page: string } => !!k);
    if (kinds.length === 0) return null;
    return {
        key: 'toolbox',
        label: t('toolbox.title', 'Apps'),
        icon: LayoutGrid,
        onClick: go(onNavigate, kinds[0].page),
        active: !!currentPage && TOOLBOX_PAGES.has(currentPage),
        // Always a heading per kind, even for one kind: the heading carries the way to everything else.
        flyout: { groups: kinds.map(({ key, label, children, all }) => ({ key, label, children, all })) },
    };
}

export interface StudioEntryOptions {
    user: StudioNavUser | null | undefined;
    onNavigate: Navigate;
    currentPage?: string;
    /** Studio sections this person sees; the entry needs both the right and something in it. */
    studioSections: StudioSection[] | null;
}

/** Studio as the profile menu shows it: one line that opens Studio, whose own rail lists the sections. */
export interface StudioEntry {
    onOpen: () => void;
    active: boolean;
}

/**
 * Studio is not a place and has no button of its own any more (Tom, 2026-11-29): it is a line in the profile
 * menu, for builders only. It lands on the first visible UNLOCKED section (a locked one is a signpost, not a
 * door); the Studio rail then lists every section. Null for someone who does not build.
 */
export function buildStudioEntry(o: StudioEntryOptions): StudioEntry | null {
    const sections = o.studioSections;
    if (!sections) return null;
    return {
        onOpen: () => {
            const landing = studioLanding({ user: o.user, sections, fallback: null }) as StudioSection | null;
            if (landing && o.onNavigate) o.onNavigate(`studio/${landing.urlSegment}`);
        },
        active: o.currentPage === 'studio',
    };
}
