// The output-token cap of a tier (standard or custom). Empty means "the model's
// maximum" and is stored as 0; the server resolves it per model and holds every
// number to the model's own ceiling (server/core/llm/outputBudget.mts). The
// selected model's ceiling, when the server knows it, is shown and bounds the
// input.
import { useId } from 'react';
import { Field } from '@/components/shared/SettingsList';
import { TextField } from '@/ui/fields';
import { useTranslation } from '@/hooks/useTranslation';
import type { CatalogModel } from './tierTypes';

/** The stored value that means "the model's maximum". */
const MODEL_MAX_TOKENS = 0;

/** The upper bound of the input when the model's ceiling is unknown. */
const FALLBACK_INPUT_MAX = 131072;

/** The model's output ceiling as the server stamped it on the model list, or null. */
export function modelMaxOutput(models: readonly CatalogModel[], modelId: string | undefined): number | null {
    if (!modelId) return null;
    const v = models.find(m => m.id === modelId)?.maxOutput;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

/** What the admin typed, as the value to store: empty is the model maximum, garbage changes nothing. */
export function parseMaxTokens(text: string): number | null {
    if (text.trim() === '') return MODEL_MAX_TOKENS;
    const n = Number.parseInt(text, 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
}

interface MaxTokensFieldProps {
    /** The stored value; undefined when the tier never set one. */
    value: number | undefined;
    /** What the server uses while `value` is undefined. */
    defaultValue: number;
    /** The selected model's output ceiling, when known. */
    modelMax: number | null;
    onChange: (value: number) => void;
}

export default function MaxTokensField({ value, defaultValue, modelMax, onChange }: MaxTokensFieldProps) {
    const { t } = useTranslation();
    const id = useId();
    const shown = value === undefined ? defaultValue : value;
    const hint = modelMax
        ? t('output_limit.max_hint_known', 'Empty = model maximum ({max} for this model). Default: {n}.', { max: modelMax.toLocaleString(), n: defaultValue.toLocaleString() })
        : t('output_limit.max_hint', 'Empty = model maximum. Default: {n}.', { n: defaultValue.toLocaleString() });
    return (
        <Field label={t('admin_ai_config.tier_max_tokens', 'Max Tokens')} htmlFor={id} hint={hint}>
            <TextField
                id={id}
                type="number"
                value={shown === MODEL_MAX_TOKENS ? '' : shown}
                placeholder={t('output_limit.max_placeholder', 'Model maximum')}
                onChange={e => {
                    const next = parseMaxTokens(e.target.value);
                    if (next !== null) onChange(next);
                }}
                min={0} max={modelMax ?? FALLBACK_INPUT_MAX} step={256}
                className="w-full"
            />
        </Field>
    );
}
