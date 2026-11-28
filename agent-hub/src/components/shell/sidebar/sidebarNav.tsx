/**
 * The sidebar's nav rows as data, each a descriptor NavRow / FlyoutRow render:
 * the six places, the one "Toolbox" row (apps, forms and webpages) for people
 * who have any of them, and the Studio entry of the footer.
 */
import { AppWindow, Bot, ClipboardList, FileText, FolderOpen, Globe, Handshake, LayoutGrid, Mic, Toolbox } from 'lucide-react';
import type { Place } from './navSelection';
import type { ComponentType, ReactNode } from 'react';
import { appAccent } from './sidebarTokens';
import { countFor } from '@/hooks/useStudioCounts';
import type { StudioCounts } from '@/hooks/useStudioCounts';
import { recentForms, rememberFormOpened } from '@/utils/formRecents';
import { STUDIO_RECENT_SOURCES } from '@/utils/studioRecentSources';
import { groupStudioApps, studioLockHint } from '../../admin/Studio/studioApps';
import { studioLanding, studioSectionLabel } from '../../admin/Studio/studioNav';
import type { StudioNavUser } from '../../admin/Studio/studioNav';
import type { StudioNavDescriptor } from '../../admin/Studio/studioGates';
import AppIconJs from '../../icons/AppIcon';
import { kindColorVar } from '../../shared/kindColors';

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
    flyout?: { groups?: Array<{ key: string; label: string; children: NavItem[] }>; children?: NavItem[] };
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
    /** Meetings' gate (licence × programme × use_meeting_notes). */
    showMeetings: boolean;
}

/**
 * The places, in this order: where teamwork lives (Projects), then the two kinds of content members come back
 * for (Meetings, Documents), then delegation (Cowork) and the catalogue
 * (Agents). New chat and Search are not places: they sit above, as a button
 * and a field. Every place works on a phone (MOBILE_ALLOWED_PAGES).
 */
export function buildPlaces(o: PlacesOptions): NavRowItem[] {
    const { t, onNavigate, selected } = o;
    const place = (key: Place, label: string, icon: NavRowItem['icon'], onClick: NavItem['onClick'], badge?: number): NavRowItem => ({
        key, label, icon, onClick, active: selected === key, badge,
    });
    return [
        ...(o.showProjects ? [place('projects', t('shell.places.projects', 'Projects'), FolderOpen, go(onNavigate, 'projects'))] : []),
        ...(o.showMeetings ? [place('meetings', t('shell.places.meetings', 'Meetings'), Mic, go(onNavigate, 'meetings'))] : []),
        place('documents', t('shell.places.documents', 'Documents'), FileText, go(onNavigate, 'documents')),
        place('cowork', t('shell.places.cowork', 'Cowork'), Handshake, go(onNavigate, 'cowork'), o.coworkWaiting),
        place('agents', t('shell.places.agents', 'Agents'), Bot, o.onOpenAgents),
    ];
}

interface StudioRowContext {
    t: Translate;
    locale: string;
    studioCounts: StudioCounts | null | undefined;
    onNavigate: Navigate;
    currentPage?: string;
    studioSection?: string | null;
}

/**
 * One Studio section → one flyout row. The NAME comes from
 * studioNav.studioSectionLabel, shared with the rail; the one-line
 * description from the registry's descKey (runtime modules have none).
 */
function studioFlyoutRow(app: StudioSection, c: StudioRowContext): NavItem {
    const label = studioSectionLabel(app, c.t, c.locale) as string;
    return {
        key: `studio-${app.id}`,
        label,
        desc: app.descKey ? c.t(app.descKey, app.descFallback) : null,
        icon: app.Icon,
        // The glyph wears its kind's colour (Studio Nav artboard); a runtime
        // module has no kind and gets the neutral secondary ink.
        iconColor: app.kind ? kindColorVar(app.kind) : (app.runtime ? 'var(--text-secondary)' : undefined),
        // Absent until the counts poll answers, and for any key the server
        // left out. A runtime module never falls back to its id: one whose id
        // happens to equal a first-party key ('agents', …) would otherwise
        // wear that number.
        count: app.runtime ? countFor(c.studioCounts, app.countKey) : countFor(c.studioCounts, app.countKey || app.id),
        locked: !!app.locked,
        lockHint: app.locked ? studioLockHint(app.locked, c.t) : undefined,
        onClick: go(c.onNavigate, `studio/${app.urlSegment}`),
        active: c.currentPage === 'studio' && c.studioSection === app.id,
        // Sections with a known list source get the second-level "what was I
        // working on" panel; runtime sections and locked ones stay plain rows.
        subKey: (STUDIO_RECENT_SOURCES as Record<string, unknown>)[app.id] && !app.locked ? app.id : undefined,
        subSegment: app.urlSegment,
        subLabel: label,
    };
}

