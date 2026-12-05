/**
 * The sidebar's nav rows as data, each a descriptor NavRow / FlyoutRow render: the places, what this person keeps
 * of More among them, and the way into Studio.
 */
import { Bot, CheckSquare, FileText, FolderOpen, Handshake, Mic } from 'lucide-react';
import type { Place } from './navSelection';
import type { ComponentType, ReactNode } from 'react';
import type { MoreId, MorePlace } from '@/authedApp/morePlaces';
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
interface FlyoutGroup {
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
    /** Meetings' gate (licence and right) and not the person's own Simple Mode. */
    showMeetings: boolean;
}

/**
 * Projects (with Tasks) and Meetings as places of the menu: the licence, the person's feature flag not off, the right
 * to Meetings, and not the person's own Simple Mode. One answer for the sidebar and for Help's pictures of it.
 */
export function placeGates(o: {
    simpleMode: boolean;
    hasLicenseFeature: (feature: string) => boolean;
    projectsFlag?: boolean;
    meetingsRight: boolean;
}): { showProjects: boolean; showMeetings: boolean } {
    return {
        showProjects: !o.simpleMode && o.hasLicenseFeature('projects') && o.projectsFlag !== false,
        showMeetings: !o.simpleMode && o.meetingsRight,
    };
}

/**
 * The places of the Chat side, in this order: the catalogue (Agents), delegation (Cowork), the
 * content members come back for (Documents) and teamwork (Projects). Everything else is under More. New chat and Search are not places:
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
        // My tasks live in the projects, so they share its licence; they are their own place so you find your work in one click.
        ...(o.showProjects ? [place('tasks', t('my_work.title', 'Tasks'), CheckSquare, go(onNavigate, 'tasks'))] : []),
        ...(o.showMeetings ? [place('meetings', t('shell.places.meetings', 'Meetings'), Mic, go(onNavigate, 'meetings'))] : []),
    ];
}

/** What this person keeps of More, as rows under the places. */
export function buildKeptRows(kept: readonly MorePlace[], lit: MoreId | null, onNavigate: Navigate): NavRowItem[] {
    return kept.map(({ id, label, Icon, page }) => ({ key: id, label, icon: Icon, onClick: go(onNavigate, page), active: lit === id }));
}

export interface StudioEntryOptions {
    user: StudioNavUser | null | undefined;
    onNavigate: Navigate;
    currentPage?: string;
    /** Studio sections this person sees; the entry needs both the right and something in it. */
    studioSections: StudioSection[] | null;
}

/** The page Studio opens on for this person, or null for someone who does not build (see buildStudioEntry). */
export function studioEntryPage(user: StudioNavUser | null | undefined, sections: StudioSection[] | null): string | null {
    if (!sections) return null;
    if (isStudioBuilder(user)) return 'studio/start';
    const landing = studioLanding({ user, sections, fallback: null }) as StudioSection | null;
    return landing ? `studio/${landing.urlSegment}` : null;
}

/** Studio as the switch shows it: one way in, whose own rail lists the sections. */
export interface StudioEntry {
    onOpen: () => void;
    active: boolean;
}

/**
 * Studio is a side of the switch. A builder lands on Start, Studio's own first page. Someone who has Studio for a section or two has no Start and lands
 * on the first visible UNLOCKED one (a locked one is a signpost, not a door). Null for someone who does not build.
 */
export function buildStudioEntry(o: StudioEntryOptions): StudioEntry | null {
    const sections = o.studioSections;
    if (!sections) return null;
    return {
        onOpen: () => {
            const page = studioEntryPage(o.user, sections);
            if (page) o.onNavigate?.(page);
        },
        active: o.currentPage === 'studio',
    };
}
