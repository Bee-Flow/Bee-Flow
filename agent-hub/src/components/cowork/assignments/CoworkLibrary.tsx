/**
 * Cowork home and assignments. The welcome surface previews live and upcoming work.
 *
 *   Bee                   the orb with "Ask Bee" (`bee`, ../CoworkHome.tsx), centred; describing new work is telling Bee
 *   header                "Assignments (n)" (a dot when something needs the member) opens the panel; the "More" menu
 *                         holds Set it up yourself, Templates, Teamwork, Preferences, Approvals, admin rules, and the
 *                         view: Talk to Bee or Advanced
 *
 * The panel (./AssignmentsPanel.tsx) is a drawer on the right. Coming back from what was opened in it, it is open again
 * where it was. In Advanced it is no drawer: it stands on the page, under Bee.
 *
 * "Set it up yourself" is the three-step form (./NewAssignment.tsx).
 */
import { useState, type ReactNode } from 'react';
import { ListChecks } from 'lucide-react';
import { Drawer } from '@/ui/Drawer';
import { Button } from '@/ui/Button';
import { CountBadge } from '@/ui/CountBadge';
import { Menu, type MenuItem } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { useCoworkHome } from '@/api/coworkHome';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import CoworkHomeNotices from '../CoworkHomeNotices';
import { partInAddress, useAddressPart } from '../useAddressPart';
import { useCoworkMode, type CoworkMode } from '../coworkDisplayMode';
import type { TaskFocus } from '../CoworkNeedFrame';
import { pageName, type CoworkSheetPanel } from '../coworkSheetPanels';
import { APPROVALS_PATH, useWork } from '../workCounts';
import { navigate } from '@/router/history';
import HomeActivity, { ActivitySlot } from './HomeActivity';
import AssignmentsPanel, { type LibraryFilter } from './AssignmentsPanel';

/** How Cowork is shown, chosen in the "More" menu. */
export interface CoworkViewChoice {
    choose: (mode: CoworkMode) => void;
    watchIntro: () => void;
}

export interface CoworkLibraryProps {
    admin: boolean;
    /** Bee: the orb with "Ask Bee", in the middle of the page. */
    bee: ReactNode;
    /** The home is on screen (no page is open over it). */
    shown: boolean;
    /** Counts what other pages asked of the home: that then comes instead of the panel. */
    asked: number;
    onOpenTask: (id: string, focus?: TaskFocus) => void;
    onOpenPanel: (panel: CoworkSheetPanel) => void;
    /** "New assignment": Bee's input takes the focus, with a sentence to start from (an example). */
    onAskBee: (sentence?: string) => void;
    /** "Set it up yourself": the three-step form. */
    onSetUp: () => void;
    view: CoworkViewChoice;
}

function viewItems(mode: CoworkMode, view: CoworkViewChoice, t: TranslateFn): MenuItem[] {
    const group = t('cowork_home_flow.view.group', 'View');
    return [
        { id: 'view-orb', group, label: t('cowork_home.intro.talk', 'Talk to Bee'), checked: mode === 'orb', onSelect: () => view.choose('orb') },
        { id: 'view-advanced', group, label: t('cowork_overview.advanced', 'Advanced'), checked: mode === 'advanced', onSelect: () => view.choose('advanced') },
        { id: 'view-intro', group, label: t('cowork_home.tour.replay', 'Watch the intro again'), onSelect: view.watchIntro },
    ];
}

const PANEL_PATH = '/cowork';
const PANEL = 'assignments';

/** The panel's drawer, in the address (`?panel=assignments`): the browser's Back closes it. What was opened from it (an assignment, a shared one) comes back to it, at the same filter. */
function usePanel(shown: boolean, asked: number) {
    const [open, setOpen] = useState(() => partInAddress(PANEL_PATH, 'panel') === PANEL);
    const inAddress = useAddressPart(PANEL_PATH, 'panel', (value) => setOpen(value === PANEL));
    const [filter, setFilter] = useState<LibraryFilter>('all');
    const [query, setQuery] = useState('');
    // What the home was asked by the time the panel was left; null when the panel does not come back.
    const [leftAt, setLeftAt] = useState<number | null>(null);
    useAdjustOnChange([shown], () => {
        if (!shown) return;
        if (leftAt === asked) setOpen(true);
        setLeftAt(null);
    });
    return {
        open, filter, setFilter, query, setQuery,
        show: () => { setOpen(true); inAddress(PANEL, 1); },
        close: () => { setOpen(false); inAddress(null, 0); },
        /** Leave the panel for a page that leads back to it. */
        visit: <A extends unknown[]>(go: (...args: A) => void) => (...args: A) => { setLeftAt(open ? asked : null); setOpen(false); go(...args); },
    };
}

