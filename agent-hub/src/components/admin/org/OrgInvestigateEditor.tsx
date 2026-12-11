// Organisation settings › Conversations › "Investigate": how far an investigation (the `swarm` tier, in chat and in
// App Studio AI steps) may go in this organisation, and which tier does each part of the work. The server
// administrator's RESEARCH_* values are the default and the ceiling: a number field takes at most the instance value
// (empty = the instance value), a switch can only be turned off, a role tier is one this organisation has a model
// for. The server clamps every value again (routes/orgInvestigate.mts).

import { useState } from 'react';
import {
    INVESTIGATE_NUMBER_FIELDS, INVESTIGATE_ROLE_FIELDS, INVESTIGATE_SWITCH_FIELDS,
    useOrgInvestigate, useSaveOrgInvestigate,
    type InvestigateNumberField, type InvestigateRoleField, type InvestigateSwitchField,
    type OrgInvestigateInput, type OrgInvestigateSettings,
} from '@/api/queries/orgInvestigate';
import type { ModelTierConfig } from '@/api/queries/modelTiers';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { tierDisplayName } from '@/components/licensing/tierMeta';
import SaveFooter from '@/components/shared/SaveFooter';
import { SettingRow, SettingsGroup, SettingsList } from '@/components/shared/SettingsList';
import { toast } from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Select, TextField } from '@/ui/fields';
import { messageOf } from '@/utils/caughtError';
import OrgEditorLoad from './OrgEditorLoad';
import OrgSwitchRow from './OrgSwitchRow';

type Words = { label: string; hint: string };

function numberWords(t: TranslateFn): Record<InvestigateNumberField, Words> {
    return {
        maxSteps: { label: t('admin_investigate.max_steps', 'Steps in a plan'), hint: t('admin_investigate.max_steps_hint', 'How many sub-questions the first plan may have.') },
        followUpSteps: { label: t('admin_investigate.follow_up_steps', 'Follow-up steps'), hint: t('admin_investigate.follow_up_steps_hint', 'How many steps the gap check may add after the first round.') },
        parallel: { label: t('admin_investigate.parallel', 'Researchers at once'), hint: t('admin_investigate.parallel_hint', 'How many steps are looked into at the same time.') },
        workerRounds: { label: t('admin_investigate.worker_rounds', 'Rounds per researcher'), hint: t('admin_investigate.worker_rounds_hint', 'How many rounds of searching and reading one researcher gets before it writes its notes.') },
        callsPerRound: { label: t('admin_investigate.calls_per_round', 'Lookups per round'), hint: t('admin_investigate.calls_per_round_hint', 'How many searches or reads a researcher may do in one round.') },
        maxMinutes: { label: t('admin_investigate.max_minutes', 'Time limit (minutes)'), hint: t('admin_investigate.max_minutes_hint', 'After this time the investigation stops looking things up and writes its answer.') },
        maxTokens: { label: t('admin_investigate.max_tokens', 'Token budget'), hint: t('admin_investigate.max_tokens_hint', 'The tokens the plan, the researchers and the gap check may use together before the answer is written.') },
        workerOutputTokens: { label: t('admin_investigate.worker_output_tokens', 'Notes per researcher (tokens)'), hint: t('admin_investigate.worker_output_tokens_hint', 'The longest a researcher may write in one call. Never more than its tier allows.') },
        concurrentPerUser: { label: t('admin_investigate.concurrent_per_user', 'Investigations per person at once'), hint: t('admin_investigate.concurrent_per_user_hint', 'How many investigations one person may run at the same time.') },
        concurrentPerApp: { label: t('admin_investigate.concurrent_per_app', 'Investigations per app at once'), hint: t('admin_investigate.concurrent_per_app_hint', 'How many investigations one App Studio app may run at the same time.') },
    };
}

function switchWords(t: TranslateFn): Record<InvestigateSwitchField, Words> {
    return {
        review: { label: t('admin_investigate.review', 'Gap check'), hint: t('admin_investigate.review_hint', 'After the first round, check what is still missing and look that up too.') },
        clarify: { label: t('admin_investigate.clarify', 'Clarifying questions'), hint: t('admin_investigate.clarify_hint', 'Ask the person a question first when the request is unclear. Never in App Studio.') },
    };
}

function roleWords(t: TranslateFn): Record<InvestigateRoleField, Words> {
    return {
        planner: { label: t('admin_investigate.role_planner', 'Plan'), hint: t('admin_investigate.role_planner_hint', 'Splits the question into steps.') },
        reviewer: { label: t('admin_investigate.role_reviewer', 'Gap check'), hint: t('admin_investigate.role_reviewer_hint', 'Reads the notes and finds what is still missing.') },
        lookup: { label: t('admin_investigate.role_lookup', 'Researcher: finding facts'), hint: t('admin_investigate.role_lookup_hint', 'A step that finds and copies facts.') },
        analysis: { label: t('admin_investigate.role_analysis', 'Researcher: reasoning'), hint: t('admin_investigate.role_analysis_hint', 'A step that has to reason over what it finds.') },
        writer: { label: t('admin_investigate.role_writer', 'Answer'), hint: t('admin_investigate.role_writer_hint', 'Writes the answer to a simple or normal investigation.') },
        writerComplex: { label: t('admin_investigate.role_writer_complex', 'Answer to a complex question'), hint: t('admin_investigate.role_writer_complex_hint', 'Writes the answer when the plan calls the question complex.') },
        writerLight: { label: t('admin_investigate.role_writer_light', 'Answer without research'), hint: t('admin_investigate.role_writer_light_hint', 'Writes the answer when nothing had to be looked up.') },
    };
}

