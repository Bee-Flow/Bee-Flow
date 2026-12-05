// The parts of AgentEditorUI's General tab below the identity fields (starter
// prompts, the three switches, the embed codes, organisation and sharing) and
// the editor's tab row. Split out of AgentEditorUI.tsx without a change in
// behaviour when it moved onto the kit.
import { useId, type ReactNode } from 'react';
import { Building2, Link2, X } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Tabs } from '@/ui/Tabs';
import { Checkbox, FIELD, Select, Switch, TextField } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { defaultWidgetOptions, widgetSnippet } from './AgentDesigner/sections/embedSnippet';
import type { AgentEditorData, EditorGroup, EditorOrganization } from './AgentEditorUI.types';

/** A field's label above its control (13 px medium). */
export const EDITOR_LABEL = cx('mb-1 block font-medium text-[var(--ui-text)]', TEXT_SM);
/** A titled card of the General tab: a border, no shadow. */
const CARD = 'space-y-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-4';
const CARD_TITLE = cx('m-0 flex items-center gap-2 font-semibold text-[var(--ui-text)]', TEXT_MD);
const MONO = cx(FIELD, 'flex-1 font-mono text-[var(--ui-text-muted)]');

type EditorTab = 'general' | 'knowledge' | 'skills';

/** General, Knowledge and Skills: the kit's tab row over the editor. */
export function EditorTabs({ hasKnowledge, hasSkills, activeTab, setActiveTab, idPrefix }: {
    hasKnowledge: boolean; hasSkills: boolean; activeTab: string | null; setActiveTab: (v: string) => void; idPrefix: string;
}) {
    const { t } = useTranslation();
    const tabs: { id: EditorTab; label: string }[] = [
        { id: 'general', label: t('agent_designer.editor_tab_general', 'General') },
        ...(hasKnowledge ? [{ id: 'knowledge' as const, label: t('agent_designer.editor_tab_knowledge', 'Knowledge') }] : []),
        ...(hasSkills ? [{ id: 'skills' as const, label: t('agent_designer.editor_tab_skills', 'Skills') }] : []),
    ];
    return (
        <div className="shrink-0 border-b border-[var(--ui-border)] px-4 py-2">
            <Tabs
                items={tabs}
                value={(activeTab ?? 'general') as EditorTab}
                onChange={setActiveTab}
                label={t('agent_studio.agent_designer_sections', 'Agent settings')}
                idPrefix={idPrefix}
            />
        </div>
    );
}

/** The starter prompts: one field per prompt with a remove button, and "+ Add Prompt". */
export function StarterPrompts({ prompts, onChange }: { prompts: string[]; onChange: (next: string[]) => void }) {
    const { t } = useTranslation();
    return (
        <div>
            <span className={EDITOR_LABEL}>{t('agent.agent_editor_ui_starter_prompts', 'Starter Prompts')}</span>
            <div className="space-y-2">
                {prompts.map((prompt, index) => (
                    <div key={index} className="flex items-center gap-2">
                        <TextField
                            type="text"
                            value={prompt}
                            onChange={(e) => {
                                const next = [...prompts];
                                next[index] = e.target.value;
                                onChange(next);
                            }}
                            className="flex-1"
                            placeholder={t('agent.agent_editor_ui_enter_a_starter_prompt', 'Enter a starter prompt...')}
                        />
                        <IconButton icon={X} onClick={() => onChange(prompts.filter((_, i) => i !== index))} label={t('common.delete', 'Delete')} />
                    </div>
                ))}
                {/* The label carries its own "+" in every language, so the button has no icon. */}
                <Button variant="ghost" size="sm" onClick={() => onChange([...prompts, ''])}>
                    {t('agent.agent_editor_ui_add_prompt', '+ Add Prompt')}
                </Button>
            </div>
        </div>
    );
}

/** One on/off setting as a small card: the name and a hint, the kit's Switch named by the name. */
function SwitchCard({ title, hint, checked, onChange }: { title: string; hint: string; checked: boolean; onChange: (next: boolean) => void }) {
    const labelId = useId();
    return (
        <div className="flex items-center justify-between gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-3">
            <div className="min-w-0">
                <div id={labelId} className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{title}</div>
                <div className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{hint}</div>
            </div>
            <Switch checked={checked} onChange={onChange} aria-labelledby={labelId} />
        </div>
    );
}

/** Allow Copy, Web Embed and No External. */
export function EditorSwitches({ data, onChange }: { data: AgentEditorData; onChange: (field: string, value: unknown) => void }) {
    const { t } = useTranslation();
    return (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SwitchCard title={t('agent.agent_editor_ui_allow_copy', 'Allow Copy')} hint={t('agent.agent_editor_ui_copy_button', 'Copy button')} checked={!!data.copyEnabled} onChange={(next) => onChange('copyEnabled', next)} />
            <SwitchCard title={t('agent.agent_editor_ui_web_embed', 'Web Embed')} hint={t('agent.agent_editor_ui_public_chat_page', 'Public chat page')} checked={!!data.embedEnabled} onChange={(next) => onChange('embedEnabled', next)} />
            <SwitchCard title={t('agent.agent_editor_ui_no_external', 'No External')} hint={t('agent.agent_editor_ui_no_integrations_search', 'No integrations/search')} checked={!!data.disableExternalTools} onChange={(next) => onChange('disableExternalTools', next)} />
        </div>
    );
}

