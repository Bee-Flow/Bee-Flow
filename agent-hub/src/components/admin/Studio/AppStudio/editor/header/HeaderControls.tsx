/**
 * Three controls of the header's row 1: the six view segments, the save
 * notices ("⚠ n to check" and its portalled panel) and the publish pill.
 */
import { AlertCircle, Database, Eye, FlaskConical, Loader2, Pencil, Shield, UploadCloud, ListChecks } from 'lucide-react';
import { useRef, useState } from 'react';
import type { HeaderView, PublishState, RevealTarget } from './headerModel';
import useTranslation from '@/hooks/useTranslation';
import SegmentedControl from '@/components/shared/SegmentedControl';
import StatusActionPill from '@/components/shared/StatusActionPill';
import { SaveNoticeCapsule, SaveNoticesPanel } from '../SaveStatusPill';
import type { SaveNotice } from '../saveNotices';
import type { SaveFailureKind } from '../saveFailure';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { sayMsg } from '../../tests/sayMsg';
import type { PendingPublication } from './usePendingPublication';

interface ViewSegmentsProps {
    view: HeaderView;
    onSelect: (next: HeaderView) => void;
    isManaged: boolean;
    streamLock: boolean;
    /** Edit stays reachable while the AI streams only if it is already open. */
    editing: boolean;
    logicCount: number;
    /** For the owner: how many builders' changes wait for them (the Builders tab of Roles). */
    waitingCount?: number;
}

// Keep the most-used destinations legible alongside the inspector. Preview needs room for devices.
const LABEL_FOLD = {
    edit: { primary: '@max-[565px]/edhead:sr-only', preview: '@max-[690px]/edhead:sr-only', secondary: '@max-[925px]/edhead:sr-only' },
    preview: { primary: '@max-[820px]/edhead:sr-only', preview: '@max-[955px]/edhead:sr-only', secondary: '@max-[1160px]/edhead:sr-only' },
};

// A segment that shows only its icon drops the padding and the gap its word needed.
const ICON_ONLY = { edit: '@max-6xl/edhead:*:px-2! @max-6xl/edhead:*:gap-1!', preview: '@max-[1360px]/edhead:*:px-2! @max-[1360px]/edhead:*:gap-0.5!' };

/** Keep editor destinations accessible by name as the available width changes. */
export function ViewSegments({ view, onSelect, isManaged, streamLock, editing, logicCount, waitingCount = 0 }: ViewSegmentsProps) {
    const { t } = useTranslation();
    const previewing = view === 'preview';
    // The name stays as a tooltip and an accessible name when the words fold away to icons.
    const fold = previewing ? LABEL_FOLD.preview : LABEL_FOLD.edit;
    const segment = (text: string, priority: keyof typeof fold = 'secondary') => ({
        label: <span className={fold[priority]}>{text}</span>, title: text,
    });
    return (
        // Never narrower than the tabs: the free space of the row goes here (so the tabs sit centred),
        // and when the row runs short the app name and the notice give way, not the tabs.
        <div className="flex grow shrink-0 justify-center @max-[760px]/edhead:order-last @max-[760px]/edhead:basis-full @max-[320px]/edhead:overflow-x-auto @max-[320px]/edhead:justify-center-safe" data-testid="view-segments">
            <SegmentedControl<HeaderView>
                size="sm"
                className={previewing ? ICON_ONLY.preview : ICON_ONLY.edit}
                ariaLabel={t('app_studio.header.view_aria', 'Editor view')}
                value={view}
                onChange={(next) => onSelect(next)}
                options={[
                    { value: 'edit', ...segment(t('app_studio.header.view_edit', 'Edit'), 'primary'), icon: <Pencil className="h-3 w-3" aria-hidden="true" />, disabled: isManaged || (streamLock && !editing) },
                    { value: 'preview', ...segment(t('app_studio.header.view_preview', 'Preview'), 'preview'), icon: <Eye className="h-3 w-3" aria-hidden="true" /> },
                    { value: 'data', ...segment(t('app_studio.header.view_data', 'Data'), 'primary'), icon: <Database className="h-3 w-3" aria-hidden="true" />, disabled: streamLock },
                    { value: 'logic', ...segment(t('app_studio.header.view_logic', 'Logic')), icon: <ListChecks className="h-3 w-3" aria-hidden="true" />, badge: logicCount || null, disabled: streamLock },
                    { value: 'roles', ...segment(t('app_studio.header.view_roles', 'Roles')), icon: <Shield className="h-3 w-3" aria-hidden="true" />, badge: waitingCount || null, disabled: streamLock },
                    { value: 'tests', ...segment(t('studio_tests.view_tests', 'Tests'), 'preview'), icon: <FlaskConical className="h-3 w-3" aria-hidden="true" />, disabled: streamLock },
                ]}
            />
        </div>
    );
}

export interface HeaderNotice extends SaveNotice {
    target: RevealTarget | null;
}

interface SaveNoticesControlProps {
    status?: string;
    error?: string | null;
    errorKind?: SaveFailureKind | null;
    onRetry?: () => void;
    notices: HeaderNotice[];
    /** "Show me": go to the notice's screen and component. */
    onShow: (target: RevealTarget) => void;
}

