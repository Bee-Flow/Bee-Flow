import { ChevronDown, GraduationCap, CheckCircle2, Plus, X } from 'lucide-react';
import { useState } from 'react';
import BreachRecipients from './BreachRecipients';
import { RELEVANCE_OPTIONS } from './settingsFields.helpers';
import { SPAN_CLASS, groupProgress, isVisible, sectionsOf, spanOf } from './settingsLayout';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';
import ChoiceChip from '../../shared/ChoiceChip';
import { formatDay } from '../../shared/formatDates';
import {
    Field, TextInput, DateInput, Select, UserSelect, Toggle, ActionButton, LABEL_CLASS,
} from '../audits/auditForms';
import type { SettingsFieldDef, Contact } from './settingsFields.types';
import type { Translate, SettingsChange, RelevanceSetter, FieldProps, SettingsGroupProps, GroupSectionProps, MemberFillProps, GroupFieldProps, RemoveButtonProps, ListEntry, StringListProps, ContactRow, ContactListProps, RelevanceFieldProps } from './SettingsGroup.types';
export type { MemberValue, SettingsValue,  } from './SettingsGroup.types';

export default function SettingsGroup({
    group, form, saved = null, onChange, orgUsers = null, open = true, onToggle = null,
    inactive = false, relevanceOf = () => 'unknown', onRelevance = null, sectionFooters = null,
}: SettingsGroupProps) {
    const { t, resolvedLocale } = useTranslation();
    const [selfOpen, setSelfOpen] = useState(open);
    const isOpen = onToggle ? open : selfOpen;
    const toggle = () => (onToggle ? onToggle(!isOpen) : setSelfOpen(v => !v));
    const progress = groupProgress(group, form, relevanceOf);
    const fieldProps = { form, saved, onChange, orgUsers, relevanceOf, onRelevance, t, locale: resolvedLocale || 'en' };

    return (
        <section
            className="shrink-0 overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]"
            data-testid={`settings-group-${group.id}`}
            data-inactive={inactive ? 'true' : 'false'}
        >
            <button
                type="button"
                onClick={toggle}
                aria-expanded={isOpen}
                className={cx('flex w-full items-start gap-2 rounded-[var(--ui-radius-lg)] px-4 py-3 text-left transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING_INSET)}
                data-testid={`settings-group-${group.id}-toggle`}
            >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t(group.titleKey, group.titleEn)}</span>
                        {progress.total > 0 && (
                            <span className={cx('tabular-nums text-[var(--ui-text-subtle)]', TEXT_XS)} data-testid={`settings-group-${group.id}-progress`}>
                                {t('compliance.set_group_progress', '{n} of {total} answered', { n: progress.answered, total: progress.total })}
                            </span>
                        )}
                    </span>
                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t(group.descKey, group.descEn)}</span>
                </span>
                <ChevronDown aria-hidden="true" className={cx('mt-1 size-4 shrink-0 text-[var(--ui-text-subtle)] transition-transform', isOpen && 'rotate-180')} />
            </button>

            {isOpen && (
                <div className="@container flex flex-col gap-4 px-4 pb-4" data-testid={`settings-group-${group.id}-body`}>
                    {sectionsOf(group).map((section, i) => (
                        <GroupSection
                            key={section.id || `s${i}`}
                            section={section}
                            first={i === 0}
                            footer={section.id ? sectionFooters?.[section.id] : null}
                            fieldProps={fieldProps}
                        />
                    ))}
                </div>
            )}
        </section>
    );
}

function GroupSection({ section, first, footer, fieldProps }: GroupSectionProps) {
    const { t, form } = fieldProps;
    const titled = !!section.titleKey;
    const fillers = (section.fields as SettingsFieldDef[]).filter(f => f.kind === 'userfill');
    const cells = (section.fields as SettingsFieldDef[]).filter(f => !fillers.includes(f) && isVisible(f, form));
    return (
        <div
            className={cx('flex flex-col gap-3', titled && !first && 'border-t border-[var(--ui-border)] pt-4')}
            data-testid={section.id ? `settings-section-${section.id}` : undefined}
        >
            {(titled || fillers.length > 0) && (
                <div className="flex items-center gap-2 flex-wrap min-h-7">
                    {titled && <h3 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t(section.titleKey ?? undefined, section.titleEn ?? undefined)}</h3>}
                    {fillers.map(f => <MemberFill key={f.name} field={f} {...fieldProps} />)}
                </div>
            )}
            <div className="grid grid-cols-1 @[640px]:grid-cols-6 gap-3">
                {cells.map(f => (
                    <div key={f.name} className={SPAN_CLASS[spanOf(f)]}>
                        <GroupField field={f} {...fieldProps} />
                    </div>
                ))}
            </div>
            {footer}
        </div>
    );
}

