import { useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { PageHeader } from '@/ui/PageHeader';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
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
 */
export default function AgentsPage({ agents, skills, onNewAgent }: { agents: ReactNode; skills: ReactNode; onNewAgent?: (() => void) | null }) {
    const { t } = useTranslation();
    const [shelf, setShelf] = useState<Shelf>(readShelf);
    const pick = (next: Shelf) => {
        scopedStorage.setJSON(SHELF_KEY, next);
        setShelf(next);
    };
    return (
        <div className="flex h-full min-w-0 flex-col bg-[var(--ui-bg-surface)]" data-testid="agents-page">
            <PageHeader
                title={t('shell.places.agents', 'Agents')}
                primary={onNewAgent ? <Button variant="primary" icon={Plus} onClick={onNewAgent} data-testid="agents-new-agent">{t('shell.agents.new_agent', 'New agent')}</Button> : null}
            />
            <p className="m-0 shrink-0 px-4 pb-2 text-sm text-[var(--ui-text-muted)] md:px-8" data-testid="agents-explainer">
                {t('agents_page.explainer', 'An agent is a helper for one kind of work, with its own instructions and knowledge. A skill is a reusable set of instructions that agents and chats can use.')}
            </p>
            <div className="shrink-0 px-4 md:px-8">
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
            <div
                role="tabpanel"
                id={tabPanelId(ID_PREFIX, shelf)}
                aria-labelledby={tabId(ID_PREFIX, shelf)}
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
                {shelf === 'skills' ? skills : agents}
            </div>
        </div>
    );
}
