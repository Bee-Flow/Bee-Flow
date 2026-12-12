import { Suspense, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { lazy } from '@/utils/lazyWithReload';
import AudiencePicker from './AudiencePicker';
import dryRunIssues, { type DryRunIssue } from './dryRunIssues';
import type { Findings, IssueTarget, PublishModalProps, PublishPayload } from './PublishModal.types';
import type { HeaderApp } from './header/headerModel';
import { GROUPS, ORG, PRIVATE } from './publishAccessSummary';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import Modal from '@/components/shared/Modal';
import toast from '@/components/shared/Toast';
import { studioAppsApi } from '../studioAppsApi';
import { audienceOf, sharedGroupsOf, formatWhen, resolveIssueTarget, resolveNodeScreen, ncMenuToast } from './PublishModal.helpers';
import { BlockerList } from './BlockerList';
import { CheckPanel, NcMenuOption, NotSavedLine, PendingPanel, PublishFooter, PublishModalSection, RefusedList } from './PublishModalParts';
import Tabs from '@/components/shared/Tabs';
import { useGoLiveAnswers } from './useGoLiveAnswers';
import { notSaved, publishOnce } from './publishOnce';
import type { PublishOutcome } from './publishOnce';
import { goLiveApi, goLivePreviewKey, useGoLivePreview } from '../tests/goLiveApi';
import type { GoLiveView } from '../tests/goLiveApi';
import { nOf } from '@/utils/plural';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import ModelChangesByWhom from '../collab/ModelChangesByWhom';
import CodePublishRefusal from '../code/CodePublishRefusal';
import type { CodeRefusalKey } from '../code/CodePublishRefusal';
import { attemptIn, codeRefusalOf, freshCheck, readinessIn } from './publishAttempt';
export { resolveIssueTarget } from './PublishModal.helpers';

// The public page tab (its settings, its URLs, what a visitor reaches, and the custom block's
// template reading behind that) is its own chunk, loaded when the tab is opened.
const PublicPageTab = lazy(() => import('./publicPage/PublicPageTab'));
// The check before publication (tests/GoLiveTab.tsx), shown under the audience: its own chunk.
const GoLiveTab = lazy(() => import('../tests/GoLiveTab'));

/**
 * Publish modal — publishing an App Studio app is one flow in this dialog:
 *
 *   who can open it   the three-way audience picker (Private / Entire organization / Specific groups)
 *   what changes      and what the check before publication found (tests/GoLiveTab), with the
 *                     acknowledgements and reasons it asks, and the tests of its round
 *   Publish           the one primary button, last; off, with the sentence why, while the check
 *                     still asks something (./publishReadiness.ts), so nothing goes live past a
 *                     check nobody read. The check's policy sits under "Settings" in the check.
 *
 *   Private            → unpublish            → PATCH { isPublished: false }
 *   Entire organization→ share org-wide       → PATCH { isPublished: true, sharedGroups: [] }
 *   Specific groups    → share to groups only  → PATCH { isPublished: true, sharedGroups: [ids] }
 *
 * The server (PATCH /:id/publish) validates sharedGroups against the app's org and judges the check
 * again. A publication that waits for its round (202) keeps the dialog open on "the check runs,
 * publishing follows by itself" with the round's progress; the header follows it after the dialog
 * is closed (./header/usePendingPublication.ts) and says how it ended. A 422 lists what stands in
 * the way, each entry resolved back to the node it points at so "Show me" can jump to it. A refusal
 * for the app's code (a build that is missing, red or stale), named by the check before anyone
 * presses Publish, by a refused Publish, or at the end of a waiting publication, is said with the
 * button that builds the code and publishes again (code/CodePublishRefusal.tsx), never as a bare
 * line. After a green build the draft is saved with its new pin and the check read again; Publish
 * follows only when that check asks nothing more, else the dialog stays on what it asks.
 */

/** What Publish sends for the chosen audience. */
function publishPayloadFor(audience: string, selectedGroups: Set<string>): PublishPayload {
    if (audience === PRIVATE) return { isPublished: false };
    if (audience === ORG) return { isPublished: true, sharedGroups: [] };
    return { isPublished: true, sharedGroups: [...selectedGroups] };
}

interface PublishedState {
    nextPublished: boolean;
    nextGroups: string[];
    nextNcMenu: boolean;
    publishedVersion: number | null | undefined;
}

/** The app row as it stands after a publish, for the caller. */
function publishedApp(app: HeaderApp, { nextPublished, nextGroups, nextNcMenu, publishedVersion }: PublishedState): HeaderApp {
    return {
        ...app,
        isPublished: nextPublished,
        sharedGroups: nextGroups,
        nextcloudMenu: nextNcMenu,
        // Which draft is now live — the server reports it so the "live
        // copy is behind your edits" indicator settles immediately
        // instead of waiting for the next app fetch.
        publishedVersion: publishedVersion ?? app?.publishedVersion ?? null,
        // Stamp an optimistic publish time; the server sets published_at
        // = NOW() and keeps the previous value on unpublish.
        publishedAt: nextPublished
            ? new Date().toISOString()
            : (app?.publishedAt ?? app?.published_at ?? null),
    };
}

/**
 * Apply the Nextcloud app-menu opt-in AFTER the publish settled — enabling requires a live
 * published copy, which the publish call just created. Best-effort: a hiccup here must not roll
 * back a successful publish, so it reports its own toast and moves on. Only touched when
 * publishing and actually changed; unpublishing leaves the stored flag as-is (the server hides
 * the entry via the is_published filter, and re-publishing restores it). Answers the flag after.
 */
async function settledNcMenu({ appId, current, wanted, publishing }: { appId: string; current: boolean; wanted: boolean; publishing: boolean }, t: TranslateFn): Promise<boolean> {
    if (!publishing || wanted === current) return current;
    try {
        const ncRes = await studioAppsApi.setNextcloudMenu(appId, wanted);
        ncMenuToast(t, ncRes, wanted);
        return !!ncRes?.nextcloudMenu;
    } catch (err) {
        toast.error(messageOf(err, t('app_studio.publish.nc_menu_failed', 'The Nextcloud menu setting could not be saved.')));
        return current;
    }
}

/** How many tests fail that the person said to publish anyway (the check's tests_red line they ticked), or null. */
function overriddenFailures(view: GoLiveView | null | undefined, acks: readonly string[] | undefined): number | null {
    const line = view?.lines.find((l) => l.code === 'tests_red');
    if (!line || !acks?.includes(line.key)) return null;
    const count = line.msg?.values?.count;
    return typeof count === 'number' && count > 0 ? count : 0;
}

/** The toast after a successful publication; one that went live over failing tests says so. */
function publishedToast(t: TranslateFn, isPublished: boolean, audience: string, failing: number | null = null) {
    if (isPublished && failing !== null) {
        return failing > 0
            ? nOf(t, 'app_studio.publish.toast_failing', failing, 'The app is published, although {count} test fails.', 'The app is published, although {count} tests fail.')
            : t('app_studio.publish.toast_failing_any', 'The app is published, although tests fail.');
    }
    return isPublished
        ? (audience === GROUPS
            ? t('app_studio.publish.toast_groups', 'App shared with the selected groups.')
            : t('app_studio.publish.toast_org', 'App published to your organization.'))
        : t('app_studio.publish.toast_unpublished', 'App unpublished — it is a private draft again.');
}

/**
 * Where "Show me" goes for one issue. The dry run names the COMPONENT it
 * executed, not a validator path — so it has to work from an id as well as
 * from a path.
 */
function issueTargetFor(resolveAgainst: Parameters<typeof resolveIssueTarget>[0], issue: DryRunIssue): IssueTarget | null {
    if (issue?.nodeId && !issue?.path) {
        const byId = resolveNodeScreen(resolveAgainst, issue.nodeId);
        return byId || null;
    }
    const target = resolveIssueTarget(resolveAgainst, issue?.path);
    return (target && (target.nodeId || target.screenId)) ? target : null;
}

interface PublishTabProps {
    t: TranslateFn;
    blockers: ReactNode;
    status: ReactNode;
    picker: ReactNode;
    audience: string;
    ncMenu: boolean;
    onNcMenu: (on: boolean) => void;
    /** What the check found (absent for a private draft and a managed app). */
    check: ReactNode;
    /** The dry run on request ("Check this app"). */
    tryIt: ReactNode;
}

/** What goes live, in order: who can open it, the Nextcloud menu, what the check found, and the dry run. */
function PublishTab({ t, blockers, status, picker, audience, ncMenu, onNcMenu, check, tryIt }: PublishTabProps) {
    return (
        <>
            {blockers}
            {status}
            {picker}
            {/*
              * Nextcloud app menu — only meaningful for a published app. The entry's ICON is visible
              * to everyone on the connected Nextcloud (AppAPI's top-menu entries are instance-wide);
              * opening the app still enforces the audience above. The copy says exactly that.
              */}
            {audience !== PRIVATE ? <NcMenuOption t={t} checked={ncMenu} onChange={onNcMenu} /> : null}
            {check}
            {tryIt}
        </>
    );
}

/** The dialog's state that each opening starts afresh. */
function useDialogState(open: boolean, app: HeaderApp) {
    const [audience, setAudience] = useState(audienceOf(app));
    const [selectedGroups, setSelectedGroups] = useState<Set<string>>(() => new Set(sharedGroupsOf(app)));
    // Nextcloud app-menu opt-in (stored per app; applied after the publish).
    const [ncMenu, setNcMenu] = useState(!!app?.nextcloudMenu);
    const [busy, setBusy] = useState(false);
    // What the server said stands in the way of publishing, straight from the 422 body.
    const [blockers, setBlockers] = useState<Findings | null>(null);
    // The dry run on request: null = never run, then { errors, warnings }.
    const [checking, setChecking] = useState(false);
    const [checkResult, setCheckResult] = useState<Findings | null>(null);
    // The save before publishing failed: the editor's sentence, with "Try again".
    const [notSaved, setNotSaved] = useState<string | null>(null);
    // Publishing was refused for the app's code: its sentence, with the button that builds and publishes again.
    const [codeRefusal, setCodeRefusal] = useState<CodeRefusalKey | null>(null);
    const [tab, setTab] = useState<'audience' | 'public'>('audience');
    // Each opening starts from the app's real, current audience: reset while rendering when the
    // dialog opens or the app row changes (React's "adjust state when a prop changes").
    const [seen, setSeen] = useState<{ open: boolean; app: HeaderApp }>({ open, app });
    if (seen.open !== open || seen.app !== app) {
        setSeen({ open, app });
        if (open) {
            setAudience(audienceOf(app));
            setSelectedGroups(new Set(sharedGroupsOf(app)));
            setNcMenu(!!app?.nextcloudMenu);
            setBusy(false);
            setBlockers(null);
            setChecking(false);
            setCheckResult(null);
            setNotSaved(null);
            setCodeRefusal(null);
        }
    }
    return { audience, setAudience, selectedGroups, setSelectedGroups, ncMenu, setNcMenu, busy, setBusy, blockers, setBlockers, checking, setChecking, checkResult, setCheckResult, notSaved, setNotSaved, codeRefusal, setCodeRefusal, tab, setTab };
}

export default function PublishModal({ open, onClose, app, onPublished, definition, onRevealNode, managed = false, onCommit, onFlush, pending = null, onPending, onPendingSeen }: PublishModalProps) {
    const { t } = useTranslation();
    const { client } = useOptionalQueryClient();
    const currentAudience = audienceOf(app);
    const currentGroups = useMemo(() => sharedGroupsOf(app), [app]);
    const d = useDialogState(open, app);
    const goLive = useGoLiveAnswers(app?.id, open, t);
    // `managed`: a Solution stage manages the app, so its deploys publish it and the stage's
    // operator decides only WHO opens it: no check of a draft there is no way to change.
    const checked = !managed && d.audience !== PRIVATE && !!app?.id;
    const preview = useGoLivePreview(goLiveApi, app?.id ?? '', open && checked);
    const { groupsIncomplete, view, readinessOf, readiness } = readinessIn({ d, goLive, preview, checked, managed, currentAudience }, t);
    const waiting = !!pending?.following;
    // Closing the dialog on how a waiting publication ended is having seen it: the header forgets it.
    const close = () => {
        if (pending?.status && !pending.following) onPendingSeen?.();
        onClose?.();
    };

    // Prefer the live editor definition when the chrome hands one down; the stored row is the fallback.
    const resolveAgainst = definition ?? app?.definition ?? null;
    const revealTarget = (issue: DryRunIssue): IssueTarget | null => (onRevealNode ? issueTargetFor(resolveAgainst, issue) : null);
    const doReveal = (target: IssueTarget) => {
        onRevealNode?.({ nodeId: target.nodeId, screenId: target.screenId });
        onClose?.();
    };

    /**
     * Try the app without publishing it: the server's dry run executes the bindings read-only, so an
     * empty list, a screen blank for everyone but the owner, or a save step writing a renamed column
     * surface here rather than in front of a colleague.
     */
    const doCheck = async () => {
        if (!app?.id || d.checking) return;
        d.setChecking(true);
        d.setBlockers(null);
        try {
            d.setCheckResult(dryRunIssues(await studioAppsApi.checkApp(app.id), resolveAgainst, t));
        } catch (err) {
            toast.error(messageOf(err, t('app_studio.publish.check_failed', 'Could not check this app.')));
        } finally {
            d.setChecking(false);
        }
    };

    // A different audience is a different attempt — the previous refusal no longer describes it.
    const chooseAudience = (next: string) => { d.setAudience(next); d.setBlockers(null); d.setCodeRefusal(null); };
    const toggleGroup = (id: string) => d.setSelectedGroups((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    // The Nextcloud menu choice of this dialog, applied once the publication is live.
    const applyNcMenu = (publishing: boolean) => settledNcMenu({ appId: app.id, current: !!app?.nextcloudMenu, wanted: d.ncMenu, publishing }, t);

    const settle = async (out: PublishOutcome, payload: PublishPayload) => {
        if (out.kind === 'not_saved') d.setNotSaved(out.text);
        else if (out.kind === 'pending') {
            // Publishing waits for the check: the menu choice follows when it goes live.
            const wantsMenu = payload.isPublished && d.ncMenu !== !!app?.nextcloudMenu;
            onPending?.(wantsMenu ? { onPublished: () => applyNcMenu(true) } : undefined);
            void client.invalidateQueries({ queryKey: goLivePreviewKey(app.id) });
        }
        else if (out.kind === 'check') goLive.takeRefusal(out.view);
        else if (out.kind === 'blockers') d.setBlockers(out.findings);
        else if (out.kind === 'code') d.setCodeRefusal(out.refusal);
        else if (out.kind === 'failed') toast.error(out.text);
        else {
            const nextNcMenu = await applyNcMenu(payload.isPublished);
            onPublished?.(publishedApp(app, { nextPublished: out.res?.isPublished ?? payload.isPublished, nextGroups: out.res?.sharedGroups ?? payload.sharedGroups ?? [], nextNcMenu, publishedVersion: out.res?.publishedVersion }));
            toast.success(publishedToast(t, payload.isPublished, d.audience, overriddenFailures(view, goLive.answers().goLiveAcks)));
            // A publication went through: an earlier waiting one's end no longer describes the app.
            if (!pending?.following) onPendingSeen?.();
            onClose?.();
        }
    };

    const publishNow = async () => {
        const payload = publishPayloadFor(d.audience, d.selectedGroups);
        // The owner's acknowledgements and reasons for the check before publication.
        const body = payload.isPublished && !managed ? { ...payload, ...goLive.answers() } : payload;
        await settle(await publishOnce({ appId: app.id, payload: body, onFlush }, t), payload);
    };

    const doApply = async () => {
        if (!app?.id || d.busy || !readiness.ready) return;
        await attemptIn(d, publishNow);
    };

    /**
     * After a green build of the code: the earlier refusal and a waiting publication's end no longer
     * describe the draft. Save it with the build's pin, read the check again, and publish when that
     * check asks nothing more; else the dialog stays on what the fresh check asks.
     */
    const publishAfterBuild = async () => {
        if (!app?.id || d.busy) return;
        goLive.clearRefusal();
        if (pending?.status && !pending.following) onPendingSeen?.();
        await attemptIn(d, async () => {
            if (checked) {
                const unsaved = await notSaved(onFlush, t);
                if (unsaved) { d.setNotSaved(unsaved); return; }
                if (!readinessOf(await freshCheck(client, app.id), false).ready) return;
            }
            await publishNow();
        });
    };

    const { endedForCode, codeRefused } = codeRefusalOf(d.codeRefusal, pending, view);
    const askSecond = () => { void goLive.askSecondPerson((goLive.refused ?? preview.data)?.missingAcks); };
    return (
        <Modal
            open={open}
            onClose={() => !d.busy && close()}
            title={t('app_studio.publish.title', 'Publish app')}
            description={managed
                ? t('app_studio.header.publish_unknown_title', 'Choose who can use this app')
                : t('app_studio.publish.desc', 'Choose who can open this app. Publishing takes a copy of the app as it is now — you can keep editing afterwards, and readers stay on that copy until you publish again.')}
            size="md"
            footer={(
                <PublishFooter
                    t={t} busy={d.busy || goLive.asking} ready={readiness.ready} reason={readiness.reason} closeOnly={waiting}
                    primaryLabel={d.audience === PRIVATE ? t('studio_golive.unpublish_button', 'Make private') : t('studio_golive.publish_button', 'Publish')}
                    onCancel={close} onApply={doApply} onAnyway={readiness.needsSecond || goLive.needsSecond ? askSecond : null}
                />
            )}
        >
            <div className="space-y-4">
                {pending && (pending.following || pending.status) && !endedForCode ? <PendingPanel t={t} pending={pending} /> : null}
                {d.notSaved ? <NotSavedLine t={t} text={d.notSaved} onRetry={() => { void doApply(); }} /> : null}
                {codeRefused && app?.id ? <CodePublishRefusal key={codeRefused} appId={app.id} messageKey={codeRefused} canBuild={!managed && d.audience !== PRIVATE} onPublishAgain={publishAfterBuild} /> : null}
                {waiting ? null : (
                    <>
                        <Tabs
                            value={d.tab}
                            onChange={d.setTab}
                            size="sm"
                            ariaLabel={t('studio_apps_public.tabs_aria', 'Publish settings')}
                            items={[
                                { id: 'audience', label: t('studio_golive.tab_publish', 'What goes live') },
                                { id: 'public', label: t('studio_apps_public.tab_public', 'Public page') },
                            ]}
                        />
                        {d.tab === 'public' ? (
                            <Suspense fallback={null}>
                                <PublicPageTab appId={app?.id} definition={resolveAgainst} onCommit={onCommit ? (...change) => { d.setBlockers(null); return onCommit(...change); } : undefined} readOnly={managed} audience={d.audience} />
                            </Suspense>
                        ) : (
                            <PublishTab
                                t={t}
                                blockers={d.blockers ? (
                                    <RefusedList>
                                        <BlockerList errors={d.blockers.errors} warnings={d.blockers.warnings} revealTarget={revealTarget} onReveal={doReveal} notLive={!(app?.isPublished ?? app?.is_published)} />
                                    </RefusedList>
                                ) : null}
                                status={<PublishModalSection t={t} currentAudience={currentAudience} currentGroups={currentGroups} isPublished={!!(app?.isPublished ?? app?.is_published)} publishedAt={formatWhen(app?.publishedAt ?? app?.published_at)} liveHref={app?.id ? `/app/apps/${app.id}` : null} />}
                                picker={<AudiencePicker open={open} appId={app?.id} audience={d.audience} onChoose={chooseAudience} selectedGroups={d.selectedGroups} onToggleGroup={toggleGroup} incomplete={groupsIncomplete} />}
                                audience={d.audience}
                                ncMenu={d.ncMenu}
                                onNcMenu={d.setNcMenu}
                                check={checked ? (
                                    <Suspense fallback={null}>
                                        <section className="space-y-3 border-t pt-3 border-[var(--border-subtle)]" data-testid="publish-check">
                                            <GoLiveTab appId={app.id} refused={goLive.refused} acks={goLive.acks} reasons={goLive.reasons} onAck={goLive.onAck} onReason={goLive.onReason} />
                                            <ModelChangesByWhom appId={app.id} />
                                        </section>
                                    </Suspense>
                                ) : null}
                                tryIt={managed ? null : <CheckPanel t={t} checking={d.checking} canCheck={!!app?.id} onCheck={doCheck} checkResult={d.checkResult} revealTarget={revealTarget} onReveal={doReveal} />}
                            />
                        )}
                    </>
                )}
            </div>
        </Modal>
    );
}
