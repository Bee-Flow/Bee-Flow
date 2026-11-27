import { useQuery } from '@tanstack/react-query';
import { UserPlus, X } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import * as api from '@/api/meetingSharingApi';
import useTranslation from '@/hooks/useTranslation';
import type { MeetingPerson } from '@/api/meetingSharingApi';

interface MeetingPeopleSectionProps {
    meetingId: string;
    people: readonly MeetingPerson[];
    saving: boolean;
    onChange: (next: MeetingPerson[]) => void;
}

/**
 * "Specific people" inside the meeting's visibility panel: the colleagues
 * who can read the note by name. An import (Teams, Google Meet) fills it with
 * the invited colleagues; the owner removes anyone with one click and adds a
 * colleague by name. Names only, never an e-mail address.
 */
export default function MeetingPeopleSection({ meetingId, people, saving, onChange }: MeetingPeopleSectionProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const needle = useDeferredValue(query.trim());
    const search = useQuery<MeetingPerson[]>({
        queryKey: ['meetingNotes', 'colleagues', meetingId, needle],
        enabled: needle.length >= 2,
        staleTime: 30_000,
        retry: false,
        queryFn: ({ signal }) => api.searchMeetingColleagues(meetingId, needle, signal),
    });
    const taken = new Set(people.map((p) => p.id));
    const hits = (search.data || []).filter((p) => !taken.has(p.id));

    return (
        <div className="border-t border-[var(--border-default)]" data-testid="visibility-people">
            <div className="px-4 pt-2 pb-1 text-[11px] uppercase tracking-wide text-[var(--text-tertiary)]">
                {t('meeting_notes.people_title', 'Specific people')}
            </div>
            {people.length === 0 ? (
                <div className="px-4 pb-1 text-xs text-[var(--text-tertiary)]">
                    {t('meeting_notes.people_none', 'Nobody else yet. Add a colleague by name.')}
                </div>
            ) : (
                <ul className="max-h-36 overflow-y-auto pb-1">
                    {people.map((p) => (
                        <li key={p.id} className="flex items-center gap-2 px-4 py-1 text-sm text-[var(--text-primary)]">
                            <span className="flex-1 truncate">{p.name}</span>
                            <button
                                type="button"
                                disabled={saving}
                                onClick={() => onChange(people.filter((x) => x.id !== p.id))}
                                aria-label={t('meeting_notes.people_remove', 'Remove {name}', { name: p.name })}
                                title={t('meeting_notes.people_remove', 'Remove {name}', { name: p.name })}
                                className="p-1 rounded hover:bg-[var(--bg-secondary)] text-[var(--text-tertiary)] disabled:opacity-50"
                            >
                                <X size={13} aria-hidden="true" />
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            <div className="px-4 pb-3 pt-1">
                <label className="flex items-center gap-2 rounded-lg border border-[var(--border-default)] px-2 py-1">
                    <UserPlus size={13} aria-hidden="true" className="text-[var(--text-tertiary)]" />
                    <span className="sr-only">{t('meeting_notes.people_add', 'Add a colleague')}</span>
                    <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={t('meeting_notes.people_add_ph', 'Add a colleague by name…')}
                        className="flex-1 bg-transparent outline-none text-xs text-[var(--text-primary)]"
                    />
                </label>
                {needle.length >= 2 && (
                    <ul className="mt-1 max-h-32 overflow-y-auto" data-testid="visibility-people-results">
                        {hits.map((p) => (
                            <li key={p.id}>
                                <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => { setQuery(''); onChange([...people, p]); }}
                                    className="w-full text-left px-2 py-1 text-sm rounded hover:bg-[var(--bg-secondary)] text-[var(--text-primary)]"
                                >
                                    {p.name}
                                </button>
                            </li>
                        ))}
                        {search.isSuccess && hits.length === 0 && (
                            <li className="px-2 py-1 text-xs text-[var(--text-tertiary)]">{t('meeting_notes.people_no_match', 'No colleague with that name.')}</li>
                        )}
                    </ul>
                )}
            </div>
        </div>
    );
}
