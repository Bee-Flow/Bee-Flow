/**
 * A task someone else shared with the reader, opened as a page (`kind: 'shared'` of ../coworkSheetPanels.ts), and one
 * that is gone or not theirs to open: an item page like any other, with "Cowork / its name" and who shared it in its
 * header, and its latest result and earlier runs as tabs with an address. Read only (server usecases/coworkShares.mts
 * sharedView): only its owner changes it, and a reader who may answer does so where its questions arrive.
 */
import { useId, type ReactNode } from 'react';
import { SearchX } from 'lucide-react';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { HomeChip } from '@/ui/HomeChip';
import { PageHeader } from '@/ui/PageHeader';
import { ItemPage } from '@/ui/PageTemplates';
import { Tabs, tabId as uiTabId, tabPanelId } from '@/ui/Tabs';
import { errorStatus } from '@/utils/caughtError';
import { LINK_INLINE } from '../coworkUi';
import { SharedHead } from './CoworkTaskHeader';
import CoworkSharedConversation from './CoworkSharedConversation';
import CoworkTaskResult from './CoworkTaskResult';
import CoworkTaskRuns from './CoworkTaskRuns';
import { latestRunOf, type ReadRun } from './coworkTaskModel';
import { placeInAddress, usePlace } from './useTaskNavigation';
import { toTimeInput } from '../coworkSchedule';
import { whenLine } from '../coworkOverviewModel';
import { taskStatus } from '../coworkTaskStatus';
import { pageName, pageSegment, type CoworkSheetPanelProps } from '../coworkSheetPanels';
import { META } from './taskUi';
import { useSharedItem, useSharedWithMe, type SharedView } from '@/api/coworkShares';
import type { CoworkItem } from '@/api/cowork.types';
import { useTranslation } from '@/hooks/useTranslation';

/** The time of day a repeating one runs at: that of its next run, which is all the shared view says. */
function timeOf({ repeatInterval, nextRunAt }: SharedView['item']): string | null {
    const at = repeatInterval && repeatInterval !== 'hourly' && nextRunAt ? new Date(nextRunAt) : null;
    return at && !Number.isNaN(at.getTime()) ? toTimeInput(at) : null;
}

/** The shared view as the parts of the sheet read an item and its runs; an answer without its item reads as gone. */
function sharedAsItem(view: SharedView): { item: CoworkItem; runs: ReadRun[] } | null {
    if (!view?.item) return null;
    const runs: ReadRun[] = (view.runs ?? []).map((r) => ({ ofOther: true, id: r.id, status: r.status ?? '', startedAt: r.startedAt ?? '', result: r.result, durationMs: r.durationMs }));
    const item: CoworkItem = {
        id: view.item.id,
        title: view.item.title,
        prompt: view.item.prompt,
        repeatInterval: view.item.repeatInterval,
        nextRunAt: view.item.nextRunAt,
        lastStatus: view.item.lastStatus,
        isActive: view.item.isActive,
        triggerKind: view.item.triggerKind === 'app_event' ? 'app_event' : 'schedule',
        timeOfDay: timeOf(view.item),
        runCount: runs.length,
        lastRunAt: runs[0]?.startedAt || null,
    };
    return { item, runs };
}

type SharedTab = 'overview' | 'runs';

function SharedReadStatus({ retry }: { retry?: () => void }) {
    const { t } = useTranslation();
    if (!retry) return <p className={META} role="status">{t('cowork_task.loading', 'Opening the assignment…')}</p>;
    return <div className="flex flex-col items-start gap-2">
        <p role="alert" className={META}>{t('cowork_task.load_failed', 'I couldn’t open this assignment.')}</p>
        <button type="button" className={LINK_INLINE} onClick={retry}>{t('cowork_task.retry', 'Try again')}</button>
    </div>;
}

/** Gone, or not the reader's to open: what happened, and the way back. */
function Gone({ close }: { close: () => void }) {
    const { t } = useTranslation();
    return <div data-testid="cowork-task-gone">
        <EmptyState icon={SearchX} title={t('cowork_task.gone_title', 'This assignment is not here')} message={t('cowork_task.gone', 'This assignment is gone, or it is not shared with you.')}
            action={<Button variant="primary" onClick={close}>{t('cowork_task.gone_back', 'Back to Cowork')}</Button>} />
    </div>;
}

