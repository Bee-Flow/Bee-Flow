/**
 * What the check found, inside the publish dialog under the audience (server: appStudio/goLive/
 * gate.mts). One sentence with the verdict, how far a running round is, the lines that need an
 * acknowledgement or a reason grouped per kind (a group of several boxes has one more box that
 * acknowledges all of them), what changes (how many, the first few, all of them in a panel on the
 * right), the tests of the round with their revision, and the app's policy under "Settings", one
 * sentence per choice. Every
 * sentence comes as a key with values and is said in the person's language (./sayMsg.ts). The
 * acknowledgements and reasons live in the dialog, which sends them with Publish. A refused
 * publication hands its own view in (`refused`). */
import PolicySettings from './GoLivePolicySettings';
import TableChecks from './TableChecks';
import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import toast from '@/components/shared/Toast';
import { messageOf } from '@/utils/caughtError';
import { goLiveApi, useGoLivePreview, useRoundProgress, waitingApi as defaultWaitingApi } from './goLiveApi';
import type { GoLiveApi, GoLiveChange, GoLiveLine, GoLiveView, WaitingApi } from './goLiveApi';
import { checkDetails, groupLines, GROUP_WORDS, type LineGroup } from './goLiveChecks';
import { sayMsg } from './sayMsg';
import { ackLabel, statusWord } from './testsModel';
import { invalidateTestResults, type TestStatus } from './testsApi';
import { useMayDo } from '../collab/buildRights';
import OwnerPart from '../collab/OwnerPart';
import { affectedComponent, updateIssue, useVisualDefinition } from '../editor/componentUpdates';

export interface GoLiveTabProps {
    appId: string;
    sharedGroups?: string[];
    /** The draft checks still apply, but cannot promise publication to an unavailable audience. */
    audienceBlocked?: boolean;
    /** The dialog already shows this component issue with the button to resolve it. */
    componentAlert?: boolean;
    /** The view a refused publication carried; it wins over the preview. */
    refused?: GoLiveView | null;
    acks: Set<string>;
    reasons: Record<string, string>;
    onAck: (key: string, on: boolean) => void;
    onReason: (key: string, reason: string) => void;
    api?: GoLiveApi;
    /** How far a running round is (injectable, tests). */
    rounds?: WaitingApi;
}

const BUTTON = 'rounded-md border px-2.5 py-1 text-xs border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50';

/** One line: its sentence, and the box or field it needs. Also used by the data model save dialog. */
function LineRow({ line, acked, reason, onAck, onReason }: { line: GoLiveLine; acked: boolean; reason: string; onAck: (on: boolean) => void; onReason: (r: string) => void }) {
    const { t } = useTranslation();
    const componentIssue = useVisualDefinition() ? updateIssue(line.code, t) : null;
    return (
        <li className="flex flex-col gap-1 py-1.5 text-xs" data-testid="golive-line" data-need={line.need}>
            <span className="text-[var(--text-primary)]">{componentIssue ?? sayMsg(t, line.msg, line.text)}</span>
            {line.need === 'ack' ? (
                <label className="inline-flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                    <input type="checkbox" className="accent-[var(--accent-primary)]" checked={acked} onChange={(e) => onAck(e.target.checked)} />
                    {ackLabel(line, t)}
                </label>
            ) : null}
            {line.need === 'reason' ? (
                <input
                    type="text"
                    value={reason}
                    onChange={(e) => onReason(e.target.value)}
                    aria-label={t('studio_tests.golive_reason_label', 'Why is it gone?')}
                    placeholder={t('studio_tests.golive_reason_label', 'Why is it gone?')}
                    className="rounded-md border px-2 py-1 border-[var(--border-default)] bg-transparent text-[var(--text-primary)]"
                />
            ) : null}
            {line.need === 'fix' ? <span className="text-[var(--text-tertiary)]">{t('studio_tests.golive_need_fix', 'Fix first')}</span> : null}
        </li>
    );
}