function MemberFill({ field, orgUsers, onChange, t }: MemberFillProps) {
    const label = t(field.labelKey, field.labelEn);
    return (
        <div className="ml-auto w-[200px] max-w-full">
            <UserSelect
                value=""
                orgUsers={orgUsers}
                noneLabel={label}
                aria-label={label}
                className="py-1"
                onChange={(id) => {
                    const u = (Array.isArray(orgUsers) ? orgUsers : []).find(x => String(x.id) === String(id));
                    if (u) onChange('__fill_dpo__', u);
                }}
                data-testid={`settings-f-${field.name}`}
            />
        </div>
    );
}

function GroupField({ field, form, saved, onChange, orgUsers, relevanceOf, onRelevance, t, locale }: GroupFieldProps) {
    const name = field.name;
    const value = form?.[name];
    const label = t(field.labelKey, field.labelEn);
    const hint = field.hintKey ? t(field.hintKey, field.hintEn) : null;
    const testId = `settings-f-${name}`;
    const set = (v: string | boolean | (string | Contact)[]) => onChange(name, v);

    switch (field.kind) {
        case 'relevance':
            return <RelevanceField field={field} relevanceOf={relevanceOf} onRelevance={onRelevance} t={t} />;

        case 'toggle':
            return <Toggle checked={value === true} onChange={set} label={label} hint={hint} testId={testId} />;

        case 'select':
            return (
                <Field label={label} hint={hint} testId={`${testId}-field`}>
                    <Select
                        value={String(value ?? '')}
                        onChange={set}
                        data-testid={testId}
                        options={(field.options || []).map(o => ({ value: o.value, label: t(o.key, o.en) }))}
                    />
                </Field>
            );

        case 'date':
            return (
                <Field label={label} hint={hint} testId={`${testId}-field`}>
                    <DateInput value={String(value ?? '')} onChange={set} data-testid={testId} />
                </Field>
            );

        case 'number':
            return (
                <Field label={label} hint={hint} testId={`${testId}-field`}>
                    <TextInput type="number" min={field.min ?? 0} value={String(value ?? '')} onChange={set} placeholder={field.placeholder} data-testid={testId} />
                </Field>
            );

        case 'user':
            return (
                <Field label={label} hint={hint} testId={`${testId}-field`}>
                    <UserSelect
                        value={String(value ?? '')}
                        orgUsers={orgUsers}
                        noneLabel={t('compliance.set_no_user', 'Nobody selected')}
                        onChange={set}
                        data-testid={testId}
                    />
                </Field>
            );

        case 'chips':
            return (
                <Field label={label} hint={hint} testId={`${testId}-field`}>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label} data-testid={testId}>
                        {(field.options || []).map(o => {
                            const list = Array.isArray(value) ? value : [];
                            const active = list.includes(o.value);
                            return (
                                <ChoiceChip
                                    key={o.value}
                                    label={t(o.key, o.en)}
                                    selected={active}
                                    onToggle={() => set(active ? list.filter(x => x !== o.value) : [...list, o.value])}
                                    testId={`${testId}-${o.value}`}
                                />
                            );
                        })}
                    </div>
                </Field>
            );

        case 'emails':
            return <BreachRecipients label={label} hint={hint} value={value} onChange={set} orgUsers={orgUsers} testId={testId} />;

        case 'strings':
            return <StringList label={label} hint={hint} value={value} onChange={set} placeholder={field.placeholder} testId={testId} t={t} />;

        case 'contacts':
            return <ContactList label={label} hint={hint} value={value} onChange={set} testId={testId} t={t} />;

        case 'stamp': {
            // "not saved yet" only while the stamp differs from the loaded one.
            const unsaved = !!value && value !== (saved ? saved[name] : value);
            const date = value ? formatDay(value, locale) : '';
            return (
                <div className="flex flex-col gap-1" data-testid={`${testId}-field`}>
                    <span className={LABEL_CLASS}>{label}</span>
                    <div className="flex items-center gap-2 flex-wrap">
                        <ActionButton icon={GraduationCap} variant="success" onClick={() => set(new Date().toISOString())} data-testid={`${testId}-confirm`}>
                            {t(field.actionKey, field.actionEn)}
                        </ActionButton>
                        <span
                            className={cx('inline-flex items-center gap-1', TEXT_XS, unsaved ? 'text-[var(--warning-ink)]' : 'text-[var(--ui-text-muted)]')}
                            data-testid={`${testId}-state`}
                            data-unsaved={unsaved || undefined}
                        >
                            {value ? <CheckCircle2 className="size-3.5" aria-hidden="true" /> : null}
                            {!value && t(field.unsetKey, field.unsetEn)}
                            {!!value && (unsaved ? t(field.unsavedKey, field.unsavedEn, { date }) : t(field.setKey, field.setEn, { date }))}
                        </span>
                    </div>
                </div>
            );
        }

        case 'email':
        case 'url':
        case 'text':
        default:
            return (
                <Field label={label} hint={hint} testId={`${testId}-field`}>
                    <TextInput
                        type={field.kind === 'email' ? 'email' : 'text'}
                        value={String(value ?? '')}
                        onChange={set}
                        placeholder={field.placeholder}
                        data-testid={testId}
                    />
                </Field>
            );
    }
}

