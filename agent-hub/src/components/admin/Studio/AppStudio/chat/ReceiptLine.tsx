import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { receiptOf, receiptSeconds } from '@/hooks/appBuilderStream/receipt';

/**
 * The line under an answer of the assistant in the Data area: tokens in and out and the time it
 * took; the title adds the cached tokens and the tool calls. Nothing for an answer without a
 * receipt (every answer outside the Data area).
 */
export default function ReceiptLine({ receipt }: { receipt: unknown }): ReactNode {
    const { t } = useTranslation();
    const r = receiptOf(receipt);
    if (!r) return null;
    const vars = {
        input: r.inputTokens.toLocaleString(),
        output: r.outputTokens.toLocaleString(),
        cached: r.cachedTokens.toLocaleString(),
        calls: r.toolCalls,
        seconds: receiptSeconds(r.ms),
    };
    return (
        <div
            data-testid="data-receipt"
            className="mt-1 px-1 text-[11px] tabular-nums text-[var(--text-tertiary)]"
            title={t('studio_data_receipt.detail', 'Tokens read: {input}, of which {cached} from the cache. Tokens written: {output}. Tool calls: {calls}. Time: {seconds} seconds.', vars)}
        >
            {t('studio_data_receipt.line', '{input} in · {output} out · {seconds} s', vars)}
        </div>
    );
}
