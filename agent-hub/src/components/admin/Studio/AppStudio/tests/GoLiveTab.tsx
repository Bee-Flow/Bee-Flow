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
import TableChecks from './TableChecks';
import { useEffect, useId, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import toast from '@/components/shared/Toast';
import { messageOf } from '@/utils/caughtError';
import { goLiveApi, goLivePreviewKey, useGoLivePreview, useRoundProgress, waitingApi as defaultWaitingApi } from './goLiveApi';
import type { GoLiveApi, GoLiveChange, GoLiveLine, GoLivePolicy, GoLiveView, WaitingApi } from './goLiveApi';
import { sayMsg } from './sayMsg';
import { ackLabel, statusWord } from './testsModel';
import type { TestStatus } from './testsApi';
import { useMayDo } from '../collab/buildRights';
import OwnerPart from '../collab/OwnerPart';

export interface GoLiveTabProps {
    appId: string;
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

const POLICIES: GoLivePolicy[] = ['off', 'warn', 'block'];
const BUTTON = 'rounded-md border px-2.5 py-1 text-xs border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50';

function policyWord(t: TranslateFn, p: GoLivePolicy): string {
    if (p === 'off') return t('studio_tests.golive_policy_off', 'Off');
    if (p === 'warn') return t('studio_tests.golive_policy_warn', 'Warn');
    return t('studio_tests.golive_policy_block', 'Block');
}

/** One line: its sentence, and the box or field it needs. Also used by the data model save dialog. */
function LineRow({ line, acked, reason, onAck, onReason }: { line: GoLiveLine; acked: boolean; reason: string; onAck: (on: boolean) => void; onReason: (r: string) => void }) {
    const { t } = useTranslation();
    return (
        <li className="flex flex-col gap-1 py-1.5 text-xs" data-testid="golive-line" data-need={line.need}>
            <span className="text-[var(--text-primary)]">{sayMsg(t, line.msg, line.text)}</span>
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

/** The group a line belongs to, by its kind: the key of the group's heading. */
const GROUP_OF: Readonly<Record<string, string>> = Object.freeze({
    screen_reached: 'group_screens', action_reached: 'group_actions', screen_lost: 'group_lost', action_lost: 'group_lost',
    table_wider: 'group_tables', table_narrower: 'group_tables', column_visible: 'group_fields', column_hidden: 'group_fields',
    column_writable: 'group_fields', role_mapping_changed: 'group_roles', effect_added: 'group_effects',
    trigger_armed: 'group_triggers', trigger_disarmed: 'group_triggers', measure_visible: 'group_measures',
    name_removed: 'group_removed', live_reads_field: 'group_live', live_field_type: 'group_live', live_field_rule: 'group_live',
    tests_red: 'group_tests', tests_not_run: 'group_tests', tests_running: 'group_tests', tests_infra: 'group_tests',
    test_removed: 'group_tests', model_change: 'group_model', public_unreadable: 'group_tables',
    scan_warning: 'group_speed', scan_warning_recipe: 'group_speed', scan_warning_measure: 'group_speed', untested_recipe: 'group_tests', untested_measure: 'group_tests', first_publication: 'group_first', build_red: 'group_build', build_stale: 'group_build', build_missing: 'group_build',
});
const GROUP_WORDS: Readonly<Record<string, string>> = Object.freeze({
    group_screens: 'New screens someone can open', group_actions: 'New actions someone can run', group_lost: 'Access that is lost',
    group_tables: 'Access to tables', group_fields: 'Access to fields', group_roles: 'Who gets which role',
    group_effects: 'New effects of actions', group_triggers: 'Actions that run by themselves', group_measures: 'Measures',
    group_removed: 'Gone since the last publication', group_live: 'Fields the live version reads', group_tests: 'Tests',
    group_model: 'Data model changes', group_speed: 'Speed', group_first: 'First publication', group_build: 'App code',
    group_other: 'Other changes',
});

export type LineGroup = { group: string; lines: GoLiveLine[] };

/** The lines per kind, in the order the check gives them. */
function groupLines(lines: GoLiveLine[]): LineGroup[] {
    const out: LineGroup[] = [];
    for (const line of lines) {
        const group = Object.hasOwn(GROUP_OF, line.code) ? GROUP_OF[line.code] : 'group_other';
        const found = out.find((g) => g.group === group);
        if (found) found.lines.push(line); else out.push({ group, lines: [line] });
    }
    return out;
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
    const ackKeys = lines.filter((l) => l.need === 'ack').map((l) => l.key);
    const all = ackKeys.length > 0 && ackKeys.every((k) => acks.has(k));
    return (
        <li className="py-1.5" data-testid="golive-group" data-group={group}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-medium text-[var(--text-secondary)]">{t(`studio_golive.${group}`, GROUP_WORDS[group] ?? GROUP_WORDS.group_other)}</h4>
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
function sectionTitle(t: TranslateFn, name: string): string {
    if (name === 'codeFiles') return t('studio_code.section_files', 'Code files');
    if (name === 'codeSchemas') return t('studio_code.section_schemas', 'Code schemas');
    if (name === 'dataModel') return t('studio_golive.section_data_model', 'Data model');
    if (name === 'tests') return t('studio_golive.section_tests', 'Tests');
    return t('studio_golive.section_other', 'Other changes');
}

/** The sections other parts add to "What changes", each under its own heading: one list of changes, in parts. */
function ChangeSections({ sections }: { sections: Array<[string, GoLiveChange[]]> }) {
    const { t } = useTranslation();
    return (
        <>
            {sections.map(([name, list]) => (
                <section key={name} className="mt-3 flex flex-col gap-1" data-testid={`golive-section-${name}`}>
                    <h4 className="text-xs font-medium text-[var(--text-secondary)]">{sectionTitle(t, name)}</h4>
                    <ul className="flex flex-col gap-1.5 text-xs text-[var(--text-primary)]">
                        {list.map((c) => <li key={changeKey(c)}>{sayMsg(t, c.msg, c.text)}</li>)}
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
                    {changes.map((c) => <li key={changeKey(c)}>{sayMsg(t, c.msg, c.text)}</li>)}
                    {reads.map((c) => <li key={`type:${c.table}.${c.field}`} data-testid="golive-type-read">{sayMsg(t, c.msg, c.text ?? '')}</li>)}
                </ul>
            ) : null}
            <ChangeSections sections={sections} />
        </Modal>
    );
}

/** What a choice of the policy means, in one sentence. */
function policySentence(t: TranslateFn, p: GoLivePolicy | null, inForce: GoLivePolicy): string {
    if (p === 'off') return t('studio_tests.golive_policy_off_desc', 'No tests run before publishing. Access changes, removed parts and the code build are still checked.');
    if (p === 'warn') return t('studio_tests.golive_policy_warn_desc', 'Every test runs before publishing; a failing test needs your acknowledgement.');
    if (p === 'block') return t('studio_tests.golive_policy_block_desc', 'Every test runs before publishing, and a second person acknowledges what the check finds.');
    return t('studio_tests.golive_policy_default_desc', 'What your organisation sets for every app. Now: {policy}.', { policy: policyWord(t, inForce) });
}

/** The app's own policy, under "Settings": default or a word a person picks, each with one sentence. */
function PolicySettings({ appId, view, api, onSaved }: { appId: string; view: GoLiveView; api: GoLiveApi; onSaved: () => void }) {
    const { t } = useTranslation();
    const { client } = useOptionalQueryClient();
    const name = useId();
    const save = useMutation({
        mutationFn: (p: GoLivePolicy | null) => api.setPolicy(appId, p),
        onSuccess: onSaved,
        onError: (err) => toast.error(messageOf(err, t('studio_tests.golive_policy_failed', 'The policy could not be saved.'))),
    }, client);
    const choices: Array<GoLivePolicy | null> = [null, ...POLICIES];
    return (
        <details className="text-xs text-[var(--text-secondary)]" data-testid="golive-settings">
            <summary className="cursor-pointer select-none">{t('studio_tests.golive_settings', 'Settings')}</summary>
            <fieldset className="mt-2 flex flex-col gap-2" disabled={save.isPending}>
                <legend className="mb-1 font-medium text-[var(--text-primary)]">{t('studio_tests.golive_policy_label', 'Check policy')}</legend>
                {choices.map((p) => (
                    <label key={p ?? 'default'} className="flex cursor-pointer items-start gap-2">
                        <input type="radio" name={name} className="mt-0.5 accent-[var(--accent-primary)]" checked={(view.policy.appPolicy ?? null) === p} onChange={() => save.mutate(p)} />
                        <span>
                            <span className="font-medium text-[var(--text-primary)]">{p ? policyWord(t, p) : t('studio_tests.golive_policy_default', 'Default')}</span>
                            {' · '}
                            {policySentence(t, p, view.policy.policy)}
                        </span>
                    </label>
                ))}
            </fieldset>
        </details>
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
                    {all.slice(0, SHOWN_CHANGES).map((c) => <li key={changeKey(c)}>{sayMsg(t, c.msg, c.text)}</li>)}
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

export default function GoLiveTab({ appId, refused = null, acks, reasons, onAck, onReason, api = goLiveApi, rounds = defaultWaitingApi }: GoLiveTabProps) {
    const { t } = useTranslation();
    const { client } = useOptionalQueryClient();
    const preview = useGoLivePreview(api, appId);
    const [changesOpen, setChangesOpen] = useState(false);
    // "Run every test" started a round (or found one running): follow it even when the check answers
    // the verdict of a report it already has for this draft.
    const [runFollowed, setRunFollowed] = useState(false);
    const reload = () => { void client.invalidateQueries({ queryKey: goLivePreviewKey(appId) }); };
    const roundEnded = () => { setRunFollowed(false); reload(); };
    const run = useMutation({
        mutationFn: () => api.run(appId),
        onSuccess: () => { toast.success(t('studio_tests.golive_run_started', 'The check runs every test of the app.')); setRunFollowed(true); reload(); },
        onError: (err) => toast.error(messageOf(err, t('studio_tests.golive_run_failed', 'The check could not be started.'))),
    }, client);
    const view = refused ?? preview.data ?? null;
    if (!view) {
        if (preview.isError) return <p className="text-sm text-[var(--text-tertiary)]">{t('studio_tests.golive_load_failed', 'The check could not be loaded.')}</p>;
        return <p className="inline-flex items-center gap-2 text-sm text-[var(--text-tertiary)]"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t('studio_tests.golive_loading', 'Checking…')}</p>;
    }
    const running = runFollowed || view.round?.verdict === 'running';
    return (
        <div className="flex flex-col gap-3" data-testid="golive-tab" data-outcome={view.outcome}>
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">{t('studio_tests.golive_check_title', 'What the check found')}</h3>
            <p className="text-sm text-[var(--text-primary)]" data-testid="golive-sentence">{sayMsg(t, view.sentenceMsg, view.sentence)}</p>
            {running ? <RoundRunning key={view.round?.jobId ?? 'run'} appId={appId} rounds={rounds} onEnded={roundEnded} /> : null}
            <ChangesInline view={view} onAll={() => setChangesOpen(true)} />
            <LineGroups lines={view.lines} acks={acks} reasons={reasons} onAck={onAck} onReason={onReason} />
            <TestList view={view} />
            <TableChecks lines={view.checks} />
            <OwnerControls appId={appId} view={view} api={api} busy={run.isPending || running} onRun={() => run.mutate()} onSaved={reload} />
            <ChangesPanel view={view} open={changesOpen} onClose={() => setChangesOpen(false)} />
        </div>
    );
}
