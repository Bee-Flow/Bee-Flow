// Read only / read and write, as two radio buttons, with an optional line on what the choice means.

import useTranslation from '@/hooks/useTranslation';
import type { DriveAccess } from '@/api/queries/driveFolders';
import { HINT_TEXT } from '../driveUi';

const OPTION = 'inline-flex items-center gap-2 min-h-9 pointer-coarse:min-h-11 pr-3 text-[13px] text-[var(--text-primary)] cursor-pointer';

interface Props {
    name: string;
    legend: string;
    value: DriveAccess;
    disabled?: boolean;
    /** What the choice means, under it. */
    hint?: string;
    onChange: (next: DriveAccess) => void;
}

export default function AccessChoice({ name, legend, value, disabled, hint, onChange }: Props) {
    const { t } = useTranslation();
    return (
        <fieldset className="m-0 border-0 p-0" disabled={disabled}>
            <legend className="mb-0.5 p-0 text-[12.5px] font-medium text-[var(--text-secondary)]">{legend}</legend>
            <div className="flex flex-wrap gap-x-4">
                {(['read', 'read_write'] as const).map((a) => (
                    <label key={a} className={OPTION}>
                        <input type="radio" name={name} value={a} checked={value === a} onChange={() => onChange(a)} className="size-4 accent-[var(--ui-primary)]" />
                        {t(a === 'read' ? 'documents_drives.access.read' : 'documents_drives.access.read_write')}
                    </label>
                ))}
            </div>
            {hint && <p className={HINT_TEXT}>{hint}</p>}
        </fieldset>
    );
}
