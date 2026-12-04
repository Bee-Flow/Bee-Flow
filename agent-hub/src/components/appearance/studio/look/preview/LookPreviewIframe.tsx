import { Loader2, AlertTriangle, RotateCw, LogIn } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildPreviewUrl } from './previewSurfaces';
import { useTranslation } from '@/hooks/useTranslation';
import type { PreviewSurface } from './previewSurfaces';
import type { DraftPayload } from '../useLookForm';
import { logger } from '@/utils/logger';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { ALERT_ERROR } from '@/components/mcpLibrary/ui';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';

type PreviewStatus = 'loading' | 'ready' | 'timeout' | 'session-expired';

interface Props {
    surface: PreviewSurface;
    draftPayload: DraftPayload | null;
    onReload?: () => void;
}

const READY_TIMEOUT_MS = 8000;
const BROADCAST_DEBOUNCE_MS = 50;

/**
 * Same-origin iframe wrapper for one preview surface. Owns the initial URL
 * (theme encoded as ?t=), the ready handshake, the debounced postMessage
 * broadcaster, session-expired detection, and the loading/error overlays.
 *
 * Re-keyed on surface change so each surface gets a fresh mount — we don't
 * navigate within a single iframe to avoid leaking React state.
 */
export default function LookPreviewIframe({ surface, draftPayload, onReload }: Props) {
    const { t } = useTranslation();
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const versionRef = useRef(0);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const readyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [status, setStatus] = useState<PreviewStatus>('loading');
    const [errorMsg, setErrorMsg] = useState('');
    const [reloadKey, setReloadKey] = useState(0);

    const initialUrl = useMemo(
        () => buildPreviewUrl(surface, draftPayload),
        // The URL is rebuilt only on surface/reload; slider drags reach the iframe by postMessage
        [surface.id, reloadKey],
    );

    // Broadcaster: pipe every draft change into the iframe (debounced 50ms).
    useEffect(() => {
        if (status !== 'ready') return undefined;
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => {
            const iframe = iframeRef.current;
            if (!iframe || !iframe.contentWindow) return;
            versionRef.current += 1;
            try {
                iframe.contentWindow.postMessage(
                    { type: 'beeflow:theme:apply', version: versionRef.current, theme: draftPayload },
                    window.location.origin,
                );
            } catch (e) {
                console.warn('[Look] postMessage failed:', e);
            }
        }, BROADCAST_DEBOUNCE_MS);
        return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
    }, [draftPayload, status]);

    // Handshake + error listener.
    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            if (event.origin !== window.location.origin) return;
            const data = event.data;
            if (!data || typeof data !== 'object') return;
            if (event.source !== iframeRef.current?.contentWindow) return;
            if (data.type === 'beeflow:theme:ready') {
                setStatus('ready');
                if (readyTimerRef.current) clearTimeout(readyTimerRef.current);
            } else if (data.type === 'beeflow:theme:error') {
                setErrorMsg(data.message || 'Preview reported an error');
            }
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
         
    }, [reloadKey, surface.id]);

    useAdjustOnChange([reloadKey, surface.id], () => { setStatus('loading'); setErrorMsg(''); });
    useEffect(() => {
        versionRef.current = 0;
        if (readyTimerRef.current) clearTimeout(readyTimerRef.current);
        readyTimerRef.current = setTimeout(
            () => setStatus((s: PreviewStatus) => (s === 'loading' ? 'timeout' : s)),
            READY_TIMEOUT_MS,
        );
        return () => { if (readyTimerRef.current) clearTimeout(readyTimerRef.current); };
    }, [reloadKey, surface.id]);

    // Same-origin: detect session expiry by reading the iframe's pathname.
    const handleLoad = () => {
        try {
            const path = iframeRef.current?.contentWindow?.location?.pathname || '';
            if (path.startsWith('/login')) setStatus('session-expired');
        } catch (err) { logger.debug('cross-origin — ignore', err); }
    };

    const retry = () => {
        setReloadKey((k: number) => k + 1);
        onReload?.();
    };

    return (
        <div className="relative h-full w-full bg-[var(--ui-bg-subtle)]">
            <iframe
                key={`${surface.id}:${reloadKey}`}
                ref={iframeRef}
                src={initialUrl}
                title={`Preview: ${surface.label}`}
                onLoad={handleLoad}
                className="w-full h-full border-0 bg-[var(--bg-primary)]"
            />

            {status === 'loading' && (
                <Overlay>
                    <Loader2 className="size-6 animate-spin text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <p className={cx('m-0 mt-3 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('appearance.look_preview_iframe_loading_value_preview', 'Loading {value} preview…', { value: surface.label.toLowerCase() })}
                    </p>
                </Overlay>
            )}

            {status === 'timeout' && (
                <Overlay>
                    <AlertTriangle className="size-6 text-[var(--ui-warning)]" aria-hidden="true" />
                    <p className={cx('m-0 mt-3 max-w-xs text-center text-[var(--ui-text)]', TEXT_MD)}>
                        {t('appearance.look_preview_iframe_preview_took_longer_than_8_seconds_to', 'Preview took longer than 8 seconds to load.')}
                    </p>
                    <RetryButton onClick={retry} />
                </Overlay>
            )}

            {status === 'session-expired' && (
                <Overlay>
                    <LogIn className="size-6 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <p className={cx('m-0 mt-3 max-w-xs text-center text-[var(--ui-text)]', TEXT_MD)}>
                        {t('appearance.look_preview_iframe_sign_in_expired_inside_the_preview', 'Sign-in expired inside the preview. Sign back in and reload.')}
                    </p>
                    <RetryButton onClick={retry} />
                </Overlay>
            )}

            {errorMsg && status === 'ready' && (
                <div
                    className={`absolute left-2 right-2 top-2 ${ALERT_ERROR}`}
                >
                    <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                    <span>{errorMsg}</span>
                </div>
            )}
        </div>
    );
}

function Overlay({ children }: { children: React.ReactNode }) {
    return (
        <div
            className="absolute inset-0 flex flex-col items-center justify-center bg-[var(--ui-bg-surface)]"
        >
            {children}
        </div>
    );
}

function RetryButton({ onClick }: { onClick: () => void }) {
    const { t } = useTranslation();
    return (
        <Button icon={RotateCw} onClick={onClick} className="mt-4">
            {t('appearance.look_preview_iframe_reload_preview', 'Reload preview')}
        </Button>
    );
}
