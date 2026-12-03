import React, { useState, useRef, useEffect, useCallback } from 'react';
import { markImageRequest } from '@/hooks/useChatEngine/imageRequest';

import { AppDef, seedTextForApp } from '../../apps/appCatalog';
import CoworkComposer from '../../cowork/CoworkComposer';
import useDictation from '../useDictation';

import AttachmentTray from './AttachmentTray';
import ComposerActions from './ComposerActions';
import ComposerBox from './ComposerBox';
import ComposerFooter from './ComposerFooter';
import { DropOverlay, ThreadBanner } from './ComposerOverlays';
import ComposerPills from './ComposerPills';
import { buildComposerTools } from './composerTools';
import useComposerMentions, { useToolMentions, type ComposerMentions } from './useComposerMentions';
import ExternalFilePickers from './ExternalFilePickers';
import AddMeetingPicker from './AddMeetingPicker';
import SourceBar from '../sources/SourceBar';
import KnowledgeBasePanel from './KnowledgeBasePanel';
import useComposerClaims from './useComposerClaims';
import useFileIntake from './useFileIntake';
import useKnowledgeBaseSelection from './useKnowledgeBaseSelection';
import usePasteAttachments from './usePasteAttachments';
import useComposerHandle from './useComposerHandle';
import { useComposerHandoff } from '../composerHandoff';
import { composerPlaceholderOf } from './composerPlaceholder';
import useTemplateFill from './useTemplateFill';
import { isImeEnter } from '@/components/projects/workspace/chat/ime';
import useAppsCatalog from '@/hooks/useAppsCatalog';
import useTranslation from '@/hooks/useTranslation';
import { useComposerOrgSettings } from '@/api/queries/composerSettings';
import { useSkillsOffered } from './useSkillsOffered';
import { memoryLockOf, MemoryMode, readStoredMemoryMode, storeMemoryMode } from '@/utils/memoryMode';
import scopedStorage from '@/utils/scopedStorage';
import VoiceInlinePanel from '../Voice/VoiceInlinePanel';
import type { ComposerAttachment } from './useFileIntake';
import type { VoiceTurn } from '../Voice/useVoiceSession.types';
import type { InputAreaProps } from './index.types';
import { CHAT_COLUMN } from '../chatColumn';

