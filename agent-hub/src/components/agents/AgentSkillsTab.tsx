import { useId, useMemo, useState } from 'react';
import { Sparkles, Plus, Users, Lock, Edit2, Check, Zap } from 'lucide-react';
import Spinner from '@/components/shared/Spinner';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { IconButton } from '@/ui/IconButton';
import { SearchField, Switch } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { useSkills, type Skill, type SkillForm } from '../../hooks/useSkills';
import useTranslation from '../../hooks/useTranslation';
import { kindColorVar } from '../shared/kindColors';
import { toast } from '../shared/Toast';
import SkillFormModal from '../skills/SkillFormModal';
import type { TranslateParams } from '../../hooks/useTranslation';
import type { AppUserLike } from '../projects/workspace/types';

/**
 * The agent's "Attached skills" tab.
 *
 * Two things changed with the Skills redesign (Sep 2026, plan S2), and
 * neither is cosmetic:
 *
 *   1. IT SPEAKS THE PRODUCT'S LANGUAGE. Every string went through t():
 *      this tab had zero of them, so a Dutch account read a Dutch agent
 *      builder with an English panel in the middle of it.
 *
 *   2. IT SAYS WHAT A SKILL COSTS. A skill attached here is applied to
 *      EVERY turn of every conversation with this agent — unless it is a
 *      dynamic one, which the agent picks up only when it decides to. Those
 *      are two very different prompts, and the row now says which it is
 *      rather than leaving both looking like a checkbox.
 *
 * Colours come from the shared kind legend (`--kind-skill`), so a skill is
 * the same colour here, on the Studio rail and in a reference pill.
 */
interface AgentSkillsTabProps {
    user?: AppUserLike | null;
    attachedSkillIds?: string[];
    onChangeAttached: (next: string[]) => void;
}

