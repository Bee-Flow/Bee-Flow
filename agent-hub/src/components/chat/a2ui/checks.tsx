/**
 * The failing `@checks` of a component (the core's evaluateChecks) and the lines that say what is wrong.
 */
import type { A2uiValidationResult } from '@shared/a2ui/index.mjs';
import useTranslation from '@/hooks/useTranslation';

/** Only the failing results, whatever the core hands back. */
export function failingChecks(results: unknown): A2uiValidationResult[] {
    if (!Array.isArray(results)) return [];
    return results.filter((r): r is A2uiValidationResult => !!r && typeof r === 'object' && (r as A2uiValidationResult).valid === false);
}

export function CheckMessages({ id, results, className }: { id: string; results: readonly A2uiValidationResult[]; className: string }) {
    const { t } = useTranslation();
    if (results.length === 0) return null;
    return (
        <div id={id} className="flex flex-col gap-0.5">
            {results.map((r, i) => (
                <p key={`${i}:${r.code ?? ''}`} className={`m-0 ${className}`}>
                    {r.message || t('chat_a2ui.check_failed', 'Check this value.')}
                </p>
            ))}
        </div>
    );
}
