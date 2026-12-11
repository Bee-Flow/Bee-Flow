// What an assistant message shows around its text: the progress and
// reasoning above it, the drafts, embeds and media in it, and the sources,
// memory and "How I got this answer" below it. Split out of MessageItem
// without a change in behaviour.
import { useState } from 'react';
import type { ReactNode } from 'react';
import AutomationCallCard from './AutomationCallCard';
import BrowserLivePreview from './BrowserLivePreview';
import CalendarDraftCard from './CalendarDraftCard';
import ContactsDraftCard from './ContactsDraftCard';
import EmailDraftCard from './EmailDraftCard';
import { GeneratedImages, GeneratedAudio, GeneratedVideos } from './GeneratedMedia';
import { GeneratedFiles } from './GeneratedFiles';
import HowIGotThisAnswer from './HowIGotThisAnswer';
import WebSourceChips from './WebSourceChips';
import ImagesUsedRow from './ImagesUsedRow';
import { splitImagesUsedInFiles } from './imagesUsedInFiles';
import { withoutImagesInCards } from './imagesInCards';
import { a2uiConversationOf, pictureUrlsTouchedBy } from '../a2ui/conversation';
import BasedOnLine from '../sources/BasedOnLine';
import { AnswerChips, ChatActivity, ToolConfirmCard } from './jsChildren';
import type { ToolDecisionHandler } from './ToolConfirmCard';
import KeepDraftCard from './KeepDraftCard';
import LinkedInDraftCard from './LinkedInDraftCard';
import type { ChatMessage, MapEmbed } from './messageTypes';
import type { SkillSummary } from '@/hooks/useChatEngine/types';
import type { TranslateFn } from '@/hooks/useTranslation';
import SessionSkillsSection from './SessionSkillsSection';
import TemplateFillCard from './TemplateFillCard';
import ImageLimitCard from './ImageLimitCard';
import TestChatNotice from './TestChatNotice';
import { ThinkingPanel } from './ThinkingPanel';
import { SequentialThinking } from './ThinkingSteps';
import MapEmbedRenderer from '../../renderers/MapEmbedRenderer';
import MemoryUsedDisclosure, { memoryUsedOf } from '../memory/MemoryUsedDisclosure';
import RememberedChip from '../memory/RememberedChip';
import { readWebSearches } from '../webResults/webResultsModel';
import WebSourcesStrip from '../webResults/WebSourcesStrip';
import ResearchCard from '../research/ResearchCard';

type Translate = TranslateFn;

export interface PreambleProps {
    msg: ChatMessage;
    allMessages: ChatMessage[];
    chatSource: string;
    sessionSkills: SkillSummary[];
    liveActivatedSkillIds: unknown[];
    liveCompletedSkillIds: unknown;
    liveCompletions: unknown;
    reasoningVisible: boolean;
    /** The steps of this answer are shown inside "How I got this answer", not here (stepsPlacement.ts). */
    stepsInTrace: boolean;
    onToolDecision: ToolDecisionHandler | null;
    toolDecisions: Record<string, string>;
    t: Translate;
}