/** What the server reported about the last save. */
export function SaveNoticesControl({ status, error, errorKind = null, onRetry, notices, onShow }: SaveNoticesControlProps) {
    const [open, setOpen] = useState(false);
    useAdjustOnChange([notices], () => { if (!notices.length) setOpen(false); });
    // Anchor for the portalled save-notices panel. It used to be a plain
    // `absolute right-0 top-full` child of the pill's wrapper — the one header
    // overlay that was not a portal — and the center column's overflow-x-clip
    // cut it off whenever the wrapped header put the pill near the column's
    // left edge. Same cure as every other menu here: AnchoredMenu.
    const anchorRef = useRef<HTMLDivElement>(null);
    const showNotice = (entry: HeaderNotice) => {
        if (!entry.target) return;
        onShow(entry.target);
        setOpen(false);
    };
    return (
        <>
            {/* A failed save may give way (its sentence truncates, the tooltip keeps it); "n to check" folds
                to the icon and the number instead, so it never shrinks under its own content. */}
            <div className={`flex empty:hidden ${status === 'error' ? 'min-w-0 @max-[44rem]/edhead:min-w-fit' : 'shrink-0'}`} ref={anchorRef}>
                <SaveNoticeCapsule
                    status={status}
                    error={error}
                    errorKind={errorKind}
                    onRetry={onRetry}
                    noticeCount={notices.length}
                    noticesOpen={open}
                    onToggleNotices={() => setOpen((o) => !o)}
                />
            </div>
            <SaveNoticesPanel
                open={open}
                anchorRef={anchorRef}
                notices={notices}
                onShow={showNotice}
                onClose={() => setOpen(false)}
            />
        </>
    );
}

interface PublishPillProps {
    publishState: PublishState;
    pillStatus: string;
    isManaged: boolean;
    disabled: boolean;
    onPublish: () => void;
}

/**
 * A builder does not publish: in the place of the pill, one line that the owner does. Where the
 * View-as capsule (which names the builder) folds away (<@4xl, the editing view with its panes), a
 * "Builder" capsule takes its place, so every view says who the person is here. Below 44rem only the
 * capsule stays; the sentence is its tooltip and name. The builder has no publish pill, so both fit
 * in the row the pill would take (EditorHeader's fit stages).
 */
export function OwnerPublishes() {
    const { t } = useTranslation();
    const sentence = t('studio_builders.owner_publishes', 'The owner publishes this app');
    return (
        <span className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-xs text-[var(--text-tertiary)]" data-testid="owner-publishes" title={sentence}>
            <span className="hidden h-8 items-center rounded-[10px] border px-3 font-semibold border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-primary)] @max-4xl/edhead:inline-flex" data-testid="builder-capsule">
                {t('studio_builders.role_builder', 'Builder')}
            </span>
            <span className="@max-[44rem]/edhead:sr-only">{sentence}</span>
        </span>
    );
}

/** Publish — the shared split pill: status word | the one next action. */
export function PublishPill({ publishState, pillStatus, isManaged, disabled, onPublish }: PublishPillProps) {
    const { t } = useTranslation();
    const publishTitle = isManaged || publishState === 'unknown'
        ? t('app_studio.header.publish_unknown_title', 'Choose who can use this app')
        : publishState === 'behind'
            ? t('app_studio.header.publish_behind_title', 'The version people use is older than what you see here — publish to make these changes live.')
            : t('app_studio.header.publish_current_title', 'Everything on this canvas is live.');
    const publishLabel = publishState === 'behind' && !isManaged
        ? t('app_studio.header.publish_changes', 'Publish changes')
        : t('app_studio.header.publish', 'Publish');
    return (
        <StatusActionPill
            status={pillStatus}
            containerName="edhead"
            className="shrink-0"
            testId="publish-pill"
            action={{
                label: publishLabel,
                ariaLabel: publishLabel,
                icon: UploadCloud,
                onClick: onPublish,
                disabled,
                title: publishTitle,
                primary: publishState !== 'current',
            }}
        />
    );
}

/**
 * Next to the publish pill: a publication that waits for its check ("Check runs · 2 of 5"), or one
 * that did not go through ("Not published", the sentence why as its tooltip; it opens the dialog).
 * Its words fold away at narrow widths like the pill's, so the row never wraps.
 */
export function PendingPublicationBadge({ pending, onOpen }: { pending: PendingPublication; onOpen: () => void }) {
    const { t } = useTranslation();
    const { status, round, following } = pending;
    const sentence = status ? sayMsg(t, status.msg, status.text) : t('studio_golive.waiting_running', 'The check runs. The app is published by itself as soon as it is green.');
    const words = 'whitespace-nowrap @max-4xl/edhead:sr-only';
    const chip = 'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-default)] px-2 py-1 text-xs text-[var(--text-secondary)]';
    if (following) {
        return (
            <span className={chip} title={sentence} role="status" data-testid="publish-pending">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span className={words}>
                    {round?.total
                        ? t('studio_golive.header_check_progress', 'Check runs · {done} of {total}', { done: round.done, total: round.total })
                        : t('studio_golive.header_check_runs', 'Check runs')}
                </span>
            </span>
        );
    }
    if (status?.state !== 'refused') return null;
    return (
        <button type="button" className={`${chip} hover:bg-[var(--bg-card-hover)]`} title={sentence} onClick={onOpen} data-testid="publish-refused">
            <AlertCircle className="h-3.5 w-3.5 text-[var(--warning-ink)]" aria-hidden="true" />
            <span className={words}>{t('studio_golive.header_not_published', 'Not published')}</span>
            <span className="sr-only">{sentence}</span>
        </button>
    );
}
