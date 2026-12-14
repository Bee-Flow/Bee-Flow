/**
 * /app/cowork: Bee on top (the orb with "Ask Bee", ./CoworkHome.tsx) and the library of assignments under it
 * (./assignments/CoworkLibrary.tsx), and each of Cowork's pages in its place: an assignment (`/app/cowork/<id>`),
 * "Set it up yourself" (`/app/cowork/new`), a shared assignment, Cowork preferences, Teamwork, Templates and the admin
 * rules. What each page shows is ./coworkSheetPanels.ts.
 *
 * A page has an address, so the browser's Back returns to the home and a page can be linked to. The address decides
 * on arrival and whenever it changes; a click sets the page and the address together. The home stays mounted while a
 * page is open (a sentence being written, a set-up in progress and the place in the list are kept); on the way back
 * the focus returns to what opened the page. When a page opens the focus moves to its heading.
 *
 * The introduction plays once per person and ends in a choice of view (./CoworkIntroduction.tsx): with the orb, or
 * advanced (the assignments stand under Bee, and one opens at its tabs instead of at Bee). Later the view is two
 * checked items of the "More" menu, and the introduction one more item, with a way out of it.
 */
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { PageHeader } from '@/ui/PageHeader';
import { ItemPage } from '@/ui/PageTemplates';
import { Skeleton } from '@/ui/Skeleton';
import { useTranslation } from '@/hooks/useTranslation';
import type { CoworkPageProps } from '@/api/cowork.types';
import { saveCoworkView } from '@/api/queries/coworkView';
import { OrbPreferenceContext, useCoworkDisplay, useOrbSize } from './coworkOrbPreference';
import CoworkLibrary, { type CoworkViewChoice } from './assignments/CoworkLibrary';
import { beeTransition } from './beeTransition';
import CoworkHome from './CoworkHome';
import CoworkIntroduction from './CoworkIntroduction';
import { DisplayMode, rememberMode, savedMode, useCoworkMode, type CoworkMode } from './coworkDisplayMode';
import { GuidedPanelContext } from './panels/panelGuidance';
import { COWORK_SHEET_PANELS, pageName, pageOfSegment, pageSegment, samePage, type ComposerSeed, type CoworkSheetPanel, type HomeTransfer } from './coworkSheetPanels';
import { administersOrg } from './coworkViewer';
import useKeepFocus from './useKeepFocus';
import { createPendingBeeDraft, PendingBeeDraft } from './usePendingBeeDraft';
import type { TaskFocus } from './CoworkNeedFrame';
import './coworkViewport.css';
import './coworkHome.css';
import './coworkRoutines.css';
import './coworkAssignment.css';
import './coworkRuns.css';
import './coworkOrbSize.css';

/** The page shown, following the address: it decides on arrival and whenever it changes (Back, Forward, a link). */
function usePageOfAddress(segment: string | null): [CoworkSheetPanel | null, (next: CoworkSheetPanel | null) => void] {
    const [page, setPage] = useState<CoworkSheetPanel | null>(() => pageOfSegment(segment));
    const [linked, setLinked] = useState(segment);
    if (segment !== linked) {
        setLinked(segment);
        const next = pageOfSegment(segment);
        // The page a click just opened keeps what the click said (an assignment opened at its steps).
        if (!samePage(next, page)) setPage(next);
    }
    return [page, setPage];
}

/** The pages that bring their own header (an item page); the others get "Cowork / <name>" around them. */
const OWN_HEADER = new Set<CoworkSheetPanel['kind']>(['task', 'shared', 'new']);

function PanelFrame({ kind, onBack, children }: { kind: CoworkSheetPanel['kind']; onBack: () => void; children: ReactNode }) {
    const { t } = useTranslation();
    if (OWN_HEADER.has(kind)) return <>{children}</>;
    return (
        <ItemPage header={<PageHeader title={pageName(kind, t)} crumbs={[{ label: t('sidebar.cowork', 'Cowork'), onClick: onBack }]} />}>
            <div className="flex flex-col gap-4">{children}</div>
        </ItemPage>
    );
}

/** What is typed to Bee while a page still loads is kept for the page (./usePendingBeeDraft.ts). */
function PendingDraft({ children }: { children: ReactNode }) {
    const [draft] = useState(createPendingBeeDraft);
    return <PendingBeeDraft.Provider value={draft}>{children}</PendingBeeDraft.Provider>;
}

/** The part of the home that scrolls: the library page's own column (ui/PageTemplates.tsx). */
const HOME_SCROLL = '[data-testid="library-page"] > div';
const BEE_INPUT = '#cowork-brief';

function focusHeading(heading: HTMLElement | null | undefined) {
    if (!heading) return;
    if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
}