interface LineGroupsProps {
    lines: GoLiveLine[];
    acks: Set<string>;
    reasons: Record<string, string>;
    onAck: (key: string, on: boolean) => void;
    onReason: (key: string, reason: string) => void;
}

/** One group: its heading, one box for all its boxes when it has several, and its lines. */
function LineGroupBlock({ group, lines, acks, reasons, onAck, onReason }: LineGroup & Omit<LineGroupsProps, 'lines'>) {
    const { t } = useTranslation();
    const visualGroup = useVisualDefinition() && group === 'group_build';
    const ackKeys = lines.filter((l) => l.need === 'ack').map((l) => l.key);
    const all = ackKeys.length > 0 && ackKeys.every((k) => acks.has(k));
    return (
        <li className="py-1.5" data-testid="golive-group" data-group={group}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-medium text-[var(--text-secondary)]">
                    {visualGroup ? t('studio_visual.custom', 'Reusable components') : t(`studio_golive.${group}`, GROUP_WORDS[group] ?? GROUP_WORDS.group_other)}
                </h4>
                {ackKeys.length > 1 ? (
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                        <input type="checkbox" className="accent-[var(--accent-primary)]" checked={all} data-testid="golive-group-ack"
                            onChange={(e) => { for (const k of ackKeys) onAck(k, e.target.checked); }} />
                        {t('studio_golive.group_ack_all', 'All in this group acknowledged')}
                    </label>
                ) : null}
            </div>
            <ul>
                {lines.map((line) => (
                    <LineRow key={line.key} line={line} acked={acks.has(line.key)} reason={reasons[line.key] ?? ''}
                        onAck={(on) => onAck(line.key, on)} onReason={(r) => onReason(line.key, r)} />
                ))}
            </ul>
        </li>
    );
}

/** The lines of the check, grouped per kind. Also used by the data model save dialog. */
export function LineGroups({ lines, ...rest }: LineGroupsProps) {
    if (!lines.length) return null;
    return (
        <ul className="divide-y divide-[var(--border-default)] rounded-lg border border-[var(--border-default)] px-3 py-1">
            {groupLines(lines).map((g) => <LineGroupBlock key={g.group} {...g} {...rest} />)}
        </ul>
    );
}

const changeKey = (c: GoLiveChange): string => `${c.area}:${c.id}:${c.change}`;

/** The heading of a section of "What changes". */
function sectionTitle(t: TranslateFn, name: string, visual: boolean): string {
    if (visual && name === 'codeFiles') return t('studio_component_ui.behaviour', 'Component behaviour');
    if (visual && name === 'codeSchemas') return t('studio_component_ui.settings', 'Component settings');
    if (name === 'codeFiles') return t('studio_code.section_files', 'Code files');
    if (name === 'codeSchemas') return t('studio_code.section_schemas', 'Code schemas');
    if (name === 'dataModel') return t('studio_golive.section_data_model', 'Data model');
    if (name === 'tests') return t('studio_golive.section_tests', 'Tests');
    return t('studio_golive.section_other', 'Other changes');
}

function changeSummary(change: string, name: string, t: TranslateFn) {
    if (change === 'added') return t('studio_component_ui.added', 'Added “{name}”', { name });
    if (change === 'removed') return t('studio_component_ui.removed', 'Removed “{name}”', { name });
    return t('studio_component_ui.changed', 'Updated “{name}”', { name });
}

/** Section names are plural. Publication entries from the server are singular. */
function componentSection(item: GoLiveChange) {
    if (item.area === 'codeFile' || item.area === 'codeFiles') return 'codeFiles';
    if (item.area === 'codeSchema' || item.area === 'codeSchemas') return 'codeSchemas';
    return null;
}

function sharedChange(path: string, t: TranslateFn) {
    if (path === 'app/Root.tsx') return t('studio_visual.shared_layout', 'Shared layout');
    if (path.endsWith('.css')) return t('studio_visual.shared_style', 'Styles');
    if (path.endsWith('.json')) return t('studio_visual.shared_values', 'Shared content');
    if (path.startsWith('assets/')) return t('studio_visual.shared_media', 'App assets');
    return null;
}

