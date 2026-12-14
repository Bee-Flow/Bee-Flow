/**
 * The personas of the test data (TestDataTab): who a test acts as. Each has a name, a label, and
 * either a role of the app or the groups of the organisation it is in (then the app's role mapping
 * gives it its role, as it does a person), and the attributes a row rule reads of the viewer
 * (region = North). Saved together; nothing here is a person who can sign in.
 */
import { Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Select, TextField } from '@/ui/fields';
import { Tag } from '@/ui/Tag';
import { testErrorText } from './actionWords';
import type { GroupChoice, Persona, PersonaRole, TestData, TestDataApi } from './testDataApi';
import { useGroupChoices, useSaveTestData } from './testDataApi';

const VIA_GROUP = '__group';

/** Attributes as the person types them: one `name = value` per line. */
export function attrsText(attrs: Record<string, unknown> | undefined): string {
    return Object.entries(attrs ?? {}).map(([k, v]) => `${k} = ${Array.isArray(v) ? v.join(', ') : String(v)}`).join('\n');
}

export function readAttrs(text: string): Record<string, unknown> | undefined {
    const out: Record<string, unknown> = {};
    for (const line of text.split('\n')) {
        const at = line.indexOf('=');
        if (at <= 0) continue;
        const name = line.slice(0, at).trim();
        const value = line.slice(at + 1).trim();
        if (name) out[name] = value.includes(',') ? value.split(',').map((x) => x.trim()).filter(Boolean) : value;
    }
    return Object.keys(out).length ? out : undefined;
}

function roleName(role: PersonaRole, t: ReturnType<typeof useTranslation>['t']): string {
    return role.everyone ? t('studio_tests.role_everyone', 'Everyone who opens the app') : role.name;
}

type Draft = Persona & { attrsText: string; byGroup: boolean };

const draftOf = (p: Persona): Draft => ({ ...p, attrsText: attrsText(p.attrs), byGroup: !p.role && !!p.groups?.length });

function personaOf(d: Draft): Persona {
    const groups = d.groups ?? [];
    const attrs = readAttrs(d.attrsText);
    return {
        key: d.key.trim(), ...(d.label?.trim() ? { label: d.label.trim() } : {}),
        ...(d.byGroup ? (groups.length ? { groups } : {}) : (d.role ? { role: d.role } : {})),
        ...(attrs ? { attrs } : {}),
    };
}

type T = ReturnType<typeof useTranslation>['t'];

/** The groups a persona is in, by name, and a list to add one; a group that is gone says so instead of showing its id. */
function GroupPicker({ chosen, choices, disabled, onChange, t }: { chosen: string[]; choices: GroupChoice[]; disabled: boolean; onChange: (next: string[]) => void; t: T }) {
    const nameOf = (id: string) => choices.find((g) => g.id === id)?.name || t('studio_tests.persona_group_gone', 'A group that no longer exists');
    const left = choices.filter((g) => !chosen.includes(g.id));
    return (
        <div className="flex flex-col gap-1">
            {chosen.length ? (
                <ul className="flex flex-wrap gap-1" aria-label={t('studio_tests.persona_groups', 'Groups')}>
                    {chosen.map((id) => (
                        <li key={id} className="inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] px-1.5 py-0.5 text-xs text-[var(--ui-text)]">
                            {nameOf(id)}
                            <button type="button" disabled={disabled} aria-label={t('studio_tests.persona_group_remove', 'Remove {name}', { name: nameOf(id) })} onClick={() => onChange(chosen.filter((g) => g !== id))}><X size={12} /></button>
                        </li>
                    ))}
                </ul>
            ) : null}
            <Select aria-label={t('studio_tests.persona_group_add', 'Add a group')} value="" disabled={disabled || !left.length} onChange={(e) => { if (e.target.value) onChange([...chosen, e.target.value]); }}>
                <option value="">{left.length ? t('studio_tests.persona_group_add', 'Add a group') : t('studio_tests.persona_group_none', 'No more groups')}</option>
                {left.map((g) => <option key={g.id} value={g.id}>{g.name || t('studio_tests.persona_group_unnamed', 'Group without a name')}</option>)}
            </Select>
        </div>
    );
}

