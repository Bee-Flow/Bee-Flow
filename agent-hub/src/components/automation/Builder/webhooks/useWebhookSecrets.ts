import { useCallback, useEffect, useRef, useState } from 'react';
import { copyText } from '@/utils/copyText';
import useTranslation from '@/hooks/useTranslation';
import { buildCurlSnippet, buildTokenCurlSnippet, isHeaderToken, webhookUrl } from './webhookExamples';
import type { Webhook } from './useWebhooks';

/** One-time credentials stay separate from list metadata, never in a query cache.
 * At most one credential is visible, only after an explicit click, for 30 seconds. */
export default function useWebhookSecrets(report: (message: string | null) => void) {
    const { t } = useTranslation();
    const [revealedSecrets, setSecrets] = useState<Record<string, string>>({});
    const [shown, setShown] = useState<string | null>(null);
    const [copied, setCopied] = useState<string | null>(null);
    const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        if (!shown) return;
        const mask = () => setShown(null);
        const timer = setTimeout(mask, 30_000);
        document.addEventListener('visibilitychange', mask);
        return () => {
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', mask);
        };
    }, [shown]);
    useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);

    const rememberSecret = (id: string, secret: string) => {
        setSecrets(prev => ({ ...prev, [id]: secret }));
        setShown(null);
    };

    const keepSecrets = useCallback((ids: string[]) => {
        const live = new Set(ids);
        setSecrets(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => live.has(id))));
        setShown(prev => prev && live.has(prev) ? prev : null);
    }, []);

    const copy = async (text: string, key: string) => {
        try {
            await copyText(text);
            setCopied(key);
            if (copyTimer.current) clearTimeout(copyTimer.current);
            copyTimer.current = setTimeout(() => setCopied(null), 1800);
            report(null);
        } catch {
            report(t('automation_webhook_log.copy_failed', 'Could not copy. Select the text and copy it manually.'));
        }
    };
    const copyCurl = (row: Webhook) => {
        const secret = revealedSecrets[row.id];
        if (!secret) return;
        const template = isHeaderToken(row) ? buildTokenCurlSnippet : buildCurlSnippet;
        return copy(template(webhookUrl(row), secret), `curl-${row.id}`);
    };
    const visibleSecretIds: Record<string, boolean> = shown ? { [shown]: true } : {};
    return {
        revealedSecrets, visibleSecretIds, copied, rememberSecret, keepSecrets,
        toggleReveal: (id: string) => setShown(prev => prev === id ? null : id),
        copyUrl: (row: Webhook) => copy(webhookUrl(row), row.id),
        copySecret: (id: string, secret: string) => copy(secret, `secret-${id}`),
        copyCurl,
    };
}
