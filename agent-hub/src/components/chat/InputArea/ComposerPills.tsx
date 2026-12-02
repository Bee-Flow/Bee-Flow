/**
 * The left-hand side of the composer's toolbar row: the one "+" menu (Add,
 * Create, and the tools: knowledge, skills, apps, web search, memory, voice;
 * one simple menu), and the statements that need no menu
 * (the knowledge base by name, web search while it is on, the tier an agent
 * runs at, a notebook's source count). The same controls in the same order on the
 * home screen, in a conversation and on a phone.
 *
 * They travel together for two reasons. In Cowork mode this whole value is
 * handed to the shared CoworkComposer through its `chatTools` slot, where it
 * is HIDDEN rather than unmounted so every popover keeps its state across a
 * switch back to Chat — one wrapper, one `hidden`, nothing left behind. And in
 * chat the toolbar row is `justify-between` with exactly two children: a third
 * would be pushed to the middle of the composer. Everything on the left is in
 * here; only the send cluster sits opposite.
 *
 * Hidden by the `hidden` ATTRIBUTE as well as the utility class: the attribute
 * takes the group out of the accessibility tree too.
 *
 * The pickers render no trigger of their own: each is mounted in its menu's
 * flyout slot, so choosing its row reveals it beside the menu. The knowledge
 * picker's outside-click boundary is the whole menu, so a click on its
 * own row is inside the picker and cannot close it in the gesture that opens it.
 */
import React from 'react';
import { ImagePlus } from 'lucide-react';

import useTranslation from '@/hooks/useTranslation';
import AppsPicker from '../../apps/AppsPicker';
import SkillsPopover, { type SkillsPopoverProps } from '../../skills/SkillsPopover';
import ActiveSkillsPill from '../../skills/ActiveSkillChips';
import ComposerPill from '../ComposerPill';
import ComposerToolsMenu from '../ComposerToolsMenu';

import MediaCreationPanel from './MediaCreationPanel';
import TemplateFillPicker from './TemplateFillPicker';
import { foldComposerTools, PLUS_MENU_ORDER, toolsTriggerOf, type ComposerTool } from './composerTools';
import type { AppDef } from '../../apps/AppsPicker';
import type { MyTemplate } from '@/api/queries/projectPickers';
import type { TierClaim } from '../composerClaims';

interface ComposerPillsProps {
    composerTools: (false | ComposerTool)[];
    canCreateMedia: boolean;
    mediaMenuOpen: boolean;
    setMediaMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    showMusicGen: boolean;
    showElevenLabs: boolean;
    showVideoGen: boolean;
    canFillTemplate?: boolean;
    templatesOpen?: boolean;
    onPickTemplate?: (template: MyTemplate) => void;
    canPickApps: boolean;
    availableApps: AppDef[];
    isAppEnabled: (appId: string) => boolean;
    toggleApp: (appId: string) => void;
    appsOpen: boolean;
    setAppsOpen: React.Dispatch<React.SetStateAction<boolean>>;
    onPickApp: (app: AppDef) => void;
    inCoworkMode: boolean;
    compact: boolean;
    tierClaim: TierClaim | null;
    tierPillLabel: string | null;
    directMode?: boolean;
    canPickSkills: boolean;
    skillsOpen: boolean;
    setSkillsOpen: React.Dispatch<React.SetStateAction<boolean>>;
    user?: { id?: string; name?: string; betaFeatures?: string[]; simpleMode?: boolean; username?: string; permissions?: string[] | null; isAdmin?: boolean } | null;
    activeSkillIds?: SkillsPopoverProps['activeSkillIds'];
    agentAttachedSkillIds?: SkillsPopoverProps['attachedSkillIds'];
    directConversationId?: SkillsPopoverProps['directConversationId'];
    directSessionSkills?: SkillsPopoverProps['directSessionSkills'];
    directActivatedSessionSkillIds?: SkillsPopoverProps['directActivatedSessionSkillIds'];
    onToggleSkill?: SkillsPopoverProps['onToggleSkill'];
    canPickKBs?: boolean;
    kbPickerRef: React.RefObject<HTMLDivElement | null>;
    kbPickerPanel: boolean | React.JSX.Element | null;
    sourceCount: number | null;
    /** Opens the "+" menu from outside (a starter chip). */
    plusOpenRequest?: number;
}

