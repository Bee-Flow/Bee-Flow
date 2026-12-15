import { ArrowUpRight, Circle, CircleCheck, CircleDashed, CircleX } from 'lucide-react';
import type { useTranslation } from '@/hooks/useTranslation';
import type { Readiness } from '@/api/queries/automation/readiness';
import type { AiActCheckResult } from '@/api/queries/automation/aiActCheck';
import { aiActVisible } from './AiActSection';

// The "Ready to activate?" checklist as a list and as rows, shared by the
// Settings rail (ReadinessRail) and the go-live dialog (header/GoLiveDialog),
// so both say the same thing about the same automation.

type T = ReturnType<typeof useTranslation>['t'];
type State = 'ok' | 'todo' | 'failed' | 'optional';

const ICON: Record<State, { Icon: typeof Circle; tone: string }> = {
    ok: { Icon: CircleCheck, tone: 'text-[var(--success-ink)]' },
    todo: { Icon: CircleDashed, tone: 'text-[var(--warning-ink)]' },
    failed: { Icon: CircleX, tone: 'text-[var(--error-ink)]' },
    optional: { Icon: Circle, tone: 'text-[var(--text-secondary)]' },
};


/** "11 min ago", in words the catalogue can translate. */
export function agoText(iso: string | null, t: T, now = Date.now()): string {
    if (!iso) return '';
    const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
    if (minutes < 1) return t('automations.ready.ago_now', 'just now');
    if (minutes < 60) return t('automations.ready.ago_min', '{n} min ago', { n: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t('automations.ready.ago_hours', '{n} h ago', { n: hours });
    return t('automations.ready.ago_days', '{n} days ago', { n: Math.floor(hours / 24) });
}

export type ReviewTarget = { kind: 'step'; path: string | null } | { kind: 'run'; id: string };
export interface ReadinessActions {
    onOpenSection?: (section: string) => void;
    onReview?: (target: ReviewTarget) => void;
}
export interface ReadinessItem { key: string; state: State; label: string; section?: string; target?: ReviewTarget; hint?: string }

/**
 * The AI Act row: Bee's own check when it has answered (it may have recorded
 * the check a moment ago, or found a question since), else the checklist.
 */
function aiActState(r: Readiness, check: AiActCheckResult | undefined): State {
    if (check && check.required) {
        if (check.questions.length) return 'todo';
        if (check.status === 'prohibited') return 'failed';
        if (check.status === 'valid') return 'ok';
    }
    return r.aiAct.status === 'valid' ? 'ok' : r.aiAct.status === 'prohibited' ? 'failed' : 'todo';
}

function testResult(test: Readiness['lastTest'], t: T, version?: number | null): ReadinessItem {
    if (!test) return { key: 'test', state: 'todo', label: t('automations.ready.test_none', 'Not tested yet') };
    const target = test.runId ? { kind: 'run' as const, id: test.runId } : undefined;
    const hint = t('automation_canvas.inspect_test', 'View test results');
    if (version != null && test.version !== version) {
        return { key: 'test', state: 'todo', target,
            hint: test.version == null ? hint : t('automation_canvas.inspect_previous', 'View test for v{version}', { version: test.version }),
            label: t('automation_canvas.test_current', 'Test v{version} before publishing', { version }) };
    }
    const ago = agoText(test.at, t);
    if (test.status === 'partial') {
        const title = t('automation_canvas.incomplete_test', 'Last test incomplete');
        return { key: 'test', target, hint, state: 'todo', label: ago ? `${title} · ${ago}` : title };
    }
    const base = test.ok ? t('automations.ready.test_ok', 'Last test passed') : t('automations.ready.test_failed', 'Last test failed');
    return { key: 'test', target, hint, state: test.ok ? 'ok' : 'failed', label: ago ? `${base} · ${ago}` : base };
}

function stepsLabel(steps: Readiness['stepsComplete'], t: T) {
    const { issues, firstIssue } = steps;
    if (firstIssue?.code === 'pin.edited_sample_blocks_activation') {
        return t('automation_canvas.review_sample', 'Remove the edited sample before publishing');
    }
    return issues > 1
        ? t('automation_canvas.review_issues', '{count} issues to resolve', { count: issues })
        : t('automation_canvas.review_issue', 'Check the step settings');
}

/** The checklist rows of GET /:id/readiness, in the order the rail and the go-live dialog show them. */
export function readinessItems(r: Readiness, t: T, check?: AiActCheckResult, version?: number | null): ReadinessItem[] {
    const out: ReadinessItem[] = [];
    out.push(r.stepsComplete.ok
        ? { key: 'steps', state: 'ok', label: t('automations.ready.steps_ok', 'All steps filled in') }
        : { key: 'steps', state: 'todo',
            target: { kind: 'step', path: r.stepsComplete.firstIssue?.path ?? null },
            hint: t('automation_canvas.review_steps', 'Review in editor'),
            label: stepsLabel(r.stepsComplete, t) });
    out.push(testResult(r.lastTest, t, version));
    if (aiActVisible(r)) {
        const state = aiActState(r, check);
        out.push({
            key: 'aiAct',
            state,
            label: t('automations.ready.aiact', 'AI Act check'),
            section: state === 'ok' ? undefined : 'ai-act',
        });
    }
    out.push(r.description.ok
        ? { key: 'description', state: 'ok', label: t('automations.ready.description_ok', 'Description') }
        : { key: 'description', state: 'optional', label: t('automations.ready.description', 'Description (recommended)'), section: 'general' });
    return out;
}

function reviewAction({ section, target }: ReadinessItem, { onOpenSection, onReview }: ReadinessActions) {
    if (section && onOpenSection) return () => onOpenSection(section);
    if (target && onReview) return () => onReview(target);
    return null;
}

export function ReadinessChecklist({ items, ...actions }: ReadinessActions & { items: ReadinessItem[] }) {
    return (
        <ul className="flex flex-col gap-1 text-[13px] leading-5">
            {items.map(item => {
                const { Icon, tone } = ICON[item.state];
                const review = reviewAction(item, actions);
                const body = (
                    <>
                        <Icon className={`mt-0.5 size-4 shrink-0 ${tone}`} aria-hidden />
                        <span className="min-w-0 flex-1 wrap-anywhere">
                            <span className={item.state === 'optional' ? 'text-[var(--text-secondary)]' : ''}>{item.label}</span>
                            {review && item.hint && <span className="block mt-0.5 text-xs font-medium underline underline-offset-2 text-[var(--text-primary)]">{item.hint}</span>}
                        </span>
                    </>
                );
                return (
                    <li key={item.key} data-state={item.state} data-testid={`ready-${item.key}`}>
                        {review ? (
                            <button type="button" onClick={review} className="w-full -mx-1.5 box-content px-1.5 py-1.5 rounded-lg flex items-start gap-2 text-left hover:bg-[var(--bg-tertiary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]">
                                {body}
                                <ArrowUpRight aria-hidden className="size-3.5 mt-1 shrink-0 text-[var(--text-secondary)]" />
                            </button>
                        ) : (
                            <span className="flex items-start gap-2 py-1">{body}</span>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}
