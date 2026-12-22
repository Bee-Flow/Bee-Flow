import { lazy, Suspense, useState } from 'react';
import { Globe2, MessageSquare, Plug, ScanLine, Server, ShieldCheck, ShieldOff, Wrench, type LucideIcon } from 'lucide-react';
import { PolicyActionRow, PolicyHeading, PolicyLock, PolicyOverview } from '@/components/admin/privacyCompliance/PolicyControls';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { formatPeriod, intlLocale } from '../activity/shieldDates';
import type { ShieldEvidence } from '../activity/useShieldEvidence';
import { isCustomTypeId } from '../ownData/ownDataModel';
import type useOrgShield from '../useOrgShield';

type Shield = ReturnType<typeof useOrgShield>;

const ActivityMap = lazy(() => import('../activity/egressMap/ActivityMap'));

const DISABLE_INFO = 'New organisation checks and masking will stop. You can turn Privacy Shield back on here. Personal, workflow and platform rules still apply.';

export function shieldDisableInfo(t: TranslateFn) {
    return t('privacy_compliance.disable_info', DISABLE_INFO);
}

interface ActivityProps {
    evidence: ShieldEvidence | null;
    failed: boolean;
    onActivity: () => void;
}

export default function ShieldLanding({ shield, evidence, failed, activityAvailable, onRules, onActivity }: ActivityProps & {
    shield: Shield;
    activityAvailable: boolean;
    onRules: () => void;
}) {
    const { t } = useTranslation();
    const metaClass = cx('text-[var(--ui-text-muted)]', TEXT_SM);
    return (
        <PolicyOverview
            primary={(
                <div className="space-y-5">
                    <section className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] px-4 pt-4 sm:px-5 sm:pt-5">
                        <PolicyHeading title={t('shield_management.protection_rules', 'Protection rules')}>
                            <span className={metaClass}>{t('shield_management.org_policy', 'Organisation policy')}</span>
                        </PolicyHeading>
                        <ProtectionRules shield={shield} onRules={onRules} />
                        {shield.isDirty && <p role="status" className={metaClass}>
                            {t('shield_management.pending_settings', 'Unsaved changes are waiting in settings.')}
                        </p>}
                    </section>
                    {activityAvailable && <PreviousActivity evidence={evidence} failed={failed}
                        licensed={shield.capabilities.advanced_usage_monitoring} onActivity={onActivity} />}
                </div>
            )}
            summary={(shield.saved?.enabled || shield.hasDraft) && <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-4 sm:p-5"><CurrentPolicy shield={shield} /></div>}
        />
    );
}

function ProtectionRules({ shield, onRules }: { shield: Shield; onRules: () => void }) {
    const { t } = useTranslation();
    const { saved, capabilities } = shield;
    if (!saved?.enabled) return (
        <PolicyActionRow icon={ShieldOff} title={t('shield_management.independent_rules', 'Personal, workflow and platform rules can still apply.')} />
    );
    if (!capabilities.web_search_guard) return <PolicyLock title={t('shield_management.external_rules', 'External tool rules')} />;
    const external = saved.toolPiiPolicy?.external?.blockCategories.length ?? 0;
    return (
        <PolicyActionRow
            icon={external ? ShieldCheck : undefined}
            tone={external ? 'positive' : 'warning'}
            title={externalTitle(external, t)}
            detail={t('shield_management.own_rules_separate', 'Rules for your own server are separate.')}
            action={<Button variant="secondary" className="max-sm:min-h-11" onClick={onRules}>
                {t('shield_management.review_tool_rules', 'Review tool rules')}
            </Button>}
        />
    );
}

function externalTitle(count: number, t: TranslateFn) {
    if (count === 0) return t('shield_management.no_external_rules', 'No data types blocked for external tools');
    if (count === 1) return t('shield_management.one_external_rule', '1 data type blocked for external tools');
    return t('shield_management.external_rules_count', '{n} data types blocked for external tools', { n: count });
}

function PreviousActivity({ evidence, failed, licensed, onActivity }: ActivityProps & { licensed: boolean }) {
    const { t, resolvedLocale } = useTranslation();
    const date = formatPeriod(evidence?.window?.start, evidence?.window?.end, resolvedLocale);
    return (
        <section className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] px-4 pt-4 sm:px-5 sm:pt-5">
            <PolicyHeading title={t('shield_management.previous_activity', 'Previous activity')}>
                {licensed && !!date && <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{date}</span>}
            </PolicyHeading>
            {!licensed ? <PolicyLock title={t('shield_management.activity_reporting', 'Activity reporting')} />
                : <ActivityRows evidence={evidence} failed={failed} onActivity={onActivity} />}
        </section>
    );
}

