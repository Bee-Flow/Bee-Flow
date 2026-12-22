import { useState } from 'react';
import { ApiError } from '@/api/client';
import type { ComplianceControls, ComplianceControlsPatch, ComplianceFrameworkControl } from '@/api/queries/complianceControls';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { ArrowRight, Building2, ListChecks } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import { TEXT_MD, TEXT_SM } from '@/ui/cx';
import { frameworkIcon } from '../frameworks/frameworkIcons';
import { PolicyLock, PolicyReview, PolicyToggle } from '@/components/admin/privacyCompliance/PolicyControls';

export function frameworkName(id: string, t: ReturnType<typeof useTranslation>['t']) {
    const core: Record<string, string> = { gdpr: 'GDPR', aia: 'AI Act', iso27001: 'ISO 27001', custom: 'Custom frameworks' };
    return t(`compliance.fw_${id}_name`, core[id] ?? id.toUpperCase().replaceAll('_', ' '));
}

type ControlsEditorProps = {
    controls: ComplianceControls;
    organisation: string;
    save: (patch: ComplianceControlsPatch) => Promise<ComplianceControls>;
    reload: () => Promise<unknown>;
    onClose: () => void;
    onOtherSettings?: () => void;
    frameworkId?: string;
};

type Translate = ReturnType<typeof useTranslation>['t'];

function reviewSelection(controls: ComplianceControls, nextEnabled: boolean, choices: Record<string, boolean>, t: Translate) {
    const available = controls.frameworks.filter(row => row.locked === null);
    const dormant = !controls.enabled || !nextEnabled;
    const valueOf = (row: ComplianceFrameworkControl) => dormant ? row.draftEnabled ?? row.enabled : row.enabled;
    const selected = (row: ComplianceFrameworkControl) => choices[row.id] ?? valueOf(row);
    const changed = Object.fromEntries(available.flatMap(row =>
        Object.hasOwn(choices, row.id) && (selected(row) !== valueOf(row) || !dormant && row.draftEnabled !== undefined)
            ? [[row.id, selected(row)]] : []));
    const drafts = available.filter(row => row.draftEnabled !== undefined);
    const selectedCount = available.filter(selected).length;
    const dirty = nextEnabled !== controls.enabled || Object.keys(changed).length > 0;
    const changes = describeFrameworkChanges(available, changed, nextEnabled && !controls.enabled, t);
    if (nextEnabled !== controls.enabled) {
        changes.unshift(t('compliance.controls_change', '{framework} · {state}', {
            framework: t('compliance.controls_switch', 'Run Compliance checks'), state: stateLabel(nextEnabled, t),
        }));
    }
    const discarding = controls.enabled === nextEnabled && drafts.length > 0
        && drafts.every(row => changed[row.id] === row.savedEnabled) && drafts.length === Object.keys(changed).length;
    return { selected, selectedCount, changed, drafts, dirty, changes, ...reviewAction(controls.enabled, nextEnabled, discarding, selectedCount > 0, t) };
}

function reviewAction(current: boolean, next: boolean, discarding: boolean, anySelected: boolean, t: Translate) {
    if (discarding) return {
        label: t('privacy_compliance.discard_draft', 'Discard draft'),
        impact: t('privacy_compliance.discard_choices', 'The saved draft will be removed. Your previous framework settings will be kept.'),
    };
    if (current && !next) return {
        label: t('privacy_compliance.pause_checks', 'Pause checks'),
        impact: t('privacy_compliance.pause_impact', 'This pauses checks, suggested fixes and chat monitoring. Registers, deadlines and retention continue.'),
    };
    if (!next) return {
        label: t('privacy_compliance.save_draft', 'Save draft'),
        impact: t('privacy_compliance.checks_stay_paused', 'Checks will stay paused. Saved changes take effect when you resume checks.'),
    };
    return {
        label: !current && anySelected ? t('privacy_compliance.resume_checks', 'Resume checks') : t('compliance.controls_apply', 'Apply changes'),
        impact: anySelected ? t('compliance.controls_active_impact', 'Enabled frameworks can run checks. Scores update after a new assessment.')
            : t('privacy_compliance.enable_framework', 'Select a framework to start running checks. Registers, deadlines and retention continue.'),
    };
}

