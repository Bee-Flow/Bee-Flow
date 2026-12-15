import { Globe2, Stethoscope } from 'lucide-react';
import React from 'react';
import IntegrationLogo from './IntegrationLogo';
import StepNodeBase, { NodeChip } from './StepNodeBase';
import useTranslation from '@/hooks/useTranslation';
import { appRefDisplay, triggerAppRef, useAppRefLabel } from '../appRefLabel';
import { eventCaption, sourceIntegration } from '../eventNames';
import { nodeTypeLabel } from '../nodeDefs';
import { describeCron } from '../scheduleBuilderUtils';
import { TRIGGER_ICONS, triggerIconKey } from '../triggerIcons';
import { triggerName, triggerTypeLabel } from '../triggerLabels';
import type { AppRef } from '@/components/admin/Studio/AppStudio/inspector/appDefinition';
import { eventFilterSummary } from './eventFilterSummary';
import type { StepNodeProps, SummaryText, TFn } from './nodeProps';

export default function TriggerNode({ id, data }: StepNodeProps) {
    const { step, runStep, issues, onAddAfter, onDiagnose } = data;
    const { t } = useTranslation();
    const kind = step.kind || 'manual';

    // The button this automation was made from, if it says so. Resolved through
    // the shared loader (flow/appRefLabel.js) rather than threaded down
    // through the layout: an app_trigger is primary-only, so there is at most
    // ONE such card per canvas, and it asks for the same reference the
    // breadcrumb strip already has cached.
    const appRef = triggerAppRef({ trigger: step });
    const appRefRecord = useAppRefLabel(kind === 'app_trigger' ? appRef : null);

    const event = eventCaption(step, t);
    const kindLabel = event?.full || triggerTypeLabel(step, t);
    const Icon = TRIGGER_ICONS[triggerIconKey({ kind, appEvent: step.appEvent })];
    const providerIntegration = (kind === 'app_event' && step.appEvent?.provider)
        ? sourceIntegration(step.appEvent.provider, step.appEvent.event)
        : null;

    const cron = step.schedule?.cron;
    const tz = step.schedule?.tz;

    // The one summary line under the name, per kind. Chips where the values
    // are discrete (a cadence and its timezone, a tool's parameters), plain
    // words otherwise.
    let sub: React.ReactNode | SummaryText = null;
    if (kind === 'schedule') {
        // "Every day at 09:00", not `0 9 * * *`. A schedule the author can't
        // read at a glance is a schedule they can't check.
        sub = cron ? (
            <span className="inline-flex max-w-full items-center gap-1">
                <NodeChip title={cron}><span className="truncate">{describeCron(cron, { t })}</span></NodeChip>
                {tz && (
                    <span className="inline-flex shrink-0">
                        <NodeChip title={tz}>
                            {tz.length > 5 && <Globe2 size={12} aria-hidden />}
                            <span className={tz.length > 5 ? 'sr-only' : undefined}>{tz}</span>
                        </NodeChip>
                    </span>
                )}
            </span>
        ) : { muted: t('automation_library.no_schedule', 'no schedule yet') };
    } else if (kind === 'app_event') {
        const summary = eventFilterSummary(step.appEvent, t);
        sub = event ? (
            <span className="inline-flex max-w-full items-center gap-1">
                <span className="min-w-0 truncate" title={event.key}>{event.automatic ? event.source : event.full}</span>
                {summary && (
                    <span className="inline-flex min-w-0 max-w-[49%] shrink-0">
                        <NodeChip title={summary.title}>
                            <span className="truncate">{summary.label}</span>
                            {summary.title !== summary.label && <span className="sr-only">{summary.title}</span>}
                        </NodeChip>
                    </span>
                )}
            </span>
        ) : { muted: t('automation_library.no_event', 'no event chosen yet') };
    } else if (kind === 'agent_call') {
        const toolName = step.toolName || `automation_${step.id}`;
        const props = step.parametersSchema?.properties || {};
        const names = Object.keys(props);
        const required = Array.isArray(step.parametersSchema?.required) ? step.parametersSchema.required : [];
        sub = (
            <span className="inline-flex items-center gap-1">
                <NodeChip title={t('automations.trigger_node.tool_name', 'Tool name')}><span className="font-mono">{truncate(toolName, 22)}</span></NodeChip>
                {names.slice(0, 3).map((n) => (
                    <NodeChip key={n} title={required.includes(n) ? `${n} (${t('automation_canvas.param_required', 'required')})` : n}>
                        {n}{required.includes(n) ? '*' : ''}
                    </NodeChip>
                ))}
                {names.length > 3 && <NodeChip>+{names.length - 3}</NodeChip>}
            </span>
        );
    } else if (kind === 'layer_input' || kind === 'app_trigger') {
        // Room for four declared inputs on a layer_input; three on an
        // app_trigger, where the line also carries where the button is and the
        // viewer chip. The line truncates, so what gets cut has to be the
        // least load-bearing thing on it.
        const max = kind === 'app_trigger' ? 3 : 4;
        const params = Array.isArray(step.params) ? step.params : [];
        const paramChips = params.slice(0, max).map((p) => (
            <NodeChip key={p.name} title={`${p.name}${p.required ? ` (${t('automation_canvas.param_required', 'required')})` : ''}${p.type === 'file' ? ` (${t('automation_canvas.param_file', 'file')})` : ''}`}>
                {p.name}{p.required ? '*' : ''}
            </NodeChip>
        ));
        const overflow = params.length > max ? <NodeChip>+{params.length - max}</NodeChip> : null;
        if (kind === 'app_trigger') {
            // Every app_trigger run carries the viewer's ID whether or not any
            // input is declared (the bridge's `_viewerUserId`), so the chip is
            // unconditional — a card that showed "no inputs" would be wrong
            // about the one value that is ALWAYS sent. The title says what
            // travels: the id, not a name or an address.
            const viewerChip = (
                <NodeChip
                    key="__viewer"
                    title={t('automations.trigger.viewer_chip_title', 'Their ID only — no name or e-mail address')}
                >
                    {t('automations.trigger.viewer_chip', 'Signed-in user')}
                </NodeChip>
            );
            sub = (
                <span className="inline-flex items-center gap-1">
                    <AppRefPlace record={appRefRecord} appRef={appRef} t={t} />
                    {paramChips}
                    {overflow}
                    {viewerChip}
                </span>
            );
        } else {
            sub = params.length > 0
                ? <span className="inline-flex items-center gap-1">{paramChips}{overflow}</span>
                : { muted: t('automation_library.no_inputs', 'no inputs') };
        }
    } else if (kind === 'form') {
        const n = Array.isArray(step.form?.fields) ? step.form.fields.length : 0;
        const count = n === 1 ? t('automation_library.one_question', '1 question') : t('automation_library.questions', '{n} questions', { n });
        sub = n ? [step.form?.title, count].filter(Boolean).join(' · ') : { muted: t('automation_library.no_questions', 'no questions yet') };
    } else if (kind === 'webhook') {
        sub = t('automation_library.webhook_summary', 'Runs when a system calls its URL');
    } else if (kind === 'manual') {
        sub = t('automation_library.manual_summary', 'Starts when you run it');
    }

    const badges = (kind === 'app_event' && typeof onDiagnose === 'function') ? (
        <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onDiagnose(); }}
            onMouseDown={(e) => e.stopPropagation()}
            aria-label={t('automations.trigger_node.diagnose', 'Diagnose')}
            title={t('automations.trigger_node.probe_the_trigger_pipeline_subscription_credentials', 'Probe the trigger pipeline (subscription, credentials, filter match)')}
            className="nodrag nopan size-6 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
            <Stethoscope size={14} aria-hidden />
        </button>
    ) : null;

    const iconEl = providerIntegration
        ? <IntegrationLogo integrationId={providerIntegration} size={16} fallback={<Icon size={14} />} />
        : <Icon size={14} />;

    return (
        <StepNodeBase
            icon={iconEl}
            // The kicker reads "BUTTON IN AN APP · 1" for an app trigger. The
            // generic "TRIGGER" is true of every one of the eight kinds and so
            // tells the reader nothing; this card is the one place where what
            // starts the automation is a thing in another product surface.
            typeLabel={kind === 'app_trigger' ? t('automations.trigger.app_button', 'Button in an app') : nodeTypeLabel('trigger', t)}
            help={kindLabel}
            // An unnamed trigger is called by its kind: triggerTypeLabel already
            // reads "Manual trigger", so appending the word gave "Manual trigger
            // trigger".
            name={event?.automatic ? event.name : step.label ? triggerName(step, t) : kindLabel}
            sub={sub}
            badges={badges}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}

