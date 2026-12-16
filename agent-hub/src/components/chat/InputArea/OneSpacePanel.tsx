import { ListChecks, LockKeyhole, ScanText, Unlink } from 'lucide-react';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_XS } from '@/ui/cx';
import type { OneSpacePage } from '@/utils/oneSpacePage';
import SelectionChips from '../SelectionChips';
import OneSpaceApproval from './OneSpaceApproval';
import OneSpaceCopy from './OneSpaceCopy';
import { officeChip, oneSpaceChip, pageSource } from './oneSpaceChip';
import type useNextcloudDraft from './useNextcloudDraft';

interface ContextProps {
    session: ReturnType<typeof useNextcloudDraft>;
    officeOnly: boolean;
    compact?: boolean;
    focusInput: () => void;
}

export function OneSpaceContext({ session, compact, officeOnly, focusInput }: ContextProps) {
    const { t } = useTranslation();
    return (
        <>
            {(session.document || officeOnly) && <SelectionChips className="mb-1" onRemove={session.closeDocument} chips={[officeChip(session.document, t)]} />}
            {session.copy && <OneSpaceCopy item={session.copy} />}
            {session.approval && <OneSpaceApproval key={session.approval.id} request={session.approval} />}
            {session.page && (compact
                ? <OneSpacePrivacy page={session.page} onRemove={() => { session.remove(); focusInput(); }} />
                : <SelectionChips className="mb-1" onRemove={session.remove} chips={[oneSpaceChip(session.page, t)]} />)}
        </>
    );
}

function access(page: OneSpacePage, t: TranslateFn) {
    if (!page.pageId) return t('chat.onespace.read', 'Read only');
    if (page.approval === 'all') return t('chat.composer.full_access', 'Full access');
    if (page.approval === 'remember') return t('chat.onespace.remember', 'Remember by action');
    if (page.approval === 'safe') return t('chat.onespace.search', 'Ask before changes');
    return t('chat.onespace.approve', 'Ask before each step');
}

/** The source and permission stay in the host header. Repeat them for a reader
 * inside the frame and keep a way to detach without moving out of the chat. */
function OneSpacePrivacy({ page, onRemove }: { page: OneSpacePage; onRemove: () => void }) {
    const { t } = useTranslation();
    const description = [pageSource(page), access(page, t)].filter(Boolean).join(' · ');
    return (
        <div className={cx('flex items-center justify-between gap-2 text-[var(--ui-text-subtle)]', TEXT_XS)} data-testid="onespace-privacy">
            <span role="status" title={description} className="flex items-center gap-1.5">
                <LockKeyhole className="size-3.5 shrink-0" aria-hidden="true" />
                {t('chat.onespace.privacy', 'Web and memory off')}
                <span className="sr-only"> · {description}</span>
            </span>
            <IconButton icon={Unlink} size="sm" label={t('chat.onespace.stop', 'Stop sharing this page')} onClick={onRemove} />
        </div>
    );
}

// Only static, localised questions. Never put words from the shared page into
// a draft, or offer to change something the user may have shared read-only.
function fileQuestions(name: string, t: TranslateFn, summary: string) {
    const filename = name.toLowerCase();
    if (filename.endsWith('.xlsx')) return [
        t('chat.onespace.cells', 'What stands out in the selected cells?'),
        t('chat.onespace.check', 'Which values should I check?'),
    ];
    if (filename.endsWith('.pptx')) return [
        t('chat.onespace.slide', 'What is the main point of this slide?'),
        t('chat.onespace.title', 'Suggest a shorter slide title.'),
    ];
    if (['.docx', '.odt', '.md', '.txt'].some(ext => filename.endsWith(ext))) return [
        summary, t('chat.onespace.rewrite', 'How could I make this text clearer?'),
    ];
    return [t('chat.onespace.files', 'Which files can you see?'), summary];
}

function questions(page: OneSpacePage, t: TranslateFn) {
    const summary = t('chat.onespace.summary', 'Summarise the main points.');
    const actions = t('chat.onespace.tasks', 'What needs my attention first?');
    if (['files', 'office', 'eurooffice', 'richdocuments'].includes(page.app)) return fileQuestions(page.title ?? '', t, summary);
    switch (page.app) {
        case 'home':
            return [t('chat.onespace.recent', 'What have I worked on recently?'), t('chat.onespace.files', 'Which files can you see?')];
        case 'calendar': case 'beeflow_agenda': case 'bookings':
            return [t('chat.onespace.agenda', 'Summarise my schedule.'), t('chat.onespace.overlap', 'Which appointments overlap?')];
        case 'mail': case 'beeflow_mail':
            return [t('chat.onespace.mail', 'Which messages need a reply?'), t('chat.onespace.reply', 'Help me draft a short reply.')];
        case 'tasks': case 'planner':
            return [actions, t('chat.onespace.plan', 'Suggest a plan for today.')];
        case 'spreed': case 'talk':
            return [summary, t('chat.onespace.team', 'What did we agree on?')];
        default:
            return [summary, actions];
    }
}

export function OneSpaceSuggestions({ page, onPick }: { page: OneSpacePage; onPick: (text: string) => void }) {
    const { t } = useTranslation();
    return (
        <div role="group" aria-label={t('chat_state.chips_label', 'Start with')} className="mt-4 grid gap-1" data-testid="onespace-questions">
            {questions(page, t).map((text, index) => {
                const Icon = index === 0 ? ScanText : ListChecks;
                return (
                    <button type="button" key={text} onClick={() => onPick(text)}
                        className={cx('flex min-h-10 items-center gap-3 rounded-lg px-2 py-2 text-start text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)] pointer-coarse:min-h-11',
                            TEXT_MD, FOCUS_RING_INSET)}>
                        <Icon className="size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                        {text}
                    </button>
                );
            })}
        </div>
    );
}
