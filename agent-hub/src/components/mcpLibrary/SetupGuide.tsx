import { ChevronDown, ExternalLink, Sparkles } from 'lucide-react';
import { useId, useState } from 'react';
import { useMcpGuide, type CatalogEntry, type McpTool } from '@/api/queries/mcpLibrary';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { looksSensitive, QUESTION_LIMIT, type GuideTopic, type GuideRequest, type GuideReply } from '@/shared/mcp/guide.mts';
import { Button } from '@/ui/Button';
import { Checkbox, TextField } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import ServerLogo from './ServerLogo';
import { isReadOnly } from './libraryText';

interface GuideProps {
    topic: GuideTopic;
    catalogId?: string | null;
    memberServerId?: string;
    choices?: CatalogEntry[];
    onPick?: (entry: CatalogEntry) => void;
    problem?: string | null;
    tools?: McpTool[];
    selected?: number;
    docsUrl?: string | null;
}

function guideTitle(t: TranslateFn, topic: GuideTopic) {
    switch (topic) {
        case 'choose': return t('mcp_setup.guide.choose', 'Help me choose a service');
        case 'key': return t('mcp_setup.guide.key', 'Where can I get my key?');
        case 'tools': return t('mcp_setup.guide.tools', 'Which actions should I allow?');
        case 'access': return t('mcp_setup.guide.access', 'Who should get access?');
        case 'problem': return t('mcp_setup.guide.problem', 'Help me fix this');
        case 'use': return t('mcp_setup.guide.use', 'How do I use this in chat?');
        case 'apps': return t('mcp_setup.guide.apps', 'How do interactive views work?');
        default: return t('mcp_setup.guide.connect', 'Help me connect');
    }
}

function quickTip(t: TranslateFn, topic: GuideTopic) {
    switch (topic) {
        case 'choose': return t('mcp_setup.tip.choose', 'Describe what you want to do. You can also use the filters to find services that work without a key.');
        case 'key': return t('mcp_setup.tip.key', 'Open the provider’s key settings. Create a key with limited access and enter it only in the key field.');
        case 'tools': return t('mcp_setup.tip.tools', 'Start with actions that only read data. If the provider gives no information, check each action in the guide before selecting it.');
        case 'access': return t('mcp_setup.tip.access', 'Try a small group first. A shared key gives every person in that group the permissions of its owner.');
        case 'problem': return t('mcp_setup.tip.problem', 'Read the message above. Check whether you still have access to the service, then try connecting again.');
        case 'use': return t('mcp_setup.tip.use', 'Enable the service for your agent and try one simple lookup in chat with non-sensitive data.');
        case 'apps': return t('mcp_setup.tip.apps', 'Use an action marked MCP Apps in a chat where your organisation allows interactive views. Some views need extra permissions.');
        default: return t('mcp_setup.tip.connect', 'Check the destination before continuing. The check asks which actions are available and runs none of them.');
    }
}

function issue(code: string): GuideRequest['problem'] {
    if (code.includes('auth') || code.includes('credential') || code.startsWith('sign_in')) return 'sign_in';
    if (code.includes('timeout')) return 'timeout';
    if (code.includes('policy') || code.includes('blocked')) return 'policy';
    if (code.includes('tool')) return 'actions';
    return code.startsWith('connect_') ? 'address' : 'other';
}

function questionPayload(props: GuideProps, locale: string, question: string, search: boolean): GuideRequest {
    const { tools, topic, problem, selected, catalogId, memberServerId } = props;
    const read = tools?.filter(isReadOnly).length ?? 0;
    return {
        topic, locale: locale || 'en', question: question.trim() || undefined,
        webSearch: !!catalogId && search,
        ...(catalogId && !memberServerId && { catalogId }),
        ...(problem && { problem: issue(problem) }),
        ...(tools && !memberServerId && { counts: { read, other: tools.length - read, selected: selected || 0, apps: tools.filter(t => t.hasApp).length } }),
    };
}

function WebNote({ reply }: { reply: GuideReply }) {
    const { t } = useTranslation();
    if (reply.web === 'off') return null;
    if (reply.web === 'blocked') return <p>{t('mcp_setup.web.blocked', 'Your account does not allow web search. The provider’s guide is still available.')}</p>;
    if (reply.web === 'unavailable') return <p>{t('mcp_setup.web.unavailable', 'Web search is unavailable. No live sources were used.')}</p>;
    if (reply.web === 'none') return <p>{t('mcp_setup.web.none', 'The search found no matching official instructions. Check the provider’s guide.')}</p>;
    return (
        <div className="flex flex-col items-start gap-1">
            <span className="font-medium">{t('mcp_setup.web.sources', 'Official pages found during this search')}</span>
            {reply.sources.map(s => (
                <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className={cx('inline-flex max-w-full items-center gap-1 underline underline-offset-2', FOCUS_RING)}>
                    <span className="truncate">{s.title}</span><ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                </a>
            ))}
        </div>
    );
}

function Suggestions({ choices = [], reply, onPick }: Pick<GuideProps, 'choices' | 'onPick'> & { reply: GuideReply }) {
    const { t } = useTranslation();
    if (!onPick || !reply.suggestions.length) return null;
    return (
        <div className="flex flex-wrap gap-2">
            {reply.suggestions.map(id => {
                const entry = choices.find(e => e.id === id && e.allowed);
                if (!entry) return null;
                return (
                    <Button key={id} size="sm" variant="secondary" onClick={() => onPick(entry)}>
                        <ServerLogo server={entry} />
                        {t('mcp_setup.guide.view', 'Set up {name}', { name: entry.name })}
                    </Button>
                );
            })}
        </div>
    );
}

