import React, { useState } from 'react';
import type { ReactNode } from 'react';
import { Edit2, Trash2, Check, ChevronDown, ChevronUp, Users, Lock, Link2 } from 'lucide-react';
import type { Skill } from '../../api/queries/skills';
import type { UseSkillsReturn } from '../../hooks/useSkills';
import useTranslation from '../../hooks/useTranslation';

/** useSkills() once its rows are read as SkillRecords. */
export type SkillRecordsHook = Omit<UseSkillsReturn, 'skills'> & { skills: SkillRecord[] };

/** A skill as the cards and the grid read it. */
export interface SkillRecord extends Skill {
    name: string;
    icon?: string;
    description?: string;
    isShared?: boolean;
    userId?: string;
    instructions?: string;
    workflow?: string;
    rules?: string;
    examples?: string;
}

const TILE_GRADIENTS = [
    'linear-gradient(135deg, rgba(245,158,11,.25), rgba(251,191,36,.10))',
    'linear-gradient(135deg, rgba(59,130,246,.25), rgba(99,102,241,.10))',
    'linear-gradient(135deg, rgba(168,85,247,.25), rgba(217,70,239,.10))',
    'linear-gradient(135deg, rgba(16,185,129,.25), rgba(20,184,166,.10))',
    'linear-gradient(135deg, rgba(239,68,68,.25), rgba(244,114,182,.10))',
    'linear-gradient(135deg, rgba(14,165,233,.25), rgba(6,182,212,.10))',
];

function gradientFor(id?: string): string {
    if (!id) return TILE_GRADIENTS[0];
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    return TILE_GRADIENTS[h % TILE_GRADIENTS.length];
}