/**
 * Where the reader was on the home, kept while a page is open: what opened the page gets the focus back, and the
 * column scrolls back to where it stood. What opened it is the control last pressed on the home (`pressed`, since not
 * every browser focuses a button on a click), else what has the focus; the home's heading takes the focus when
 * nothing on the home opened the page (a link), or when what opened it is gone (an entry of the "More" menu).
 */
function useHomePlace(pageKey: string | null) {
    const open = pageKey !== null;
    const root = useRef<HTMLDivElement>(null);
    const place = useRef<{ opener: HTMLElement | null; top: number } | null>(null);
    const lastPressed = useRef<HTMLElement | null>(null);
    const pressed = useCallback((e: MouseEvent<HTMLElement>) => {
        lastPressed.current = e.target instanceof Element ? e.target.closest<HTMLElement>('button, a[href]') : null;
    }, []);
    const remember = useCallback(() => {
        if (place.current) return;
        const active = document.activeElement;
        const focused = active instanceof HTMLElement && active !== document.body ? active : null;
        place.current = { opener: lastPressed.current ?? focused, top: root.current?.querySelector(HOME_SCROLL)?.scrollTop ?? 0 };
    }, []);
    // Before the paint: a page starts at its top, and the home comes back where it was left.
    useLayoutEffect(() => {
        if (open) return;
        const was = place.current;
        if (!was) return;
        place.current = null;
        const column = root.current?.querySelector(HOME_SCROLL);
        if (column) column.scrollTop = was.top;
        if (was.opener?.isConnected) was.opener.focus({ preventScroll: true });
        else focusHeading(root.current?.querySelector<HTMLElement>('[data-testid="library-page"] h1'));
    }, [open, pageKey]);
    // A page the address opened (a link, Forward) is left the same way: to the home's own heading.
    useEffect(() => {
        if (open && !place.current) place.current = { opener: null, top: 0 };
    }, [open]);
    return { root, remember, pressed };
}

/** When a page opens, the focus goes to its heading, as soon as that is there, so a screen reader says where the reader is. */
function usePageHeadingFocus(root: RefObject<HTMLDivElement | null>, pageKey: string | null) {
    const first = useRef(true);
    useEffect(() => {
        if (first.current) { first.current = false; return undefined; }
        const page = root.current;
        if (pageKey === null || !page) return undefined;
        const heading = () => page.querySelector<HTMLElement>('[data-testid="cowork-page-frame"] h1');
        if (heading()) { focusHeading(heading()); return undefined; }
        const watch = new MutationObserver(() => {
            if (!heading()) return;
            watch.disconnect();
            if (document.activeElement === document.body) focusHeading(heading());
        });
        watch.observe(page, { childList: true, subtree: true });
        return () => watch.disconnect();
    }, [pageKey, root]);
}

/** A request Bee passes to the Teamwork page while that page is open keeps the assignment it is about. */
function inheritTeamTask(next: CoworkSheetPanel, current: CoworkSheetPanel | null) {
    if (next.kind !== 'teamwork' || !next.request || current?.kind !== 'teamwork') return next;
    return { ...next, request: { ...next.request, itemId: next.request.itemId ?? current.request?.itemId } };
}

export default function CoworkPage(props: CoworkPageProps) {
    const key = props.user?.id ? 'cowork.2.view.' + props.user.id : '';
    return <CoworkEntry key={key} storageKey={key} {...props} />;
}

// The introduction plays once per person: the chosen view is kept on the server (and in this browser, so a known
// person opens without a round trip). Only someone with no view in either place sees it, or someone who asks to choose again.
function CoworkEntry({ storageKey, ...props }: CoworkPageProps & { storageKey: string }) {
    const [mode, setMode] = useState(() => storageKey ? savedMode(storageKey) : 'orb');
    const [replay, setReplay] = useState(false);
    const { stored, orb } = useCoworkDisplay(storageKey, !mode);
    function choose(value: CoworkMode) {
        rememberMode(storageKey, value);
        void saveCoworkView(value);
        setReplay(false);
        setMode(value);
    }
    const saved = stored.data?.view;
    const known = mode ?? (saved === 'intro' ? null : saved);
    if (!known && stored.isPending) return null;
    return <OrbPreferenceContext.Provider value={orb}>
        {!known ? <CoworkIntroduction choose={choose} /> :
            replay ? <CoworkIntroduction choose={choose} current={known} onClose={() => setReplay(false)} /> :
                <DisplayMode.Provider value={known}><CoworkWorkspace {...props} view={{ choose, watchIntro: () => setReplay(true) }} /></DisplayMode.Provider>}
    </OrbPreferenceContext.Provider>;
}

/** Returning to a page must not submit or refill a question already handed over. */
function takeOnce<T>(initial: T, empty: T) {
    let pending = initial;
    return () => {
        const next = pending;
        pending = empty;
        return next;
    };
}

