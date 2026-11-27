import { useState } from 'react';
import {
    BELL_NOTIFICATION_EVENTS, PROJECT_NOTIFICATION_EVENTS, useNotificationPrefs, useSetNotificationPrefs,
    type NotificationChannel, type NotificationEvent, type NotificationPrefs, type NotificationPrefsPatch,
} from '../../api/queries/notificationPrefs';
import SaveStatus from '../../components/shared/SaveStatus';
import Toggle from '../../components/shared/Toggle';
import { useTranslation, type TranslateFn } from '../../hooks/useTranslation';

function eventLabels(t: TranslateFn): Record<NotificationEvent, string> {
    return {
        chat_mention: t('project_collab.prefs.event.chat_mention', 'Mentioned in a team chat'),
        comment_mention: t('project_collab.prefs.event.comment_mention', 'Mentioned in a comment'),
        added: t('project_collab.prefs.event.added', 'Added to a project'),
        role_changed: t('project_collab.prefs.event.role_changed', 'My role in a project changed'),
        removed: t('project_collab.prefs.event.removed', 'Removed from a project'),
        left: t('project_collab.prefs.event.left', 'A member left my project'),
        owner_changed: t('project_collab.prefs.event.owner_changed', 'Project ownership changed'),
        task_assigned: t('project_collab.prefs.event.task_assigned', 'A task was given to me'),
        cowork_done: t('shell_nav.notif_event_cowork_done', 'A Cowork assignment is done'),
        cowork_needs_input: t('shell_nav.notif_event_cowork_needs_input', 'Cowork needs your answer'),
        approval_requested: t('shell_nav.notif_event_approval_requested', 'An approval waits for you'),
        meeting_ready: t('shell_nav.notif_event_meeting_ready', 'A meeting note is ready'),
    };
}

interface GroupProps {
    title: string;
    events: readonly NotificationEvent[];
    channels: Array<[NotificationChannel, string]>;
    labels: Record<NotificationEvent, string>;
    prefs: NotificationPrefs;
    onChange: (patch: NotificationPrefsPatch) => void;
    eventHeading: string;
}

/** One table of switches: an event per row, a channel per column. */
function EventGroup({ title, events, channels, labels, prefs, onChange, eventHeading }: GroupProps) {
    return (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] overflow-x-auto">
            <table className="w-full text-sm">
                <caption className="px-5 pt-3 text-left text-[13px] font-semibold text-[var(--text-primary)]">{title}</caption>
                <thead>
                    <tr className="text-left text-[11px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
                        <th scope="col" className="px-5 py-3 font-semibold">{eventHeading}</th>
                        {channels.map(([channel, label]) => (
                            <th key={channel} scope="col" className="px-3 py-3 w-24 text-center font-semibold">{label}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {events.map((event) => (
                        <tr key={event} className="border-t border-[var(--border-subtle)]" data-testid={`notification-row-${event}`}>
                            <th scope="row" className="px-5 py-3 text-left font-normal text-[var(--text-primary)]">{labels[event]}</th>
                            {channels.map(([channel, label]) => (
                                <td key={channel} className="px-3 py-3 text-center">
                                    <Toggle
                                        checked={prefs[channel][event] !== false}
                                        onChange={(next) => onChange({ [channel]: { [event]: next } })}
                                        ariaLabel={`${labels[event]}: ${label}`}
                                    />
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/**
 * Settings → Notifications: what I am told about. Cowork, approvals and
 * meeting notes ring the bell; project events come by bell and by e-mail (shown
 * where projects are on). One switch per event and channel, saved the moment
 * it moves (only that switch goes to the server).
 */
export default function NotificationsSection({ showProjects = true }: { showProjects?: boolean }) {
    const { t } = useTranslation();
    const query = useNotificationPrefs();
    const save = useSetNotificationPrefs();
    const [savedAt, setSavedAt] = useState<Date | null>(null);

    const labels = eventLabels(t);
    const bell: [NotificationChannel, string] = ['bell', t('project_collab.prefs.bell', 'Bell')];
    const email: [NotificationChannel, string] = ['email', t('project_collab.prefs.email', 'E-mail')];
    const prefs = query.data;
    const saveState = save.isPending ? 'saving' : save.isError ? 'error' : save.isSuccess ? 'saved' : 'idle';
    const onChange = (patch: NotificationPrefsPatch) => save.mutate(patch, { onSuccess: () => setSavedAt(new Date()) });
    const eventHeading = t('project_collab.prefs.event', 'What happened');

    return (
        <div className="space-y-4" data-testid="notification-prefs">
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <h2 className="text-lg font-semibold text-[var(--text-primary)] m-0">{t('shell_nav.notif_title', 'Notifications')}</h2>
                    <p className="text-sm text-[var(--text-secondary)] m-0 mt-1">
                        {t('shell_nav.notif_help', 'Choose what you hear about in the bell, and for projects also by e-mail. You can also mute a single project in its settings.')}
                    </p>
                </div>
                <SaveStatus saveState={saveState} lastSavedAt={savedAt} onRetry={undefined} />
            </div>
            {query.isError && (
                <p role="alert" className="text-sm text-[var(--error-ink)] m-0" data-testid="notification-prefs-error">
                    {t('project_collab.prefs.load_failed', 'Could not load your notification preferences.')}
                </p>
            )}
            {save.isError && (
                <p role="alert" className="text-sm text-[var(--error-ink)] m-0" data-testid="notification-prefs-save-error">
                    {t('project_collab.prefs.save_failed', 'Could not save that change. Please try again.')}
                </p>
            )}
            {prefs && (
                <>
                    <EventGroup
                        title={t('shell_nav.notif_group_work', 'Cowork, approvals and meetings')}
                        events={BELL_NOTIFICATION_EVENTS} channels={[bell]}
                        labels={labels} prefs={prefs} onChange={onChange} eventHeading={eventHeading}
                    />
                    {showProjects && (
                        <EventGroup
                            title={t('shell_nav.notif_group_projects', 'Projects')}
                            events={PROJECT_NOTIFICATION_EVENTS} channels={[bell, email]}
                            labels={labels} prefs={prefs} onChange={onChange} eventHeading={eventHeading}
                        />
                    )}
                </>
            )}
        </div>
    );
}