export default function CoworkLibrary({ admin, bee, shown, asked, onOpenTask, onOpenPanel, onAskBee, onSetUp, view }: CoworkLibraryProps) {
    const { t } = useTranslation();
    const mode = useCoworkMode();
    const panel = usePanel(shown, asked);
    const work = useWork();
    const { items, waiting, hasApprovals } = work;
    const home = useCoworkHome().data;
    // Bee's input takes the focus only once the panel has closed: closing gives the focus back to the panel's opener.
    const askBee = (sentence?: string) => { panel.close(); setTimeout(() => onAskBee(sentence), 0); };
    const more: MenuItem[] = [
        { id: 'set-up', label: t('assignments.new.yourself', 'Set it up yourself'), onSelect: onSetUp },
        { id: 'templates', label: pageName('templates', t), onSelect: () => onOpenPanel({ kind: 'templates' }) },
        { id: 'teamwork', label: pageName('teamwork', t), onSelect: () => onOpenPanel({ kind: 'teamwork' }) },
        { id: 'preferences', label: pageName('settings', t), onSelect: () => onOpenPanel({ kind: 'settings' }) },
        // The approvals this person is part of, decided ones too: what waits is a line under "Needs you".
        ...(hasApprovals ? [{ id: 'approvals', label: waiting.otherApprovals > 0 ? t('assignments.approvals.more_count', 'Approvals ({count})', { count: waiting.otherApprovals }) : t('sidebar.approvals', 'Approvals'), onSelect: () => navigate(APPROVALS_PATH) }] : []),
        ...(admin ? [{ id: 'org', label: pageName('org', t), onSelect: () => onOpenPanel({ kind: 'org' }) }] : []),
        ...viewItems(mode, view, t),
    ];
    const assignments = t('assignments.panel.title', 'Assignments');
    const opener = (
        <Button variant="secondary" onClick={panel.show} aria-haspopup="dialog" data-testid="cowork-assignments-button">
            <ListChecks className="min-[380px]:hidden" size={17} aria-hidden="true" />
            <span className="max-[380px]:sr-only">{assignments}</span><CountBadge count={items.length} />
            {waiting.total > 0 && <span className="ml-1 inline-block size-2 rounded-full bg-[var(--ui-accent,var(--ui-text))]" role="img" aria-label={t('cowork_home_flow.needs_dot', 'Something needs you')} data-testid="cowork-waiting-dot" />}
        </Button>
    );
    const onPage = mode === 'advanced';
    const header = <PageHeader className="cowork-library-header" title={t('sidebar.cowork', 'Cowork')} secondary={onPage ? undefined : opener} more={<Menu items={more} />}
        titleHint={t('assignments.description_plain', 'An assignment is a job you give Bee once and Bee then does for you: on a schedule, or when something happens.')} />;
    const list = <AssignmentsPanel query={panel.query} setQuery={panel.setQuery} filter={panel.filter} onFilter={panel.setFilter} onOpenTask={panel.visit(onOpenTask)}
        onOpenShared={panel.visit((id: string) => onOpenPanel({ kind: 'shared', id }))} onAskBee={askBee} onNew={() => askBee()} wide={onPage} />;
    return (
        <LibraryPage header={header}>
            <section aria-label={t('assignments.ask_bee', 'Ask Bee')} className="cowork-hero" data-testid="cowork-bee" data-tour="cowork-composer">
                <ActivitySlot.Provider value={onPage ? null : <HomeActivity work={work} outcomes={home?.outcomes} showAll={() => { panel.setQuery(''); panel.setFilter('all'); panel.show(); }} open={onOpenTask} />}>
                    {bee}
                </ActivitySlot.Provider>
            </section>
            <div className="mb-6 flex flex-col gap-2 empty:hidden"><CoworkHomeNotices budgetPercent={home?.budget?.percent} /></div>
            {onPage ? <div className="mx-auto w-full max-w-[60rem]">{list}</div>
                : <Drawer open={panel.open && shown} onClose={panel.close} title={assignments} size="wide">{list}</Drawer>}
        </LibraryPage>
    );
}