export default function PersonasPanel({ appId, data, api, disabled }: { appId: string; data: TestData; api: TestDataApi; disabled: boolean }) {
    const { t } = useTranslation();
    const save = useSaveTestData(api, appId);
    const groups = useGroupChoices(api).data ?? [];
    // The person's edits; none: the personas as stored.
    const [edits, setEdits] = useState<Draft[] | null>(null);
    const list = edits ?? data.personas.map(draftOf);
    const dirty = edits !== null;
    const change = (next: Draft[]) => setEdits(next);
    const set = (i: number, patch: Partial<Draft>) => change(list.map((p, n) => (n === i ? { ...p, ...patch } : p)));
    const onSave = () => save.mutate({ personas: list.map(personaOf) }, {
        onSuccess: () => { setEdits(null); toast.success(t('studio_tests.personas_saved', 'Personas saved.')); },
        onError: (e) => toast.error(testErrorText(e, t, t('studio_tests.data_save_failed', 'The test data could not be saved.'))),
    });
    return (
        <section className="flex flex-col gap-2" aria-label={t('studio_tests.personas', 'Personas')}>
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[var(--ui-text)]">{t('studio_tests.personas', 'Personas')}</h3>
                {dirty ? <Tag label={t('studio_tests.data_unsaved', 'Not saved yet')} /> : null}
                <div className="ml-auto flex gap-2">
                    <Button size="sm" icon={Plus} disabled={disabled} onClick={() => change([...list, draftOf({ key: `persona${list.length + 1}` })])}>{t('studio_tests.persona_add', 'Add persona')}</Button>
                    <Button size="sm" variant="primary" disabled={disabled || !dirty || save.isPending} onClick={onSave}>{t('studio_tests.data_save', 'Save')}</Button>
                </div>
            </div>
            <p className="text-sm text-[var(--ui-text-muted)]">{t('studio_tests.personas_intro', 'A test acts as one of these personas. A persona gets its role from you, or through its groups the way a person gets a role; its attributes are what a row rule reads, such as region = North.')}</p>
            {list.map((p, i) => (
                <div key={i} className="grid grid-cols-[8rem_10rem_14rem_1fr_auto] items-start gap-2 border-t border-[var(--ui-border)] pt-2">
                    <TextField aria-label={t('studio_tests.persona_name', 'Name')} value={p.key} disabled={disabled} onChange={(e) => set(i, { key: e.target.value })} />
                    <TextField aria-label={t('studio_tests.persona_label', 'Label')} placeholder={t('studio_tests.persona_label', 'Label')} value={p.label ?? ''} disabled={disabled} onChange={(e) => set(i, { label: e.target.value })} />
                    <div className="flex flex-col gap-1">
                        <Select aria-label={t('studio_tests.persona_role', 'Role')} value={p.byGroup ? VIA_GROUP : (p.role ?? '')} disabled={disabled} onChange={(e) => set(i, e.target.value === VIA_GROUP ? { byGroup: true, role: undefined } : { byGroup: false, role: e.target.value || undefined })}>
                            <option value="">{t('studio_tests.persona_no_role', 'No role')}</option>
                            {data.roles.map((r) => <option key={r.key} value={r.key}>{roleName(r, t)}</option>)}
                            <option value={VIA_GROUP}>{t('studio_tests.persona_via_group', 'Through its groups')}</option>
                        </Select>
                        {p.byGroup ? <GroupPicker chosen={p.groups ?? []} choices={groups} disabled={disabled} onChange={(next) => set(i, { groups: next })} t={t} /> : null}
                    </div>
                    <textarea
                        aria-label={t('studio_tests.persona_attrs', 'Attributes')} placeholder={t('studio_tests.persona_attrs_hint', 'region = North')} rows={2} disabled={disabled}
                        className="min-h-[2.25rem] rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-2 py-1 text-sm text-[var(--ui-text)]"
                        value={p.attrsText} onChange={(e) => set(i, { attrsText: e.target.value })}
                    />
                    <IconButton icon={Trash2} label={t('studio_tests.persona_remove', 'Remove persona')} disabled={disabled} onClick={() => change(list.filter((_, n) => n !== i))} />
                </div>
            ))}
            {!list.length ? <p className="text-sm text-[var(--ui-text-muted)]">{t('studio_tests.personas_none', 'No personas yet: a test then acts as the owner of the test copy, who may do everything.')}</p> : null}
        </section>
    );
}