/**
 * Studio — not a place: one compact entry in the sidebar's footer, beside the
 * account, for builders only. A flyout, not a screen: its sections
 * (registry-gated) open from the side panel and each deep-links straight into
 * the shell. The entry's own onClick (the collapsed rail) lands on the first
 * visible UNLOCKED section — a locked row is a signpost, not a door. Grouped,
 * not flat: Build · AI · Bundle for the first-party sections, Add-ons for
 * installed modules (declared in the registry, studioApps.jsx).
 */
function studioNavItem(sections: StudioSection[], user: StudioNavUser | null | undefined, c: StudioRowContext): NavRowItem {
    return {
        key: 'studio',
        label: c.t('studio.sidebar_link', 'Studio'),
        icon: LayoutGrid,
        onClick: () => {
            const landing = studioLanding({ user, sections }) as StudioSection | null;
            if (landing && c.onNavigate) c.onNavigate(`studio/${landing.urlSegment}`);
        },
        active: c.currentPage === 'studio',
        flyout: {
            // A section with its own sidebar row (Documents) is not listed
            // again one hover away.
            groups: groupStudioApps(sections.filter(app => !app.topLevelEntrance)).map(({ category, apps }) => ({
                key: category.id,
                label: c.t(category.labelKey, category.labelFallback),
                children: apps.map(app => studioFlyoutRow(app, c)),
            })),
        },
    };
}

interface PublishedApp { id: string; name?: string; description?: string | null; icon?: string; accentColor?: string }
export interface PublishedForm { id: string; title?: string; description?: string | null; live?: boolean }

const pathIs = (test: (path: string) => boolean) => typeof window !== 'undefined' && test(window.location.pathname);

/** "All apps", then every published app this person can open. */
function appRows(publishedApps: PublishedApp[], t: Translate, onNavigate: Navigate, currentPage?: string): NavItem[] {
    return [
        {
            key: 'apps-all',
            label: t('sidebar.all_apps', 'All apps'),
            desc: t('sidebar.all_apps_desc', 'Browse everything published for you'),
            icon: AppWindow,
            onClick: go(onNavigate, 'apps'),
            active: currentPage === 'apps',
        },
        ...publishedApps.map(app => ({
            key: `app-${app.id}`,
            label: app.name || 'Untitled app',
            desc: app.description || null,
            iconNode: (
                <AppIcon
                    name={app.icon || 'LayoutGrid'}
                    className="w-4 h-4 flex-shrink-0 mt-0.5"
                    style={{ color: appAccent(app.accentColor) }}
                />
            ),
            onClick: go(onNavigate, `apps/${app.id}`),
            active: currentPage === 'appRun' && pathIs(p => p.startsWith(`/app/apps/${app.id}`)),
        })),
    ];
}

/**
 * "All forms", then at most five forms, because an organisation can publish
 * far more than a menu can hold: the ones THIS user opens, most recent first,
 * then newest-published. Rows open the form in this tab: forms are signed-in
 * only now, so /f/<token> is just a redirect back here.
 */
function formRows(publishedForms: PublishedForm[], t: Translate, onNavigate: Navigate, currentPage?: string): NavItem[] {
    return [
        {
            key: 'forms-all',
            label: t('sidebar.all_forms', 'All forms'),
            desc: t('sidebar.all_forms_desc', 'Every form published in your organisation'),
            icon: ClipboardList,
            onClick: go(onNavigate, 'forms'),
            active: currentPage === 'forms',
        },
        ...(recentForms(publishedForms, 5) as PublishedForm[]).map(form => ({
            key: `form-${form.id}`,
            label: form.title || 'Untitled form',
            // A paused or draft automation answers 404 to its visitors,
            // so say so rather than let someone hand out a dead link.
            desc: form.live
                ? (form.description || null)
                : t('sidebar.form_not_live', 'Not live — the automation is paused or still a draft'),
            icon: ClipboardList,
            onClick: () => {
                rememberFormOpened(form.id);
                if (onNavigate) onNavigate(`forms/${form.id}`);
            },
            active: currentPage === 'formView' && pathIs(p => p === `/app/forms/${form.id}`),
        })),
    ];
}