function GuideAnswer({ reply, failed, options }: { reply?: GuideReply; failed: boolean; options: GuideProps }) {
    const { t } = useTranslation();
    if (!failed && !reply) return null;
    if (reply?.kind === 'sensitive') return <PrivateWarning />;
    return (
        <div className={cx('flex flex-col gap-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)] p-3 text-[var(--ui-text)]', TEXT_SM)}>
            {reply?.kind === 'ai' ? (
                <>
                    <ol className="m-0 list-decimal space-y-1.5 pl-5">{reply.steps.map((item, index) => <li key={index} className="break-words">{item}</li>)}</ol>
                    <Suggestions reply={reply} choices={options.choices} onPick={options.onPick} />
                    <span className="text-[var(--ui-text-muted)]">{t('mcp_setup.guide.review', 'Check this AI advice before you continue. Nothing has been changed.')}</span>
                </>
            ) : (
                <p className="m-0">{t('mcp_setup.guide.offline', 'AI help is unavailable. You can still follow the steps on this screen.')}</p>
            )}
            {reply && <WebNote reply={reply} />}
            {options.docsUrl && (
                <a className={cx('inline-flex items-center gap-1 self-start underline underline-offset-2', FOCUS_RING)} href={options.docsUrl} target="_blank" rel="noopener noreferrer">
                    {t('mcp_setup.guide.docs', 'Open the official guide')}<ExternalLink size={12} aria-hidden="true" />
                </a>
            )}
        </div>
    );
}

function PrivateWarning() {
    const { t } = useTranslation();
    return <p className={cx('m-0 text-[var(--warning-ink)]', TEXT_SM)} role="alert">{t('mcp_setup.guide.sensitive', 'Remove keys, addresses and personal details before asking. Leave the question empty for general help.')}</p>;
}

function GuideForm(props: GuideProps) {
    const { t, locale } = useTranslation();
    const [question, setQuestion] = useState('');
    const [search, setSearch] = useState(false);
    const help = useMcpGuide(props.memberServerId);
    const inputId = useId();
    const sensitive = looksSensitive(question);
    const suggest = props.topic === 'choose';
    const submit = () => {
        if (sensitive || help.isPending) return;
        help.mutate(questionPayload(props, locale, question, search));
    };
    return (
        <div className={cx('flex flex-col gap-2.5 px-3 pb-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
            <p className="m-0">{quickTip(t, props.topic)}</p>
            <div className="flex flex-wrap items-end gap-2">
                <div className="flex min-w-[min(100%,14rem)] flex-1 flex-col gap-1">
                    <label className="font-medium text-[var(--ui-text)]" htmlFor={inputId}>
                        {suggest ? t('mcp_setup.guide.goal', 'What would you like to do?') : t('mcp_setup.guide.question', 'Your question (optional)')}
                    </label>
                    <TextField id={inputId} value={question} maxLength={QUESTION_LIMIT} disabled={help.isPending} autoComplete="off"
                        placeholder={suggest ? t('mcp_setup.guide.example', 'For example, draw a flowchart in chat') : guideTitle(t, props.topic)}
                        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
                        onChange={e => { setQuestion(e.target.value); help.reset(); }} />
                </div>
                <Button icon={Sparkles} size="sm" variant="secondary" disabled={sensitive || help.isPending} busy={help.isPending} onClick={submit}>
                    {t('mcp_setup.guide.ask', 'Ask AI')}
                </Button>
            </div>
            {sensitive ? <PrivateWarning /> : <p className="m-0">{t('mcp_setup.guide.privacy', 'Leave out keys and private data. AI receives your question and basic setup choices.')}</p>}
            {props.catalogId && (
                <label className="flex cursor-pointer items-start gap-2">
                    <Checkbox checked={search} disabled={help.isPending} onChange={() => { setSearch(!search); help.reset(); }} />
                    <span>{t('mcp_setup.web.optin', 'Search current official guides online. The search uses only the service name, documentation site and topic.')}</span>
                </label>
            )}
            <div aria-live="polite">
                {help.isPending && <span>{t('mcp_setup.guide.wait', 'Preparing your next steps…')}</span>}
                <GuideAnswer reply={help.data} failed={help.isError} options={props} />
            </div>
        </div>
    );
}

/** No request just by viewing a page. Closing drops the question and reply. */
export default function SetupGuide(props: GuideProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const id = useId();
    return (
        <section className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)]">
            <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
                className={cx('flex w-full items-center gap-2 rounded-[var(--ui-radius-lg)] px-3 py-2.5 text-left font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)]', FOCUS_RING, TEXT_MD)}>
                <Sparkles className="size-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                {guideTitle(t, props.topic)}
                <span className={cx('shrink-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_setup.guide.ai', 'AI help')}</span>
                <ChevronDown className={cx('ml-auto size-4 shrink-0', open && 'rotate-180')} aria-hidden="true" />
            </button>
            <div id={id} hidden={!open}>{open && <GuideForm {...props} />}</div>
        </section>
    );
}
