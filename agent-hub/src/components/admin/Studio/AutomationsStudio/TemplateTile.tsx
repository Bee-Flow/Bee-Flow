import { ArrowRight, Download, LoaderCircle, Plug, Sparkles } from 'lucide-react';
import { useId } from 'react';
import type { TemplateCard } from '@/api/queries/automation/templates';
import useRelativeTime from '@/hooks/useRelativeTime';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import AppIcon from '@/components/icons/AppIcon';
import IntegrationLogo from '@/components/automation/Builder/flow/nodes/IntegrationLogo';
import { TONE_CLASSES, toneForTrigger } from './triggerTone';

// Template icon names route through AppIcon, which resolves registry icons
// synchronously and lazy-loads the full Lucide set for the rest (a wildcard
// Lucide import here once welded all ~1,900 icons into this chunk; see
// components/iconRegistry.js). One component for every name, so render never
// makes a new component type.
function TemplateIcon({ name, size }: { name: string | null; size: number }) {
    if (!name) return <Sparkles size={size} aria-hidden="true" />;
    return <AppIcon name={name} fallback={Sparkles} size={size} aria-hidden="true" />;
}

/** "nextcloud" → "Nextcloud", "google-drive" → "Google Drive". */
function appName(id: string): string {
    if (id === 'gmail') return 'Gmail';
    return id.split(/[-_]/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** "Starts on a schedule · 4 steps": how a template begins, in plain words. */
function startsLine(tmpl: TemplateCard, t: TranslateFn): string {
    const parts: string[] = [];
    switch (tmpl.triggerKind) {
        case null: break;
        case 'schedule': parts.push(t('automations.templates.startsSchedule', 'Starts on a schedule')); break;
        case 'manual': parts.push(t('automations.templates.startsManual', 'Starts when you run it')); break;
        case 'webhook': parts.push(t('automations.templates.startsWebhook', 'Starts from a webhook')); break;
        case 'form': parts.push(t('automation_library.starts_form', 'Starts when someone submits a form')); break;
        case 'app_trigger': parts.push(t('automation_library.starts_app', 'Starts from a Studio App')); break;
        case 'agent_call': parts.push(t('automation_library.starts_agent', 'Starts when an agent calls it')); break;
        case 'app_event':
            parts.push(tmpl.triggerApp
                ? t('automations.templates.startsApp', 'Starts when something happens in {app}', { app: appName(tmpl.triggerApp) })
                : t('automations.templates.startsAnyApp', 'Starts when something happens in an app'));
            break;
        default: parts.push(t('automations.templates.startsOther', 'Starts with a trigger you choose'));
    }
    if (tmpl.stepCount === 1) parts.push(t('automations.templates.oneStep', '1 step'));
    else if (tmpl.stepCount) parts.push(t('automations.templates.steps', '{count} steps', { count: tmpl.stepCount }));
    if (tmpl.triggerReadiness === 'push-pending') parts.push(t('automations.templates.needsConnector', 'needs the Bee Flow connector'));
    return parts.join(' · ');
}

/** "Saved by Anne de Vries · 2d ago", for an organisation's own template. */
function savedLine(tmpl: TemplateCard, t: TranslateFn, when: string): string {
    const who = tmpl.mine
        ? t('automations.templates.savedByYou', 'Saved by you')
        : tmpl.createdByName
            ? t('automations.templates.savedBy', 'Saved by {name}', { name: tmpl.createdByName })
            : t('automations.templates.savedByColleague', 'Saved by a colleague');
    return when ? `${who} · ${when}` : who;
}

function RequiredApps({ apps }: { apps: string[] }) {
    if (!apps.length) return null;
    const label = apps.map(appName).join(', ');
    return (
        <span role="img" aria-label={label} title={label} className="flex items-center gap-1">
            {apps.slice(0, 3).map(id => (
                <span key={id} title={appName(id)} className="size-7 rounded-lg border border-[var(--border-default)] grid place-items-center">
                    <IntegrationLogo integrationId={id} size={15} fallback={<Plug size={14} />} />
                </span>
            ))}
            {apps.length > 3 && <span className="text-xs">+{apps.length - 3}</span>}
        </span>
    );
}

export default function TemplateTile({ tmpl, busy = false, disabled = false, onUse }: {
    tmpl: TemplateCard;
    busy?: boolean;
    disabled?: boolean;
    onUse: (tmpl: TemplateCard) => void;
}) {
    const { t } = useTranslation();
    const relative = useRelativeTime();
    const titleId = useId();
    const starts = startsLine(tmpl, t);
    const saved = tmpl.source === 'org' ? savedLine(tmpl, t, relative(tmpl.createdAt)) : null;
    const tile = TONE_CLASSES[toneForTrigger(tmpl.triggerKind, tmpl.triggerApp)].tile;
    const apps = [...new Set(tmpl.requiredIntegrations)];
    return (
        <article
            className="flex min-w-0 flex-col gap-3 p-4 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] shadow-xs hover:border-[var(--text-tertiary)] focus-within:border-[var(--text-tertiary)] transition-colors"
            data-testid="template-card"
            data-source={tmpl.source}
            aria-labelledby={titleId}
        >
            <div className="flex items-center gap-2.5">
                <span className={`size-9 rounded-xl grid place-items-center shrink-0 ${tile}`}>
                    <TemplateIcon name={tmpl.icon} size={17} />
                </span>
                <div className="min-w-0 flex-1">
                    <h4 id={titleId} className="m-0 text-[15px] font-semibold leading-snug text-[var(--text-primary)] [overflow-wrap:anywhere]">{tmpl.title}</h4>
                    {saved && <div className="mt-0.5 truncate text-xs text-[var(--text-secondary)]" title={saved}>{saved}</div>}
                </div>
            </div>
            {tmpl.description && (
                <p className="m-0 text-[13px] leading-relaxed text-[var(--text-secondary)] line-clamp-3 [overflow-wrap:anywhere]" title={tmpl.description}>{tmpl.description}</p>
            )}
            <div className="mt-auto text-xs leading-relaxed text-[var(--text-secondary)]">
                {starts && <div className="text-pretty [overflow-wrap:anywhere]">{starts}</div>}
                {tmpl.triggerReadiness === 'unsupported' && (
                    <div className="mt-1 font-medium text-[var(--warning-ink)]">
                        {t('automation_library.unsupported_trigger', 'This trigger is unavailable. Choose a different one in the editor.')}
                    </div>
                )}
            </div>
            <div className="flex flex-wrap gap-2 items-center pt-2.5 border-t border-[var(--border-default)] text-xs text-[var(--text-secondary)]">
                <RequiredApps apps={apps} />
                {tmpl.sampleData && (
                    <a
                        href={tmpl.sampleData.url}
                        download={tmpl.sampleData.filename}
                        title={t('automation_tables.templates.sample_data_hint', 'Download made-up sample data to try this template.')}
                        className="inline-flex items-center gap-1 min-h-8 font-medium text-[var(--text-primary)] hover:underline"
                    >
                        <Download size={14} aria-hidden="true" />
                        {t('automation_tables.templates.sample_data', 'Sample data')}
                    </a>
                )}
                <button
                    type="button"
                    onClick={() => onUse(tmpl)}
                    disabled={disabled}
                    aria-describedby={titleId}
                    aria-busy={busy}
                    className="ml-auto inline-flex items-center justify-center gap-2 min-h-9 px-3 rounded-lg text-xs font-medium border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    {busy ? t('automations.templates.opening', 'Opening…') : t('automations.templates.use', 'Use template')}
                    {busy ? <LoaderCircle size={14} className="motion-safe:animate-spin" aria-hidden="true" /> : <ArrowRight size={14} aria-hidden="true" />}
                </button>
            </div>
        </article>
    );
}