interface Draft {
    numbers: Record<InvestigateNumberField, string>;
    /** Switched on: the instance value (an organisation can only switch off). */
    switches: Record<InvestigateSwitchField, boolean>;
    tiers: Record<InvestigateRoleField, string>;
}

function draftOf(s: OrgInvestigateSettings): Draft {
    const numbers = {} as Draft['numbers'];
    const switches = {} as Draft['switches'];
    const tiers = {} as Draft['tiers'];
    for (const f of INVESTIGATE_NUMBER_FIELDS) numbers[f] = s.numbers[f].org === null ? '' : String(s.numbers[f].org);
    for (const f of INVESTIGATE_SWITCH_FIELDS) switches[f] = s.switches[f].effective;
    for (const f of INVESTIGATE_ROLE_FIELDS) tiers[f] = s.tiers[f].org ?? '';
    return { numbers, switches, tiers };
}

/** The range a field takes: up to the instance value; 0 (unlimited) only when the instance is unlimited. */
function rangeOf(instance: number): { min: number; max: number | undefined } {
    return instance === 0 ? { min: 0, max: undefined } : { min: 1, max: instance };
}

function numberValid(text: string, instance: number): boolean {
    if (text.trim() === '') return true;
    const n = Number(text);
    const { min, max } = rangeOf(instance);
    return Number.isInteger(n) && n >= min && (max === undefined || n <= max);
}

function inputOf(d: Draft, s: OrgInvestigateSettings): OrgInvestigateInput {
    const numbers: OrgInvestigateInput['numbers'] = {};
    const switches: OrgInvestigateInput['switches'] = {};
    const tiers: OrgInvestigateInput['tiers'] = {};
    for (const f of INVESTIGATE_NUMBER_FIELDS) numbers[f] = d.numbers[f].trim() === '' ? null : Number(d.numbers[f]);
    for (const f of INVESTIGATE_SWITCH_FIELDS) switches[f] = s.switches[f].instance && !d.switches[f] ? false : null;
    for (const f of INVESTIGATE_ROLE_FIELDS) tiers[f] = d.tiers[f] || null;
    return { numbers, switches, tiers };
}

const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

function NumberRows({ s, d, set, busy, t }: { s: OrgInvestigateSettings; d: Draft; set: (f: InvestigateNumberField, v: string) => void; busy: boolean; t: TranslateFn }) {
    const fmt = useLocaleFormat();
    const words = numberWords(t);
    return (
        <SettingsList>
            {INVESTIGATE_NUMBER_FIELDS.map((f) => {
                const { instance } = s.numbers[f];
                const { min, max } = rangeOf(instance);
                const id = `investigate-${f}`;
                const placeholder = instance === 0
                    ? t('admin_investigate.instance_unlimited', 'Instance: unlimited')
                    : t('admin_investigate.instance_value', 'Instance: {value}', { value: fmt.number(instance) });
                const valid = numberValid(d.numbers[f], instance);
                return (
                    <SettingRow key={f} label={words[f].label} hint={words[f].hint} htmlFor={id}>
                        <TextField id={id} type="number" inputMode="numeric" step={1} min={min} max={max}
                            value={d.numbers[f]} placeholder={placeholder} disabled={busy} aria-invalid={!valid || undefined}
                            onChange={(e) => set(f, e.target.value)} className="w-full tabular-nums" />
                        {!valid && (
                            <p role="alert" className={cx('m-0 mt-1 text-[var(--ui-danger)]', TEXT_SM)}>
                                {max === undefined
                                    ? t('admin_investigate.invalid_unlimited', 'A whole number from 0 (unlimited) up.')
                                    : t('admin_investigate.invalid_range', 'A whole number from {min} to {max}.', { min, max: fmt.number(max) })}
                            </p>
                        )}
                    </SettingRow>
                );
            })}
        </SettingsList>
    );
}

function SwitchRows({ s, d, set, busy, t }: { s: OrgInvestigateSettings; d: Draft; set: (f: InvestigateSwitchField, v: boolean) => void; busy: boolean; t: TranslateFn }) {
    const words = switchWords(t);
    return (
        <SettingsList>
            {INVESTIGATE_SWITCH_FIELDS.map((f) => {
                const offForServer = !s.switches[f].instance;
                return (
                    <OrgSwitchRow key={f} inList checked={d.switches[f] && !offForServer} disabled={busy || offForServer}
                        onChange={(v) => set(f, v)} label={words[f].label} data-testid={`investigate-switch-${f}`}
                        description={offForServer ? `${words[f].hint} ${t('admin_investigate.off_for_instance', 'Switched off for the whole instance.')}` : words[f].hint} />
                );
            })}
        </SettingsList>
    );
}