/* ── list editors ────────────────────────────────────────────────────────── */

function RemoveButton({ onClick, label, testId }: RemoveButtonProps) {
    return (
        <IconButton icon={X} label={label} onClick={onClick} data-testid={testId} />
    );
}

function StringList({ label, hint, value, onChange, placeholder, testId, t }: StringListProps) {
    const list: ListEntry[] = Array.isArray(value) ? value : [];
    const [draft, setDraft] = useState('');
    const add = () => {
        const s = draft.trim();
        if (!s) return;
        onChange([...list, s]);
        setDraft('');
    };
    /** A non-string entry (the detector's `{id,label,note}` shape) is shown, never rewritten. */
    const textOf = (x: ListEntry) => (typeof x === 'string' ? x : (x?.label || x?.id || ''));
    return (
        <Field label={label} hint={hint} testId={`${testId}-field`}>
            <div className="flex flex-col gap-1.5" data-testid={testId}>
                {list.map((x, i) => (
                    <div key={i} className="flex items-center gap-1.5">
                        {typeof x === 'string' ? (
                            <TextInput
                                value={x}
                                onChange={v => onChange(list.map((y, idx) => (idx === i ? v : y)))}
                                aria-label={`${label} ${i + 1}`}
                                data-testid={`${testId}-item-${i}`}
                            />
                        ) : (
                            <span className={cx('min-w-0 flex-1 truncate rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2 text-[var(--ui-text)]', TEXT_MD)} data-testid={`${testId}-item-${i}`}>{textOf(x)}</span>
                        )}
                        <RemoveButton
                            onClick={() => onChange(list.filter((_, idx) => idx !== i))}
                            label={t('common.remove', 'Remove')}
                            testId={`${testId}-remove-${i}`}
                        />
                    </div>
                ))}
                <div className="flex items-center gap-1.5">
                    <TextInput
                        value={draft}
                        onChange={setDraft}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
                        placeholder={placeholder}
                        aria-label={label}
                        data-testid={`${testId}-input`}
                    />
                    <ActionButton icon={Plus} size="sm" onClick={add} data-testid={`${testId}-add`}>
                        {t('compliance.add', 'Add')}
                    </ActionButton>
                </div>
            </div>
        </Field>
    );
}

function ContactList({ label, hint, value, onChange, testId, t }: ContactListProps) {
    const list: ContactRow[] = Array.isArray(value) ? value : [];
    const patch = (i: number, p: ContactRow) => onChange(list.map((c, idx) => (idx === i ? { ...c, ...p } : c)));
    return (
        <Field label={label} hint={hint} testId={`${testId}-field`}>
            <div className="flex flex-col gap-1.5" data-testid={testId}>
                {list.map((c, i) => (
                    <div key={i} className="flex items-center gap-1.5">
                        <TextInput value={c.name || ''} onChange={v => patch(i, { name: v })} placeholder={t('compliance.set_contact_name', 'Name')}
                            aria-label={t('compliance.set_contact_name', 'Name')} data-testid={`${testId}-name-${i}`} />
                        <TextInput value={c.email || ''} onChange={v => patch(i, { email: v })} placeholder={t('compliance.set_contact_email', 'E-mail')}
                            aria-label={t('compliance.set_contact_email', 'E-mail')} data-testid={`${testId}-email-${i}`} />
                        <TextInput value={c.entity || ''} onChange={v => patch(i, { entity: v })} placeholder={t('compliance.set_contact_entity', 'Financial entity')}
                            aria-label={t('compliance.set_contact_entity', 'Financial entity')} data-testid={`${testId}-entity-${i}`} />
                        <RemoveButton
                            onClick={() => onChange(list.filter((_, idx) => idx !== i))}
                            label={t('common.remove', 'Remove')}
                            testId={`${testId}-remove-${i}`}
                        />
                    </div>
                ))}
                <ActionButton icon={Plus} size="sm" className="self-start" onClick={() => onChange([...list, { name: '', email: '', entity: '' }])} data-testid={`${testId}-add`}>
                    {t('compliance.add', 'Add')}
                </ActionButton>
            </div>
        </Field>
    );
}

function RelevanceField({ field, relevanceOf, onRelevance, t }: RelevanceFieldProps) {
    const current = relevanceOf(field.name) || 'unknown';
    return (
        <Field label={t(field.labelKey, field.labelEn)} hint={field.hintKey ? t(field.hintKey, field.hintEn) : null} testId={`settings-f-${field.name}-field`}>
            <Select
                value={current}
                onChange={(v) => onRelevance?.(field.name, v)}
                options={RELEVANCE_OPTIONS.map(o => ({ value: o.value, label: t(o.key, o.en) }))}
                data-testid={`settings-f-${field.name}`}
            />
        </Field>
    );
}
