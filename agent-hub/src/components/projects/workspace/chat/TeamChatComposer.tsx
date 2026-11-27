// The message box of a team chat: the chat's standard composer
// (components/chat/InputArea), so the "+" menu, the Tools menu, the
// microphone and Send sit where they sit on the home screen. What a team chat
// adds is the `@` menu (a colleague, Bee, a document, meeting or task of the
// project) and the source bar: every project item mentioned in this chat, and
// the ones named in the message being written.
//
// Bee is asked by typing @Bee (the older @AI still works); there is no
// separate "Ask" button. A picked template ("+" menu) is a question for Bee
// by itself.

import React, { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { TeamChatRef } from '@/api/queries/projectChatTypes';
import InputArea from '@/components/chat/InputArea';
import type { ComposerAddRow } from '@/components/chat/InputArea/composerTools';
import type { ComposerTeamChat } from '@/components/chat/InputArea/index.types';
import type { ChatSourceItem } from '@/components/chat/sources/chatSources';
import { withoutTemplatePick } from '@/components/chat/templatePick';
import { useTranslation } from '@/hooks/useTranslation';
import { useViewport } from '@/hooks/useViewport';
import type { WorkspaceUser } from '../types';
import { readDraft, writeDraft } from './drafts';
import { mentionsBee, mentionsCandidate, resolveMentions, type MentionCandidate } from './mentions';
import type { ChatTier } from './useChatTier';

export const MAX_MESSAGE_LENGTH = 20_000;

export interface ComposerDraft { content: string; mentions: string[]; refs: TeamChatRef[]; askAi: boolean; modelTier?: string }

/** A project item this chat already refers to, by the name the members know it under. */
export interface ChatSourceRef { ref: TeamChatRef; name: string }

export interface TeamChatComposerProps {
    candidates: MentionCandidate[];
    /** False when Bee never answers in this chat: no depth choice and no template row. */
    aiEnabled: boolean;
    currentUser: WorkspaceUser | null;
    reply?: { author: string; excerpt: string } | null;
    onCancelReply?: () => void;
    /** The response depth Bee is asked for; absent hides the control. */
    tier?: ChatTier | null;
    /** Overrides the placeholder, e.g. inside a thread. */
    placeholder?: string;
    onSend: (draft: ComposerDraft) => void;
    onTyping: () => void;
    /** Keeps the unsent text (and the picked mentions) under this key while the composer is away. */
    draftKey?: string;
    /** ArrowUp in an empty composer: edit your latest message. */
    onEditLastOwn?: () => void;
    /** Text dropped in from outside (an empty chat's starter chips); `nonce` makes each drop fresh. */
    prefill?: { text: string; nonce: number } | null;
    /** The project items mentioned in this chat so far: the source bar. */
    sources?: readonly ChatSourceRef[];
    onOpenSource?: (ref: TeamChatRef) => void;
    /** This chat's own rows of the Tools menu ("Bee answers…"). */
    toolRows?: readonly ComposerAddRow[];
    /** The narrow box of a thread. */
    compact?: boolean;
}

const sourceKey = (ref: TeamChatRef) => `${ref.kind}:${ref.id}`;

/** The text and the candidates picked while writing it, kept as a draft while the composer is away. */
function useDraft(draftKey: string | undefined, onTyping: () => void) {
    const [state, setState] = useState(() => ({ text: readDraft(draftKey)?.text ?? '', picked: readDraft(draftKey)?.picked ?? [] as MentionCandidate[] }));
    // The newest draft, for the writes that follow each other within one event (a pick, then the text it wrote).
    const latest = useRef(state);
    const store = (next: typeof state) => {
        latest.current = next;
        setState(next);
        writeDraft(draftKey, next);
    };
    const setText = (text: string) => {
        store({ ...latest.current, text });
        if (text.trim()) onTyping();
    };
    const pick = (candidate: MentionCandidate) => {
        const { key: pickedKey } = candidate;
        store({ ...latest.current, picked: [...latest.current.picked.filter(other => other.key !== pickedKey), candidate] });
    };
    /** The text and the mentions it carries, set together (a starter chip), or both cleared (sent). */
    const replace = (text: string, picked: MentionCandidate[]) => store({ text, picked });
    return { text: state.text, picked: state.picked, setText, pick, replace };
}

/** The source bar: what the chat already refers to, then what this message names. */
function sourceItems(chat: readonly ChatSourceRef[], text: string, picked: readonly MentionCandidate[]): { items: ChatSourceItem[]; refs: Map<string, TeamChatRef> } {
    const refs = new Map<string, TeamChatRef>();
    const items: ChatSourceItem[] = [];
    const add = (ref: TeamChatRef, name: string) => {
        const id = sourceKey(ref);
        if (!name || refs.has(id)) return;
        refs.set(id, ref);
        items.push({ key: id, name, status: 'ready' });
    };
    chat.forEach(source => add(source.ref, source.name));
    picked.forEach((candidate) => { if (candidate.ref && mentionsCandidate(text, candidate)) add(candidate.ref, candidate.label); });
    return { items, refs };
}

export default function TeamChatComposer(props: TeamChatComposerProps) {
    const { t } = useTranslation();
    const { isMobile } = useViewport();
    const { candidates, aiEnabled, currentUser, reply = null, tier = null, onSend, onEditLastOwn, onCancelReply, prefill } = props;
    const draft = useDraft(props.draftKey, props.onTyping);
    const { text, setText, picked } = draft;

    // A starter chip drops its text (and the mentions it names, so @Bee really asks) into the box.
    const applyPrefill = useEffectEvent(() => {
        if (!prefill) return;
        draft.replace(prefill.text, candidates.filter(candidate => mentionsCandidate(prefill.text, candidate)));
        props.onTyping();
    });
    useEffect(() => { applyPrefill(); }, [prefill]);

    const shown = useMemo(() => sourceItems(props.sources ?? [], text, picked), [props.sources, text, picked]);
    const send = (input: string) => {
        const content = input.trim();
        if (!content) return;
        const { userIds, refs, asksAi } = resolveMentions(content, picked);
        // Bee is asked by a picked @Bee, by one typed out (or the older @AI), or by a template to fill in.
        const askAi = asksAi || mentionsBee(content) || withoutTemplatePick(content) !== content;
        onSend({ content, mentions: userIds, refs, askAi, ...(tier ? { modelTier: tier.value } : {}) });
        // The composer empties its box itself; the mentions go with it.
        draft.replace('', []);
    };
    const teamChat: ComposerTeamChat = {
        candidates,
        onPick: draft.pick,
        toolRows: props.toolRows,
        label: t('project_chat.composer_label', 'Message the team'),
        onPress: (event: React.KeyboardEvent<HTMLTextAreaElement>, input: string) => {
            const pressed = event.key;
            if (pressed === 'ArrowUp' && !input.trim() && onEditLastOwn) { event.preventDefault(); onEditLastOwn(); return true; }
            if (pressed === 'Escape' && reply && onCancelReply) { event.preventDefault(); onCancelReply(); return true; }
            return false;
        },
    };
    return (
        <div className="flex-shrink-0" data-testid="team-chat-composer">
            <InputArea
                input={text} setInput={setText} onSendMessage={send}
                teamChat={teamChat}
                // "Direct" is what gives the depth choice and "Fill in a template": both are Bee's, so only where Bee answers.
                directMode={aiEnabled} modelTiers={tier?.tiers} selectedTier={tier?.value} onTierChange={tier?.onChange}
                user={currentUser ? { id: currentUser.id, name: currentUser.name } : null}
                isMobile={isMobile} compact={props.compact}
                placeholder={props.placeholder || t('project_work.chats.composer_placeholder', 'Message the team. Type @ for a colleague or Bee.')}
                activeThreadParent={reply ? { id: 'reply' } : undefined}
                threadTitle={reply ? `${reply.author}: ${reply.excerpt}` : undefined}
                onExitThread={() => onCancelReply?.()}
                sources={shown.items}
                onOpenSources={(name) => {
                    const hit = shown.items.find(item => item.name === name);
                    const ref = hit ? shown.refs.get(hit.key) : undefined;
                    if (ref) props.onOpenSource?.(ref);
                }}
            />
        </div>
    );
}