/**
 * WHERE the button is — "<app> · <screen>", or what is left of it.
 *
 * Renders nothing at all when there is no back-pointer (a hand-written
 * app_trigger is not broken, it just has nothing to say) and nothing while the
 * answer is still in flight, so ids never flash and are then replaced by
 * names. Everything it does show came from the server: a name only when the
 * viewer was told one, the raw id otherwise, and the word "gone" only when the
 * server said which level is gone.
 *
 * A pointer that resolves to nothing is NOT "no trigger" — the automation still
 * fires from an app action — so this says so on the card instead of falling
 * silently back to a nameless trigger.
 */
function AppRefPlace({ record, appRef, t }: { record: unknown; appRef: AppRef | null; t: TFn }) {
    if (!appRef || record === undefined) return null;
    const d = (appRefDisplay as (record: unknown, ref?: AppRef | null) => ReturnType<typeof appRefDisplay>)(record, appRef);

    if (d.gone === 'app') {
        return <span className="italic text-[var(--text-tertiary)]" title={d.appId || undefined}>{t('automations.trigger.app_gone', 'App is gone')} · </span>;
    }
    if (d.restricted) {
        return <span className="italic text-[var(--text-tertiary)]" title={d.appId || undefined}>{t('automations.trigger.app_hidden', 'An app you cannot open')} · </span>;
    }
    if (d.unknown) {
        // The lookup failed. The ids are still true, so show them and claim
        // nothing about whether they resolve.
        return <span className="text-[var(--text-tertiary)]" title={`${d.appId || ''} · ${d.screenId || ''}`}>{d.appText} · </span>;
    }
    const screen = d.gone === 'screen'
        ? <span className="italic text-[var(--text-tertiary)]">{t('automations.trigger.screen_gone', 'screen is gone')}</span>
        : d.screenText;
    return (
        <span title={`${d.appId || ''} · ${d.screenId || ''}`}>
            {d.appText} · {screen}{' · '}
        </span>
    );
}

function truncate(s: string | number | null | undefined, n: number): string {
    s = String(s ?? '');
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