function activityCopy(evidence: ShieldEvidence, number: Intl.NumberFormat, t: TranslateFn) {
    if (!evidence.totalCalls && !evidence.toolPii) return { title: t('shield_management.no_activity', 'No tool calls recorded in this period') };
    if (!evidence.scannedCalls && !evidence.toolPii) return { title: t('shield_management.no_scans', 'No tool scans recorded in this period') };
    const { counts, toolPii } = evidence;
    if (!toolPii) return {
        title: t('shield_management.no_findings', 'No personal data detected in the scanned calls'),
        detail: t('shield_management.scanned_calls', '{checked} of {total} calls checked', {
            checked: number.format(evidence.scannedCalls), total: number.format(evidence.totalCalls),
        }),
    };
    const detail = detectionLocationCopy(counts, toolPii, number, t);
    const title = toolPii === 1 ? t('shield_management.activity_f_tool_pii_title_one', 'Personal data detected in 1 tool call')
        : t('shield_management.detected_tool_calls', 'Personal data detected in {n} tool calls', { n: number.format(toolPii) });
    return { title, detail };
}

function detectionLocationCopy(counts: ShieldEvidence['counts'], total: number, number: Intl.NumberFormat, t: TranslateFn) {
    if (counts?.local == null || counts.external == null || counts.unresolved == null) {
        return t('shield_management.direction', 'The scan covers both the input and the result of a tool call.');
    }
    if (counts.local === total && !counts.external && !counts.unresolved) {
        return total === 1 ? t('shield_management.one_local', 'The call was listed under your own server.')
            : t('shield_management.all_local', 'All {n} were listed under your own server.', { n: number.format(total) });
    }
    const parts: string[] = [];
    if (counts.local) parts.push(t('shield_management.location_own', '{n} on your own server', { n: number.format(counts.local) }));
    if (counts.external) parts.push(t('shield_management.location_external', '{n} external', { n: number.format(counts.external) }));
    if (counts.unresolved) parts.push(t('shield_management.location_unresolved', '{n} unresolved', { n: number.format(counts.unresolved) }));
    return parts.join(' · ');
}

function networkTitle(evidence: ShieldEvidence, number: Intl.NumberFormat, t: TranslateFn) {
    const n = number.format(evidence.viaNetwork);
    if (evidence.totalCalls >= evidence.viaNetwork) {
        return t('shield_management.network_share', '{n} of {total} calls used a global network', { n, total: number.format(evidence.totalCalls) });
    }
    if (evidence.viaNetwork === 1) return t('shield_management.one_network_call', '1 call used a global network');
    return t('shield_management.network_calls', '{n} calls used a global network', { n });
}

function ActivityRows({ evidence, failed, onActivity }: ActivityProps) {
    const { t, resolvedLocale } = useTranslation();
    const [explain, setExplain] = useState(false);
    const number = new Intl.NumberFormat(intlLocale(resolvedLocale));
    const copy = evidence ? activityCopy(evidence, number, t) : {
        title: failed ? t('shield_management.read_failed', 'Activity could not be loaded') : t('shield_management.reading', 'Reading activity…'),
    };
    return <>
        {!!evidence?.map?.destinations?.length && <Suspense fallback={<div className="h-60 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]" />}>
            <ActivityMap map={evidence.map} onOpen={onActivity} />
        </Suspense>}
        <PolicyActionRow {...copy} tone={failed ? 'warning' : 'info'}
            action={<Button variant="secondary" className="max-sm:min-h-11" onClick={onActivity}>
                {t('shield_management.view_activity', 'View activity')}
            </Button>} />
        {!!evidence?.viaNetwork && (
            <PolicyActionRow
                icon={Globe2}
                title={networkTitle(evidence, number, t)}
                detail={explain ? t('shield_management.network_help', 'A global network can route a request through several regions. The activity record cannot confirm where it was processed.')
                    : t('shield_management.unknown_server', 'The final server location is unknown.')}
                action={<Button variant="secondary" className="max-sm:min-h-11" aria-expanded={explain} onClick={() => setExplain(!explain)}>
                    {explain ? t('shield_management.less', 'Show less') : t('shield_management.why', 'Why unknown?')}
                </Button>}
            />
        )}
    </>;
}

