/**
 * /app/cowork: the Cowork library (./assignments/CoworkLibrary.tsx), and each of its pages in its place: an assignment
 * (`/app/cowork/<id>`), "New assignment" (`/app/cowork/new`), a shared assignment, Cowork preferences, Teamwork,
 * Templates and the admin rules. What each page shows is ./coworkSheetPanels.ts.
 *
 * A page has an address, so the browser's Back returns to the library and a page can be linked to. The address decides
 * on arrival and whenever it changes; a click sets the page and the address together. When a page opens the focus
 * moves to its heading.
 */
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { PageHeader } from '@/ui/PageHeader';
import { ItemPage } from '@/ui/PageTemplates';
import { Skeleton } from '@/ui/Skeleton';
import { useTranslation } from '@/hooks/useTranslation';
import type { CoworkPageProps } from '@/api/cowork.types';
import CoworkLibrary from './assignments/CoworkLibrary';
import { handBrief } from './coworkHandedBrief';
import { GuidedPanelContext } from './panels/panelGuidance';
import { COWORK_SHEET_PANELS, pageName, pageOfSegment, pageSegment, samePage, type CoworkSheetPanel } from './coworkSheetPanels';
import { administersOrg } from './coworkViewer';
import type { TaskFocus } from './CoworkNeedFrame';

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

/** When a page (or the library) opens, the focus goes to its heading, so a screen reader says where the reader is. */
function useFocusHeading(key: string) {
    const root = useRef<HTMLDivElement>(null);
    const first = useRef(true);
    useEffect(() => {
        if (first.current) { first.current = false; return; }
        const heading = root.current?.querySelector<HTMLElement>('h1');
        if (!heading) return;
        if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
    }, [key]);
    return root;
}

export default function CoworkPage({ user = null, initialCoworkId = null, onNavigate }: CoworkPageProps) {
    const [page, setPage] = usePageOfAddress(initialCoworkId);
    const root = useFocusHeading(page ? pageSegment(page) : '');

    const open = useCallback((next: CoworkSheetPanel) => {
        setPage(next);
        onNavigate?.(`cowork/${pageSegment(next)}`);
    }, [onNavigate, setPage]);
    const close = useCallback(() => {
        setPage(null);
        onNavigate?.('cowork');
    }, [onNavigate, setPage]);
    /** "New assignment", with a sentence to start from: it is read at once, so the page opens at its review. */
    const startNew = useCallback((sentence?: string) => {
        if (sentence) handBrief(sentence);
        open({ kind: 'new' });
    }, [open]);
    const openTask = useCallback((id: string, focus?: TaskFocus) => open({ kind: 'task', id, ...(focus ? { focus } : {}) }), [open]);

    const Page = page ? COWORK_SHEET_PANELS[page.kind].component : null;
    return (
        <div ref={root} className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--ui-bg-app)] text-[var(--ui-text)]" data-testid="cowork-page">
            {page && Page ? (
                <div key={pageSegment(page)} className="flex h-full min-h-0 flex-col" data-testid="cowork-page-frame">
                    <PanelFrame kind={page.kind} onBack={close}>
                        <Suspense fallback={<div className="p-8"><Skeleton count={4} /></div>}>
                            <GuidedPanelContext.Provider value={false}>
                                <Page panel={page} user={user} close={close} open={open} fillComposer={(text) => startNew(text)} />
                            </GuidedPanelContext.Provider>
                        </Suspense>
                    </PanelFrame>
                </div>
            ) : (
                <CoworkLibrary admin={administersOrg(user)} onOpenTask={openTask} onOpenPanel={open} onNew={startNew} />
            )}
        </div>
    );
}
