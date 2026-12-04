import { useId, useState } from 'react';
import { Plus, X } from 'lucide-react';
import KnowledgePanel from '../knowledge/KnowledgePanel';
import VersionHistory from './VersionHistory';
import ModelTierSelector from '../licensing/ModelTierSelector';
import { isImageAvatar, resolveAvatarSrc, DEFAULT_AGENT_EMOJI } from '../../utils/agentAvatar';
import { useUrlQueryParam } from '../../hooks/useUrlTab';
import AgentSkillsTab from './AgentSkillsTab';
import { useTranslation } from '../../hooks/useTranslation';
import type { ModelTierMap } from '../../api/queries/modelTiers';
import type { AgentEditorUIProps } from './AgentEditorUI.types';
import { useConfigTiersForUser } from '../../api/queries/configModels';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { tabId, tabPanelId } from '@/ui/Tabs';
import { FIELD, Select, TextField } from '@/ui/fields';
import { cx, FOCUS_RING } from '@/ui/cx';
import { EDITOR_LABEL, EditorSwitches, EditorTabs, EmbedCard, SharingCard, StarterPrompts } from './AgentEditorParts';
export type { ToolParamConfig, AgentFormData,  EditorOrganization, EditorGroup, EditorCategory } from './AgentEditorUI.types';

const EMPTY_TIERS: ModelTierMap = {};
const AVATAR_EMOJIS = ['🤖', '🧠', '💡', '🔧', '📊', '📝', '🔍', '🎯', '⚡', '🚀', '💻', '📱', '🌐', '🔐', '📈', '🎨', '🛠️', '📧', '💬', '🗂️', '📅', '⏰', '🔔', '✅'];

