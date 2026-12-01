// One project conversation: members and AI work in the same place.
import { ArrowUp, Lock, Users } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useProjectMembersQuery, type Project, type ProjectRole } from '@/api/queries/projects';
import { useCreateProjectChat } from '@/api/queries/projectChats';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { aloneIn } from './aloneIn';
import { draftKey } from './chat/drafts';
import { rememberFirstAnswer } from './chat/firstAnswer';
import { isImeEnter } from './chat/ime';
import { useTextDraft } from './chat/useTextDraft';
import { projectErrorText } from './projectErrorText';
import { canEditProject, type StartChat } from './types';
import { ErrorText } from './workspaceUi';

const MAX_FIRST_MESSAGE = 20000;
export default function ProjectComposer({ project, role, me, readOnly = false, prefill, onStartChat, onOpenTeamChat }: {
    project: Project; role: ProjectRole; onStartChat: StartChat; onOpenTeamChat: (chatId: string) => void;
    /** The reader, for the draft that is kept and to know whether they work here alone. */
    me: string | null | undefined;
    /** A text dropped in from outside, to read over and send; `nonce` makes each drop fresh. */
    prefill?: { text: string; nonce: number } | null;
    /** The project is archived: nothing can be started. */
    readOnly?: boolean;
}) {
    const { t } = useTranslation();
    const [text, setText] = useTextDraft(draftKey(me, `overview:${project.id}`));
    const box = useRef<HTMLTextAreaElement>(null);
    // Alone there is nobody else to answer, so the message is for Bee.
    const alone = aloneIn(useProjectMembersQuery(project.id).data, me);
    const applyPrefill = useEffectEvent(() => { if (prefill) { setText(prefill.text); box.current?.focus(); } });
    useEffect(() => { applyPrefill(); }, [prefill]);
    const [error, setError] = useState<string | null>(null);
    const create = useCreateProjectChat(project.id);
    const ready = !!text.trim() && !create.isPending;
    const submit = async () => {
        if (!ready) return;
        setError(null);
        try {
            const res = await create.mutateAsync({ message: text.trim(), ...(alone ? { askAi: true } : {}) });
            if (!res?.chat?.id) throw new Error(t('project_chat.create_failed', 'Could not start the chat.'));
            rememberFirstAnswer(res.chat.id, res.ai, text.trim());
            setText('');
            onOpenTeamChat(res.chat.id);
        } catch (e) { setError(projectErrorText(t, e)); }
    };
    // The same words, as a private chat with Bee: only I see it, and it uses what the project knows.
    const askPrivately = () => {
        if (!ready) return;
        if (onStartChat({ project, message: text.trim(), share: false })) setText('');
    };
    if (project.kind === 'solution') return <p data-testid="composer-solution">{t('project_home.composer.solution', 'A Studio Solution holds no chats. Start chats in a project.')}</p>;
    // The band above the tabs says that it is archived and what that means.
    if (readOnly) return null;
    if (!canEditProject(role)) return <p className="text-sm text-[var(--text-secondary)]" data-testid="composer-readonly">{t('project_home.composer.readonly', 'You can read everything in this project. Ask the owner for editor access to start chats and add work.')}</p>;
    // The chat home's composer, with no heading (GUI review 2026-11-30): this is where the project starts.
    return <section className="chat-composer rounded-3xl" data-testid="project-composer">
        <textarea ref={box} value={text} onChange={e => setText(e.target.value)} maxLength={MAX_FIRST_MESSAGE} rows={2}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !isImeEnter(e)) { e.preventDefault(); void submit(); } }}
            aria-label={t('project_home.composer.label', 'First message')}
            placeholder={alone
                ? t('project_flow.alone.placeholder', 'Ask Bee something about this project…')
                : t('project_chat.project_prompt', 'Share an update, discuss an idea, or mention @Bee for help…')}
            className="block w-full resize-none bg-transparent px-5 pt-4 pb-1 text-[16px] leading-6 text-[var(--ui-text)] placeholder:text-[var(--ui-text-subtle)] outline-none"
            data-testid="composer-input" />
        <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
            <p className="m-0 flex min-w-0 flex-1 items-center gap-1.5 pl-2 text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)]">{alone ? <Lock className="size-3.5 shrink-0" aria-hidden="true" /> : <Users className="size-3.5 shrink-0" aria-hidden="true" />}
                {alone
                    ? t('project_flow.alone.composer_hint', 'Only you are in this project. Bee answers; people you invite later can read it.')
                    : t('project_chat.shared_ai_hint', 'Everyone in this project can read along. Mention @Bee when you want its help.')}</p>
            <Button variant="ghost" size="sm" icon={Lock} onClick={askPrivately} disabled={!ready} data-testid="composer-private" title={t('project_reach.private.reopen_hint', 'Only you can see this chat. Reopen it in this project under Chats → Private.')}>
                {t('project_reach.private.ask', 'Ask Bee privately')}
            </Button>
            <button type="button" onClick={() => { void submit(); }} disabled={!ready} aria-busy={create.isPending || undefined} data-testid="composer-send"
                aria-label={t('project_chat.start_chat', 'Start chat')} title={t('project_chat.start_chat', 'Start chat')}
                className={`grid size-9 shrink-0 place-items-center rounded-full text-[var(--text-on-ink)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)] ${ready ? 'bg-[var(--ui-text)] hover:opacity-90' : 'composer-send-quiet cursor-not-allowed'}`}>
                <ArrowUp className="size-5" aria-hidden="true" />
            </button>
        </div>
        {error && <div className="px-5 pb-4"><ErrorText testId="composer-error">{error}</ErrorText></div>}
    </section>;
}
