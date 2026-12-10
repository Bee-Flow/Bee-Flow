import { useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { useLearnHelp } from '@/components/onboarding/learnHelp/useLearnHelp';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { cx, PAGE_COLUMN } from '@/ui/cx';
import scopedStorage from '@/utils/scopedStorage';

type Shelf = 'agents' | 'skills';

/** The last shelf someone looked at is remembered per browser (the store's old key). */
const SHELF_KEY = 'store_shelf';
const ID_PREFIX = 'agents-page';

function readShelf(): Shelf {
    return scopedStorage.getJSON<string>(SHELF_KEY, 'agents') === 'skills' ? 'skills' : 'agents';
}

/**
 * Agents (proposal 5.3): a normal page in the shell, at /app/agents. The page
 * header ("Agents", and "New agent" for someone who may make one), the two
 * shelves as underline tabs (Agents, Skills), then the shelf. No close X: the
 * sidebar is how you leave a page.
 *
 * Header, tabs and shelf share the list column of every place (ui/PageTemplates,
 * 960): at 1920 the shelf no longer runs from the sidebar to the window's edge.
 */
export default function AgentsPage({ agents, skills, onNewAgent }: { agents: ReactNode; skills: ReactNode; onNewAgent?: (() => void) | null }) {
    const { t } = useTranslation();
    const [shelf, setShelf] = useState<Shelf>(readShelf);
    // The header's menu holds "Learn" (lessons and examples about agents) where the plan has the Learning Center.
    const learn = useLearnHelp('agents');
    const pick = (next: Shelf) => {
        scopedStorage.setJSON(SHELF_KEY, next);
        setShelf(next);
    };
    return (
        <div className="flex h-full min-w-0 flex-col bg-[var(--ui-bg-surface)] [--ui-page-width:1280px]" data-testid="agents-page">
            <PageHeader
                title={t('shell.places.agents', 'Agents')}
                primary={onNewAgent ? <Button variant="primary" icon={Plus} onClick={onNewAgent} data-testid="agents-new-agent">{t('shell.agents.new_agent', 'New agent')}</Button> : null}
                more={learn.item ? <Menu items={[learn.item]} /> : undefined}
            />
            {learn.panel}
            <div className={cx('shrink-0', PAGE_COLUMN)}>
                <Tabs
                    items={[
                        { id: 'agents', label: t('shell.places.agents', 'Agents') },
                        { id: 'skills', label: t('shell.agents.skills', 'Skills') },
                    ]}
                    value={shelf}
                    onChange={pick}
                    label={t('shell.agents.shelves', 'What to show')}
                    idPrefix={ID_PREFIX}
                />
            </div>
            <div className={cx('shrink-0', PAGE_COLUMN)}>
                <p className="m-0 pt-2 pb-2 text-sm text-[var(--ui-text-muted)]" data-testid="agents-explainer">
                    {t('agents_page.explainer', 'An agent is a helper for one kind of work, with its own instructions and knowledge. A skill is a reusable set of instructions that agents and chats can use.')}
                </p>
            </div>
            <div
                role="tabpanel"
                id={tabPanelId(ID_PREFIX, shelf)}
                aria-labelledby={tabId(ID_PREFIX, shelf)}
                // The column without its side padding: a shelf pads itself by 24 px, and 8 more on a laptop put
                // its filter under the title. Its own grey background goes: the page is one surface.
                className="mx-auto flex min-h-0 w-full max-w-[var(--ui-page-width)] flex-1 flex-col overflow-hidden md:px-2 *:bg-transparent"
            >
                {shelf === 'skills' ? skills : agents}
            </div>
        </div>
    );
}