const InputArea = ({
    onSendMessage,
    onStopGenerating,
    isLoading,
    selectedAgent,
    activeThreadParent,
    threadTitle,
    onExitThread,
    warningText,
    directMode,
    modelTiers,
    selectedTier,
    onTierChange,
    input,
    setInput,
    agentIntegrations,
    isMobile,
    user,
    activeSkillIds = [],
    agentAttachedSkillIds = [],
    directSessionSkills = [],
    directActivatedSessionSkillIds = [],
    directConversationId = null,
    onToggleSkill,
    // Direct-chat KB picker (only shown in direct mode).
    //
    // `availableKBs` defaults to null, and null is NOT an empty list: it means
    // GET /api/kb has not answered — lazily unfetched, failed, or refused. The
    // pill and its picker both disappear there rather than show "nothing
    // attached", which would be a claim about where answers come from that
    // nothing in this session can support. A call site passes an array only
    // once it really holds the server's list.
    availableKBs = null,
    selectedKBIds = [],
    onChangeKBIds,
    // Voice mode wiring — parent passes its live messages list so voice
    // turns use the real chat history as context, and injects completed
    // turns back via onVoiceTurnComplete so they render as chat bubbles.
    messages,
    onVoiceTurnComplete,
    // ── Cowork mode ──────────────────────────────────────────────────────
    // Opt-in per call site: pass `cowork` (a useCoworkComposer() result) plus
    // the mode + setter and the Tools menu grows "Hand it to Cowork". A send in
    // Cowork mode does NOT go to the conversation — it creates something that
    // runs on its own. Surfaces that don't pass `cowork` are untouched.
    cowork = null,
    coworkMode = 'chat',
    onCoworkModeChange = null,
    // ── Compact variant (NB-8) ───────────────────────────────────────────
    // The notebook and webpage panels have been passing these two since they
    // were built; the composer simply ignored them, so a 320px drawer got the
    // full-width chat box and the generic "Message AI..." placeholder. They
    // are props now, which means implementing them changes those two screens
    // immediately — that is the point, and both are covered by tests.
    placeholder = null,
    compact = false,
    toolbarExtra = null,
    // Why the route this composer feeds refused web search on its last turn
    // (the builder chat's `web_search` event), or null. Set, the switch is
    // shown disabled with this text instead of on and doing nothing.
    webSearchUnavailable = null,
    // How many sources this chat can actually draw on — a notebook counts its
    // READY sources. `null` means "this surface has no such thing", which is
    // not the same as zero and shows no pill at all.
    sourceCount = null,
    // C5 — does the send route this composer feeds ACTUALLY apply the shield?
    // Default FALSE on purpose: a privacy claim is opt-in per call site, never
    // a side effect of having a logged-in user. `user` only says the status
    // route can be queried; it says nothing about what happens to the text on
    // its way out. The Builder composer (BuildTab) posts to
    // routes/ai/automationBuilder/chatStream.js, which applies no shield at
    // all — gating on `user` alone put a green "Personal data is replaced
    // before sending" under a box that replaces nothing.
    shieldApplies = false,
    // Chat signals: the notice for the endpoint this composer posts to (from
    // useChatSignals in the host), and the person's "don't count me" switch.
    // Null everywhere else, so no other composer announces anything.
    chatSignalsNotice = null,
    onChatSignalsCounted = null, kbNoticeIds = null, incognito = false,
    // ── The chat's state (redesign 5.2) ──────────────────────────────────
    // The source bar above the box (every file of this chat and its state),
    // what a chip opens, the page's own "Add" rows, and the handle the page
    // uses to reach the box (a starter chip, "Add again").
    sources = null, onOpenSources = null, addRows = [], handleRef, teamChat = null, useProject = null, onMentionDocument = null, imageSwitch = null,
}: InputAreaProps) => {
    const { t } = useTranslation();
    // Voice chat has no way in any more (the composer's one mic dictates); its panel stays wired for when it returns.
    const [voiceMode, setVoiceMode] = useState(false);
    // Live-read accessor used by the voice hook — avoids stale closures
    // over the `messages` prop while a turn is streaming.
    const messagesRef = useRef(messages);
    useEffect(() => { messagesRef.current = messages; }, [messages]);
    const getHistoryForVoice = useCallback(() => messagesRef.current || [], []);
    const handleVoiceTurn = useCallback((turn: VoiceTurn) => {
        if (onVoiceTurnComplete) onVoiceTurnComplete(turn);
    }, [onVoiceTurnComplete]);
    // One composer everywhere (redesign 5.1): the same controls in the same
    // order on the home screen, in a conversation and on a phone. Simple Mode
    // and the phone no longer strip the toolbar; nothing is hidden by screen size.
    //
    // Only direct chat picks a tier — an agent runs on the tier it was saved
    // with. Where the model choice isn't rendered, the memory switch stays in
    // the Tools menu instead of moving into its panel.
    const showTierSlider = !!directMode && !!modelTiers;
    const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
    const [isDragOver, setIsDragOver] = useState(false);
    const [drivePickerOpen, setDrivePickerOpen] = useState(false);
    const [gmailPickerOpen, setGmailPickerOpen] = useState(false);
    // Whether the media flyout is open is the one piece of that panel's state
    // the composer must also know: a row in the "+" menu opens it, and the
    // panel closes it on an outside click. Everything else it needs — which
    // generator is open, the image settings, which rows the user dimmed — is
    // its own, in MediaCreationPanel.jsx.
    const [mediaMenuOpen, setMediaMenuOpen] = useState(false);
    const [webSearchEnabled, setWebSearchEnabled] = useState(() => {
        const v = scopedStorage.getItem('webSearchEnabled');
        return v === null ? true : v === 'true';
    });
    const [browseWebEnabled, setBrowseWebEnabled] = useState(() => scopedStorage.getItem('browseWebEnabled') !== 'false');
    // Memory mode: On (read + save), Read only (use what is remembered, save
    // nothing from this chat) or Off for this chat (neither). Stored per user;
    // the old two-state value `memoryWriteEnabled=false` reads as Read only.
    // A paused or organisation-off memory locks the control (memoryLockOf).
    const [memoryMode, setMemoryMode] = useState(readStoredMemoryMode);
    const memoryLock = incognito ? 'incognito' : memoryLockOf(user);
    const changeMemoryMode = useCallback((next: MemoryMode) => {
        setMemoryMode(next);
        storeMemoryMode(next);
    }, []);
    const [showKBPicker, setShowKBPicker] = useState(false);
    const [kbPickerSearch, setKbPickerSearch] = useState('');
    // Skills and Apps own their own popovers. The composer no longer gives
    // either of them an icon, so InputArea holds the open state and the
    // tools menu flips it; both still render their panel where they always
    // did. In Cowork mode the apps picker keeps its own button.
    const [skillsOpen, setSkillsOpen] = useState(false);
    const [appsOpen, setAppsOpen] = useState(false);
    // What this chat is grounded on, whether a change landed, and what may be
    // offered — one hook, lifted whole, so its own hooks still run in the
    // order they ran here. See useKnowledgeBaseSelection.js.
    const { kbPickerRef, kbClaim, kbSaving, kbError, commitKBIds, kbPickerOptions } = useKnowledgeBaseSelection({
        availableKBs, selectedKBIds, onChangeKBIds, directConversationId,
        showKBPicker, setShowKBPicker, kbPickerSearch,
    });
    // Chat-only slices of the user settings. The apps half of this payload
    // (enabledApps, the per-integration flags, n8n / MCP / Steps) moved to
    // useAppsCatalog, which reads it through the module-cached
    // useIntegrationStatus rather than fetching it a second time.
    const {
        orgEnabledIntegrations, hasGoogleKey, hasElevenLabsKey, hasImageGen, hasBrowser,
        disableSearchOnUpload: orgDisableSearchOnUpload, searchProvider: searchProviderConfig,
    } = useComposerOrgSettings();
    // Which apps exist, which are on, and how to flip one — shared with the
    // Cowork composer so both render the same picker off the same list.
    const { availableApps, isAppEnabled, toggleApp } = useAppsCatalog({ agentIntegrations });
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const dropZoneRef = useRef<HTMLDivElement>(null);
    const mention = useComposerMentions({ candidates: teamChat?.candidates, onPick: teamChat?.onPick, input, setInput, textareaRef });
    const toolKeysRef = useRef<ComposerMentions['takeKey'] | null>(null); // the private chat's "@" is built once the "+" rows are
    const isTouchDevice = typeof window !== 'undefined' && window.matchMedia('(hover: none) and (pointer: coarse)').matches;

    // Auto-resize textarea. We toggle overflow-y inline so the scrollbar
    // (or its native +/- arrows on some GTK themes) only appears once the
    // content actually exceeds the 180px cap — otherwise it stays hidden.
    useEffect(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = 'auto';
        const needsScroll = el.scrollHeight > 180;
        el.style.height = Math.min(el.scrollHeight, 180) + 'px';
        el.style.overflowY = needsScroll ? 'auto' : 'hidden';
    }, [input]);

    // The hidden file input and the drop zone, both funnelling into one
    // processFiles — which usePasteAttachments is handed as well.
    const {
        processFiles, handleFileSelect,
        handleDragEnter, handleDragLeave, handleDragOver, handleDrop,
    } = useFileIntake({ attachments, setAttachments, setIsDragOver, fileInputRef, dropZoneRef, refuse: incognito || !!teamChat });

    // ---- Paste (Ctrl+V) ----
    // The textarea's own paste AND the document-level one, with every browser
    // quirk that stands between a Ctrl+V and a File — see
    // usePasteAttachments.js and clipboardFiles.js.
    const handlePaste = usePasteAttachments({ processFiles, textareaRef });
    // Files another page handed to a new chat ("Ask Bee" with a filled-in template).
    useComposerHandoff(!!directMode && !incognito && !teamChat, (files, text) => { void processFiles(files); if (text) setInput(text); });
    const removeAttachment = (index: number) => {
        setAttachments(prev => prev.filter((_, i) => i !== index));
    };

    // Cowork mode is only live when the call site wired it up AND the user has
    // flipped the switch — everything below falls back to plain chat otherwise.
    const coworkEnabled = !!cowork && !!onCoworkModeChange;
    const inCoworkMode = coworkEnabled && coworkMode === 'cowork';
    const handleSend = () => {
        if (inCoworkMode) {
            // A brief with no text is nothing to run; attachments aren't part
            // of a scheduled run, so they're left alone for the chat send.
            if (!input.trim() || cowork.submitting || !cowork.scheduleReady) return;
            const brief = input;
            cowork.submit(brief, { modelTier: directMode ? selectedTier : undefined }).then((created) => {
                // Only clear on success — a failed create keeps the user's
                // words in the box with the error under it.
                if (created) {
                    setInput('');
                    if (textareaRef.current) textareaRef.current.style.height = 'auto';
                }
            });
            return;
        }
        if ((!input.trim() && attachments.length === 0) || isLoading) return;
        // Image on: the words go out as typed, and the request says separately that they describe an image. The switch
        // stays on (the pill says so) until the person switches it off.
        if (imageOn) markImageRequest();
        onSendMessage(input, attachments, activeThreadParent);
        setInput('');
        setAttachments([]);
        if (textareaRef.current) textareaRef.current.style.height = 'auto';
    };
    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (mention.takeKey(e) || toolKeysRef.current?.(e) || teamChat?.onPress?.(e, input)) return;
        // Enter sends on desktop (incl. narrow windows); on true touch devices it inserts a newline (send via the
        // button). The Enter that confirms an IME candidate belongs to the IME and never sends.
        if (e.key === 'Enter' && !e.shiftKey && !isTouchDevice && !isImeEnter(e)) {
            e.preventDefault();
            handleSend();
        }
    };

    // ── What this composer may OFFER ─────────────────────────────────────
    //
    // Everything the composer can do besides typing travels as DATA — the rows
    // of the "+" menu, built by buildComposerTools() further down
    // (composerTools.js). The row of loose icons they replaced had grown to
    // eight glyphs; ComposerToolsMenu renders them as named rows behind one
    // "+", grouped by what they act on.
    //
    // The flags are derived HERE, once, because the rows and the pills both
    // read them: a row that opens a panel the panel's own condition would hide
    // is exactly the bug one shared derivation makes impossible.
    const externalToolsOk = !selectedAgent?.config?.disableExternalTools;
    const orgOn = (id: string) => !orgEnabledIntegrations || orgEnabledIntegrations.includes(id);
    const showMusicGen = externalToolsOk && orgOn('music-gen') && hasGoogleKey;
    const showElevenLabs = externalToolsOk && orgOn('elevenlabs') && hasElevenLabsKey;
    const showVideoGen = externalToolsOk && orgOn('video-gen') && hasGoogleKey;
    // Image as a switch (the "+" menu, the Image pill, the starter chip): what is typed is the image's description.
    // The page owns it (its chat reads it); on only while images can be made here (another agent may not allow them).
    const canCreateImage = !!user && !incognito && externalToolsOk && orgOn('image-gen') && hasImageGen;
    const imageOn = !!imageSwitch?.on && canCreateImage;
    // Images are asked for in the chat itself (no settings row), so they do not open this menu.
    const canCreateMedia = showMusicGen || showElevenLabs || showVideoGen;
    const canWebSearch = externalToolsOk && searchProviderConfig !== 'disabled' && orgOn('agent-search');
    // Browse websites: a direct chat only (an agent's tools are its own), where a browser can be opened and is allowed.
    const canBrowseWeb = externalToolsOk && !!directMode && hasBrowser && orgOn('browser-fetch');
    const webSearchBlocked = orgDisableSearchOnUpload && attachments.length > 0;
    // `!!kbClaim` is the honesty gate, not a convenience: without the server's
    // list there is no picker to open and nothing truthful to put on a pill,
    // so the whole control stays away rather than offering an empty one.
    // Any signed-in account may pick (the knowledge_bases_beta gate is gone);
    // the server re-authorises every id on every read and every turn anyway,
    // so `!!user` only keeps the picker away from the anonymous embed widget.
    // And a base to choose or one attached: an empty list is no choice to offer.
    const canPickKBs = !!directMode && typeof onChangeKBIds === 'function' && !!kbClaim && !!user && (kbClaim.options.length + kbClaim.attached.length > 0);
    // Someone who may NOT pick still deserves to know. Reading a conversation
    // loads its attached bases whether or not this account has the picker, and
    // every turn then searches them — so without this the grounding would be
    // real and invisible. A statement pill (no onClick, no chevron) says what
    // the chat is grounded on without promising a picker that is not coming.
    // Nothing attached means nothing to state, and no pill.
    const kbStatementOnly = !!directMode && !canPickKBs && !!kbClaim && kbClaim.attached.length > 0;
    const canPickSkills = useSkillsOffered(typeof onToggleSkill === 'function'
        && Array.isArray(user?.betaFeatures) && user.betaFeatures.includes('skills'), agentAttachedSkillIds, Array.isArray(directSessionSkills) ? directSessionSkills.length : 0);
    const canPickApps = externalToolsOk && availableApps.length > 0;
    const activeSkillCount = new Set([...activeSkillIds, ...agentAttachedSkillIds]).size;

    // ── The pills: what this box can say about the next message ──────────
    //
    // The "+" menu keeps the composer quiet; these bring back the few facts
    // worth reading without opening anything. Each renders only where it can
    // be substantiated — see composerClaims.js. The KB pill (C3) belongs in
    // this same group and is deliberately left to its own change: adding it is
    // one more <ComposerPill> here plus dropping the 'knowledge-bases' row
    // from `composerTools`, the way Skills does below.
    //
    // WHO MAY BE TOLD. Every pill needs a signed-in `user`. The public embed
    // widget passes none, and a tier name, a skills count or a source count is
    // this organisation's internal configuration — not something to hand to an
    // anonymous visitor on a customer's website. Simple Mode (and every phone)
    // strips the toolbar to its essentials, so the pills stay out there too.
    const canShowPills = !!user;

    // C2 (the tier), C3 (the knowledge bases), C5 (the privacy line) and C11
    // (the footer), in the order they were computed here — the block moved
    // whole, so the hooks behind it still run in exactly that sequence. The
    // reasoning is in composerClaims.js; useComposerClaims.js is the wiring.
    const {
        tierClaim, tierPillLabel, kbPillLabel, kbPillTitle,
        shieldClaim, footerLine,
    } = useComposerClaims({
        t, canShowPills, showTierSlider, directMode, modelTiers, selectedTier,
        selectedAgent, messages, kbClaim, user, shieldApplies,
    });

    // NB-8 — the call site's own wording wins, except while replying in a
    // thread: that banner and this box describe the same send, and a notebook's
    // "Ask about your sources" would contradict the "Replying to…" above it.
    // (The rest of this file's English is still hard-coded — see C12; these
    // three moved because NB-8 had to touch the expression anyway.)
    const composerPlaceholder = imageOn ? t('chat_state.image_placeholder', 'Describe the image you want') : composerPlaceholderOf({
        t, inThread: !!activeThreadParent, placeholder, directMode: !!directMode,
        started: !!messages && messages.length > 0, agentName: selectedAgent?.name,
    });

    // Two apps open an attachment picker rather than seeding text; everything
    // else just starts the sentence for you.
    const onPickApp = (app: AppDef) => {
        if (app.id === 'google-drive') { setDrivePickerOpen(!incognito); return; }
        if (app.id === 'gmail') { setGmailPickerOpen(!incognito); return; }
        const seed = seedTextForApp(app);
        if (seed) setInput(seed);
    };

    // Nothing typed and nothing attached: Send has no work to do, which is what
    // lets the mic take its place when voice chat is available.
    const nothingToSend = !input.trim() && attachments.length === 0;

    // ── Dictation ────────────────────────────────────────────────────────
    // A ref, not `input` straight from the closure: the transcription comes
    // back seconds after the button was pressed, and by then a captured `input`
    // is whatever it was when recording STARTED — appending to that would wipe
    // anything typed in the meantime.
    const inputAtDictationEnd = useRef(input);
    useEffect(() => { inputAtDictationEnd.current = input; }, [input]);
    const dictation = useDictation({
        onText: (text) => {
            const prev = inputAtDictationEnd.current || '';
            setInput(prev.trim() ? `${prev.trim()} ${text}` : text);
        },
    });

    // The attach row opens the hidden <input type="file"> — handed over as a
    // callback rather than as the ref itself, so nothing outside the composer
    // can read `.current` while it renders.
    const openFilePicker = () => { if (!incognito) fileInputRef.current?.click(); };
    const fill = useTemplateFill({ t, directMode, simpleMode: false, signedIn: !!user, incognito, isLoading, send: (text) => onSendMessage(text, [], activeThreadParent) });
    const { seed, meetingPickerOpen, openMeetingPicker, closeMeetingPicker, plusOpenRequest, openPlus } = useComposerHandle({
        handleRef, textareaRef, setInput, openFilePicker, incognito, fill,
        startImage: () => (imageSwitch ? imageSwitch.onChange(true) : setInput(t('chat_state.seed_image', 'Create an image of '))),
    });
    const canCreate = !!user && !incognito;
    const composerTools = buildComposerTools({
        t, onAttachClick: openFilePicker, incognito,
        addRows,
        meetingPicker: user && directMode ? {
            open: meetingPickerOpen,
            onOpenChange: (next: boolean) => (next ? openMeetingPicker() : closeMeetingPicker()),
            node: <AddMeetingPicker open={meetingPickerOpen} onClose={closeMeetingPicker} onFile={(file) => { void processFiles([file]); }} />,
        } : null,
        canCreateImage, imageMode: imageOn, setImageMode: imageSwitch?.onChange ?? null,
        canCreateFiles: canCreate && !!directMode, onSeed: seed,
        canCreateMedia, mediaMenuOpen, setMediaMenuOpen, ...fill,
        canPickKBs: canShowPills && canPickKBs, kbStatementOnly: canShowPills && kbStatementOnly,
        kbLabel: kbPillLabel, kbTitle: kbPillTitle, kbCount: kbClaim?.attached.length ?? 0,
        showKBPicker, setShowKBPicker,
        canPickSkills: canShowPills && canPickSkills, activeSkillCount, skillsOpen, setSkillsOpen,
        canPickApps, appsOpen, setAppsOpen, useProject: canShowPills && !incognito ? useProject : null,
        canWebSearch, webSearchEnabled, webSearchBlocked, webSearchUnavailable, setWebSearchEnabled,
        canBrowseWeb, browseWebEnabled, setBrowseWebEnabled,
        simpleMode: false, showTierSlider,
        memoryMode, changeMemoryMode, memoryLock,
        team: teamChat ? { onMention: mention.start, toolRows: teamChat.toolRows } : null,
    });
    // "@" in a private chat picks from the "+" menu: a row, a knowledge base, an app. A team chat keeps its own.
    const atMenu = useToolMentions(teamChat ? mention : null, toolKeysRef, { input, setInput, textareaRef }, { t, rows: composerTools, openPlus, apps: canPickApps ? availableApps : [], isAppEnabled, toggleApp, knowledge: canShowPills && canPickKBs ? kbClaim : null, attachKnowledge: (ids) => { void commitKBIds(ids); }, skills: canShowPills && canPickSkills && onToggleSkill ? { active: activeSkillIds, attached: agentAttachedSkillIds, toggle: onToggleSkill } : null, documents: onMentionDocument && !incognito ? { open: onMentionDocument } : null });

    /**
     * The picker itself — anchored under the pill that opens it, and built only
     * where there is something truthful to put in it.
     *
     * `showKBPicker && kbClaim &&` is not decoration: if the list ever went
     * back to unknown while the panel was open, every line inside it reads
     * through `kbClaim`. It stays a VALUE rather than a render, because
     * ComposerPills mounts it inside the pill's own wrapper — that wrapper
     * carries the outside-click ref, so a click on the pill is inside the
     * picker and cannot close it in the same gesture that opens it.
     */
    const kbPickerPanel = showKBPicker && kbClaim && (
        <KnowledgeBasePanel
            kbClaim={kbClaim}
            kbPickerOptions={kbPickerOptions}
            kbPickerSearch={kbPickerSearch}
            setKbPickerSearch={setKbPickerSearch}
            commitKBIds={commitKBIds}
            kbError={kbError}
            kbSaving={kbSaving}
            onDone={() => setShowKBPicker(false)}
        />
    );

    // The "+" menu and the pills, as ONE group — ComposerPills.jsx explains why
    // they travel together and why the group is hidden by an ATTRIBUTE rather
    // than unmounted in Cowork mode.
    //
    // Hoisted to a value because BOTH composers render it: chat inline, and the
    // shared CoworkComposer through its `chatTools` slot.
    const chatToolsGroup = (
        <ComposerPills
            composerTools={composerTools} inCoworkMode={inCoworkMode} compact={compact}
            canCreateMedia={canCreateMedia} mediaMenuOpen={mediaMenuOpen} setMediaMenuOpen={setMediaMenuOpen}
            showMusicGen={showMusicGen} showElevenLabs={showElevenLabs} showVideoGen={showVideoGen}
            canPickApps={canPickApps} availableApps={availableApps} isAppEnabled={isAppEnabled} toggleApp={toggleApp}
            appsOpen={appsOpen} setAppsOpen={setAppsOpen} onPickApp={onPickApp} {...fill}
            tierClaim={tierClaim} tierPillLabel={tierPillLabel} directMode={directMode}
            canPickSkills={canShowPills && canPickSkills} skillsOpen={skillsOpen} setSkillsOpen={setSkillsOpen}
            user={user} activeSkillIds={activeSkillIds} agentAttachedSkillIds={agentAttachedSkillIds}
            directConversationId={directConversationId} directSessionSkills={directSessionSkills}
            directActivatedSessionSkillIds={directActivatedSessionSkillIds} onToggleSkill={onToggleSkill}
            canPickKBs={canShowPills && canPickKBs} kbPickerRef={kbPickerRef} kbPickerPanel={kbPickerPanel}
            sourceCount={sourceCount} plusOpenRequest={plusOpenRequest}
        />
    );
    return (
        <>
            <div
                ref={dropZoneRef}
                // The messages fade out above the composer instead of being cut on a straight line.
                className={`${compact ? 'px-0 py-0' : isMobile ? 'px-2 py-1.5' : "px-4 py-2.5 before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:bg-gradient-to-t before:from-[var(--bg-primary)] before:to-transparent before:content-['']"} bg-[var(--bg-primary)] relative z-20`}
                onDragEnter={handleDragEnter}
                onDragLeave={handleDragLeave}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
            >
                {isDragOver && !incognito && !teamChat && <DropOverlay />}
                {/* C9: the same reading column as the message list (CHAT_COLUMN, ../chatColumn.ts). */}
                <div className={compact ? 'w-full' : `${CHAT_COLUMN} mx-auto`} data-testid="composer-column">
                    {activeThreadParent && <ThreadBanner title={threadTitle} onExit={onExitThread} />}
                    {/* The chat's sources: every file of this conversation and its state */}
                    {sources && sources.length > 0 && onOpenSources && (
                        <SourceBar sources={sources} onOpen={onOpenSources} onAdd={teamChat ? mention.start : incognito ? null : openFilePicker} />
                    )}
                    {/* Attachment Preview */}
                    <AttachmentTray
                        attachments={attachments}
                        onRemove={removeAttachment}
                        hasThreadBanner={!!activeThreadParent}
                    />

                    {inCoworkMode ? (
                        /* Cowork mode hands the whole box to the shared
                           composer — the same component /app/cowork renders, so
                           the two can't drift apart again. Attachments, paste
                           and drag/drop don't come along: they were already
                           unavailable here (a scheduled run has nowhere to put
                           a file), and their buttons ride in the chatTools
                           slot, hidden. */
                        <CoworkComposer
                            value={input}
                            onChange={setInput}
                            onSubmit={handleSend}
                            cowork={cowork}
                            modelTiers={directMode ? modelTiers : null}
                            selectedTier={selectedTier}
                            onTierChange={onTierChange}
                            simpleMode={false}
                            disableExternalTools={!!selectedAgent?.config?.disableExternalTools}
                            agentIntegrations={agentIntegrations}
                            isMobile={isMobile}
                            chatTools={chatToolsGroup} onExit={() => onCoworkModeChange?.('chat')}
                        />
                    ) : voiceMode ? (
                        <VoiceInlinePanel
                            agentId={selectedAgent?.id || null}
                            agentName={selectedAgent?.name || null}
                            getHistory={getHistoryForVoice}
                            onTurnComplete={handleVoiceTurn}
                            onExit={() => setVoiceMode(false)}
                            isMobile={isMobile}
                        />
                    ) : (
                    <ComposerBox
                        compact={compact}
                        isMobile={isMobile}
                        activeThreadParent={activeThreadParent}
                        attachments={attachments}
                        activeSkillIds={activeSkillIds}
                        agentAttachedSkillIds={agentAttachedSkillIds}
                        isDragOver={isDragOver}
                        fileInputRef={fileInputRef}
                        handleFileSelect={handleFileSelect}
                        textareaRef={textareaRef}
                        input={input}
                        setInput={setInput}
                        handleKeyDown={handleKeyDown}
                        handlePaste={handlePaste}
                        composerPlaceholder={composerPlaceholder} onCaret={atMenu.onCaret} textareaProps={atMenu.textareaProps} overlay={atMenu.overlay} label={teamChat?.label} textareaLabel={teamChat ? t('project_chat.message_label', 'Message') : undefined}
                        tools={toolbarExtra ? <div className="flex items-center gap-1 min-w-0">{chatToolsGroup}{toolbarExtra}</div> : chatToolsGroup}
                        actions={(
                            <ComposerActions
                                shieldClaim={shieldClaim}
                                showTierSlider={showTierSlider}
                                modelTiers={modelTiers}
                                selectedTier={selectedTier}
                                onTierChange={onTierChange}
                                dictation={dictation}
                                simpleMode={false}
                                compact={compact}
                                isLoading={isLoading}
                                onStopGenerating={onStopGenerating}
                                nothingToSend={nothingToSend}
                                onSend={handleSend}
                            />
                        )}
                    />
                    )}

                    {!inCoworkMode && (
                        <ComposerFooter
                            compact={compact}
                            warningText={warningText}
                            footerLine={footerLine}
                            isTouchDevice={isTouchDevice}
                            chatSignalsNotice={chatSignalsNotice}
                            onChatSignalsCounted={onChatSignalsCounted} kbNoticeIds={kbNoticeIds ?? (directMode ? selectedKBIds : null)}
                        />
                    )}
                </div>
            </div>
            <ExternalFilePickers
                driveOpen={drivePickerOpen}
                onDriveClose={() => setDrivePickerOpen(false)}
                gmailOpen={gmailPickerOpen}
                onGmailClose={() => setGmailPickerOpen(false)}
                onAdd={(newAttachments) => { if (!incognito) setAttachments(prev => [...prev, ...newAttachments]); }}
            />
        </>
    );
};
export default InputArea;