/** The knowledge base the chat is grounded on, by name: what grounds the answers stays legible with the menu shut. */
function KnowledgePill({ tools, compact }: { tools: readonly ComposerTool[]; compact: boolean }) {
    const { t } = useTranslation();
    const { detail } = toolsTriggerOf(tools, t);
    if (!detail) return null;
    return <ComposerPill kind="kb" label={detail} testId="composer-pill-knowledge" compact={compact} title={t('chat_state.knowledge_chip_hint', 'This chat answers from this knowledge')} />;
}

/** Web search is on by default: say so where the question is typed, and let one click turn it off for this chat. */
function WebSearchPill({ tools, compact }: { tools: readonly ComposerTool[]; compact: boolean }) {
    const { t } = useTranslation();
    const row = tools.find(r => r.id === 'web-search' && r.on && !r.disabled);
    if (!row) return null;
    return (
        <ComposerPill
            // The globe, not the knowledge book: it searches the internet.
            kind="webpage"
            label={t('chat_state.web_search_chip', 'Web search on')}
            onClick={row.onSelect ?? null}
            testId="composer-pill-web-search"
            compact={compact}
            title={t('chat_state.web_search_chip_hint', 'Search terms from this chat go to the internet. Click to turn it off.')}
        />
    );
}

/** Image is on: what is typed becomes an image. Say so where the question is typed; one click turns it off. */
function ImagePill({ tools, compact }: { tools: readonly ComposerTool[]; compact: boolean }) {
    const { t } = useTranslation();
    const row = tools.find(r => r.id === 'create-image' && r.kind === 'toggle' && r.on);
    if (!row) return null;
    return (
        <ComposerPill
            // The colour of a made artefact, with the image's own icon (not grey: it is on, and it changes the send).
            kind="document"
            icon={ImagePlus}
            label={t('chat_state.image_chip', 'Image on')}
            onClick={row.onSelect ?? null}
            testId="composer-pill-image"
            compact={compact}
            title={t('chat_state.image_chip_hint', 'Bee makes an image of what you type. Click to turn it off.')}
        />
    );
}