function CoworkWorkspace({ user = null, initialCoworkId = null, onNavigate, view }: CoworkPageProps & { view: CoworkViewChoice }) {
    const [page, setPage] = usePageOfAddress(initialCoworkId);
    const [seed, setSeed] = useState<ComposerSeed | null>(null);
    const mode = useCoworkMode();
    const orb = useOrbSize();
    const pageKey = page ? pageSegment(page) : null;
    const { root, remember, pressed } = useHomePlace(pageKey);
    usePageHeadingFocus(root, pageKey);
    useKeepFocus(root, pageKey);
    // The home mounts when it is first shown, and then stays: a page opened by its address ("Set it up yourself" with a
    // sentence handed over from chat) is the one that takes what was handed over (./coworkHandedBrief.ts).
    const [homeShown, setHomeShown] = useState(page === null);
    if (!page && !homeShown) setHomeShown(true);

    const open = useCallback((next: CoworkSheetPanel) => {
        remember();
        beeTransition(() => {
            setPage(inheritTeamTask(next, page));
            onNavigate?.(`cowork/${pageSegment(next)}`);
        });
    }, [onNavigate, page, remember, setPage]);
    const close = useCallback(() => {
        beeTransition(() => {
            setPage(null);
            onNavigate?.('cowork');
        });
    }, [onNavigate, setPage]);
    const openTask = useCallback((id: string, focus?: TaskFocus) => open({ kind: 'task', id, ...(focus ? { focus } : {}) }), [open]);
    /** Bee, asked about one assignment on the home: its page opens and takes the question with it, once. */
    const askTask = (id: string, message: string, shared = false) => {
        open({ kind: shared ? 'shared' : 'task', id, takeQuestion: takeOnce(message, '') });
    };
    /**
     * A page hands Bee a sentence (a template's) or a request ("show what needs me"), and goes back to the home. Both
     * change in one go: the request is taken when the home is on screen (./CoworkBeeInput.tsx).
     */
    const fillComposer = useCallback((text: string, action?: HomeTransfer) => {
        const takeAction = action ? takeOnce(action, undefined) : undefined;
        beeTransition(() => {
            setSeed((was) => ({ text, n: (was?.n ?? 0) + 1, takeAction }));
            setPage(null);
            onNavigate?.('cowork');
        });
    }, [onNavigate, setPage]);
    /** "New assignment": Bee sets it up, so her input takes the focus, with a sentence to start from (an example). */
    const askBee = useCallback((sentence?: string) => {
        if (sentence) setSeed((was) => ({ text: sentence, n: (was?.n ?? 0) + 1 }));
        const input = root.current?.querySelector<HTMLTextAreaElement>(BEE_INPUT);
        if (typeof input?.scrollIntoView === 'function') input.scrollIntoView({ block: 'center' });
        input?.focus({ preventScroll: true });
    }, [root]);

    useEffect(() => {
        if (!page && document.activeElement === document.body) root.current?.querySelector<HTMLTextAreaElement>(BEE_INPUT)?.focus({ preventScroll: true });
    }, [page, root]);

    const admin = administersOrg(user);
    const Page = page ? COWORK_SHEET_PANELS[page.kind].component : null;
    return (
        <div ref={root} className="cowork-viewport flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--ui-bg-app)] text-[var(--ui-text)]" data-testid="cowork-page" data-orb={orb}>
            {page && Page && (
                <div key={pageSegment(page)} className="flex h-full min-h-0 flex-col" data-testid="cowork-page-frame">
                    <PanelFrame kind={page.kind} onBack={close}>
                        <Suspense fallback={<div className="p-8"><Skeleton count={4} /></div>}>
                            <PendingDraft>
                                <GuidedPanelContext.Provider value={false}>
                                    <Page panel={page} user={user} close={close} open={open} fillComposer={fillComposer} />
                                </GuidedPanelContext.Provider>
                            </PendingDraft>
                        </Suspense>
                    </PanelFrame>
                </div>
            )}
            {homeShown && (
                <div hidden={!!page} className={page ? 'hidden' : 'cowork-home-frame flex h-full min-h-0 flex-col'} data-dashboard={mode === 'advanced'} onClickCapture={pressed}>
                    <CoworkLibrary admin={admin} onOpenTask={openTask} onOpenPanel={open} onAskBee={askBee} onSetUp={() => open({ kind: 'new' })} view={view} shown={!page} asked={seed?.n ?? 0}
                        bee={<CoworkHome guided listBelow admin={admin} returnHome={close} onAskTask={askTask} onOpenTask={openTask} onOpenPanel={open} seed={seed} />} />
                </div>
            )}
        </div>
    );
}