export default function AgentSkillsTab({ user, attachedSkillIds = [], onChangeAttached }: AgentSkillsTabProps) {
    const { t } = useTranslation();
    const { skills, loading, error, create, update, refresh } = useSkills();
    const [search, setSearch] = useState('');
    const [showForm, setShowForm] = useState(false);
    const [editingSkill, setEditingSkill] = useState<Skill | null>(null);
    const [saving, setSaving] = useState(false);

    const attachedSet = useMemo(() => new Set(attachedSkillIds), [attachedSkillIds]);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return skills;
        return skills.filter(s => s.name?.toLowerCase().includes(q) || s.description?.toLowerCase().includes(q));
    }, [skills, search]);

    const toggle = (id: string) => {
        const next = attachedSet.has(id)
            ? attachedSkillIds.filter(x => x !== id)
            : [...attachedSkillIds, id];
        onChangeAttached(next);
    };

    const handleSave = async (form: SkillForm) => {
        setSaving(true);
        try {
            if (editingSkill) {
                await update(editingSkill.id, form);
            } else {
                const created = await create(form);
                if (created?.id) onChangeAttached([...attachedSkillIds, created.id]);
            }
            setShowForm(false);
            setEditingSkill(null);
        } catch (err) {
            toast.error((err as Error).message || t('agent_skills.err_save', 'Could not save the skill.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="max-w-2xl space-y-4" data-testid="agent-skills-tab">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2">
                        <Sparkles size={16} style={{ color: kindColorVar('skill') }} aria-hidden="true" />
                        <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                            {t('agent_skills.title', 'Attached skills')}
                        </h3>
                    </div>
                    <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('agent_skills.help', 'A skill attached here applies to every conversation with this agent.')}
                    </p>
                </div>
                <Button variant="secondary" size="sm" icon={Plus} onClick={() => { setEditingSkill(null); setShowForm(true); }}>
                    {t('agent_skills.new', 'New skill')}
                </Button>
            </div>

            <SearchField value={search} onChange={setSearch} label={t('agent_skills.search', 'Search skills…')} />

            {loading && (
                <div className="flex items-center justify-center py-10">
                    <Spinner size="sm" label={t('agent_skills.loading', 'Loading skills…')} />
                </div>
            )}

            {error && (
                <div className={cx('flex items-center justify-center gap-2 py-3 text-[var(--ui-danger)]', TEXT_MD)} role="status">
                    <span>{error} —</span>
                    <Button variant="ghost" size="sm" onClick={refresh}>
                        {t('agent_skills.retry', 'retry')}
                    </Button>
                </div>
            )}

            {!loading && !error && filtered.length === 0 && (
                <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
                    <EmptyState
                        icon={Zap}
                        title={search ? t('agent_skills.no_match', 'No skills match your search') : t('agent_skills.none', 'No skills yet')}
                        message={search ? t('agent_skills.no_match_help', 'Try a different search term.') : t('agent_skills.none_help', 'Create one to get started.')}
                    />
                </div>
            )}

            {!loading && !error && filtered.length > 0 && (
                <div
                    className="divide-y divide-[var(--ui-border)] overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]"
                >
                    {filtered.map(skill => (
                        <SkillRow
                            key={skill.id}
                            skill={skill}
                            attached={attachedSet.has(skill.id)}
                            canEdit={(skill.canEdit as boolean | undefined) ?? (skill.userId === user?.id || !!user?.isAdmin)}
                            onToggle={() => toggle(skill.id)}
                            onEdit={() => { setEditingSkill(skill); setShowForm(true); }}
                            t={t}
                        />
                    ))}
                </div>
            )}

            {attachedSkillIds.length > 0 && (
                <div className={cx('flex items-center gap-2 pt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <Check aria-hidden="true" className="size-4 text-[var(--ui-success)]" />
                    {t('agent_skills.attached_count', '{count} skills attached', { count: attachedSkillIds.length })}
                </div>
            )}

            {showForm && (
                <SkillFormModal
                    skill={editingSkill}
                    onSave={handleSave}
                    onCancel={() => { setShowForm(false); setEditingSkill(null); }}
                    saving={saving}
                    user={user}
                />
            )}
        </div>
    );
}

interface SkillRowProps {
    skill: Skill;
    attached: boolean;
    canEdit: boolean;
    onToggle: () => void;
    onEdit: () => void;
    t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;
}

/**
 * One skill: the whole row is the switch's <label>, so a click anywhere on it
 * attaches or detaches the skill once; the edit button beside it stays its own control.
 */
function SkillRow({ skill, attached, canEdit, onToggle, onEdit, t }: SkillRowProps) {
    const switchId = `agent-skill-${useId()}`;
    // The kit's Switch passes extra attributes through to its button; the id ties the row's <label> to it.
    const switchAttrs = { id: switchId };
    return (
        <label
            htmlFor={switchId}
            className="flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--ui-bg-subtle)]"
            data-testid="agent-skill-row"
            data-skill-id={skill.id}
        >
            <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-base">
                {(skill.icon as string | undefined) || '⚡'}
            </span>
            <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                    <span className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>
                        {skill.name}
                    </span>
                    {skill.isShared
                        ? <Users className="size-3.5 shrink-0 text-[var(--ui-text-subtle)]" aria-label={t('skill_form.shared_org', 'Shared with org')} />
                        : <Lock className="size-3.5 shrink-0 text-[var(--ui-text-subtle)]" aria-label={t('skill_form.private', 'Private')} />}
                </span>
                <span className={cx('block truncate text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {/* What attaching this actually costs: a static skill is in
                        every prompt; a dynamic one only when the agent asks. */}
                    {skill.dynamicActivation
                        ? t('agent_skills.dynamic', 'only when the agent needs it')
                        : (skill.description || t('agent_skills.always', 'applied to every message'))}
                </span>
            </span>
            {canEdit && (
                <IconButton icon={Edit2} size="sm" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onEdit(); }} label={t('agent_skills.edit', 'Edit skill')} />
            )}
            <Switch {...switchAttrs} checked={attached} onChange={onToggle} label={t('agent_skills.attach', 'Attach {name}', { name: skill.name })} />
        </label>
    );
}