/** "All webpages", then the five this person changed or opened most recently. */
function webpageRows(webpages: SidebarWebpage[], canCreate: boolean, t: Translate, onNavigate: Navigate, currentPage?: string): NavItem[] {
    const recent = [...webpages]
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
        .slice(0, 5);
    return [
        {
            key: 'webpages-all',
            label: t('toolbox.nav.all_webpages', 'All webpages'),
            desc: canCreate
                ? t('toolbox.nav.all_webpages_desc', 'Describe a page and Bee builds it')
                : t('toolbox.nav.shared_webpages_desc', 'The webpages shared with you'),
            icon: Globe,
            onClick: go(onNavigate, 'webpages'),
            active: currentPage === 'webpages' && pathIs(p => p === '/app/toolbox/webpages'),
        },
        ...recent.map(page => ({
            key: `webpage-${page.id}`,
            label: page.name || t('toolbox.webpages.view.untitled', 'Untitled page'),
            desc: (typeof page.tagline === 'string' && page.tagline) || null,
            icon: Globe,
            onClick: go(onNavigate, `webpages/${page.id}`),
            active: currentPage === 'webpages' && pathIs(p => p === `/app/toolbox/webpages/${page.id}`),
        })),
    ];
}

/** The pages behind the Toolbox row: its tabs, an app that runs, a form being filled in, an open webpage. */
const TOOLBOX_PAGES: ReadonlySet<string> = new Set(['toolbox', 'apps', 'appRun', 'forms', 'formView', 'webpages']);

export interface SidebarWebpage { id: string; name?: string; tagline?: unknown; updatedAt?: unknown }

export interface ToolboxNavOptions {
    t: Translate;
    onNavigate: Navigate;
    currentPage?: string;
    /** app_studio + use_apps, and at least one published app to open. */
    publishedApps: PublishedApp[] | null;
    /** Forms visible, use_forms, a published form, and not a phone. */
    publishedForms: PublishedForm[] | null;
    /** The webpages licence, and either a page to open or the right to make one; not on a phone. */
    webpages: { rows: SidebarWebpage[]; canCreate: boolean } | null;
}

/**
 * Toolbox — ONE row for what was made to be used: the published apps, the
 * forms and the webpages (each a tab of the Toolbox page), only for someone
 * who has one of them; null otherwise. Its panel lists them under a heading
 * each when there is more than one kind. The row's own onClick (the collapsed
 * rail, a phone) opens the first tab they have.
 */
export function buildToolboxNav(o: ToolboxNavOptions): NavRowItem | null {
    const { t, onNavigate, currentPage } = o;
    const kinds = [
        o.publishedApps && { key: 'apps', page: 'apps', label: t('toolbox.tab.apps', 'Apps'), children: appRows(o.publishedApps, t, onNavigate, currentPage) },
        o.publishedForms && { key: 'forms', page: 'forms', label: t('toolbox.tab.forms', 'Forms'), children: formRows(o.publishedForms, t, onNavigate, currentPage) },
        o.webpages && { key: 'webpages', page: 'webpages', label: t('toolbox.tab.webpages', 'Webpages'), children: webpageRows(o.webpages.rows, o.webpages.canCreate, t, onNavigate, currentPage) },
    ].filter((k): k is { key: string; page: string; label: string; children: NavItem[] } => !!k);
    if (kinds.length === 0) return null;
    const flyout: NavRowItem['flyout'] = kinds.length > 1
        ? { groups: kinds.map(({ key, label, children }) => ({ key, label, children })) }
        : { children: kinds[0].children };
    return {
        key: 'toolbox',
        label: t('toolbox.title', 'Toolbox'),
        icon: Toolbox,
        onClick: go(onNavigate, kinds[0].page),
        active: !!currentPage && TOOLBOX_PAGES.has(currentPage),
        flyout,
    };
}

export interface StudioEntryOptions extends StudioRowContext {
    user: StudioNavUser | null | undefined;
    /** Studio sections this person sees; the entry needs both the right and something in it. */
    studioSections: StudioSection[] | null;
}

/** The footer's Studio entry, or null for someone who does not build. */
export function buildStudioEntry(o: StudioEntryOptions): NavRowItem | null {
    return o.studioSections ? studioNavItem(o.studioSections, o.user, o) : null;
}