/** The avatar tile and its small emoji picker. */
function AvatarField({ avatar, onPick }: { avatar: string | null | undefined; onPick: (emoji: string) => void }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    return (
        <div className="relative col-span-2">
            <span className={EDITOR_LABEL}>{t('agent.agent_editor_ui_avatar', 'Avatar')}</span>
            <button
                type="button"
                onClick={() => setOpen(!open)}
                aria-expanded={open}
                aria-label={t('agent.agent_editor_ui_avatar', 'Avatar')}
                className={cx('flex aspect-square w-full items-center justify-center overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-2xl transition-colors hover:border-[var(--ui-border-strong)]', FOCUS_RING)}
            >
                {isImageAvatar(avatar) ? (
                    <img src={resolveAvatarSrc(avatar)} alt="" className="h-full w-full object-cover" />
                ) : (avatar || DEFAULT_AGENT_EMOJI)}
            </button>
            {open && (
                <div className="absolute left-0 top-full z-50 mt-2 w-64 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3 shadow-[var(--ui-shadow-float)]">
                    <div className="grid grid-cols-6 gap-1">
                        {AVATAR_EMOJIS.map(emoji => (
                            <button
                                key={emoji}
                                type="button"
                                onClick={() => { onPick(emoji); setOpen(false); }}
                                className={cx('flex aspect-square items-center justify-center rounded-[var(--ui-radius-sm)] text-lg hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
                            >
                                {emoji}
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

/** The category select, with + to name a new one inline when the caller can create categories. */
function CategoryField({ value, categories, onSelect, onCreateCategory }: {
    value: string | null | undefined;
    categories: NonNullable<AgentEditorUIProps['categories']>;
    onSelect: (id: string | null) => void;
    onCreateCategory?: AgentEditorUIProps['onCreateCategory'];
}) {
    const { t } = useTranslation();
    const selectId = useId();
    const [showNew, setShowNew] = useState(false);
    const [newName, setNewName] = useState('');
    const create = () => {
        if (!newName.trim() || !onCreateCategory) return;
        onCreateCategory(newName.trim());
        setNewName('');
        setShowNew(false);
    };
    return (
        <div>
            <label htmlFor={selectId} className={EDITOR_LABEL}>{t('agent.agent_editor_ui_category', 'Category')}</label>
            <div className="flex items-center gap-2">
                <Select id={selectId} wrapperClassName="flex-1" value={value || ''} onChange={e => onSelect(e.target.value || null)}>
                    <option value="">{t('agent.agent_editor_ui_none_default_agent', 'None (default "Agent")')}</option>
                    {categories.map(cat => (
                        <option key={cat.id} value={cat.id}>{cat.icon} {cat.name}</option>
                    ))}
                </Select>
                {onCreateCategory && (
                    <IconButton icon={Plus} onClick={() => setShowNew(!showNew)} label={t('agent.agent_editor_ui_create_new_category', 'Create new category')} />
                )}
            </div>
            {showNew && onCreateCategory && (
                <div className="mt-2 flex items-center gap-2">
                    <TextField
                        type="text"
                        value={newName}
                        onChange={e => setNewName(e.target.value)}
                        className="flex-1"
                        placeholder={t('agent.agent_editor_ui_category_name', 'Category name...')}
                        onKeyDown={e => { if (e.key === 'Enter') create(); }}
                        autoFocus
                    />
                    <Button variant="secondary" onClick={create} disabled={!newName.trim()}>
                        {t('agent.agent_editor_ui_create', 'Create')}
                    </Button>
                    <IconButton icon={X} onClick={() => { setShowNew(false); setNewName(''); }} label={t('common.cancel', 'Cancel')} />
                </div>
            )}
        </div>
    );
}

const AgentEditorUI = ({
    data,
    onChange,
    hasKnowledge = true,
    hasSkills = true,
    user = null,
    agentId,
    API_BASE,

    // Organization & group sharing
    organizations = [],
    groups = [],
    // Agent categories
    categories = [],
    onCreateCategory,
    // When set (e.g. 'editTab'), the inner tab is mirrored on a URL query
    // parameter so the editor is deep-linkable. Undefined → local state only.
    urlSyncKey = null,
    // Tier definitions for the canonical ModelTierSelector. When omitted we
    // fetch from `/ai/config/tiers-for-user?taskType=direct_chat` ourselves —
    // exact same endpoint InputArea / BuilderSplit / AgentDesigner consume —
    // so admins see only tiers that are actually configured + entitled.
    modelTiers: modelTiersProp = null,
}: AgentEditorUIProps) => {
    const { t } = useTranslation();
    const tabsPrefix = `agent-editor-${useId()}`;
    const nameId = useId();
    const descriptionId = useId();
    const promptId = useId();
    const VALID_TABS: (string | null)[] = ['general', ...(hasKnowledge ? ['knowledge'] : []), ...(hasSkills ? ['skills'] : [])];
    const [urlTab, setUrlTab] = useUrlQueryParam(urlSyncKey || '__noop_editor_tab__');
    const [localTab, setLocalTab] = useState('general');
    // Without tiers from the caller, read them; a refusal or a failure keeps them empty
    // (the selector still shows the standard tiers).
    const tiersQuery = useConfigTiersForUser(!modelTiersProp);
    const modelTiers: ModelTierMap = modelTiersProp || (tiersQuery.data ?? EMPTY_TIERS);
    const activeTab = urlSyncKey
        ? (VALID_TABS.includes(urlTab) ? urlTab : 'general')
        : localTab;
    const setActiveTab = (v: string) => {
        if (urlSyncKey) setUrlTab(v);
        else setLocalTab(v);
    };

    // Local handler to simplify standard inputs
    const handleChange = (field: string, value: unknown) => {
        onChange(field, value);
    };

    return (
        <div className="flex h-full flex-col bg-[var(--ui-bg-surface)]">
            <EditorTabs hasKnowledge={hasKnowledge} hasSkills={hasSkills} setActiveTab={setActiveTab} activeTab={activeTab} idPrefix={tabsPrefix} />

            {/* Content Area */}
            <div className="flex-1 overflow-auto p-4" role="tabpanel" id={tabPanelId(tabsPrefix, activeTab ?? 'general')} aria-labelledby={tabId(tabsPrefix, activeTab ?? 'general')}>
                {/* GENERAL TAB */}
                {activeTab === 'general' && (
                    <div className="max-w-2xl space-y-4">
                        {/* Identity Row */}
                        <div className="grid grid-cols-12 gap-4">
                            <AvatarField avatar={data.avatar} onPick={(emoji) => handleChange('avatar', emoji)} />

                            {/* Name & Model */}
                            <div className="col-span-10 space-y-4">
                                <div>
                                    <label htmlFor={nameId} className={EDITOR_LABEL}>{t('agent.agent_editor_ui_agent_name', 'Agent Name')}</label>
                                    <TextField
                                        id={nameId}
                                        type="text"
                                        value={data.name || ''}
                                        onChange={e => handleChange('name', e.target.value)}
                                        className="w-full"
                                        placeholder={t('agent.agent_editor_ui_my_agent', 'My Agent')}
                                    />
                                </div>
                                <div>
                                    <span className={EDITOR_LABEL}>{t('agent.agent_editor_ui_model', 'Model')}</span>
                                    {/* Canonical tier picker — same component direct chat (InputArea),
                                        BuilderSplit, AgentDesigner and AITasksDesigner use. Tier list
                                        is fetched from /ai/config/tiers-for-user?taskType=direct_chat
                                        so we surface exactly the tiers the caller is actually allowed
                                        and that have a configured modelId. */}
                                    <ModelTierSelector
                                        tiers={modelTiers || {}}
                                        value={data.model ? data.model.replace('tier:', '') : 'auto'}
                                        onChange={(tier) => handleChange('model', `tier:${tier}`)}
                                        dropDirection="down"
                                    />
                                </div>
                            </div>
                        </div>

                        <CategoryField value={data.categoryId} categories={categories} onSelect={(id) => handleChange('categoryId', id)} onCreateCategory={onCreateCategory} />

                        {/* Description */}
                        <div>
                            <label htmlFor={descriptionId} className={EDITOR_LABEL}>{t('agent.agent_editor_ui_description', 'Description')}</label>
                            <TextField
                                id={descriptionId}
                                type="text"
                                value={data.description || ''}
                                onChange={e => handleChange('description', e.target.value)}
                                className="w-full"
                                placeholder={t('agent.agent_editor_ui_what_does_this_agent_do', 'What does this agent do?')}
                            />
                        </div>

                        {/* System Prompt */}
                        <div>
                            <label htmlFor={promptId} className={EDITOR_LABEL}>{t('agent.agent_editor_ui_system_prompt', 'System Prompt')}</label>
                            <textarea
                                id={promptId}
                                value={data.systemPrompt || data.system_prompt || ''}
                                onChange={e => handleChange('systemPrompt', e.target.value)}
                                className={cx(FIELD, 'h-auto w-full resize-y py-2 font-mono')}
                                rows={8}
                                placeholder={t('agent.agent_editor_ui_you_are_a_helpful_ai_assistant', 'You are a helpful AI assistant...')}
                            />
                        </div>

                        <StarterPrompts prompts={data.starterPrompts || []} onChange={(next) => handleChange('starterPrompts', next)} />

                        <EditorSwitches data={data} onChange={handleChange} />

                        {/* Embed URL Info Card */}
                        {data.embedEnabled && agentId && <EmbedCard agentId={agentId} />}

                        {/* Organization & Sharing */}
                        {organizations.length > 0 && (
                            <SharingCard data={data} organizations={organizations} groups={groups} onChange={handleChange} />
                        )}

                        {/* Version History (existing agents only) */}
                        {agentId && (
                            <VersionHistory agentId={agentId} onRestore={() => window.location.reload()} />
                        )}
                    </div>
                )}

                {/* KNOWLEDGE TAB */}
                {activeTab === 'knowledge' && hasKnowledge && (
                    <KnowledgePanel agentId={agentId} API_BASE={API_BASE} strictKnowledge={data.strictKnowledge} onStrictKnowledgeChange={(val) => onChange('strictKnowledge', val)} includeSourceReferences={data.includeSourceReferences} onIncludeSourceReferencesChange={(val) => onChange('includeSourceReferences', val)} />
                )}

                {/* SKILLS TAB */}
                {activeTab === 'skills' && hasSkills && (
                    <AgentSkillsTab
                        user={user}
                        attachedSkillIds={Array.isArray(data?.config?.attachedSkillIds) ? data.config.attachedSkillIds : []}
                        onChangeAttached={(nextIds) => onChange('config', { ...(data.config || {}), attachedSkillIds: nextIds })}
                    />
                )}

            </div>
        </div>
    );
};

export default AgentEditorUI;