function FieldPreview({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
    return (
        <div>
            <div className="text-[11px] font-bold uppercase tracking-wider mb-1 text-[var(--text-tertiary)]">{label}</div>
            <p className="text-[12.5px] leading-relaxed whitespace-pre-wrap m-0 text-[var(--text-secondary)]">{value}</p>
        </div>
    );
}

interface SkillCardProps {
    skill: SkillRecord;
    isOwner?: boolean;
    isActive?: boolean;
    onToggle?: (id: string) => void;
    onEdit?: (skill: SkillRecord) => void;
    onDelete?: (id: string) => void;
    attachedAgentCount?: number;
    compact?: boolean;
    /** Extra badges after the card's own (the Skill store: static/dynamic, "only through agents"). */
    badges?: ReactNode;
    /** Extra actions before the Use toggle. */
    actions?: ReactNode;
    /** A row of its own under the name and the description (the Skill store: favourite, open, add to agent, copy). */
    footer?: ReactNode;
}

export default function SkillCard({
    skill,
    isOwner,
    isActive,
    onToggle,
    onEdit,
    onDelete,
    attachedAgentCount = 0,
    compact = false,
    badges = null,
    actions = null,
    footer = null,
}: SkillCardProps) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState<boolean>(false);
    const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

    return (
        <div
            className={`rounded-2xl border overflow-hidden transition-all ${isActive ? 'shadow-[0_0_0_3px_rgba(245,158,11,.12)]' : ''}`}
            style={{
                borderColor: isActive ? 'var(--accent-primary)' : 'var(--border-subtle)',
                background: isActive ? 'var(--bg-secondary)' : 'var(--bg-primary)',
                borderWidth: 1.5,
            }}
        >
            <div className="flex items-center gap-3 px-4 py-3.5">
                <div
                    className="w-[38px] h-[38px] rounded-[10px] flex items-center justify-center text-[18px] flex-shrink-0"
                    style={{ background: gradientFor(skill.id) }}
                >
                    {skill.icon || '⚡'}
                </div>

                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-[14px] leading-tight text-[var(--text-primary)]">
                            {skill.name}
                        </span>
                        {skill.isShared ? (
                            <span className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded text-blue-500 bg-blue-500/10">
                                <Users size={9} /> {t('skills.badge_shared', 'shared')}
                            </span>
                        ) : (
                            <span className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-tertiary)]">
                                <Lock size={9} /> {t('skills.badge_private', 'private')}
                            </span>
                        )}
                        {attachedAgentCount > 0 && (
                            <span className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded text-emerald-500 bg-emerald-500/10">
                                <Link2 size={9} /> {t('skills.attached_to', 'attached to {count}', { count: attachedAgentCount })}
                            </span>
                        )}
                        {badges}
                    </div>
                    {skill.description && (
                        <p className="m-0 mt-0.5 text-[12px] leading-snug line-clamp-2 text-[var(--text-secondary)]">
                            {skill.description}
                        </p>
                    )}
                </div>

                <div className="flex items-center gap-1 flex-shrink-0">
                    {!compact && (
                        <button
                            onClick={() => setExpanded((v: boolean) => !v)}
                            title={t('skills.show_details', 'Show details')}
                            className="w-7 h-7 rounded-md flex items-center justify-center transition-colors hover:bg-[var(--bg-tertiary)] text-[var(--text-tertiary)]"
                        >
                            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </button>
                    )}

                    {isOwner && !compact && (
                        <>
                            <button
                                onClick={() => onEdit?.(skill)}
                                title={t('skills.edit_skill', 'Edit skill')}
                                aria-label={t('skills.edit_skill', 'Edit skill')}
                                className="w-7 h-7 rounded-md flex items-center justify-center transition-colors hover:bg-[var(--bg-tertiary)] text-[var(--text-tertiary)]"
                            >
                                <Edit2 size={13} />
                            </button>
                            {confirmDelete ? (
                                <div className="flex gap-1">
                                    <button
                                        onClick={() => onDelete?.(skill.id)}
                                        className="text-[11px] px-2 py-1 rounded-md font-semibold bg-red-500 text-white hover:bg-red-600"
                                    >
                                        {t('common.delete', 'Delete')}
                                    </button>
                                    <button
                                        onClick={() => setConfirmDelete(false)}
                                        className="text-[11px] px-1.5 py-1 rounded-md bg-[var(--bg-tertiary)] text-[var(--text-secondary)]"
                                    >
                                        {t('common.cancel', 'Cancel')}
                                    </button>
                                </div>
                            ) : (
                                <button
                                    onClick={() => setConfirmDelete(true)}
                                    title={t('skills.delete_skill', 'Delete skill')}
                                    aria-label={t('skills.delete_skill', 'Delete skill')}
                                    className="w-7 h-7 rounded-md flex items-center justify-center transition-colors hover:bg-[var(--bg-tertiary)] text-[var(--text-tertiary)]"
                                >
                                    <Trash2 size={13} />
                                </button>
                            )}
                        </>
                    )}

                    {actions}

                    {/* Two whole labels behind two keys, chosen by a ternary around
                        the KEY — never one string with a word swapped into it. */}
                    {onToggle && (
                        <button
                            onClick={() => onToggle?.(skill.id)}
                            title={isActive
                                ? t('skills.deactivate', 'Deactivate skill')
                                : t('skills.activate', 'Activate skill')}
                            className="h-7 px-3 rounded-lg text-[12px] font-semibold flex items-center gap-1.5 transition-colors"
                            style={{
                                background: isActive ? 'var(--accent-primary)' : 'var(--bg-tertiary)',
                                color: isActive ? '#fff' : 'var(--text-secondary)',
                            }}
                        >
                            {isActive
                                ? (<><Check size={11} /> {t('skills.state_active', 'Active')}</>)
                                : t('skills.use', 'Use')}
                        </button>
                    )}
                </div>
            </div>
            {footer && <div className="flex flex-wrap items-center gap-1 px-4 pb-3 pl-[66px]" data-testid="skill-card-footer">{footer}</div>}

            {expanded && !compact && (
                <div className="border-t px-4 py-3 flex flex-col gap-2.5 border-[var(--border-subtle)]">
                    {/* FieldPreview renders `label` verbatim, so the translation happens
                        HERE, at the call site — a component that takes a plain string
                        must never be handed a key. */}
                    {skill.instructions && <FieldPreview label={t('skills.field_instructions', 'Instructions')} value={skill.instructions} />}
                    {skill.workflow && <FieldPreview label={t('skills.field_workflow', 'Workflow')} value={skill.workflow} />}
                    {skill.rules && <FieldPreview label={t('skills.field_rules', 'Rules')} value={skill.rules} />}
                    {skill.examples && <FieldPreview label={t('skills.field_examples', 'Examples')} value={skill.examples} />}
                </div>
            )}
        </div>
    );
}