/** Above an assistant answer: how the turn ran, what it reasoned, what waits on the user. */
export function AssistantPreamble(p: PreambleProps) {
    const { msg, chatSource, sessionSkills, t } = p;
    const direct = chatSource === 'direct';
    return (
        <>
            {/* The Investigate tier: its plan, live progress and sources counter while it runs, one line once done
                (research/ResearchCard), from the swarm_* SSE events or the stored snapshot. */}
            {direct && msg.swarm != null && <ResearchCard raw={msg.swarm} />}

            {/* Session-skill pipeline timeline — Standard tier inline tracker.
                Renders when this assistant message either introduced the
                pipeline (bootstrap) OR changed its activation state vs the
                previous assistant turn. Quiet turns get nothing. */}
            {direct && Array.isArray(sessionSkills) && sessionSkills.length > 0 && (
                <SessionSkillsSection
                    msg={msg}
                    allMessages={p.allMessages}
                    sessionSkills={sessionSkills}
                    liveActivatedSkillIds={p.liveActivatedSkillIds}
                    liveCompletedSkillIds={p.liveCompletedSkillIds}
                    liveCompletions={p.liveCompletions}
                />
            )}

            {/* Sequential Thinking — always at the top */}
            {(msg.thinkingSteps?.length || 0) > 0 && <SequentialThinking msg={msg} />}

            {/* Model Thinking / Reasoning — hidden where the surface asks (a
                public embed) and in Simple Mode. */}
            {p.reasoningVisible && <ThinkingPanel msg={msg} />}

            {/* Which agent gave this answer: the draft (test chat) or the
                published config. Above the answer, because it is the reading
                OF it — not a footnote after it. */}
            {!!msg.testChat && <TestChatNotice info={msg.testChat} t={t} />}

            {/* What the assistant did for this answer, live while it is written. Once the answer is finished the
                steps move into "How I got this answer" under it (stepsPlacement.ts); a failed or cut-off answer
                keeps them here. */}
            <StepsAbove msg={msg} sessionSkills={sessionSkills} inTrace={p.stepsInTrace} t={t} />

            {/* What the agent WANTED to do and has not done, with the decision
                buttons. Above the answer: the model talks about it below, and
                the card must not come after that explanation as if it were a
                result. */}
            {(msg.pendingToolCalls?.length || 0) > 0 && (
                <ToolConfirmCard calls={msg.pendingToolCalls} onDecide={p.onToolDecision} decided={p.toolDecisions} t={t} />
            )}

            {/* Live browser preview (browse_web) — mounted independently of
                msg.toolCall (last-write-wins across parallel tools), so a
                co-running agent_search can't hide it. It follows the steps:
                once they move into "How I got this answer" it leaves the answer. */}
            <BrowserPreviewAbove msg={msg} inTrace={p.stepsInTrace} />
        </>
    );
}

/** The steps of the answer above it, unless they are shown inside "How I got this answer" (stepsPlacement.ts). */
function StepsAbove({ msg, sessionSkills, inTrace, t }: { msg: ChatMessage; sessionSkills: SkillSummary[]; inTrace: boolean; t: Translate }) {
    return inTrace ? null : <ChatActivity msg={msg} sessionSkills={sessionSkills} t={t} />;
}

/** The live browser preview, while the steps are shown above the answer (the same rule as StepsAbove). */
function BrowserPreviewAbove({ msg, inTrace }: { msg: ChatMessage; inTrace: boolean }) {
    return msg.browserPreview && !inTrace ? <BrowserLivePreview preview={msg.browserPreview} /> : null;
}

/** The draft cards (with their per-draft statuses) and map embeds. */
export function AssistantAttachments({ msg }: { msg: ChatMessage }) {
    const [emailDraftStatuses, setEmailDraftStatuses] = useState({});
    const [calendarDraftStatuses, setCalendarDraftStatuses] = useState({});
    const [linkedInDraftStatuses, setLinkedInDraftStatuses] = useState({});
    const [contactsDraftStatuses, setContactsDraftStatuses] = useState({});
    const [keepDraftStatuses, setKeepDraftStatuses] = useState({});
    return (
        <>
            {msg.emailDrafts && <EmailDraftCard msg={msg} emailDraftStatuses={emailDraftStatuses} setEmailDraftStatuses={setEmailDraftStatuses} />}
            {msg.calendarDrafts && <CalendarDraftCard msg={msg} calendarDraftStatuses={calendarDraftStatuses} setCalendarDraftStatuses={setCalendarDraftStatuses} />}
            {msg.linkedInDrafts && <LinkedInDraftCard msg={msg} linkedInDraftStatuses={linkedInDraftStatuses} setLinkedInDraftStatuses={setLinkedInDraftStatuses} />}
            {msg.contactsDrafts && <ContactsDraftCard msg={msg} contactsDraftStatuses={contactsDraftStatuses} setContactsDraftStatuses={setContactsDraftStatuses} />}
            {msg.keepDrafts && <KeepDraftCard msg={msg} keepDraftStatuses={keepDraftStatuses} setKeepDraftStatuses={setKeepDraftStatuses} />}
            {msg.mapEmbeds && msg.mapEmbeds.length > 0 && (
                <div className="map-embeds-container">
                    {(msg.mapEmbeds as MapEmbed[]).map((embed, i) => (
                        <MapEmbedRenderer key={i} embedUrl={embed.embedUrl} title={embed.title} mapsLink={embed.mapsLink} />
                    ))}
                </div>
            )}
        </>
    );
}

