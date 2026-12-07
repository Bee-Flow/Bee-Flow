import { useEffect, useEffectEvent } from 'react';
import { Loader2, Pencil, Globe } from 'lucide-react';
import { PageHeader } from '@/ui/PageHeader';
import { Button } from '@/ui/Button';
import { useWebpageBundleQuery } from '../../api/queries/webpagesPanels';
import WebpagePreview from '../../pages/webpages/WebpagePreview';
import { useTranslation } from '../../hooks/useTranslation';
import type { ExtraFileMeta, PrimaryContent, WebpageRow } from '../../api/webpageEditorTypes';
import type { PreviewSelection } from '../../pages/webpages/preview/usePreviewToken';
import { errorMessage } from '../../utils/caughtError';
import { navigate } from '@/router/history';

interface SideWebpagePanelProps {
    webpageId: string;
    onClose: () => void;
    user?: { id?: string } | null;
    onLoaded?: (webpage: WebpageRow | null) => void;
    onFilesLoaded?: (files: (PrimaryContent & { extraFiles: ExtraFileMeta[] }) | null) => void;
    onSelectionAttach?: (selection: PreviewSelection) => void;
    reloadKey?: number;
    onNavigate?: (page: string) => void;
}

/**
 * Read-only webpage view for the right-hand chat slot. Fetches the webpage
 * once and reuses WebpagePreview for the sandboxed iframe body. Editing
 * lives in Studio › Webpages (Apps only opens a page): the pencil here jumps there.
 */
export default function SideWebpagePanel({
    webpageId,
    onClose,
    user,
    onLoaded,         // (webpage) — metadata-only, fires once on load
    onFilesLoaded,    // ({ html, css, js, extraFiles }) — content snapshot
    onSelectionAttach, // (selection) — user highlighted text in the preview
    reloadKey = 0,    // bump to force a refetch (e.g. after AI edits)
    onNavigate,       // (page) — same shape as App.jsx's navigateToPage
}: SideWebpagePanelProps) {
    const { t } = useTranslation();
    const bundle = useWebpageBundleQuery(webpageId, reloadKey);
    // Tell the parent about each answer once. useEffectEvent reads the latest callbacks without making
    // them dependencies: parents pass inline arrows, and listing them would re-fire on every render.
    const announce = useEffectEvent(() => {
        if (bundle.isError) {
            if (typeof onLoaded === 'function') onLoaded(null);
            if (typeof onFilesLoaded === 'function') onFilesLoaded(null);
            return;
        }
        const data = bundle.data;
        if (typeof onLoaded === 'function' && data?.webpage) onLoaded(data.webpage);
        if (typeof onFilesLoaded === 'function') {
            onFilesLoaded({
                html: data?.files?.html || '',
                css: data?.files?.css || '',
                js: data?.files?.js || '',
                extraFiles: Array.isArray(data?.extraFiles) ? data.extraFiles : [],
            });
        }
    });
    useEffect(() => {
        if (bundle.isSuccess || bundle.isError) announce();
    }, [bundle.isSuccess, bundle.isError, bundle.dataUpdatedAt, bundle.errorUpdatedAt]);
    const state = {
        loading: bundle.isPending,
        error: bundle.isError ? errorMessage(bundle.error) : null,
        data: bundle.data ?? null,
    };

    const openInEditor = () => {
        if (typeof onNavigate === 'function') {
            onNavigate(`studio/webpages/${webpageId}`);
            return;
        }
        // Without the shell's callback: a move of the router itself (no page load, which inside Nextcloud is a page
        // Nextcloud does not have).
        navigate(`/app/studio/webpages/${webpageId}`);
    };

    const wp = state.data?.webpage;
    const files = state.data?.files || {};
    const isOwner = wp && user?.id && wp.userId === user.id;

    return (
        <div className="flex flex-col h-full bg-[var(--bg-primary)]">
            {/* The header of a document beside the chat (EditorBar): "Close / name", the actions at the right. */}
            <PageHeader
                title={wp?.name || (state.loading ? t('chat_state.side_webpage_loading', 'Loading…') : t('chat_state.side_webpage', 'Webpage'))}
                crumbs={[{ label: t('doc_redesign.bar.close', 'Close'), onClick: onClose }]}
                secondary={isOwner ? (
                    <Button size="sm" variant="secondary" icon={Pencil} onClick={openInEditor} data-testid="side-webpage-edit"
                        aria-label={t('webpages.side_panel.open_in_editor', 'Open in editor')} title={t('webpages.side_panel.open_in_editor', 'Open in editor')}>
                        <span className="max-md:hidden">{t('chat_state.side_webpage_edit', 'Edit')}</span>
                    </Button>
                ) : undefined}
            />

            <div className="flex-1 min-h-0">
                {state.loading && (
                    <div className="h-full flex items-center justify-center">
                        <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-primary)]" />
                    </div>
                )}
                {state.error && (
                    <div className="h-full flex flex-col items-center justify-center text-center px-6">
                        <Globe className="w-8 h-8 mb-3 text-[var(--text-tertiary)]" />
                        <div className="text-sm font-semibold mb-1 text-[var(--text-primary)]">
                            {t('webpages.side_panel.unavailable', 'Webpage unavailable')}
                        </div>
                        <div className="text-xs text-[var(--text-tertiary)]">{state.error}</div>
                    </div>
                )}
                {!state.loading && !state.error && wp && (
                    <WebpagePreview
                        webpageId={wp.id}
                        html={files.html || ''}
                        css={files.css || ''}
                        js={files.js || ''}
                        extraFiles={state.data?.extraFiles || []}
                        extraContents={{}}
                        onSelectionAttach={onSelectionAttach}
                    />
                )}
            </div>
        </div>
    );
}