function useFrameworkSelection(controls: ComplianceControls, frameworkId: string | undefined, t: Translate) {
    const [enabled, setEnabled] = useState<boolean | undefined>(undefined);
    const [choices, setChoices] = useState<Record<string, boolean>>({});
    const [baseline, setBaseline] = useState(controls);
    const [updates, setUpdates] = useState<string[]>([]);
    const [reviewing, setReviewing] = useState(false);
    if (baseline.revision !== controls.revision) {
        setUpdates(publishedDifferences(baseline, controls, t));
        setBaseline(controls);
        setEnabled(undefined);
        setChoices({});
        setReviewing(false);
    }

    const nextEnabled = enabled ?? controls.enabled;
    const displayed = frameworkId ? controls.frameworks.filter(row => row.id === frameworkId) : controls.frameworks;
    const selection = reviewSelection(controls, nextEnabled, choices, t);
    const discardable = frameworkId ? selection.drafts.filter(row => row.id === frameworkId) : selection.drafts;

    return { ...selection, setEnabled, setChoices, updates, reviewing, setReviewing, nextEnabled, displayed, discardable };
}

function useSaveControls({ save, reload, onClose }: ControlsEditorProps, patch: ComplianceControlsPatch,
    setReviewing: (reviewing: boolean) => void, t: Translate) {
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<'stale' | 'failed' | null>(null);

    const confirm = async () => {
        setBusy(true);
        setStatus(null);
        try {
            await save(patch);
            onClose();
        } catch (error) {
            if (error instanceof ApiError && error.status === 409) {
                setReviewing(false);
                setStatus('stale');
                await reload();
            } else {
                setStatus('failed');
            }
        } finally {
            setBusy(false);
        }
    };
    const close = () => { if (!busy) onClose(); };
    const errorMessage = status === 'stale'
        ? t('compliance.controls_conflict', 'Settings changed since you opened them. Review the refreshed settings before saving.')
        : t('compliance.controls_save_failed', 'Could not save your settings. Try again.');
    return { busy, status, setStatus, confirm, close, errorMessage };
}

function FrameworkSelectionHeader({ single, enabled, onChange, selectedCount }: {
    single: boolean; enabled: boolean; onChange: (value: boolean) => void; selectedCount: number;
}) {
    const { t } = useTranslation();
    return <>
        {!single && <PolicyToggle primary icon={ListChecks} title={t('compliance.controls_switch', 'Run Compliance checks')} checked={enabled} onChange={onChange}
            description={t('compliance.controls_module_help', 'Turning this off pauses scheduled and manual checks, chat monitoring and suggested fixes. Registers, deadlines and retention stay active.')} />}
        {!enabled && <p className="mt-2 text-[var(--ui-text-muted)]">{t('compliance.controls_dormant', 'Changes to frameworks are saved as a draft while checks are paused.')}</p>}
        {!single && <div className="mt-5 mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="m-0 font-semibold">{t('compliance.rail_group_frameworks', 'Frameworks')}</h3>
            <span className={`text-[var(--ui-text-muted)] tabular-nums ${TEXT_SM}`}>
                {t('compliance.controls_selected_count', '{n} selected', { n: selectedCount })}
            </span>
        </div>}
    </>;
}