/**
 * Media a turn produced, after its text. Images the turn put into a deck or a document it built are material:
 * the file card comes first and those images follow it, folded under "Images used" (imagesUsedInFiles.ts).
 */
export function GeneratedMediaBlock({ msg, allMessages, setLightboxImage }: { msg: ChatMessage; allMessages?: ChatMessage[]; setLightboxImage: (img: unknown) => void }) {
    const hasAudio = !!(msg.audioFiles && msg.audioFiles.length > 0);
    const split = hasAudio ? { shown: [], used: [] } : splitImagesUsedInFiles(msg);
    const used = split.used;
    // An image this answer put in an A2UI card shows in the card, not a second time here.
    const shown = withoutImagesInCards(split.shown, pictureUrlsTouchedBy(a2uiConversationOf(allMessages?.length ? allMessages : [msg]), msg.id));
    const files = msg.files && msg.files.length > 0 ? <GeneratedFiles msg={msg} allMessages={allMessages} /> : null;
    const filesFirst = used.length > 0;
    return (
        <>
            {filesFirst && files}
            {/* AI Generated Images — skipped when they are album art for audio */}
            {msg.images && msg.images.length > 0 && !hasAudio && (
                <GeneratedImages msg={msg} images={shown} setLightboxImage={setLightboxImage} />
            )}
            {/* AI Generated Audio — Premium Player with Album Art */}
            {hasAudio && <GeneratedAudio msg={msg} />}
            {/* AI Generated Videos — Modern Player */}
            {msg.videoFiles && msg.videoFiles.length > 0 && <GeneratedVideos msg={msg} />}
            {/* Files a tool built — a deck to open in Nextcloud Office or download */}
            {!filesFirst && files}
            <ImagesUsedRow images={used} setLightboxImage={setLightboxImage} />
            {/* A template being filled in with the user: the form, then the download */}
            <TemplateFillCard toolResults={msg.toolResults} toolHistory={msg.toolHistory} />
            {/* Asked for an image with the image limit used up: when images are possible again */}
            <ImageLimitCard toolResults={msg.toolResults} />
            {/* An automation the agent started needs the person's own app connected, or their yes */}
            <AutomationCallCard toolResults={msg.toolResults} />
        </>
    );
}

export interface AnswerFooterProps {
    msg: ChatMessage;
    idx: number;
    allMessages: ChatMessage[];
    sessionSkills: SkillSummary[];
    onCitationClick: (source: unknown) => void;
    showSources: boolean;
    showAnswerChips: boolean;
    /** Opens the chat's Sources drawer at a file of the "Based on" line. */
    onOpenSource?: ((name: string) => void) | null;
    simpleMode: boolean;
    hasPrivacyInfo: boolean;
    /** The steps of this answer are shown inside "How I got this answer" (stepsPlacement.ts). Off: they stay above. */
    stepsInTrace?: boolean;
    t: Translate;
}

/**
 * Below a finished answer (none of it while it streams): where it came from,
 * what memory did for it, and "How I got this answer".
 *
 * The chips sit directly under the answer instead of folded away behind two
 * clicks in "How I got this answer" (C6): that is the whole point of a
 * citation — it is there, or it cannot be checked. TWO HALVES, TWO SWITCHES:
 * the SOURCE chips hang on `showSources`, the gate that also guards the
 * sources panel below — without it this was a second, UNGATED path to the
 * same knowledge-base data one line above the gated one; the public embed
 * closes it. The JUSTIFICATION (skills, the rule a second model recognised)
 * hangs on `showAnswerChips` and stays off by default: that is the builder
 * view from A4. And the same clamp the neighbour below has: `!msg.isStreaming`
 * — citations land MID-turn (kb_sources), so the row used to stand there
 * while the answer was still being written. Simple Mode does NOT fold the
 * chips away: they are the simple form of the same information.
 */