function TierRows({ s, d, set, busy, t }: { s: OrgInvestigateSettings; d: Draft; set: (f: InvestigateRoleField, v: string) => void; busy: boolean; t: TranslateFn }) {
    const words = roleWords(t);
    const custom: Record<string, ModelTierConfig> = {};
    for (const o of s.tierOptions) if (o.label) custom[o.key] = { label: o.label } as ModelTierConfig;
    const nameOf = (key: string) => tierDisplayName(t, key, custom) || key;
    return (
        <div className="space-y-2">
            <div>
                <h4 className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>{t('admin_investigate.tiers_title', 'Models per role')}</h4>
                <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_investigate.tiers_hint', 'Which tier does each part of the work. A tier that a person may not use falls back to the next one down.')}
                </p>
            </div>
            <SettingsList>
                {INVESTIGATE_ROLE_FIELDS.map((f) => {
                    const id = `investigate-tier-${f}`;
                    return (
                        <SettingRow key={f} label={words[f].label} hint={words[f].hint} htmlFor={id}>
                            <Select id={id} value={d.tiers[f]} disabled={busy} wrapperClassName="w-full" onChange={(e) => set(f, e.target.value)}>
                                <option value="">{t('admin_investigate.tier_default', 'Default ({tier})', { tier: nameOf(s.tiers[f].instance) })}</option>
                                {s.tierOptions.map((o) => <option key={o.key} value={o.key}>{nameOf(o.key)}</option>)}
                            </Select>
                        </SettingRow>
                    );
                })}
            </SettingsList>
        </div>
    );
}

function InvestigateForm({ orgId, server }: { orgId: string; server: OrgInvestigateSettings }) {
    const { t } = useTranslation();
    const save = useSaveOrgInvestigate(orgId);
    const [seeded, setSeeded] = useState(server);
    const [draft, setDraft] = useState(() => draftOf(server));
    const [savedAt, setSavedAt] = useState<Date | null>(null);
    if (server !== seeded) {
        setSeeded(server);
        setDraft(draftOf(server));
    }
    const dirty = !sameDraft(draft, draftOf(server));
    const valid = INVESTIGATE_NUMBER_FIELDS.every((f) => numberValid(draft.numbers[f], server.numbers[f].instance));
    const failed = (e: Error) => toast.error(messageOf(e, t('admin_investigate.save_failed', 'Could not save the Investigate limits.')));
    const send = (input: OrgInvestigateInput) => save.mutate(input, { onSuccess: () => setSavedAt(new Date()), onError: failed });
    const busy = save.isPending;
    return (
        <div className="space-y-4">
            <NumberRows s={server} d={draft} busy={busy} t={t} set={(f, v) => setDraft((p) => ({ ...p, numbers: { ...p.numbers, [f]: v } }))} />
            <SwitchRows s={server} d={draft} busy={busy} t={t} set={(f, v) => setDraft((p) => ({ ...p, switches: { ...p.switches, [f]: v } }))} />
            <TierRows s={server} d={draft} busy={busy} t={t} set={(f, v) => setDraft((p) => ({ ...p, tiers: { ...p.tiers, [f]: v } }))} />
            <div className="flex flex-wrap items-center justify-between gap-3">
                <Button onClick={() => send({})} disabled={busy || !server.configured} data-testid="investigate-reset">
                    {t('admin_investigate.reset', 'Reset to instance defaults')}
                </Button>
            </div>
            <SaveFooter onSave={() => { if (dirty && valid) send(inputOf(draft, server)); }}
                onCancel={dirty ? () => setDraft(draftOf(server)) : undefined}
                saving={busy} dirty={dirty} disabled={!valid}
                saveState={busy ? 'saving' : save.isError ? 'error' : 'idle'} lastSavedAt={savedAt} />
        </div>
    );
}

export default function OrgInvestigateEditor({ orgId }: { orgId: string | null | undefined }) {
    const { t } = useTranslation();
    const query = useOrgInvestigate(orgId);
    if (!orgId) return null;
    return (
        <SettingsGroup
            title={t('admin_investigate.title', 'Investigate')}
            description={t('admin_investigate.intro', 'How far an investigation may go in this organisation, in chat and in App Studio AI steps. The server administrator sets the maximum; you can keep it or go lower. An empty field uses the instance value.')}
        >
            <div data-testid="org-investigate">
                <OrgEditorLoad
                    loading={query.isPending}
                    error={query.isError ? `${t('admin_investigate.load_failed', 'Could not load the Investigate limits.')} ${query.error.message}` : null}
                    onRetry={() => { void query.refetch(); }}
                >
                    {query.data && <InvestigateForm key={orgId} orgId={orgId} server={query.data} />}
                </OrgEditorLoad>
            </div>
        </SettingsGroup>
    );
}
