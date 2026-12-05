import { ChevronRight, Search } from 'lucide-react';
import { useId, useState } from 'react';
import { useOptionalNavigation } from '@/authedApp/NavigationContext';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { HELP_GROUPS, matchTopics, topicsFor, type HelpTopic } from './helpTopics';
import MenuPicture from './MenuPicture';
import { useHelpAccess, type HelpAccess } from './useHelpAccess';

/** One guide: its title as a button; open, the pictures of where to click and the steps after that, as one numbered list. */
function Guide({ topic, access, open, onToggle }: { topic: HelpTopic; access: HelpAccess; open: boolean; onToggle: () => void }) {
    const { t } = useTranslation();
    const navigation = useOptionalNavigation();
    const bodyId = useId();
    const first = topic.route.length + 1;
    return (
        <li className="m-0 border-b border-[var(--border-subtle)] last:border-b-0" data-testid={`help-topic-${topic.id}`}>
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                aria-controls={open ? bodyId : undefined}
                className="flex w-full items-center gap-2 rounded-md px-1 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--ui-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]"
                data-testid={`help-topic-open-${topic.id}`}
            >
                <ChevronRight className={`size-4 shrink-0 text-[var(--text-muted)] transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
                {t(...topic.title)}
            </button>
            {open && (
                <div id={bodyId} className="flex flex-col gap-4 pb-5 pl-7 pr-1 pt-1" data-testid={`help-topic-body-${topic.id}`}>
                    <p className="m-0 text-sm text-[var(--text-secondary)]">{t(...topic.intro)}</p>
                    {topic.route.length > 0 && (
                        <div className="flex flex-wrap items-start gap-6">
                            {topic.route.map((spot, i) => <MenuPicture key={i} spot={spot} access={access} step={i + 1} />)}
                        </div>
                    )}
                    <ol start={first} className="m-0 flex list-none flex-col gap-2 p-0" data-testid="help-steps">
                        {topic.steps.map((step, i) => (
                            <li key={step[0]} className="flex items-start gap-2 text-sm text-[var(--text-primary)]">
                                <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full border border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)]">{first + i}</span>
                                <span>{t(...step)}</span>
                            </li>
                        ))}
                    </ol>
                    {topic.page && navigation && (
                        <div>
                            <Button variant="secondary" onClick={() => navigation.navigateToPage(topic.page ?? '')} data-testid={`help-topic-go-${topic.id}`}>
                                {t('help_member.go', 'Take me there')}
                            </Button>
                        </div>
                    )}
                </div>
            )}
        </li>
    );
}

/**
 * Help's guides: how to do things in Bee Flow, each with pictures of the menu drawn from the menu itself (MenuPicture)
 * and the steps after that. Only what this person has: a guide about Projects, Meetings or Studio would send someone
 * to a place that is not in their menu.
 */
export default function HelpGuide({ isMobile = false }: { isMobile?: boolean }) {
    const { t } = useTranslation();
    const access = useHelpAccess(isMobile);
    const [query, setQuery] = useState('');
    const [openId, setOpenId] = useState<string | null>(null);
    const topics = matchTopics(t, topicsFor(access), query);
    const groups = HELP_GROUPS.map((g) => ({ ...g, topics: topics.filter((topic) => topic.group === g.id) })).filter((g) => g.topics.length > 0);
    return (
        <section aria-labelledby="help-guide" data-testid="help-guide">
            <h2 id="help-guide" className="m-0 text-base font-semibold text-[var(--text-primary)]">{t('help_member.heading', 'Help')}</h2>
            <p className="m-0 mt-1 text-sm text-[var(--text-muted)]">{t('help_member.intro_steps', 'Step by step: how to do things in Bee Flow, and where to click. You only see what you can use.')}</p>
            <div className="relative mt-3 max-w-md">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
                <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    aria-label={t('help_member.search_label', 'Search the help')}
                    placeholder={t('help_member.search_placeholder', 'What do you want to do?')}
                    className="h-9 w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-primary)] pl-9 pr-3 text-sm text-[var(--text-primary)]"
                    data-testid="help-search"
                />
            </div>
            {groups.length === 0 && (
                <p className="m-0 mt-4 text-sm text-[var(--text-muted)]" role="status" data-testid="help-none">
                    {t('help_member.none', 'No guide matches "{query}". Try another word.', { query })}
                </p>
            )}
            {groups.map((g) => (
                <div key={g.id} className="mt-5" data-testid={`help-group-${g.id}`}>
                    <h3 className="m-0 mb-1 text-xs font-medium text-[var(--text-muted)]">{t(...g.label)}</h3>
                    <ul className="m-0 list-none p-0">
                        {g.topics.map((topic) => (
                            <Guide key={topic.id} topic={topic} access={access} open={openId === topic.id}
                                onToggle={() => setOpenId((now) => (now === topic.id ? null : topic.id))} />
                        ))}
                    </ul>
                </div>
            ))}
        </section>
    );
}
