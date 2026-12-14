import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { ArrowLeft } from 'lucide-react';
import CoworkOrb, { HasTaskOrb, type ActivityTone } from '../CoworkOrb';
import type { OrbWork } from '../CoworkOrbSources';
import { LINK_INLINE } from '../coworkUi';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { TaskStatus } from '../coworkTaskStatus';
import type { TaskTab } from './orbViews';
import type { TaskOperation } from './CoworkOperationReview';
import type { SettingRowId } from './coworkTaskSettingsModel';
import useDockHeight from './useDockHeight';

export type OrbView = 'goal' | 'memory' | 'budget' | 'changes' | 'proof' | 'test' | 'compare' | TaskOperation | Exclude<TaskTab, 'settings'> | SettingRowId | 'edit' | 'actions' | 'overview' | 'review' | 'delete';

export const isSetting = (view: OrbView): view is SettingRowId => ['what', 'when', 'uses', 'sends'].includes(view);

/** What is asked before it is done: it has no place of its own in the page. */
const OPERATIONS: ReadonlySet<OrbView> = new Set<OrbView>(['run', 'pause', 'resume', 'delete']);
export const isOperation = (view: OrbView): boolean => OPERATIONS.has(view);

const VIEWS: ReadonlySet<string> = new Set<OrbView>(['goal', 'memory', 'budget', 'changes', 'proof', 'test', 'compare', 'run', 'pause', 'resume', 'result', 'steps', 'people', 'history',
    'what', 'when', 'uses', 'sends', 'edit', 'actions', 'overview', 'review', 'delete']);
export const isOrbView = (value: string): value is OrbView => VIEWS.has(value);

function labels(t: TranslateFn): Record<OrbView, string> {
    return {
        goal: t('cowork_task.target.heading', 'Target to track'),
        memory: t('cowork_task.remembers.heading', 'What it remembers'),
        budget: t('cowork_task.limit.heading', 'Spending limit'),
        changes: t('cowork_task.history.changes', 'Changes'),
        proof: t('cowork_task.history.check', 'Run history check'),
        test: t('cowork_task.steps.test', 'Test, sends nothing'),
        compare: t('cowork_task.steps.compare', 'Compare with last month'),
        run: t('cowork_task.action.run_now', 'Run now'),
        pause: t('cowork_task.action.pause', 'Pause'),
        resume: t('cowork_task.action.resume', 'Resume'),
        delete: t('cowork_task.more.delete', 'Delete this assignment'),
        review: t('cowork_task.moment.review', 'Look and decide'),
        overview: t('cowork_task.trace.back', 'Back to overview'),
        result: t('cowork_task.tabs.result', 'Result'),
        edit: t('cowork_task.edit.task', 'Adjust this assignment'),
        when: t('cowork_task.orb.schedule', 'Schedule'),
        what: t('cowork_home.activity.edit_brief', 'Edit assignment instructions'),
        uses: t('cowork_task.set.uses', 'Uses'),
        sends: t('cowork_task.set.sends', 'Sends to'),
        steps: t('cowork_task.orb.tests', 'Tests and permissions'),
        people: t('cowork_task.people.heading', 'People'),
        history: t('cowork_task.history.heading', 'History'),
        actions: t('cowork_home.activity.task_actions', 'Assignment actions'),
    };
}

interface Props {
    /** What the opened part is called, where that is not its own name. */
    title?: string;
    status: TaskStatus; coworkId: string; view: OrbView; select: (view: OrbView) => void;
    work: OrbWork; composer: ReactNode; live: boolean; thinking: boolean; heading: ReactNode;
    children: ReactNode; t: TranslateFn;
}

/** Detailed results and forms can grow independently of Bee and the conversation. */
function TaskAnchor({ heading, work, tone = 'rest' }: {heading: ReactNode; work: OrbWork; tone?: ActivityTone}) {
    return <div className="cowork-task-anchor">
        <div className="cowork-task-identity">{heading}</div>
        <CoworkOrb work={work} tone={tone} />
    </div>;
}

const focusOn = (el: HTMLElement | null | undefined) => el?.focus({ preventScroll: true });

/**
 * When Bee opens a part of the assignment the focus goes to its heading, so it is read out and Tab goes on from there;
 * back at the orb it goes to what opened it. Someone typing to Bee keeps the box.
 */
function useFocusOfView(root: RefObject<HTMLDivElement | null>, view: string) {
    const was = useRef(view);
    useLayoutEffect(() => {
        const from = was.current;
        was.current = view;
        if (from === view) return;
        const page = root.current;
        if (!page || document.activeElement instanceof HTMLTextAreaElement) return;
        if (view !== 'workspace') focusOn(page.querySelector<HTMLElement>('[data-view-heading]'));
        else focusOn(page.querySelector<HTMLElement>(`[data-opens="${from}"]`) ?? page.querySelector<HTMLElement>('[data-caption]'));
    }, [root, view]);
}

export default function CoworkTaskOrb({ title, status, coworkId, view, select, work, composer, live, thinking, heading, children, t }: Props) {
    const names = labels(t);
    const name = title ?? names[view];
    const root = useRef<HTMLDivElement>(null);
    const workspace = live || view === 'edit' || view === 'overview';
    const scene = workspace ? 'workspace' : view;
    useFocusOfView(root, scene);
    useDockHeight(root);
    return <div ref={root} className={'cowork-task-guided flex flex-col gap-4' + (workspace ? '' : ' is-detail')} data-testid="cowork-task-view" data-status={status} data-view={view} data-item={coworkId}>
        {!workspace && <TaskAnchor heading={heading} work={thinking ? {...work, action: 'thinking'} : work} tone={thinking ? 'thinking' : 'rest'} />}
        <div key={scene} className="cowork-task-scroll">
            {workspace && <div className="cowork-task-identity">{heading}</div>}
            <section aria-label={name} className={workspace ? undefined : 'cowork-detail-content w-full min-w-0 text-left'}>
                {!workspace && <div className="cowork-detail-heading flex flex-wrap items-center justify-between gap-2">
                    <h2 data-view-heading="" tabIndex={-1} className="m-0 text-base font-semibold outline-none">{name}</h2>
                    {!isOperation(view) && <button type="button" className={LINK_INLINE} aria-label={names.overview} title={names.overview} onClick={() => select('overview')}><ArrowLeft aria-hidden="true" size={16}/><span>{names.overview}</span></button>}
                </div>}
                <HasTaskOrb.Provider value={!workspace}>{children}</HasTaskOrb.Provider>
            </section>
        </div>
        {composer}
    </div>;
}
