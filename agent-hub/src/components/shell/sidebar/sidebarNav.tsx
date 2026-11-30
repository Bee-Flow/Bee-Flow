/**
 * The sidebar's nav rows as data, each a descriptor NavRow / FlyoutRow render:
 * the places, the one "Apps" row (applications, forms and webpages; the Toolbox until 2026-11-29) for people who
 * have any of them, and the Studio line of the profile menu.
 */
import { Bot, FileText, FolderOpen, Handshake } from 'lucide-react';
import type { Place } from './navSelection';
import type { ComponentType, ReactNode } from 'react';
import { isStudioBuilder, studioLanding } from '../../admin/Studio/studioNav';
import type { StudioNavUser } from '../../admin/Studio/studioNav';
import type { StudioNavDescriptor } from '../../admin/Studio/studioGates';

type Translate = (key: string, fallback?: string) => string;
type Navigate = ((path: string) => void) | null | undefined;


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

export interface PublishedForm { id: string; title?: string; description?: string | null; live?: boolean }

/** The pages of the Apps side (sidebar/appsWorkspace.tsx): its tabs, an app that runs, a form being filled in, a webpage. */
export const TOOLBOX_PAGES: ReadonlySet<string> = new Set(['toolbox', 'apps', 'appRun', 'forms', 'formView', 'webpages']);

export interface SidebarWebpage { id: string; name?: string; tagline?: unknown; updatedAt?: unknown }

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
 * Studio is a side of the switch. A builder lands on Start, Studio's own first page (Tom, 2026-11-30: the switch
 * opened whichever section came first, Agents). Someone who has Studio for a section or two has no Start and lands
 * on the first visible UNLOCKED one (a locked one is a signpost, not a door). Null for someone who does not build.
 */
export function buildStudioEntry(o: StudioEntryOptions): StudioEntry | null {
    const sections = o.studioSections;
    if (!sections) return null;
    return {
        onOpen: () => {
            if (isStudioBuilder(o.user)) { o.onNavigate?.('studio/start'); return; }
            const landing = studioLanding({ user: o.user, sections, fallback: null }) as StudioSection | null;
            if (landing && o.onNavigate) o.onNavigate(`studio/${landing.urlSegment}`);
        },
        active: o.currentPage === 'studio',
    };
}
