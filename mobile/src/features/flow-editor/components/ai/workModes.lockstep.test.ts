/**
 * Lockstep: the automations assistant's work modes against the web.
 *
 *   TEXTUAL       WORK_MODES ↔ chat/WorkModePicker.tsx: the same ids, i18n
 *                 keys, English and order (the icon by the web's Lucide name);
 *                 turnWork ↔ builderSend.ts: the lines that decide what a turn
 *                 sends with its work mode; the hook sends the five keys only
 *                 with a work mode.
 *   DIFFERENTIAL  editsBesideLiveVersion ↔ build/workingCopyNote.ts, over the
 *                 live states of a row.
 */

import { NO_REVIEW, type BuilderReview } from '@/features/flow-editor/api';
import type { LiveRow } from '@/features/flow-editor/components/build/liveState';
import { loadWebModule, webSourceText } from '@/shared/testing/webModule';

import { editsBesideLiveVersion, turnWork, WORK_MODE_KEY_PREFIX, WORK_MODES } from './workModes';

const BUILDER = 'components/automation/Builder';

describe('the work modes', () => {
    const picker = webSourceText(`${BUILDER}/chat/WorkModePicker.tsx`);
    const web = [...picker.matchAll(/\{ id: '(\w+)', Icon: (\w+), key: '(\w+)', label: '([^']+)', description: '([^']+)' \}/g)]
        .map((m) => ({ id: m[1], icon: m[2], key: m[3], en: m[4], hintEn: m[5] }));

    it('reads the web list at all', () => {
        expect(web.length).toBeGreaterThanOrEqual(5);
    });

    it('offers the web modes, in its order, with its words and icons', () => {
        expect(WORK_MODES).toEqual(web);
        expect(picker).toContain(`keyPrefix = '${WORK_MODE_KEY_PREFIX}'`);
        // The picker's fallback when the stored mode is unknown.
        expect(picker).toContain("modes.find((m: WorkMode) => m.id === value) || modes.find((m: WorkMode) => m.id === 'approve') || modes[0]");
    });

    it('starts in the web default', () => {
        expect(webSourceText(`${BUILDER}/useBuilderShellState.ts`)).toContain("WORK_MODE_IDS.includes(saved) ? saved : 'approve';");
    });
});

describe('what a turn sends with its work mode', () => {
    const send = webSourceText(`${BUILDER}/builderSend.ts`);
    const hook = webSourceText('hooks/useAutomationBuilderStream.ts');
    const plan = (status: string, pauseAfterStep = false): BuilderReview => ({
        ...NO_REVIEW,
        plan: { id: 'p1', version: 1, title: '', goal: '', steps: [], assumptions: [], prerequisites: [], tests: [], datatables: [], useDatatables: [], status: status as 'review', pauseAfterStep },
    });

    it('follows the web send rules', () => {
        expect(send).toContain('const approvedPlanId = options.approvedPlanId || followUpPlanId({ plan: c.state.reviewPlan, questionsPlanId: c.state.reviewQuestionsPlanId, answering: !!options.answers });');
        expect(send).toContain("workMode: approvedPlanId && c.workMode !== 'describe' ? 'plan' : c.workMode,");
        expect(send).toContain('pauseAfterStep: options.pauseAfterStep ?? (!!approvedPlanId && !!c.state.reviewPlan?.pauseAfterStep),');
        expect(hook).toContain('...(workMode ? { workMode, alwaysPlanLarge, pauseAfterStep, approvedPlanId, selectedStepId } : {}),');
    });

    it('continues an open plan, and keeps describe’s words for it', () => {
        expect(turnWork({ workMode: 'approve', alwaysPlanLarge: true, review: NO_REVIEW })).toEqual({ workMode: 'approve', approvedPlanId: null, alwaysPlanLarge: true, pauseAfterStep: false, selectedStepId: null });
        expect(turnWork({ workMode: 'build', alwaysPlanLarge: false, review: plan('building', true) })).toMatchObject({ workMode: 'plan', approvedPlanId: 'p1', pauseAfterStep: true });
        expect(turnWork({ workMode: 'describe', alwaysPlanLarge: true, review: plan('paused') })).toMatchObject({ workMode: 'describe', approvedPlanId: 'p1' });
        expect(turnWork({ workMode: 'discuss', alwaysPlanLarge: true, review: plan('review') })).toMatchObject({ workMode: 'discuss', approvedPlanId: null });
        expect(turnWork({ workMode: 'discuss', alwaysPlanLarge: true, review: plan('review'), approvedPlanId: 'p1', pauseAfterStep: false })).toMatchObject({ workMode: 'plan', approvedPlanId: 'p1', pauseAfterStep: false });
        expect(turnWork({ workMode: 'plan', alwaysPlanLarge: true, review: { ...plan('review'), questionsPlanId: 'p1' }, answering: true })).toMatchObject({ approvedPlanId: 'p1' });
    });
});

describe('the working-copy note', () => {
    const { editsBesideLiveVersion: webEdits } = loadWebModule<{ editsBesideLiveVersion: (row: unknown) => boolean }>(`${BUILDER}/build/workingCopyNote.ts`);
    const rows: (LiveRow | null)[] = [
        null,
        {},
        { isActive: true, version: 5, liveVersion: 3, pendingChanges: 2 },
        { isActive: true, version: 3, liveVersion: 3, pendingChanges: 0 },
        { isActive: false, version: 5, liveVersion: 3 },
        { isActive: true, version: 1, liveVersion: null, neverLive: true },
        { isActive: false, isDraft: true, version: 1, neverLive: true },
        { isActive: true, version: 2 },
    ];

    it.each(rows.map((r, i) => [i, r] as const))('row %i: the note shows when the web shows it', (_i, row) => {
        expect(editsBesideLiveVersion(row)).toBe(webEdits(row));
    });

    it('shows for a live automation at all', () => {
        expect(rows.map(editsBesideLiveVersion)).toContain(true);
        expect(rows.map(editsBesideLiveVersion)).toContain(false);
    });
});