export default function ComplianceControlsEditor(props: ControlsEditorProps) {
    const { controls, organisation, onOtherSettings, frameworkId } = props;
    const { t } = useTranslation();
    const { selected, selectedCount, changed, dirty, changes, label, impact, setEnabled, setChoices, updates, reviewing, setReviewing,
        nextEnabled, displayed, discardable } = useFrameworkSelection(controls, frameworkId, t);
    const { busy, status, setStatus, confirm, close, errorMessage } = useSaveControls(props, {
        enabled: nextEnabled, revision: controls.revision, frameworks: changed,
    }, setReviewing, t);
    return <>
        <Modal open title={frameworkId ? frameworkName(frameworkId, t) : t('compliance.controls_title', 'Compliance settings')} onClose={close}
            size="auto" className={frameworkId ? 'max-w-[480px]' : 'max-w-[760px]'}
            description={<div className={`mt-1 flex items-center gap-1.5 text-[var(--ui-text-muted)] [overflow-wrap:anywhere] ${TEXT_SM}`}>
                <Building2 size={14} className="shrink-0" aria-hidden="true" />{organisation}
            </div>}
            footer={<div className="flex min-w-0 flex-wrap justify-end gap-2">
                <Button variant="secondary" className="max-sm:min-h-11!" disabled={busy} onClick={close}>
                    {t('ui_kit.cancel', 'Cancel')}
                </Button>
                <Button variant="primary" className="max-sm:min-h-11!" onClick={() => setReviewing(true)} disabled={!dirty || busy}>
                    {t('privacy_compliance.review_changes', 'Review changes')}
                </Button>
            </div>}>
            <div className={TEXT_MD}>
                {status === 'stale' && <div role="alert" className="mb-3 rounded-md bg-[var(--ui-warning-soft)] p-3">
                    {errorMessage}
                    {updates.length > 0 && <ul className="mt-1 list-disc pl-5">
                        {updates.map(label => <li key={label}>{label}</li>)}
                    </ul>}
                </div>}
                <FrameworkSelectionHeader single={!!frameworkId} enabled={nextEnabled} onChange={setEnabled} selectedCount={selectedCount} />
                <div className={frameworkId ? '' : 'grid gap-x-7 sm:grid-cols-2'}>
                    {displayed.map(row => <FrameworkSwitch key={row.id} row={row}
                        checked={selected(row)} onChange={value => setChoices(previous => ({ ...previous, [row.id]: value }))} />)}
                    {onOtherSettings && <div className="flex min-w-0 items-center border-t border-[var(--ui-border)]">
                        <Button variant="ghost" className="w-full justify-between px-0 max-sm:min-h-11!" disabled={busy || dirty} onClick={onOtherSettings}>
                            {t('compliance.controls_other_settings', 'Other Compliance settings')}<ArrowRight size={16} aria-hidden="true" />
                        </Button>
                    </div>}
                </div>
                <div className="flex flex-wrap gap-2 empty:hidden">
                    {discardable.length > 0 && <Button variant="secondary" className="mt-2 max-sm:min-h-11!" disabled={busy} onClick={() => {
                        setEnabled(controls.enabled);
                        setChoices(Object.fromEntries(discardable.map(row => [row.id, row.savedEnabled === true])));
                    }}>{t('compliance.controls_discard_draft', 'Discard saved draft')}</Button>}
                </div>
                {status === 'failed' && !reviewing && <p role="alert" className="pt-2">{errorMessage}</p>}
            </div>
        </Modal>
        <PolicyReview open={reviewing} title={t('privacy_compliance.review_changes', 'Review changes')}
            organisation={organisation} changes={changes} busy={busy} onConfirm={() => void confirm()}
            onCancel={() => { setReviewing(false); setStatus(null); }}
            confirmLabel={label} danger={controls.enabled && !nextEnabled}>
            <p className="m-0">{impact}</p>
            {status === 'failed' && <p role="alert">{errorMessage}</p>}
        </PolicyReview>
    </>;
}

function publishedDifferences(before: ComplianceControls, latest: ComplianceControls, t: Translate) {
    const changes: string[] = [];
    const differences = (label: string, from: boolean, to: boolean) => {
        if (from !== to) changes.push(t('privacy_compliance.revised_choice', '{name} changed from {before} to {after}', {
            name: label, before: stateLabel(from, t), after: stateLabel(to, t),
        }));
    };
    differences(t('compliance.controls_switch', 'Run Compliance checks'), before.enabled, latest.enabled);
    for (const row of latest.frameworks) {
        const previous = before.frameworks.find(item => item.id === row.id);
        if (!previous || previous.locked || row.locked) continue;
        differences(frameworkName(row.id, t), previous.enabled, row.enabled);
    }
    return changes;
}

function stateLabel(on: boolean, t: ReturnType<typeof useTranslation>['t']) {
    return on ? t('common.on', 'On') : t('common.off', 'Off');
}

function describeFrameworkChanges(frameworks: ComplianceFrameworkControl[], changed: Record<string, boolean>, activating: boolean, t: ReturnType<typeof useTranslation>['t']) {
    return frameworks.flatMap(row => {
        const requested = changed[row.id];
        const publishing = activating && row.draftEnabled !== undefined;
        if (requested === undefined && !publishing) return [];
        return [t('compliance.controls_change', '{framework} · {state}', {
            framework: frameworkName(row.id, t), state: stateLabel(requested ?? row.enabled, t),
        })];
    });
}

function FrameworkSwitch({ row, checked, onChange }: { row: ComplianceFrameworkControl; checked: boolean; onChange: (value: boolean) => void }) {
    const { t } = useTranslation();
    const title = frameworkName(row.id, t);
    if (row.locked) return <PolicyLock title={title} reason={row.locked === 'not_granted'
        ? t('compliance.controls_not_granted', 'This framework has not been granted to your organisation.')
        : undefined} />;
    const description = row.draftEnabled === undefined ? undefined
        : t('compliance.controls_draft_difference', 'Saved setting: {saved}. Draft: {draft}.', {
            saved: stateLabel(row.savedEnabled === true, t), draft: stateLabel(row.draftEnabled, t),
        });
    return <PolicyToggle icon={frameworkIcon(row.id)} title={title} description={description} checked={checked} onChange={onChange} />;
}