function CurrentPolicy({ shield }: { shield: Shield }) {
    const { t } = useTranslation();
    const { saved, capabilities, categories } = shield;
    if (!saved?.enabled) return (
        <section>
            <PolicyHeading title={t('shield_management.draft_settings', 'Draft settings')} />
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('shield_management.draft_available', 'A saved draft is available in settings.')}
            </p>
        </section>
    );
    const builtIns = new Set(categories.map(category => category.id));
    return (
        <section>
            <PolicyHeading title={t('shield_management.current_policy', 'Current policy')} />
            <dl className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                <PolicyFact icon={ScanLine} label={t('shield_management.checked_categories', 'Checked categories')}
                    {...categoryCount(saved.piiDetectionCategories, builtIns, t)} />
                <PolicyFact icon={MessageSquare} label={t('shield_management.chat_action', 'Chat action')} value={chatAction(saved, t)} />
                <PolicyFact icon={Plug} label={t('shield_management.scan_apps', 'Scan connected apps')} value={
                    saved.monitorIntegrations ? t('common.on', 'On') : t('common.off', 'Off')
                } />
                <div className="mt-3 border-t border-[var(--ui-border)] pt-3">
                    <dt className="mb-1 font-semibold text-[var(--ui-text)]">{t('shield_management.tool_rules', 'Tool rules')}</dt>
                    <dd className="m-0">
                        <dl className="m-0">
                            <PolicyFact icon={Server} label={t('shield_management.own_server', 'Own server')}
                                {...categoryCount(saved.toolPiiPolicy?.internal?.blockCategories, builtIns, t)} />
                            <PolicyFact icon={Wrench} label={t('shield_management.external_tools', 'External tools')} {...capabilities.web_search_guard
                                ? categoryCount(saved.toolPiiPolicy?.external?.blockCategories, builtIns, t)
                                : { value: t('privacy_compliance.not_in_plan', 'Not included in this plan') }} />
                        </dl>
                    </dd>
                </div>
            </dl>
        </section>
    );
}

function categoryCount(ids: unknown, builtIns: Set<string>, t: TranslateFn) {
    const selected = [...new Set<string>(Array.isArray(ids) ? ids : [])];
    const n = selected.filter(id => builtIns.has(id)).length;
    const custom = selected.filter(isCustomTypeId).length;
    const standard = t('shield_management.built_in_count', '{n} of {total} built-in', { n, total: builtIns.size });
    const value = custom ? t('shield_management.mixed_category_count', '{builtIn} + {custom} custom', { builtIn: standard, custom }) : standard;
    // The marks show built-in categories only. The text counts custom types separately.
    const scale = <dd aria-hidden="true" className="m-0 flex w-full gap-1">
        {[...builtIns].map((id, i) => <span key={id} className={cx('h-3 flex-1 rounded-[2px]',
            i < n ? 'bg-[var(--type-trigger)]' : 'bg-[var(--ui-border)]')} />)}
    </dd>;
    return { value, scale };
}

function PolicyFact({ icon: Icon, label, value, scale }: { icon: LucideIcon; label: string; value: string; scale?: React.ReactNode }) {
    return (
        <div className="flex flex-wrap items-start justify-between gap-2 py-2.5 [overflow-wrap:anywhere]">
            <dt className="flex min-w-0 flex-1 items-start gap-2"><Icon size={15} aria-hidden="true" className="mt-0.5 shrink-0" />{label}</dt>
            <dd className="m-0 max-w-[60%] text-right font-semibold text-[var(--ui-text)] tabular-nums">{value}</dd>
            {scale}
        </div>
    );
}

function chatAction(saved: Shield['saved'], t: TranslateFn) {
    if (saved?.dlpEnabled) {
        switch (saved.dlpMode) {
            case 'auto_redact': return t('dlp.action_redact', 'Redact and send');
            case 'block': return t('pii.action_block', 'Do not send the message');
            default: return t('shield_management.chat_review', 'Ask before sending');
        }
    }
    if (saved?.piiDetectionAction === 'tokenize') return t('pii.action_tokenize', 'Replace with placeholders');
    if (saved?.piiDetectionAction === 'warn') return t('shield_management.chat_warn', 'Warn about detected data');
    return t('pii.action_block', 'Do not send the message');
}
