/**
 * The set-up of a new assignment on the home (./useTaskSetup.ts): what was asked, what Bee is doing for it now, how
 * long that takes, and how to stop it. The making runs on the server, so leaving is always fine, and this says so.
 * When it ended without steps the sentence is still there, with the reason and Try again.
 *
 * `OngoingSetups`: the other assignments whose steps are being made, as one line each under Bee's input.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, CalendarClock, Loader2, Square, Timer } from 'lucide-react';
import { isMaking } from '@/api/coworkState';
import type { CoworkItem } from '@/api/cowork.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { ListRow } from '@/ui/ListRow';
import CoworkActivity, { setupActivity } from './CoworkActivity';
import { whenLine } from './coworkOverviewModel';
import { ALERT, BUTTON_PRIMARY, BUTTON_SECONDARY, LINK_INLINE, META } from './coworkUi';
import type { TaskSetup } from './useTaskSetup';

/** What a person can do with the set-up on screen. */
export interface SetupActions {
    stop: () => void;
    /** Why the last Stop did not stop the making; null when it did, or none was pressed. */
    stopError: string | null;
    again: () => void;
    open: (id: string) => void;
    /** Bee is free for something else; the making goes on. */
    aside: () => void;
    /** Delete the assignment without steps and put its sentence back in the box. */
    reword: () => void;
    removeError: string | null;
}

/** "0:42" since it began; a clock a screen reader is not told about every second. */
function Elapsed({ since }: { since: string }) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);
    const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
    if (!Number.isFinite(seconds)) return null;
    return <span aria-hidden="true" className="cowork-setup-elapsed tabular-nums"><Timer size={15} />{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</span>;
}

function Asked({ setup, item }: { setup: TaskSetup; item?: CoworkItem }) {
    const { t, locale } = useTranslation();
    return <div className="cowork-setup-brief">
        <strong className="text-[15px] font-semibold text-[var(--text-primary)] break-words">{setup.title || t('cowork_home.untitled', 'Untitled assignment')}</strong>
        {item && <p className={`m-0 ${META}`}><CalendarClock size={15} aria-hidden="true" />{whenLine(item, t, false, locale)}</p>}
        {setup.sentence && <p className={`m-0 max-w-[36rem] break-words ${META}`} data-testid="cowork-you-asked">{t('cowork_clarity.you_asked', 'You asked: {sentence}', { sentence: setup.sentence })}</p>}
    </div>;
}

const Actions = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center justify-center gap-2">{children}</div>;

function Running({ setup, actions, item, t }: { setup: TaskSetup; actions: SetupActions; item?: CoworkItem; t: TranslateFn }) {
    return <CoworkActivity {...setupActivity(setup.phase, t, setup.step, setup.apps, setup.flow)} title={setup.title} testId="cowork-setup">
        <div className="grid justify-items-center gap-3">
            <Asked setup={setup} item={item} />
            <p className={`m-0 text-center ${META}`} data-testid="cowork-setup-time">
                {t('cowork_home_flow.setup.time', 'This usually takes 1 to 2 minutes. You can leave this page: I go on, and you find it under Assignments.')}
                {setup.startedAt && <Elapsed since={setup.startedAt} />}
            </p>
            <Actions>
                <button type="button" className={BUTTON_SECONDARY} disabled={setup.stopping} onClick={actions.stop}><Square size={14} aria-hidden="true" />{t('cowork_home_flow.stop', 'Stop')}</button>
                <button type="button" className={LINK_INLINE} onClick={() => actions.open(setup.id)}>{t('cowork_home_flow.open_assignment', 'Open the assignment')}<ArrowRight size={15} aria-hidden="true" /></button>
                <button type="button" className={LINK_INLINE} onClick={actions.aside}>{t('cowork_home_flow.setup.aside', 'Ask something else meanwhile')}</button>
            </Actions>
            {actions.stopError && <p role="alert" className={`text-center ${ALERT}`} data-testid="cowork-setup-stop-error">{actions.stopError}</p>}
        </div>
    </CoworkActivity>;
}

