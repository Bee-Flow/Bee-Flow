import useTranslation from '@/hooks/useTranslation';
import { SENSITIVE_TYPES } from './sensitiveColumns';
import type { SensitiveStatus } from './sensitiveColumns';

/**
 * The "sensitive" switch of one column, shared by the Studio table editor and the datatable column designer: the value
 * is then stored encrypted. Offered only for the types the server can seal (text, rich text, choices, json).
 */

interface Props {
    type: string | undefined;
    sensitive: boolean;
    onChange: (next: boolean) => void;
    disabled?: boolean;
    status?: SensitiveStatus | null;
}

/** "N values still being converted", or null when the column is done. */
export function ConversionNote({ status }: { status: SensitiveStatus | null | undefined }) {
    const { t } = useTranslation();
    if (!status || !(status.remaining > 0)) return null;
    const key = status.sensitive === false ? 'encryption.sensitive_progress_off' : 'encryption.sensitive_progress_on';
    const fallback = status.sensitive === false
        ? 'Decrypting: {n} values left. This runs in the background.'
        : 'Encrypting: {n} values left. This runs in the background.';
    return (
        <p className="text-[11px] text-[var(--text-secondary)]" role="status" data-sensitive-progress="true">
            {t(key, fallback, { n: status.remaining })}
        </p>
    );
}

export default function SensitiveSwitch({ type, sensitive, onChange, disabled = false, status = null }: Props) {
    const { t } = useTranslation();
    if (!sensitive && !SENSITIVE_TYPES.includes(String(type))) return null;
    return (
        <div className="flex flex-col gap-1" data-sensitive-switch="true">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs text-[var(--text-secondary)]">
                <input type="checkbox" role="switch" className="accent-[var(--accent-primary)]" checked={sensitive} disabled={disabled}
                    onChange={(e) => onChange(e.target.checked)} />
                {t('encryption.sensitive_label', 'Sensitive (store encrypted)')}
            </label>
            <span className="ml-5 text-[11px] text-[var(--text-tertiary)]">
                {t('encryption.sensitive_hint', 'The value is stored encrypted. Exact filters still work. Sorting, range filters and totals are not available. The server can read the values only if automations are allowed for this scope.')}
            </span>
            <div className="ml-5"><ConversionNote status={status} /></div>
        </div>
    );
}
