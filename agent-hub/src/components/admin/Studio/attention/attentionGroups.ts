import type { AttentionItem } from './attentionChecks.types';
import { attentionPath } from './attentionLink';

/**
 * What the "Needs attention" list draws: one entry per APP (its findings folded
 * together) and one entry per finding of any other kind.
 *
 * An app can carry dozens of validator findings; listing each one drowns the
 * list and names no app. Grouped, the person sees "Offerteportaal · 3 things
 * to check" with a way into that app's editor. The order of the entries is the
 * order of their worst finding, so the list stays severity-first.
 *
 * Pure and JSX-free so the rule is testable without a screen.
 */

/** The plain-language reason a validator code stands for: the family before the first dot. */
export type AttentionReason =
    | 'data_not_moved' | 'binding' | 'action' | 'formula' | 'variable' | 'look' | 'other';

const FAMILY_REASON: Readonly<Record<string, AttentionReason>> = Object.freeze({
    binding: 'binding', dataset: 'binding', roles: 'binding',
    action: 'action', step: 'action', event: 'action', form: 'action', watcher: 'action', watchers: 'action', trigger: 'action', mailbox_hook: 'action',
    formula: 'formula',
    variable: 'variable', variables: 'variable',
    style: 'look', design: 'look', theme_override: 'look', layout: 'look', component: 'look', prop: 'look', node: 'look', section: 'look', screen: 'look', screens: 'look',
});

/** One validator code → the reason it is shown under. Never the code itself. */
export function reasonOf(code: string): AttentionReason {
    if (code === 'app.data_not_moved') return 'data_not_moved';
    const family = code.includes('.') ? code.slice(0, code.indexOf('.')) : code;
    return FAMILY_REASON[family] || 'other';
}

export interface AttentionAppGroup {
    type: 'app';
    key: string;
    appId: string;
    name: string | null;
    count: number;
    severity: string;
    /** Each distinct reason once, in order of first appearance. */
    reasons: AttentionReason[];
    path: string | null;
}

interface AttentionSingle {
    type: 'single';
    item: AttentionItem;
}

export type AttentionEntry = AttentionAppGroup | AttentionSingle;

const isAppFinding = (item: AttentionItem) => item.finding.source === 'appValidation' && !!item.finding.targetId;

/** Items (already severity-sorted) → entries. */
export function groupAttention(items: readonly AttentionItem[]): AttentionEntry[] {
    const entries: AttentionEntry[] = [];
    const byApp = new Map<string, AttentionAppGroup>();
    for (const item of items) {
        if (!isAppFinding(item)) { entries.push({ type: 'single', item }); continue; }
        const appId = item.finding.targetId as string;
        let group = byApp.get(appId);
        if (!group) {
            group = {
                type: 'app', key: `app:${appId}`, appId, name: item.finding.targetTitle, count: 0,
                severity: item.severity, reasons: [],
                // The editor of the app, not the row's own deep link (which can point at its data page).
                path: attentionPath({ kind: 'app', finding: { targetId: appId } }),
            };
            byApp.set(appId, group);
            entries.push(group);
        }
        group.count += 1;
        const reason = reasonOf(item.finding.code);
        if (!group.reasons.includes(reason)) group.reasons.push(reason);
    }
    return entries;
}
