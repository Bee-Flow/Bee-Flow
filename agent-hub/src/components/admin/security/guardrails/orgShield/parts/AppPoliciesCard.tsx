import { ChevronDown, Plug } from 'lucide-react';
import { useId, useState } from 'react';
import type { ExemptionApp } from '@/api/queries/shieldExemptionApps';
import IntegrationLogo from '@/components/automation/Builder/flow/nodes/IntegrationLogo';
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Checkbox, SearchField, Select } from '@/ui/fields';
import type { AppPiiPolicy, ToolClassPolicy, ToolPiiPolicy } from '../orgShieldDoc';
import RiskNote from './RiskNote';

const WEB_SEARCH = 'agent-search';
const TOOL_CLASSES = ['external', 'internal'] as const;
const ALWAYS_BLOCKED_IF_SELECTED = new Set(['ApiKeyOrSecret', 'PassportNumber', 'DriversLicenseNumber']);
const EMPTY_CLASS: ToolClassPolicy = { blockCategories: [] };

type ToolClass = keyof ToolPiiPolicy;
type Mode = 'default' | 'scan' | 'off';
type Kind = { id: string; label: string };
type SetRule = (cls: ToolClass, appId: string, value: AppPiiPolicy | null) => void;
type PolicyValues = Partial<ToolPiiPolicy>;
type App = ExemptionApp & { unavailable?: boolean };

function ruleMode(rule?: AppPiiPolicy): Mode {
    if (!rule) return 'default';
    return rule.scanEnabled ? 'scan' : 'off';
}

function modeLabel(mode: Mode, t: TranslateFn) {
    switch (mode) {
        case 'scan': return t('shield_apps.mode_scan', 'Scan and block selected data');
        case 'off': return t('shield_apps.mode_off', 'Scanning off');
        default: return t('shield_apps.mode_default', 'Use organisation rules');
    }
}

function classLabel(cls: ToolClass, t: TranslateFn) {
    return cls === 'external'
        ? t('shield_exemptions.class_external', 'Outside tools')
        : t('shield_exemptions.class_internal', 'Own server');
}

function AppModeEditor({ app, cls, policy, legacyWebBlock, kinds, disabled, locked, onSet, t }: {
    app: App; cls: ToolClass; policy: ToolClassPolicy; legacyWebBlock: string[]; kinds: Kind[];
    disabled: boolean; locked: boolean; onSet: SetRule; t: TranslateFn;
}) {
    const id = useId();
    const saved = policy.appPolicies?.[app.id];
    const mode = ruleMode(saved);
    const inherited = policy.blockCategories.filter(c => !policy.appExemptions?.[app.id]?.includes(c));
    const categories = saved?.blockCategories ?? [...new Set([...inherited, ...(app.id === WEB_SEARCH ? legacyWebBlock : [])])];
    const fixed = policy.blockCategories.filter(c => ALWAYS_BLOCKED_IF_SELECTED.has(c));
    const changeMode = (next: Mode) => onSet(cls, app.id, next === 'default' ? null : { scanEnabled: next === 'scan', blockCategories: categories });
    const toggleKind = (kind: string, on: boolean) => onSet(cls, app.id, {
        scanEnabled: true,
        blockCategories: on ? [...categories, kind] : categories.filter(c => c !== kind),
    });
    return (
        <div className="flex flex-col gap-3">
            <label htmlFor={id} className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)}>
                {app.classes.length > 1 ? classLabel(cls, t) : t('shield_apps.mode_label', 'Privacy Shield rule')}
            </label>
            <Select id={id} value={mode} disabled={disabled || locked} onChange={e => changeMode(e.target.value as Mode)}>
                <option value="default">{modeLabel('default', t)}</option>
                <option value="scan" disabled={app.unavailable}>{modeLabel('scan', t)}</option>
                <option value="off" disabled={app.unavailable}>{modeLabel('off', t)}</option>
            </Select>
            {locked && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('shield_apps.locked', 'Custom rules for outside tools are available on Enterprise.')}
            </p>}
            {!locked && mode === 'off' && <RiskNote tone="warning">
                {t('shield_apps.off_note', 'Privacy Shield skips personal-data checks for this destination. Personal data can be sent there.')}
            </RiskNote>}
            {!locked && mode === 'scan' && (
                <fieldset disabled={disabled || app.unavailable} className="min-w-0 m-0 p-0 border-0">
                    <legend className={cx('mb-2 font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('shield_apps.block_label', 'Block these types of data')}</legend>
                    <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                        {kinds.map(({ id: kind, label }) => (
                            <label key={kind} className={cx('flex items-start gap-2 min-w-0', TEXT_SM)}>
                                <Checkbox checked={fixed.includes(kind) || categories.includes(kind)} disabled={fixed.includes(kind)}
                                    onChange={e => toggleKind(kind, e.target.checked)} />
                                <span>{label}</span>
                            </label>
                        ))}
                    </div>
                </fieldset>
            )}
        </div>
    );
}

