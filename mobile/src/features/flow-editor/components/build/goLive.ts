/**
 * What "Go live" and "Make vN live" ask before they act — the pure half of
 * the web builder's header/GoLiveDialog.tsx and the checklist rows of
 * settings/ReadinessChecklist.tsx, pinned by goLive.lockstep.test.ts (the
 * web's functions are cut out of those component files and run beside these).
 *
 *   - one sentence on what the server will do (routes/automation/activate.js):
 *     Make live puts the working copy live; Go live on a never-live automation
 *     does that AND switches it on; Go live on a paused one only switches the
 *     live version back on, and changes saved since stay in the working copy;
 *   - only when a NEW version goes live does the sheet read the checklist,
 *     and when the last test failed, never ran or could not be read, the
 *     confirm button waits for an explicit "Make it live anyway".
 *
 * The server decides nothing on a test result; this only makes the choice a
 * deliberate one.
 */

import type { Readiness } from '@/features/flow-editor/api/readiness';
import type { Translate } from '@/features/flow-editor/model';

import type { LiveState } from './liveState';

export type GoLiveKind = 'publish' | 'activate';

/** What pressing the button does, in one sentence. */
export function goLiveSentence(live: LiveState, action: GoLiveKind, t: Translate): string {
    const version = live.workingVersion ?? '';
    const liveVersion = live.liveVersion ?? '';
    if (action === 'publish') {
        return live.liveVersion == null
            ? t('automations.golive.what_publish_first', 'This makes v{version} the live version.', { version })
            : t('automations.golive.what_publish', 'v{live} is live. This makes v{version} live.', { live: liveVersion, version });
    }
    if (live.kind === 'never') {
        return t('automations.golive.what_first', 'This automation has never been live. This makes v{version} live and switches it on.', { version });
    }
    return live.pendingChanges > 0
        ? t('automations.golive.what_resume_pending', 'This switches the automation back on with v{live}. Your changes in v{version} stay in the working copy until you make them live.', { live: liveVersion, version })
        : t('automations.golive.what_resume', 'This switches the automation back on. Runs use v{live}, the live version.', { live: liveVersion });
}

/** A new version goes live with this action (so it should have been tested); switching a paused one back on does not. */
export function putsNewVersionLive(live: LiveState, action: GoLiveKind): boolean {
    return action === 'publish' || live.kind === 'never';
}

/**
 * Why the person has to say "anyway", or null when the last test passed.
 * Checks that could not be read count as "not tested".
 */
export function untestedReason(readiness: Readiness | undefined, failed: boolean, t: Translate, { saved, version }: { saved: boolean; version: number | null }): string | null {
    if (!saved) return t('automations.golive.anyway_none', 'This automation has not been tested yet.');
    if (failed || !readiness) return t('automations.golive.anyway_unknown', 'The checks could not be loaded, so this version counts as not tested.');
    if (!readiness.lastTest) return t('automations.golive.anyway_none', 'This automation has not been tested yet.');
    if (!readiness.lastTest.ok) return t('automations.golive.anyway_failed', 'The last test failed.');
    if (version == null || version !== readiness.lastTest.version) {
        return t('automation_canvas.other_test', 'The last successful test does not cover this version.');
    }
    return null;
}

/** The sheet's title and its confirm button: "Make vN live" when a new version goes live, else "Activate". */
export function goLiveWords(live: LiveState, newVersion: boolean, t: Translate): { title: string; confirm: string } {
    const version = live.workingVersion ?? '';
    return newVersion
        ? {
            title: t('automations.golive.title_publish', 'Make v{version} live?', { version }),
            confirm: t('automations.header.make_live', 'Make v{version} live', { version }),
        }
        : {
            title: t('automations.golive.title_activate', 'Switch this automation back on?'),
            confirm: t('automations.header.activate', 'Activate'),
        };
}

/** "The last test ran on v3, not on v5." when the last test is of another version, else null. */
export function testedOnText(readiness: Readiness | undefined, workingVersion: number | null, t: Translate): string | null {
    const tested = readiness?.lastTest?.version ?? null;
    if (tested == null || workingVersion == null || tested === workingVersion) return null;
    return t('automations.golive.tested_on', 'The last test ran on v{tested}, not on v{version}.', { tested, version: workingVersion });
}

export type ReadinessState = 'ok' | 'todo' | 'failed' | 'optional';

export interface ReadinessItem {
    key: string;
    state: ReadinessState;
    label: string;
}

/** "11 min ago", in words the catalogue can translate. */
export function agoText(iso: string | null, t: Translate, now = Date.now()): string {
    if (!iso) return '';
    const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
    if (minutes < 1) return t('automations.ready.ago_now', 'just now');
    if (minutes < 60) return t('automations.ready.ago_min', '{n} min ago', { n: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t('automations.ready.ago_hours', '{n} h ago', { n: hours });
    return t('automations.ready.ago_days', '{n} days ago', { n: Math.floor(hours / 24) });
}

function aiActVisible(r: Readiness): boolean {
    return r.aiAct.required && r.aiAct.status !== 'not_required';
}

function testItem(r: Readiness, t: Translate, now: number, version: number | null): ReadinessItem {
    if (!r.lastTest) return { key: 'test', state: 'todo', label: t('automations.ready.test_none', 'Not tested yet') };
    if (version != null && r.lastTest.version !== version) {
        return { key: 'test', state: 'todo', label: t('automation_canvas.test_current', 'Test v{version} before publishing', { version }) };
    }
    const ago = agoText(r.lastTest.at, t, now);
    const base = r.lastTest.ok ? t('automations.ready.test_ok', 'Last test passed') : t('automations.ready.test_failed', 'Last test failed');
    return { key: 'test', state: r.lastTest.ok ? 'ok' : 'failed', label: ago ? `${base} · ${ago}` : base };
}

function stepsLabel({ issues, firstIssue }: Readiness['stepsComplete'], t: Translate) {
    if (firstIssue?.code === 'pin.edited_sample_blocks_activation') {
        return t('automation_canvas.review_sample', 'Remove the edited sample before publishing');
    }
    return issues > 1
        ? t('automation_canvas.review_issues', '{count} issues to resolve', { count: issues })
        : t('automation_canvas.review_issue', 'Check the step settings');
}

/**
 * The checklist rows, in the web's order. The AI Act row reads the checklist's
 * own status; the web also asks its automatic check, which the phone has no
 * call for, so a question that check found since is not reflected here.
 */
export function readinessItems(r: Readiness, t: Translate, version: number | null, now = Date.now()): ReadinessItem[] {
    const out: ReadinessItem[] = [];
    out.push(r.stepsComplete.ok
        ? { key: 'steps', state: 'ok', label: t('automations.ready.steps_ok', 'All steps filled in') }
        : { key: 'steps', state: 'todo', label: stepsLabel(r.stepsComplete, t) });
    out.push(testItem(r, t, now, version));
    if (aiActVisible(r)) {
        const state: ReadinessState = r.aiAct.status === 'valid' ? 'ok' : r.aiAct.status === 'prohibited' ? 'failed' : 'todo';
        out.push({ key: 'aiAct', state, label: t('automations.ready.aiact', 'AI Act check') });
    }
    out.push(r.description.ok
        ? { key: 'description', state: 'ok', label: t('automations.ready.description_ok', 'Description') }
        : { key: 'description', state: 'optional', label: t('automations.ready.description', 'Description (recommended)') });
    return out;
}