/** Keep the exact change for review, with the familiar component name first. */
function ChangeText({ item, brief = false }: { item: GoLiveChange; brief?: boolean }) {
    const { t } = useTranslation();
    const definition = useVisualDefinition();
    const detail = sayMsg(t, item.msg, item.text);
    const section = componentSection(item);
    if (!definition || !section) return detail;
    const name = affectedComponent(definition, item.id, t) ?? sharedChange(item.id, t) ?? sectionTitle(t, section, true);
    const summary = changeSummary(item.change, name, t);
    return brief ? summary : <details><summary className="cursor-pointer">{summary}</summary>{detail}</details>;
}

/** The sections other parts add to "What changes", each under its own heading: one list of changes, in parts. */
function ChangeSections({ sections }: { sections: Array<[string, GoLiveChange[]]> }) {
    const { t } = useTranslation();
    const visual = !!useVisualDefinition();
    return (
        <>
            {sections.map(([name, list]) => (
                <section key={name} className="mt-3 flex flex-col gap-1" data-testid={`golive-section-${name}`}>
                    <h4 className="text-xs font-medium text-[var(--text-secondary)]">{sectionTitle(t, name, visual)}</h4>
                    <ul className="flex flex-col gap-1.5 text-xs text-[var(--text-primary)]">
                        {list.map((c) => <li key={changeKey(c)}><ChangeText item={c} /></li>)}
                    </ul>
                </section>
            ))}
        </>
    );
}

/** "What changes" in detail: every change of the app, then the sections; an empty list says so. */
function ChangesPanel({ view, open, onClose }: { view: GoLiveView; open: boolean; onClose: () => void }) {
    const { t } = useTranslation();
    const { changes } = view.impact;
    // Which screens read a field whose type changes, by their names: the change itself is a line of `changes`.
    const reads = (view.impact.typeChanges ?? []).filter((c) => c.msg || c.text);
    const sections = Object.entries(view.impact.sections ?? {}).filter(([, list]) => Array.isArray(list) && list.length > 0);
    return (
        <Modal open={open} onClose={onClose} placement="right" size="md" title={t('studio_tests.golive_what_changes', 'What changes')}>
            {changes.length === 0 && sections.length === 0 ? (
                <p className="text-sm text-[var(--text-tertiary)]" data-testid="golive-no-changes">{t('studio_tests.golive_no_changes', 'Nothing changed since the last publication.')}</p>
            ) : null}
            {changes.length > 0 ? (
                <ul className="flex flex-col gap-1.5 text-xs text-[var(--text-primary)]" data-testid="golive-changes">
                    {changes.map((c) => <li key={changeKey(c)}><ChangeText item={c} /></li>)}
                    {reads.map((c) => <li key={`type:${c.table}.${c.field}`} data-testid="golive-type-read">{sayMsg(t, c.msg, c.text ?? '')}</li>)}
                </ul>
            ) : null}
            <ChangeSections sections={sections} />
        </Modal>
    );
}

/**
 * While the round runs: how far it is, read every few seconds, and that publishing follows only
 * when a publication waits for it. When it ends the check is read again, so its verdict shows
 * without opening the dialog anew. Only an answer read since it showed counts.
 */
function RoundRunning({ appId, rounds, onEnded }: { appId: string; rounds: WaitingApi; onEnded: () => void }) {
    const { t } = useTranslation();
    const progress = useRoundProgress(rounds, appId, true);
    const answer = progress.isFetchedAfterMount ? progress.data : undefined;
    const round = answer?.round ?? null;
    const follows = answer?.waiting?.state === 'waiting';
    const ended = useRef(false);
    useEffect(() => {
        if (answer && !answer.round?.running && !ended.current) { ended.current = true; onEnded(); }
    }, [answer, onEnded]);
    return (
        <p className="inline-flex items-center gap-2 text-xs text-[var(--text-tertiary)]" data-testid="golive-round-running">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>
                {round?.total
                    ? t('studio_tests.golive_round_progress', 'The check runs: {done} of {total} tests done.', { done: round.done, total: round.total })
                    : t('studio_tests.golive_running', 'The check is running.')}
                {follows ? ` ${t('studio_tests.golive_publish_follows', 'Publishing goes on by itself when it is green.')}` : null}
            </span>
        </p>
    );
}