/**
 * Whether "How I got this answer" has anything to show. Sources only count
 * when they may be shown at all — otherwise a turn whose ONLY extra is its
 * sources opens an empty disclosure.
 */
function hasProcessOf(p: AnswerFooterProps): boolean {
    const { msg } = p;
    return !!(msg.thinking || (msg.toolHistory?.length || 0) > 0 || msg.autoSelectedTier || msg.modelId
        || (p.showSources && (msg.kbSources?.length || 0) > 0) || p.hasPrivacyInfo);
}

/** The web sources of an answer, right under its text (webResults/WebSourcesStrip.tsx); gated like every other source of it. */
export function AnswerWebSources({ msg, isAssistant, showSources }: { msg: ChatMessage; isAssistant: boolean; showSources: boolean }): ReactNode {
    return isAssistant ? <WebSourcesStrip msg={msg} allowed={showSources} /> : null;
}

/** Whether the answer's web searches stored their cards: its web sources then stand in the strip under its text. */
const hasWebCards = (msg: ChatMessage): boolean => readWebSearches(msg.webSearches).length > 0;

export function AnswerFooter(p: AnswerFooterProps): ReactNode {
    const { msg, t } = p;
    const hasProcess = hasProcessOf(p);
    return (
        <>
            {/* The chat's files Bee had in front of it for this answer (gated like the source chips). */}
            {p.showSources && <BasedOnLine names={msg.basedOn ?? []} onOpen={p.onOpenSource ?? null} />}
            <AnswerChips
                msg={msg}
                sessionSkills={p.sessionSkills}
                onCitationClick={p.onCitationClick}
                showSources={p.showSources}
                showProcess={p.showAnswerChips}
                t={t}
            />
            {/* The web pages behind an answer whose searches stored no card (an older answer, a page read by its
                address alone); with a card, the sources strip right under the text shows them all (index.tsx). */}
            {p.showSources && !hasWebCards(msg) && <WebSourceChips msg={msg} t={t} />}
            {/* What memory did for this answer: what it read, and what it saved. */}
            <MemoryUsedDisclosure items={memoryUsedOf(msg)} />
            {msg.memoryWatch && (
                <RememberedChip conversationId={msg.memoryWatch.conversationId} since={msg.memoryWatch.since} until={msg.memoryWatch.until} />
            )}
            {/* How I got this answer: the box with the actions the AI took, what was kept from it, the sources. */}
            {!p.simpleMode && msg.content && hasProcess && (
                <HowIGotThisAnswer
                    msg={msg}
                    idx={p.idx}
                    allMessages={p.allMessages}
                    hasPrivacyInfo={p.hasPrivacyInfo}
                    showSources={p.showSources}
                    withSteps={!!p.stepsInTrace}
                    sessionSkills={p.sessionSkills}
                    t={t}
                />
            )}
        </>
    );
}

/**
 * Under a failed turn: only what was hidden from the model, as "How I got this answer" shows it. No tools, sources
 * or model of an answer that never came, and no retry (the error card has it).
 */
export function ErrorPrivacyInfo({ msg, idx, allMessages, isAssistant, simpleMode, hasPrivacyInfo, t }: {
    msg: ChatMessage; idx: number; allMessages: ChatMessage[]; isAssistant: boolean; simpleMode: boolean; hasPrivacyInfo: boolean; t: Translate;
}): ReactNode {
    if (!isAssistant || simpleMode || !msg.isError || msg.isStreaming || !hasPrivacyInfo) return null;
    return (
        <HowIGotThisAnswer
            msg={{ ...msg, toolHistory: [], kbSources: [], thinkingSteps: [], autoSelectedTier: undefined, modelTier: undefined }}
            idx={idx}
            allMessages={allMessages}
            hasPrivacyInfo
            t={t}
        />
    );
}