const ComposerPills = ({
    composerTools,
    canCreateMedia,
    mediaMenuOpen,
    setMediaMenuOpen,
    showMusicGen,
    showElevenLabs,
    showVideoGen,
    canFillTemplate = false,
    templatesOpen = false,
    onPickTemplate,
    canPickApps,
    availableApps,
    isAppEnabled,
    toggleApp,
    appsOpen,
    setAppsOpen,
    onPickApp,
    inCoworkMode,
    compact,
    tierClaim,
    tierPillLabel,
    directMode,
    canPickSkills,
    skillsOpen,
    setSkillsOpen,
    user,
    activeSkillIds,
    agentAttachedSkillIds,
    directConversationId,
    directSessionSkills,
    directActivatedSessionSkillIds,
    onToggleSkill,
    canPickKBs,
    kbPickerRef,
    kbPickerPanel,
    sourceCount,
    plusOpenRequest = 0,
}: ComposerPillsProps) => {
    const { t } = useTranslation();
    // One menu: Add, Create and the tools for this chat, behind the one "+".
    const tools = composerTools.filter((r): r is ComposerTool => !!r);

    return (
        <div
            hidden={inCoworkMode}
            className={inCoworkMode ? 'hidden' : 'flex items-center gap-1.5 flex-wrap min-w-0'}
        >
            <div ref={kbPickerRef} className="contents">
                <ComposerToolsMenu
                    // Folded for the menu (no headings: three short groups); the pills and counts read the flat rows.
                    items={foldComposerTools(tools, t)}
                    menuLabel={t('chat_state.plus_menu_all', 'Add, create and tools')}
                    openRequest={plusOpenRequest}
                    groupOrder={PLUS_MENU_ORDER}
                >
                    {/* The pickers rows bring themselves (From Documents, a webpage, From Meetings) */}
                    {tools.filter((r) => r.panel).map((r) => <React.Fragment key={r.id}>{r.panel}</React.Fragment>)}
                    {/* Music and video — panel only; the row that opens it is in the menu */}
                    <MediaCreationPanel
                        enabled={canCreateMedia}
                        open={mediaMenuOpen}
                        onOpenChange={setMediaMenuOpen}
                        showMusicGen={showMusicGen}
                        showElevenLabs={showElevenLabs}
                        showVideoGen={showVideoGen}
                    />
                    {/* Fill in a template — the picker; useTemplateFill sends the message */}
                    <TemplateFillPicker enabled={canFillTemplate && !!onPickTemplate} open={templatesOpen} onPick={(tpl) => onPickTemplate?.(tpl)} />
                    {canPickKBs && kbPickerPanel && <div className="relative">{kbPickerPanel}</div>}
                    {canPickSkills && (
                        <SkillsPopover
                            user={user}
                            activeSkillIds={activeSkillIds}
                            attachedSkillIds={agentAttachedSkillIds}
                            directMode={!!directMode}
                            directConversationId={directConversationId}
                            directSessionSkills={directSessionSkills}
                            directActivatedSessionSkillIds={directActivatedSessionSkillIds}
                            onToggleSkill={onToggleSkill}
                            open={skillsOpen}
                            onOpenChange={setSkillsOpen}
                            hideTrigger
                        />
                    )}
                    {/* Apps — in chat a row like the others. In Cowork it keeps a
                        button of its own beside the schedule chips: a brief runs
                        unattended against the person's integrations. */}
                    {canPickApps && !inCoworkMode && (
                        <AppsPicker
                            apps={availableApps}
                            isAppEnabled={isAppEnabled}
                            toggleApp={toggleApp}
                            open={appsOpen}
                            onOpenChange={setAppsOpen}
                            hideTrigger
                            placement="up"
                            onPick={onPickApp}
                        />
                    )}
                </ComposerToolsMenu>
            </div>

            <KnowledgePill tools={tools} compact={compact} />
            <WebSearchPill tools={tools} compact={compact} />
            <ImagePill tools={tools} compact={compact} />
            {/* The skills on for the next message: a count, the names on hover; chosen under + → Skills. */}
            <ActiveSkillsPill activeSkillIds={activeSkillIds} attachedSkillIds={agentAttachedSkillIds} compact={compact} />

            {/* C2 — the tier, by name, and only where no model choice is on
                screen. In agent chat there is no choice at all, so this is the
                only place the tier is legible. */}
            {tierClaim && (
                <ComposerPill
                    kind="agent"
                    label={tierPillLabel as string}
                    testId="composer-pill-tier"
                    compact={compact}
                    title={directMode
                        ? t('chat.composer.tier_hint', 'The depth the next answer runs at')
                        : t('chat.composer.tier_hint_agent', 'The depth this agent runs at')}
                />
            )}

            {/* NB-8 — how many sources a notebook chat can reach. `null` means
                the surface has no such thing, which is not the same as none. */}
            {typeof sourceCount === 'number' && (
                <ComposerPill
                    kind="kb"
                    label={sourceCount === 1
                        ? t('chat.composer.n_sources', '1 source')
                        : t('chat.composer.n_sources_plural', '{count} sources', { count: sourceCount })}
                    testId="composer-pill-sources"
                    compact={compact}
                    title={t('chat.composer.sources_hint', 'What this chat can look things up in')}
                />
            )}
        </div>
    );
};

export default ComposerPills;