/** How many of the changes the check shows inline before "All changes". */
const SHOWN_CHANGES = 3;

/** What changes, in the flow: how many, the first few, and all of them in the panel on the right. */
function ChangesInline({ view, onAll }: { view: GoLiveView; onAll: () => void }) {
    const { t } = useTranslation();
    const sectioned = Object.values(view.impact.sections ?? {}).filter((list) => Array.isArray(list)).flat();
    const all = [...view.impact.changes, ...sectioned];
    const sentence = view.firstPublication
        ? t('studio_tests.golive_changes_first', 'Nothing of this app was live before: everything in it goes live.')
        : (all.length
            ? t('studio_tests.golive_changes_count', 'What changes since the last publication: {count}.', { count: all.length })
            : t('studio_tests.golive_no_changes', 'Nothing changed since the last publication.'));
    return (
        <section className="flex flex-col gap-1 text-xs" data-testid="golive-changes-inline">
            <h4 className="font-medium text-[var(--text-secondary)]">{t('studio_tests.golive_what_changes', 'What changes')}</h4>
            <p className="text-[var(--text-primary)]" data-testid="golive-changes-sentence">{sentence}</p>
            {!view.firstPublication && all.length ? (
                <ul className="flex list-disc flex-col gap-0.5 pl-4 text-[var(--text-secondary)]">
                    {all.slice(0, SHOWN_CHANGES).map((c) => <li key={changeKey(c)}><ChangeText item={c} brief /></li>)}
                    {all.length > SHOWN_CHANGES ? (
                        <li className="list-none" data-testid="golive-changes-more">
                            {t('studio_tests.golive_changes_more', 'And {count} more: see All changes.', { count: all.length - SHOWN_CHANGES })}
                        </li>
                    ) : null}
                </ul>
            ) : null}
            {all.length ? (
                <div><button type="button" className={BUTTON} onClick={onAll}>{t('studio_tests.golive_changes_all', 'All changes')}</button></div>
            ) : null}
        </section>
    );
}

/** How a finished round ended, with when: "2 of 2 tests passed (11 Dec, 06:01)". Nothing while none finished. */
function roundResultSentence(round: GoLiveView['round'], t: TranslateFn, locale?: string): string | null {
    if (!round?.at || !round.total || !['passed', 'failed', 'error'].includes(round.verdict)) return null;
    const time = new Date(round.at).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const passed = round.passed ?? 0;
    return passed === round.total
        ? t('studio_tests.golive_round_passed', '{passed} of {total} tests passed ({time}).', { passed, total: round.total, time })
        : t('studio_tests.golive_round_failed', '{failed} of {total} tests did not pass ({time}).', { failed: round.total - passed, total: round.total, time });
}

