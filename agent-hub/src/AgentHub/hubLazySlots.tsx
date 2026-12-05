import { lazy, preloadableLazy } from '../utils/lazyWithReload';

// ── Lazy: admin / studio / notebooks / marketplaces ──────────────────
// Each of these is opened from a modal slot or a separate route. Lazy
// loading saves ~1.2 MB off the initial bundle.
export const AgentDesignerPanel = lazy(() => import('../components/agents/AgentDesignerPanel'));
export const AgentMarketplace = preloadableLazy(() => import('../components/agents/AgentMarketplace'));
// The Skill store, the second shelf of the store the sidebar's "Agents" item opens.
export const SkillStore = lazy(() => import('../components/skills/store/SkillStore'));
export const MemoryPanel = lazy(() => import('../components/knowledge/memory/MemoryPanel'));
export const AdvancedSettings = preloadableLazy(() => import('../pages/AdvancedSettings'));
export const AgentStudio = lazy(() => import('../components/agents/AgentStudio/index'));
export const Studio = preloadableLazy(() => import('../components/admin/Studio'));
export const SkillsPanel = lazy(() => import('../components/skills/SkillsPanel'));
export const CoworkPage = preloadableLazy(() => import('../components/cowork/CoworkPage'));
// The two published directories. They render in this inline slot rather than
// as standalone routes so the app sidebar stays put — arriving at either used
// to leave the user with no navigation but the Back button.
export const AppsHomePage = preloadableLazy(() => import('../pages/apps/AppsHomePage'));
export const FormsHomePage = preloadableLazy(() => import('../pages/forms/FormsHomePage'));
// The Toolbox's Webpages tab and the page it opens (it left Studio).
export const WebpagesPage = preloadableLazy(() => import('../pages/WebpagesPage'));
export const DocumentsPage = preloadableLazy(() => import('../pages/documents/DocumentsPage'));
// Meetings: the meeting library and one meeting, in this inline slot so the
// sidebar stays (it used to swap the whole sidebar for the Studio rail).
export const MeetingsPage = preloadableLazy(() => import('../pages/meeting-notes/MeetingNotesPage'));
// One published form, shown inside the workspace at /app/forms/:token. The very
// same component serves it anonymously at /f/:token — being signed in does not
// change what the form is, only that the sidebar is still there around it.
export const PublicFormPage = lazy(() => import('../pages/PublicFormPage'));
// The admin dashboard, in the main column with the sidebar beside it. Its own chunk: the admin registry's hooks and
// panels never enter the hub's. Not preloaded with the places: most people never open it.
export const AdminDashboard = lazy(() => import('../pages/AdminDashboard'));

/**
 * The pages behind the sidebar's rows (and the Chats/Studio switch), loaded quietly once the app is idle, so the
 * first click on a row opens its page at once instead of flashing a spinner.
 */
const PLACE_PAGES = [AgentMarketplace, CoworkPage, DocumentsPage, MeetingsPage, AppsHomePage, FormsHomePage, WebpagesPage, AdvancedSettings, Studio];

export function preloadPlacePages(extra: ReadonlyArray<{ preload: () => Promise<unknown> }> = []): () => void {
    const run = () => { for (const page of [...PLACE_PAGES, ...extra]) void page.preload(); };
    if (typeof window === 'undefined') return () => undefined;
    if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(run, { timeout: 4000 });
        return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(run, 1500);
    return () => window.clearTimeout(timer);
}

// Shared Suspense fallback — keeps lazy slots from flashing layout shifts.
// Each modal slot already renders inside its own animated container so a
// plain spinner is sufficient.
export function LazyFallback() {
    return (
        <div className="flex items-center justify-center w-full h-full">
            <div className="w-6 h-6 rounded-full border-2 border-[var(--border-default)] border-t-[var(--accent-primary)] animate-spin" />
        </div>
    );
}
