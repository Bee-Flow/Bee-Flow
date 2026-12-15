import type React from 'react';
import type { TFn } from '../../nodes/nodeProps';
import { useTranslation } from '@/hooks/useTranslation';

// "Ask this only once per run" — the tick shared by the integration_action and
// http_request editors, and the caller-side answer to whether it is available.

/** The catalog's entry for an integration action, as far as askOnce reads it. */
interface AskOnceAction {
    askOnceable?: boolean;
    sideEffect?: boolean;
}

interface AskOnceAvailability {
    disabled: boolean;
    disabledReason: string | null;
}

/** The slice of the step draft this row reads: `askOnce` is a flag or `{ acrossRuns, ttlSeconds }`. */
interface AskOnceDraft {
    askOnce?: boolean | { acrossRuns?: boolean; ttlSeconds?: number | string };
    [key: string]: unknown;
}

interface AskOnceRowProps {
    draft: AskOnceDraft;
    set: (key: string, value: unknown) => void;
    disabled?: boolean;
    disabledReason?: string | null;
    label?: string;
    /** The sentence under the tick when the row is not disabled. Defaults to the app-action wording. */
    description?: string;
    /** Wording of the second tick ("keep the answer for later runs") and what it stores. */
    acrossRunsLabel?: string;
    acrossRunsDescription?: string;
}

/**
 * "Ask this only once per run" — off unless ticked.
 *
 * CATALOG-FREE ON PURPOSE. It used to read `action.askOnceable` straight out of
 * builderCatalog, which meant only an integration_action could render it. The
 * http_request step has the same setting and no catalog entry at all, so the
 * caller now decides whether the tick is available and SAYS WHY — see
 * askOnceAvailability below and the http_request block in HttpRequestFields.
 *
 * The disabled REASON matters as much as the toggle. isSideEffect is
 * fail-closed, so every unlisted mcp_* and cint_* READ would otherwise be
 * disabled with "this action is a write", which is simply untrue.
 *
 * The word "cache" is deliberately absent from the label. In this product
 * "reuse" already means a reusable sub-flow (automations.node.call_layer.help),
 * a concept that suffers four names already; a fifth overload is not
 * affordable. cache/caching/ttl/memo live in search keywords only — the same
 * trick stepPalette uses for "cron".
 */
/**
 * Whether an integration_action may reuse its answer, and — when it may not —
 * the honest sentence saying why.
 *
 * `askOnceable === undefined` means the catalog has not said (an older server,
 * or an action it does not know): do not claim either way, leave the toggle
 * usable and let the validator have the last word.
 */
function askOnceAvailability(action: AskOnceAction | null | undefined, appLabel: string | null, t: TFn): AskOnceAvailability {
    const askOnceable = action ? action.askOnceable : undefined;
    const isWrite = action ? action.sideEffect === true : false;
    if (askOnceable !== false) return { disabled: false, disabledReason: null };
    return {
        disabled: true,
        disabledReason: isWrite
            ? t('automations.ask_once_row.cannot_write', 'This action changes something in {app}, so its answer cannot be reused.',
                { app: appLabel || t('automations.ask_once_row.app_fallback', 'the app') })
            : t('automations.ask_once_row.fresh_read', 'This look-up is checked fresh every time because the data or your access can change.'),
    };
}

function reuseOptions(value: AskOnceDraft['askOnce'], set: AskOnceRowProps['set']) {
    // The two are stored on ONE field so a definition cannot claim to reuse
    // between runs while not reusing within one: `askOnce: true` is the plain
    // tick, `{ acrossRuns: true }` is the tick plus the wider promise.
    const acrossRuns = !!(value && typeof value === 'object' && value.acrossRuns);
    // A ttlSeconds the definition already carries must survive this tick. No
    // editor writes one — the AI builder and hand-edited definitions do — and
    // now that the form actually persists askOnce, collapsing to a bare `true`
    // here would silently delete the author's own reuse window.
    const ttl = (value && typeof value === 'object' && Number.isFinite(Number(value.ttlSeconds)))
        ? { ttlSeconds: Number(value.ttlSeconds) }
        : null;
    const setAcrossRuns = (checked: boolean) => {
        if (checked) return set('askOnce', { acrossRuns: true, ...(ttl || {}) });
        return set('askOnce', ttl ? { ...ttl } : true);
    };
    return { acrossRuns, setAcrossRuns };
}

function AskOnceRow({ draft, set, disabled = false, disabledReason = null, label, description, acrossRunsLabel, acrossRunsDescription }: AskOnceRowProps) {
    const { t } = useTranslation();
    const on = !!draft.askOnce;
    // Allow clearing a stale selection, even if it can no longer be enabled.
    const unavailable = disabled && !on;
    // Shown whether or not the tick is disabled. It used to be
    // disabled-only, which silently swallowed the caution a WRITE method
    // now carries: the tick is enabled there on purpose, and the sentence
    // explaining what a cache hit costs is exactly the part the author
    // needs to read BEFORE ticking it.
    const reason = disabledReason;

    const { acrossRuns, setAcrossRuns } = reuseOptions(draft.askOnce, set);

    return (
        <div className="pt-1 space-y-1.5">
            <label className="flex items-start gap-2 text-xs text-[var(--text-primary)]">
                <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={on}
                    disabled={unavailable}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => set('askOnce', e.target.checked ? true : undefined)}
                />
                <span>
                    <span className="font-medium">{label || t('automations.ask_once_row.once', 'Ask this app only once per run')}</span>
                    <span className="block text-[var(--text-secondary)]">
                        {reason || description || t('automations.ask_once_row.reuse', 'When this step repeats the same request within a run, the first answer is used again.')}
                        {disabled && on && <span className="block">{t('automations.ask_once_row.remove_setting', 'Turn off this saved setting to remove it.')}</span>}
                    </span>
                </span>
            </label>

            {/* Only offered once the first is on: "keep it for the NEXT run"
                is meaningless for a step that asks fresh every time, and a
                nested tick that silently does nothing is worse than none. */}
            {on && !disabled && (
                <label className="flex items-start gap-2 text-xs pl-5">
                    <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={acrossRuns}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setAcrossRuns(e.target.checked)}
                    />
                    <span>
                        <span className="font-medium">{acrossRunsLabel || t('automations.ask_once_row.and_keep_the_answer_for_later', '…and keep the answer for later runs too')}</span>
                        <span className="block text-[var(--text-secondary)]">
                            {/* Two things a person must be able to see before ticking
                                this: the answer is STORED, and their administrator has
                                the final say. Neither is discoverable from the runtime
                                behaviour — a step that silently asked every time would
                                just look slow. */}
                            {acrossRunsDescription || t('automations.ask_once_row.the_answer_is_stored_encrypted_so', 'The answer is stored, encrypted, so the next run can use it instead of asking again. Your administrator decides whether that is allowed, and for how long; until they turn it on, this step asks every run.')}
                        </span>
                    </span>
                </label>
            )}
        </div>
    );
}

export { askOnceAvailability, AskOnceRow };