/** The tests of the round, each with its revision and, once the round ran, how it did; above them how the round ended. */
function TestList({ view }: { view: GoLiveView }) {
    const { t, locale } = useTranslation();
    const tests = view.round?.tests.length ? view.round.tests : view.tests;
    const result = roundResultSentence(view.round, t, locale);
    if (!tests.length) return null;
    return (
        <div className="text-xs">
            <strong className="text-[var(--text-primary)]">{t('studio_tests.golive_tests_title', 'Tests in this check')}</strong>
            {result ? <p className="mt-1 text-[var(--text-primary)]" data-testid="golive-round-result">{result}</p> : null}
            <ul className="mt-1 flex flex-col gap-0.5 text-[var(--text-secondary)]">
                {tests.map((test) => (
                    <li key={test.id} data-status={test.status ?? ''}>
                        {t('studio_tests.golive_test_line', '{name}, revision {revision}', { name: test.name, revision: test.revision ?? 1 })}
                        {test.status && test.status !== 'not_run' ? ` · ${statusWord(test.status as TestStatus, t)}` : null}
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** "Run every test" and the policy: the owner's (collab/buildRights.ts); a builder is told so. */
function OwnerControls({ appId, view, api, busy, onRun, onSaved }: { appId: string; view: GoLiveView; api: GoLiveApi; busy: boolean; onRun: () => void; onSaved: () => void }) {
    const { t } = useTranslation();
    const mayRun = useMayDo('tests_run');
    const maySetPolicy = useMayDo('policy');
    if (!mayRun || !maySetPolicy) return <OwnerPart text={t('studio_tests.golive_owner_only', 'The owner of the app runs the check and sets its policy.')} />;
    return (
        <>
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={BUTTON} disabled={busy} onClick={onRun}>{t('studio_tests.golive_run', 'Run every test')}</button>
            </div>
            <PolicySettings appId={appId} view={view} api={api} onSaved={onSaved} />
        </>
    );
}

export default function GoLiveTab({ appId, sharedGroups, refused = null, acks, reasons, onAck, onReason, api = goLiveApi, rounds = defaultWaitingApi, audienceBlocked, componentAlert }: GoLiveTabProps) {
    const { t } = useTranslation();
    const visual = !!useVisualDefinition();
    const { client } = useOptionalQueryClient();
    const preview = useGoLivePreview(api, appId, true, sharedGroups);
    const [changesOpen, setChangesOpen] = useState(false);
    // "Run every test" started a round (or found one running): follow it even when the check answers
    // the verdict of a report it already has for this draft.
    const [runFollowed, setRunFollowed] = useState(false);
    const reload = () => { void invalidateTestResults(client, appId); };
    const roundEnded = () => { setRunFollowed(false); reload(); };
    const run = useMutation({
        mutationFn: () => sharedGroups ? api.run(appId, sharedGroups) : api.run(appId),
        onSuccess: () => { toast.success(t('studio_tests.golive_run_started', 'The check runs every test of the app.')); setRunFollowed(true); reload(); },
        onError: (err) => toast.error(messageOf(err, t('studio_tests.golive_run_failed', 'The check could not be started.'))),
    }, client);
    const view = refused ?? preview.data ?? null;
    if (!view) {
        if (preview.isError) return <p className="text-sm text-[var(--text-tertiary)]">{t('studio_tests.golive_load_failed', 'The check could not be loaded.')}</p>;
        return <p className="inline-flex items-center gap-2 text-sm text-[var(--text-tertiary)]"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t('studio_tests.golive_loading', 'Checking…')}</p>;
    }
    const running = runFollowed || view.round?.verdict === 'running';
    const { showVerdict, lines } = checkDetails(view, visual, componentAlert, audienceBlocked);
    return (
        <div className="flex flex-col gap-3" data-testid="golive-tab" data-outcome={view.outcome}>
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">{t('studio_tests.golive_check_title', 'What the check found')}</h3>
            {showVerdict && <p className="text-sm text-[var(--text-primary)]" data-testid="golive-sentence">{sayMsg(t, view.sentenceMsg, view.sentence)}</p>}
            {running ? <RoundRunning key={view.round?.jobId ?? 'run'} appId={appId} rounds={rounds} onEnded={roundEnded} /> : null}
            <ChangesInline view={view} onAll={() => setChangesOpen(true)} />
            <LineGroups lines={lines} acks={acks} reasons={reasons} onAck={onAck} onReason={onReason} />
            <TestList view={view} />
            <TableChecks lines={view.checks} />
            <OwnerControls appId={appId} view={view} api={api} busy={run.isPending || running} onRun={() => run.mutate()} onSaved={reload} />
            <ChangesPanel view={view} open={changesOpen} onClose={() => setChangesOpen(false)} />
        </div>
    );
}