function Ready({ setup, actions, item, t }: { setup: TaskSetup; actions: SetupActions; item?: CoworkItem; t: TranslateFn }) {
    const message = setup.attention
        ? t('cowork_home_flow.setup.attention', 'The steps are made, but their test needs your attention.')
        : t('cowork_home_flow.setup.ready', 'The steps are ready and tested. Look at the result and approve it.');
    return <CoworkActivity message={message} work={{ action: 'ask', apps: setup.apps, flow: setup.flow }} tone="rest" testId="cowork-setup-ready">
        <div className="grid justify-items-center gap-3">
            <Asked setup={setup} item={item} />
            <Actions>
                <button type="button" className={BUTTON_PRIMARY} onClick={() => actions.open(setup.id)}>{t('cowork_home_flow.setup.look', 'Look at it')}</button>
                <button type="button" className={LINK_INLINE} onClick={actions.aside}>{t('cowork_home_flow.setup.later', 'Later')}</button>
            </Actions>
        </div>
    </CoworkActivity>;
}

function Ended({ setup, actions, item, t }: { setup: TaskSetup; actions: SetupActions; item?: CoworkItem; t: TranslateFn }) {
    const stopped = setup.status === 'stopped';
    const message = stopped
        ? t('cowork_home_flow.setup.stopped', 'Stopped. The assignment has no steps yet, so it does not run.')
        : t('cowork_home_flow.setup.failed', 'I could not make the steps. Nothing was sent, and the assignment does not run.');
    return <CoworkActivity message={message} work={{ action: 'ask' }} tone="rest" testId="cowork-setup-ended">
        <div className="grid justify-items-center gap-3">
            {!stopped && setup.why && <p role="alert" className={`text-center ${ALERT}`}>{setup.why}</p>}
            <Asked setup={setup} item={item} />
            <Actions>
                <button type="button" className={BUTTON_PRIMARY} onClick={actions.again}>
                    {stopped ? t('cowork_home_flow.setup.resume', 'Make the steps') : t('cowork_task.retry', 'Try again')}
                </button>
                {setup.sentence && <button type="button" className={BUTTON_SECONDARY} disabled={setup.removing} onClick={actions.reword}>{t('cowork_home_flow.setup.reword', 'Delete it and change my request')}</button>}
                <button type="button" className={LINK_INLINE} onClick={() => actions.open(setup.id)}>{t('cowork_home_flow.open_assignment', 'Open the assignment')}</button>
                <button type="button" className={LINK_INLINE} onClick={actions.aside}>{t('cowork_home_flow.setup.close', 'Close')}</button>
            </Actions>
            {actions.removeError && <p role="alert" className={ALERT}>{actions.removeError}</p>}
        </div>
    </CoworkActivity>;
}

export default function CoworkHomeSetup({ setup, actions, item }: { setup: TaskSetup; actions: SetupActions; item?: CoworkItem }) {
    const { t } = useTranslation();
    const Scene = setup.status === 'running' ? Running : setup.status === 'ready' ? Ready : Ended;
    return <Scene setup={setup} actions={actions} item={item} t={t} />;
}

/** The assignments Bee is setting up (or changing) while the home is about something else. */
export function OngoingSetups({ items, except, onOpen }: { items: readonly CoworkItem[]; except?: string; onOpen: (id: string) => void }) {
    const { t } = useTranslation();
    const ongoing = items.filter((item) => isMaking(item.planJob) && item.id !== except);
    if (ongoing.length === 0) return null;
    return <ul className="m-0 mx-auto w-full max-w-[36rem] list-none p-0" aria-label={t('cowork_home_flow.setup.ongoing', 'Bee is working on')} data-testid="cowork-ongoing">
        {ongoing.map((item) => <li key={item.id}>
            <ListRow icon={Loader2} title={item.title || t('cowork_home.untitled', 'Untitled assignment')} onOpen={() => onOpen(item.id)}
                meta={item.planJob?.kind === 'change'
                    ? t('cowork_home_flow.setup.changing', 'Working out your change')
                    : t('cowork_home_flow.setup.making', 'Making and testing the steps')} />
        </li>)}
    </ul>;
}