/** A read-only code value with Copy beside it. */
function CopyRow({ label, value, onCopy, multiline, children }: { label: string; value: string; onCopy: () => void; multiline?: boolean; children?: ReactNode }) {
    const { t } = useTranslation();
    return (
        <div>
            <span className={EDITOR_LABEL}>{label}</span>
            {children}
            <div className="flex items-start gap-2">
                {multiline
                    ? <textarea readOnly rows={4} value={value} aria-label={label} className={cx(MONO, 'h-auto resize-none py-2')} />
                    : <input readOnly value={value} aria-label={label} className={MONO} />}
                <Button variant="secondary" onClick={onCopy}>{t('agent.agent_editor_ui_copy', 'Copy')}</Button>
            </div>
        </div>
    );
}

/** The public URL, the iframe tag and the chat bubble snippet of an agent with the web embed on. */
export function EmbedCard({ agentId }: { agentId: string }) {
    const { t } = useTranslation();
    const origin = window.location.origin;
    const url = `${origin}/chat/${agentId}`;
    const iframe = `<iframe src="${url}" width="400" height="600" style="border:none;border-radius:12px;"></iframe>`;
    return (
        <div className={CARD}>
            <p className={CARD_TITLE}>
                <Link2 aria-hidden="true" className="size-4 text-[var(--ui-text-muted)]" />
                {t('agent.agent_editor_ui_embed_settings', 'Embed Settings')}
            </p>
            <CopyRow label={t('agent.agent_editor_ui_public_url', 'Public URL')} value={url} onCopy={() => { navigator.clipboard.writeText(url); }} />
            <CopyRow label={t('agent.agent_editor_ui_iframe_embed', 'Iframe Embed')} value={iframe} onCopy={() => { navigator.clipboard.writeText(iframe); }} />
            <CopyRow
                multiline
                label={t('agent.agent_editor_ui_chat_bubble_widget', 'Chat Bubble Widget')}
                value={widgetSnippet(defaultWidgetOptions(agentId, origin), true)}
                onCopy={() => { void navigator.clipboard.writeText(widgetSnippet(defaultWidgetOptions(agentId, origin))); }}
            >
                <p className={cx('m-0 mb-2 text-[var(--ui-text-muted)]', TEXT_XS)}>{t('agent.agent_editor_ui_a_floating_chat_button_that_opens_the', 'A floating chat button that opens the agent in a popup. Paste this before')} {'</body>'}.</p>
            </CopyRow>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_XS)}>{t('agent.agent_editor_ui_agent_must_be_published_for_the_embed', 'Agent must be Published for the embed link to work.')}</p>
        </div>
    );
}

/** The agent's organisation and, inside it, the groups it is shared with. */
export function SharingCard({ data, organizations, groups, onChange }: {
    data: AgentEditorData; organizations: EditorOrganization[]; groups: EditorGroup[]; onChange: (field: string, value: unknown) => void;
}) {
    const { t } = useTranslation();
    const orgSelectId = useId();
    const orgGroups = data.organizationId ? groups.filter(g => g.organizationId === data.organizationId) : [];
    return (
        <div className={CARD}>
            <p className={CARD_TITLE}>
                <Building2 aria-hidden="true" className="size-4 text-[var(--ui-text-muted)]" />
                {t('agent.agent_editor_ui_organization_sharing', 'Organization & Sharing')}
            </p>
            <div>
                <label htmlFor={orgSelectId} className={EDITOR_LABEL}>{t('agent.agent_editor_ui_organization', 'Organization')}</label>
                <Select
                    id={orgSelectId}
                    wrapperClassName="w-full"
                    value={data.organizationId || ''}
                    onChange={e => {
                        onChange('organizationId', e.target.value);
                        // Clear shared groups when org changes
                        if (e.target.value !== data.organizationId) {
                            onChange('sharedGroups', []);
                        }
                    }}
                >
                    <option value="">{t('agent.agent_editor_ui_none_global_visible_to_all', 'None (Global — visible to all)')}</option>
                    {organizations.map(org => (
                        <option key={org.id} value={org.id}>{org.name}</option>
                    ))}
                </Select>
            </div>
            {orgGroups.length > 0 && (
                <div>
                    <span className={EDITOR_LABEL}>{t('agent.agent_editor_ui_share_with_specific_groups_leave_empty', 'Share with specific groups (leave empty for all org members)')}</span>
                    <div className="max-h-32 space-y-0.5 overflow-auto">
                        {orgGroups.map(group => (
                            <label key={group.id} className="flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5 hover:bg-[var(--ui-bg-subtle)]">
                                <Checkbox
                                    checked={(data.sharedGroups || []).includes(group.id)}
                                    onChange={e => {
                                        const current = data.sharedGroups || [];
                                        const updated = e.target.checked
                                            ? [...current, group.id]
                                            : current.filter(id => id !== group.id);
                                        onChange('sharedGroups', updated);
                                    }}
                                />
                                <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>{group.name}</span>
                                {group.description && <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>— {group.description}</span>}
                            </label>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
