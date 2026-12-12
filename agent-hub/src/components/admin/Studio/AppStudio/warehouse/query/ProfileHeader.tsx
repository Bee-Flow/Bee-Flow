/**
 * The head of one column of the preview grid: its name, its type, how full it is and how many
 * different values it holds, and, for a person column, its kind. Shared by the source wizard and
 * panel, and later by the model table and the query editor.
 */
import useTranslation from '@/hooks/useTranslation';
import { Tag } from '@/ui/Tag';
import { personalKindText, typeText } from '../sourcesModel';

export interface ColumnProfile {
    key: string;
    type?: string;
    /** Rows that hold a value, of `rows`. */
    filled?: number;
    distinct?: number;
    rows?: number;
    /** A person column: its kind (name, email, …; "unchecked" when the scan could not check it). */
    personal?: string;
    keyCandidate?: boolean;
    cursorCandidate?: boolean;
}

function filledPercent(p: ColumnProfile): number | null {
    if (p.filled === undefined || !p.rows) return null;
    return Math.round((p.filled / p.rows) * 100);
}

export default function ProfileHeader({ profile }: { profile: ColumnProfile }) {
    const { t } = useTranslation();
    const pct = filledPercent(profile);
    const facts = [
        profile.type ? typeText(profile.type, t) : null,
        pct !== null ? t('studio_warehouse.grid.filled', '{n}% filled', { n: pct }) : null,
        profile.distinct !== undefined ? t('studio_warehouse.grid.distinct', '{n} different', { n: profile.distinct }) : null,
    ].filter(Boolean).join(' · ');
    return (
        <div className="flex min-w-[8rem] flex-col gap-0.5 text-left">
            <span className="truncate text-xs font-medium text-[var(--text-primary)]">{profile.key}</span>
            {facts ? <span className="text-[10px] font-normal text-[var(--text-secondary)]">{facts}</span> : null}
            <span className="flex flex-wrap gap-1">
                {profile.personal ? <Tag label={t('studio_warehouse.grid.personal', 'Personal: {kind}', { kind: personalKindText(profile.personal, t) })} /> : null}
                {profile.keyCandidate ? <Tag label={t('studio_warehouse.grid.key_candidate', 'Could identify a row')} /> : null}
                {profile.cursorCandidate ? <Tag label={t('studio_warehouse.grid.cursor_candidate', 'Could be the change column')} /> : null}
            </span>
        </div>
    );
}