function AppPolicyRow({ app, policies, legacyWebBlock, kinds, readOnly, canBlockExternal, onSet, t }: {
    app: App; policies: PolicyValues; legacyWebBlock: string[]; kinds: Kind[];
    readOnly: boolean; canBlockExternal: boolean; onSet: SetRule; t: TranslateFn;
}) {
    const label = app.id === WEB_SEARCH ? t('shield_apps.web_search', 'Web search') : app.label;
    const modes = new Set(app.classes.map(cls => ruleMode(policies[cls]?.appPolicies?.[app.id])));
    const summary = modes.size === 1 ? modeLabel([...modes][0], t) : t('shield_apps.mode_mixed', 'Rules vary by destination');
    return (
        <details className="group border-t border-[var(--ui-border)]">
            <summary className={cx('flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden', FOCUS_RING)}>
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]">
                    <IntegrationLogo integrationId={app.logoId === null ? null : app.logoId || app.id} size={19} fallback={<Plug className="size-4" />} />
                </span>
                <span className="min-w-0 flex-1">
                    <span className={cx('block break-words font-medium text-[var(--ui-text)]', TEXT_MD)}>{label}</span>
                    <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{summary}</span>
                </span>
                <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-muted)] group-open:rotate-180" />
            </summary>
            <div className="grid gap-4 px-4 pb-4 pl-[3.75rem]">
                {app.unavailable && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('shield_apps.unavailable', 'This destination is currently unavailable. You can reset its saved rule.')}
                </p>}
                {app.classes.map(cls => <AppModeEditor key={cls} app={app} cls={cls} policy={policies[cls] || EMPTY_CLASS}
                    kinds={kinds} legacyWebBlock={legacyWebBlock} disabled={readOnly}
                    locked={cls === 'external' && !canBlockExternal} onSet={onSet} t={t} />)}
            </div>
        </details>
    );
}

function availableAndSaved(apps: ExemptionApp[] | null, policies: PolicyValues): App[] {
    const entries = apps ?? [];
    const ids = new Set(TOOL_CLASSES.flatMap(cls => Object.keys(policies[cls]?.appPolicies ?? {})));
    const unavailable = [...ids].filter(id => !entries.some(app => app.id === id)).map(id => ({
        id, label: id, unavailable: true,
        classes: TOOL_CLASSES.filter(cls => Object.hasOwn(policies[cls]?.appPolicies ?? {}, id)),
    }));
    return [...entries, ...unavailable];
}

export default function AppPoliciesCard({ apps, failed, retry, policies, legacyWebBlock, kinds, readOnly, canBlockExternal, onSet, t }: {
    apps: ExemptionApp[] | null; failed: boolean; retry: () => void; policies: PolicyValues;
    legacyWebBlock: string[]; kinds: Kind[]; readOnly: boolean; canBlockExternal: boolean; onSet: SetRule; t: TranslateFn;
}) {
    const headingId = useId();
    const [query, setQuery] = useState('');
    const term = query.trim().toLocaleLowerCase();
    const shown = availableAndSaved(apps, policies).filter(app => {
        const label = app.id === WEB_SEARCH ? t('shield_apps.web_search', 'Web search') : app.label;
        return label.toLocaleLowerCase().includes(term);
    });
    return (
        <section aria-labelledby={headingId} className="overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
            <header className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,16rem)] sm:items-center">
                <div>
                    <h4 id={headingId} className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t('shield_apps.title', 'Apps and web search')}</h4>
                    <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('shield_apps.description', 'Choose what Privacy Shield scans and blocks for each destination.')}</p>
                </div>
                <SearchField value={query} onChange={setQuery} label={t('shield_apps.search', 'Find an app')} />
            </header>
            {failed && <div className="px-4 pb-3 flex items-center gap-3">
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('shield_apps.load_error', 'The app list could not be loaded.')}</p>
                <button type="button" className={cx('underline text-[var(--ui-accent-ink)]', TEXT_SM, FOCUS_RING)} onClick={retry}>{t('common.retry', 'Retry')}</button>
            </div>}
            {!failed && !apps && <p role="status" className={cx('m-0 p-4 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('shield_apps.loading', 'Loading apps…')}</p>}
            {apps && !shown.length && <p role="status" className={cx('m-0 p-4 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('shield_apps.empty', 'No apps match your search.')}</p>}
            {shown.map(app => <AppPolicyRow key={app.id} app={app} policies={policies} legacyWebBlock={legacyWebBlock}
                kinds={kinds} readOnly={readOnly} canBlockExternal={canBlockExternal} onSet={onSet} t={t} />)}
        </section>
    );
}
