// The upper half of KnowledgePanel (the Agents designer's Knowledge section,
// the Word template dialog): the two answer switches, then the knowledge
// bases an agent can link, each a row with its link toggle and delete. Drawn
// in the kit's dialect: switch rows, 14 px text, a bordered list without
// shadows, and no second primary button next to the host's Save.

import { Library, Trash2 } from 'lucide-react';
import type useKnowledgeBases from '../../hooks/useKnowledgeBases';
import type { KnowledgeBase } from '../../hooks/useKnowledgeBases';
import type { TranslateFn } from '../../hooks/useTranslation';
import SwitchRow from '@/components/mcpLibrary/SwitchRow';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Tag } from '@/ui/Tag';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import CreateKBModal from './CreateKBModal';

export type KnowledgeBasesState = ReturnType<typeof useKnowledgeBases>;

export interface KnowledgeBaseRow extends KnowledgeBase {
    organization_id?: string;
    document_count?: number;
    total_chunks?: number;
}

const BOX = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';

interface AnswerSwitchesProps {
    t: TranslateFn;
    strictKnowledge: boolean;
    onStrictKnowledgeChange?: (strict: boolean) => void;
    includeSourceReferences: boolean;
    onIncludeSourceReferencesChange?: (include: boolean) => void;
}

/** Strict mode and source references: each an on/off row, shown when the host can store it. */
export function AnswerSwitches({ t, strictKnowledge, onStrictKnowledgeChange, includeSourceReferences, onIncludeSourceReferencesChange }: AnswerSwitchesProps) {
    if (!onStrictKnowledgeChange && !onIncludeSourceReferencesChange) return null;
    return (
        <div className={cx(BOX, 'divide-y divide-[var(--ui-border)]')}>
            {onStrictKnowledgeChange && (
                <div className="px-4 py-3">
                    <SwitchRow
                        checked={strictKnowledge}
                        onChange={onStrictKnowledgeChange}
                        label={t('knowledge.knowledge_strict_knowledge_mode', 'Strict Knowledge Mode')}
                        description={t('knowledge.knowledge_only_answer_from_the_knowledge_base', 'Only answer from the knowledge base.')}
                    />
                </div>
            )}
            {onIncludeSourceReferencesChange && (
                <div className="px-4 py-3">
                    <SwitchRow
                        checked={includeSourceReferences}
                        onChange={onIncludeSourceReferencesChange}
                        label={t('knowledge.knowledge_include_source_references', 'Include Source References')}
                        description={t('knowledge.knowledge_cite_source_urls_when_answering_from', 'Cite source URLs when answering from knowledge.')}
                    />
                </div>
            )}
        </div>
    );
}

interface KbRowProps {
    t: TranslateFn;
    item: KnowledgeBaseRow;
    linked: boolean;
    selected: boolean;
    onSelect: () => void;
    onToggleLink: () => void;
    onDelete: () => void;
}

/** One knowledge base: the name (opens its documents), whose it is, its counts; link and delete on the right. */
function KbRow({ t, item, linked, selected, onSelect, onToggleLink, onDelete }: KbRowProps) {
    return (
        <li className={cx('group flex items-center gap-2 pr-2', selected && 'bg-[var(--ui-bg-selected)]')} data-testid={`kb-item-${item.id}`}>
            <button
                type="button"
                onClick={onSelect}
                aria-expanded={selected}
                className={cx('flex min-w-0 flex-1 items-center gap-3 rounded-[var(--ui-radius-md)] px-4 py-3 text-left hover:bg-[var(--ui-bg-hover)]', FOCUS_RING_INSET)}
            >
                <span
                    aria-hidden="true"
                    className={cx('grid size-8 shrink-0 place-items-center rounded-[var(--ui-radius-md)]', linked ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-ink)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]')}
                >
                    <Library className="size-4" strokeWidth={1.75} />
                </span>
                <span className="min-w-0">
                    <span className={cx('flex items-center gap-1.5 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                        <span className="truncate">{item.name}</span>
                        {item.organization_id ? (
                            <span title={t('knowledge.knowledge_shared_with_organization', 'Shared with organization')}><Tag label={t('knowledge.knowledge_org', '🏢 Org')} /></span>
                        ) : (
                            <span title={t('knowledge.knowledge_personal_kb', 'Personal KB')}><Tag label="👤" /></span>
                        )}
                    </span>
                    <span className={cx('block truncate text-[var(--ui-text-muted)]', TEXT_XS)}>
                        {item.document_count || 0} {t('knowledge.knowledge_docs', 'docs ·')} {item.total_chunks || 0} {t('knowledge.knowledge_chunks', 'chunks')}
                        {item.description && <span> · {item.description}</span>}
                    </span>
                </span>
            </button>
            <Button size="sm" variant={linked ? 'secondary' : 'ghost'} aria-pressed={linked} onClick={onToggleLink}>
                {linked ? '✓ Linked' : '+ Link'}
            </Button>
            <IconButton
                icon={Trash2}
                size="sm"
                label={t('knowledge.knowledge_delete_kb', 'Delete KB')}
                onClick={onDelete}
                data-testid={`kb-delete-${item.id}`}
                className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
            />
        </li>
    );
}

interface KnowledgeBaseListProps {
    t: TranslateFn;
    kb: KnowledgeBasesState;
    knowledgeBaseIds: string[];
    toggleKBLink: (kbId: string) => void;
}

/** The heading with "Create KB", the create form, and the list (or its empty or loading line). */
export function KnowledgeBaseList({ t, kb, knowledgeBaseIds, toggleKBLink }: KnowledgeBaseListProps) {
    const selectedId = kb.selectedKB?.id;
    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
                <h3 className="m-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                    {t('knowledge.knowledge_knowledge_bases_count', 'Knowledge Bases ({count})', { count: kb.kbs.length })}
                </h3>
                <Button variant="secondary" size="sm" onClick={kb.openCreateKB} data-testid="kb-create-btn">
                    {t('knowledge.knowledge_create_kb', '+ Create KB')}
                </Button>
            </div>

            {kb.showCreateKB && (
                <CreateKBModal
                    name={kb.newKBName} onNameChange={kb.setNewKBName}
                    description={kb.newKBDesc} onDescChange={kb.setNewKBDesc}
                    creating={kb.creatingKB} onCreate={kb.createKB} onCancel={kb.cancelCreateKB}
                    namePlaceholder="KB Name (e.g. Product Docs)" />
            )}

            {kb.loadingKbs ? (
                <p role="status" className={cx('py-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>Loading...</p>
            ) : kb.kbs.length === 0 ? (
                <p className={cx('rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] px-4 py-8 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('knowledge.knowledge_no_knowledge_bases_yet_create_one_to', 'No knowledge bases yet. Create one to get started with')} {kb.useAzureKB ? 'Azure OpenAI' : 'bge-m3'} {t('knowledge.knowledge_embeddings_hybrid_search', 'embeddings + hybrid search.')}
                </p>
            ) : (
                <ul className={cx(BOX, 'm-0 list-none divide-y divide-[var(--ui-border)] overflow-hidden p-0')}>
                    {(kb.kbs as KnowledgeBaseRow[]).map((item) => {
                        const selected = selectedId === item.id;
                        return (
                            <KbRow
                                key={item.id}
                                t={t}
                                item={item}
                                linked={knowledgeBaseIds.includes(item.id)}
                                selected={selected}
                                onSelect={() => kb.setSelectedKB(selected ? null : item)}
                                onToggleLink={() => toggleKBLink(item.id)}
                                onDelete={() => { void kb.deleteKB(item.id); }}
                            />
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