/** The place in the address, as one of the two tabs a reader has. */
function useSharedTab(panel: CoworkSheetPanelProps['panel']) {
    const segment = pageSegment(panel);
    const { place, go } = usePlace(segment, placeInAddress(segment) ?? { tab: 'overview', view: 'overview' });
    const tab: SharedTab = place.tab === 'runs' ? 'runs' : 'overview';
    return { tab, setTab: (next: SharedTab) => go((was) => ({ ...was, tab: next })) };
}

/** The result and the earlier runs, as tabs under the status. */
function useSharedParts(shared: ReturnType<typeof sharedAsItem>, owner: string, view: SharedView | undefined, tab: SharedTab): ReactNode {
    const { t, locale } = useTranslation();
    if (!shared) return null;
    const { item, runs } = shared;
    const role = view?.role === 'approver' ? 'approver' as const : 'viewer' as const;
    return <>
        <SharedHead status={taskStatus(item)} meta={`${whenLine(item, t, false, locale)} · ${t('cowork_task.head.sends_owner', 'as {owner} set it up', { owner })}`} shared={{ owner, role }} t={t} />
        {tab === 'runs'
            ? <CoworkTaskRuns coworkId={item.id} runs={runs} withReceipts={false} heading={t('cowork_task.runs.heading', 'Earlier runs')} t={t} />
            : <CoworkTaskResult item={item} latest={latestRunOf(runs)} locale={locale} t={t} />}
    </>;
}

/** Cowork / its name, and who shared it; while it opens, or when it is not there, what it is. */
function SharedHeader({ item, gone, owner, close }: { item?: CoworkItem; gone: boolean; owner: string; close: () => void }) {
    const { t } = useTranslation();
    const title = item ? item.title || t('cowork_task.head.untitled', 'Untitled assignment') : pageName(gone ? 'task' : 'shared', t);
    return <PageHeader title={title} crumbs={[{ label: t('sidebar.cowork', 'Cowork'), onClick: close }]}
        home={item && <HomeChip home={{ kind: 'people', count: 1 }} label={t('cowork_task.head.shared_by', 'Shared by {owner}', { owner })} />} />;
}

/** The assignment as it was read: what there is of it, or that it is gone. */
function readOf(query: ReturnType<typeof useSharedItem>) {
    const forbidden = [403, 404].includes(errorStatus(query.error) ?? 0);
    const shared = !forbidden && query.data ? sharedAsItem(query.data) : null;
    return { shared, gone: !shared && (forbidden || query.isSuccess) };
}

function SharedWorkspace({ itemId, panel, user, open, close, fillComposer }: CoworkSheetPanelProps & { itemId: string }) {
    const { t } = useTranslation();
    const prefix = useId();
    const { tab, setTab } = useSharedTab(panel);
    const query = useSharedItem(itemId);
    const owner = (useSharedWithMe().data ?? []).find(s => s.id === itemId)?.ownerName ?? t('cowork_task.shared.someone', 'a colleague');
    const { shared, gone } = readOf(query);
    const parts = useSharedParts(shared, owner, query.data, tab);
    const tabs = [{ id: 'overview' as const, label: t('cowork_task.tabs.result', 'Result') }, { id: 'runs' as const, label: t('cowork_task.runs.heading', 'Earlier runs') }];
    return <ItemPage header={<SharedHeader item={shared?.item} gone={gone} owner={owner} close={close} />}
        tabs={shared && <Tabs items={tabs} value={tab} onChange={setTab} label={t('assignments.tabs.label', 'Assignment sections')} idPrefix={prefix} />}>
        <div className="cowork-shared" data-testid="cowork-task-shared">
            {parts && <div role="tabpanel" id={tabPanelId(prefix, tab)} aria-labelledby={uiTabId(prefix, tab)} tabIndex={0} className="flex min-w-0 flex-col gap-4 outline-none">{parts}</div>}
            {gone && <Gone close={close} />}
            {!parts && !gone && <SharedReadStatus retry={query.isError ? () => void query.refetch() : undefined} />}
            {!gone && <CoworkSharedConversation user={user} itemId={itemId} item={shared?.item} loading={query.isPending} takeQuestion={'takeQuestion' in panel ? panel.takeQuestion : undefined}
                open={open} fillComposer={fillComposer} show={(view) => setTab(view === 'history' ? 'runs' : 'overview')} />}
        </div>
    </ItemPage>;
}

export default function CoworkTaskShared(props: CoworkSheetPanelProps) {
    const { panel } = props;
    const itemId = panel.kind === 'shared' || panel.kind === 'task' ? panel.id : '';
    return <SharedWorkspace key={itemId} {...props} itemId={itemId} />;
}
