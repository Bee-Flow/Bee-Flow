import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { CoworkItem } from '@/api/cowork.types';
import type { PlanState, PlanTryStep } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import CoworkActivity from '../CoworkActivity';
import type { OrbWork } from '../CoworkOrbSources';
import CoworkStepRail from './CoworkStepRail';
import MomentActions, { type MomentDoes } from './MomentActions';
import ProposalReview from './ProposalReview';
import { inRunOrder, planSteps } from './coworkTaskModel';
import type { TaskMoment } from './taskMoment';
import type { TaskConversation } from './useTaskConversation';

interface Props {
    item: CoworkItem; plan?: PlanState; chat: TaskConversation;
    moment: TaskMoment; does: MomentDoes;
    /** What is on the go, in place of the orb at rest. */
    live?: (actions: ReactNode) => ReactNode;
    /** The step that runs or is tested now; the one the last run or test stopped at. */
    active?: string; stopped?: string; issue?: string;
    progress?: PlanTryStep[];
    t: TranslateFn;
}

function orbWork({ item, plan, chat }: Props, thinking: boolean): OrbWork {
    const draft = plan?.draft;
    const flow = draft ? inRunOrder(draft.view.steps, draft.view.runOrder) : [];
    const focus = flow.findIndex(step => step.id === chat.selected.at(-1));
    return { flow, apps: item.enabledApps, focus: focus < 0 ? undefined : focus, action: thinking ? 'thinking' : 'rest' };
}

function StepList({ rows, review, active, stopped, issue, progress, chat, live, t }: Props & { rows: ReturnType<typeof planSteps>; review: boolean }) {
    const [expanded, setExpanded] = useState(false);
    const railId = useId();
    return <>
        {review && <button type="button" className="cowork-step-disclosure" aria-expanded={expanded} aria-controls={railId} onClick={() => setExpanded(!expanded)}>
            {t('cowork_task.steps.heading', 'Steps')}<ChevronDown size={15} aria-hidden="true" />
        </button>}
        <div id={railId}><CoworkStepRail steps={rows} selected={chat.selected} onSelect={chat.pick} disabled={chat.dialog.isPending} active={active} stopped={stopped} issue={issue} progress={progress} hint={!live} t={t} /></div>
    </>;
}

/** What had the focus is gone with what it was about (a button that did its work): the line that now holds takes it. */
function useFocusKept(now: string) {
    const caption = useRef<HTMLDivElement>(null);
    const was = useRef(now);
    useLayoutEffect(() => {
        if (was.current === now) return;
        was.current = now;
        if (document.activeElement === document.body) caption.current?.focus({ preventScroll: true });
    }, [now]);
    return caption;
}

/** Bee with the assignment: what it is at, the one next step right under that line, and its steps beside her. */
export default function CoworkOrbWorkspace(props: Props) {
    const { plan, live, chat, moment, does, t } = props;
    const rows = plan ? planSteps(plan, t) : [];
    const thinking = moment.kind === 'asking';
    const review = !!chat.proposal && !live && !chat.deciding;
    const caption = useFocusKept(moment.kind);
    const steps = rows.length > 0;
    // What is decided on the page already (the change under the orb, the question in the conversation) is not asked twice.
    const asked = review || moment.kind === 'pending';
    // Keep a secondary retry next to the report it belongs to. Run now is already in the header here.
    const actions = <>
        {moment.evidence && <p className="cowork-moment-evidence">{moment.evidence}</p>}
        <MomentActions moment={{ ...moment, more: moment.more.filter(action => action.do !== 'run') }} does={does} hidePrimary={asked} t={t} />
    </>;
    return <>
        <div className={'cowork-orb-workspace' + (steps ? ' has-steps' : '') + (review ? ' is-review' : '')}>
            <div ref={caption} data-caption="" tabIndex={-1} className="min-w-0 outline-none" data-moment={moment.kind}>
                {live ? live(actions) : <CoworkActivity captionAbove captionAction={actions} message={moment.message} tone={thinking ? 'thinking' : 'rest'} work={orbWork(props, thinking)} />}
            </div>
            {steps && <div className="cowork-workspace-steps flex flex-col gap-4"><StepList {...props} rows={rows} review={review} /></div>}
        </div>
        {review && <ProposalReview chat={chat} draft={plan?.draft} t={t} />}
    </>;
}
