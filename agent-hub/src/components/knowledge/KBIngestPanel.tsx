// Shared KB ingest UI — the "add content" block (mode tab switcher + per-mode
// inputs + File / Drive / Ingest action row) that was duplicated verbatim
// between KnowledgePanel and the since-removed KnowledgeBasesSection. Both fed
// it from their own copy-pasted ingest handlers; those now live in
// useKnowledgeBases, and this panel is the shared view over that hook.
//
// Usage:
//   const kb = useKnowledgeBases({ enableDrive: true, enableAzureInfo: true });
//   <KBIngestPanel kb={kb} />
//
// Drawn with the kit (fields, Checkbox, Button). The mode switches take the
// SegmentedControl's look but stay pressed buttons: no text names the groups
// and this round adds no strings. `fieldBg` is accepted and no longer read:
// the kit's fields sit on the surface colour on any background. Optional
// features can be hidden per consumer via `tabs` / `showFile` / `showDrive` /
// `showSitemap`.

import type React from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import type useKnowledgeBases from '../../hooks/useKnowledgeBases';
import { Button } from '@/ui/Button';
import { Checkbox, FIELD, TextField } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface IngestTab {
    id: string;
    label: string;
}

interface N8nWorkflow {
    id: string;
    name: string;
    slug: string;
}

interface KBIngestPanelProps {
    kb: ReturnType<typeof useKnowledgeBases>;
    /** No longer read (see the header). */
    fieldBg?: string;
    tabs?: IngestTab[];
    showFile?: boolean;
    showDrive?: boolean;
    showSitemap?: boolean;
}

const DEFAULT_TABS: IngestTab[] = [
    { id: 'text', label: '📝 Text' },
    { id: 'url', label: '🌐 URL' },
    { id: 'n8n', label: '⚙️ n8n' },
];

/** The look of the kit's SegmentedControl, for a few pressed buttons. */
const SEGMENTS = 'inline-flex max-w-full gap-0.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-0.5';
const segment = (on: boolean) => cx(
    'inline-flex h-8 min-w-0 items-center justify-center rounded-[var(--ui-radius-sm)] px-3 font-medium transition-colors',
    on ? 'bg-[var(--ui-bg-surface)] text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]',
    TEXT_SM, FOCUS_RING,
);

/** A file input dressed as a secondary button (the input stays a real, focusable file picker). */
const FILE_BUTTON = cx(
    'inline-flex h-[var(--ui-height-control)] cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-4 font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]',
    'has-[:focus-visible]:outline-[length:var(--ui-focus-width)] has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[color:var(--ui-focus)]',
    TEXT_MD,
);

function GoogleDriveMark() {
    return (
        <svg className="size-4" viewBox="0 0 87.3 78" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
            <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-20.4 35.3c-.8 1.4-1.2 2.95-1.2 4.5h27.5z" fill="#00ac47" />
            <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.5l5.85 13.8z" fill="#ea4335" />
            <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
            <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
            <path d="m73.4 26.5-10.1-17.5c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 23.5h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
        </svg>
    );
}

export default function KBIngestPanel({
    kb,
    tabs = DEFAULT_TABS,
    showFile = true,
    showDrive = true,
    showSitemap = true,
}: KBIngestPanelProps) {
    const { t } = useTranslation();
    const {
        kbInputMode, setKbInputMode,
        kbTextContent, setKbTextContent, kbTextTitle, setKbTextTitle,
        kbUrlInput, setKbUrlInput,
        kbIngesting, kbIngestStatus,
        sitemapMode, setSitemapMode, sitemapMaxPages, setSitemapMaxPages,
        n8nWorkflows, n8nIngestMode, setN8nIngestMode,
        driveConnected, setDrivePickerOpen,
        ingestText, ingestUrl, ingestSitemap, ingestN8n, ingestFile,
    } = kb;

    const submit = kbInputMode === 'url' ? (sitemapMode ? ingestSitemap : ingestUrl) : ingestText;

    return (
        <div className="space-y-3">
            {/* Mode tabs */}
            <div className={SEGMENTS}>
                {tabs.map((tab: IngestTab) => (
                    <button key={tab.id} type="button" aria-pressed={kbInputMode === tab.id} onClick={() => setKbInputMode(tab.id)} className={segment(kbInputMode === tab.id)}>
                        {tab.label}
                    </button>
                ))}
            </div>

            {kbInputMode === 'text' && (
                <div className="space-y-2">
                    <TextField value={kbTextTitle} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setKbTextTitle(e.target.value)}
                        placeholder={t('knowledge.kbingest_title_optional', 'Title (optional)')} aria-label={t('knowledge.kbingest_title_optional', 'Title (optional)')} className="w-full" />
                    <textarea value={kbTextContent} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setKbTextContent(e.target.value)}
                        placeholder={t('knowledge.kbingest_paste_text_content_here', 'Paste text content here...')} aria-label={t('knowledge.kbingest_paste_text_content_here', 'Paste text content here...')} rows={3}
                        className={cx(FIELD, 'h-auto w-full py-2')} />
                </div>
            )}

            {kbInputMode === 'url' && (
                <div className="space-y-2">
                    <TextField type="url" value={kbUrlInput} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setKbUrlInput(e.target.value)}
                        placeholder={sitemapMode ? 'https://example.com' : 'https://example.com/page'}
                        aria-label="URL"
                        className="w-full"
                        onKeyDown={(ev: React.KeyboardEvent<HTMLInputElement>) => { if (ev.key === 'Enter' && !kbIngesting) { submit(); } }} />
                    {showSitemap && (
                        <div className="flex flex-wrap items-center gap-4">
                            <label className={cx('flex cursor-pointer items-center gap-2 text-[var(--ui-text)]', TEXT_MD)}>
                                <Checkbox checked={sitemapMode} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSitemapMode(e.target.checked)} />
                                {t('knowledge.kbingest_import_from_sitemap', '🗺️ Import from sitemap')}
                            </label>
                            {sitemapMode && (
                                <label className={cx('flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                                    {t('knowledge.kbingest_max_pages', 'Max pages:')}
                                    <TextField type="number" value={sitemapMaxPages}
                                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSitemapMaxPages(Math.max(1, Math.min(200, parseInt(e.target.value) || 50)))}
                                        className="w-20 text-center"
                                        min={1} max={200} />
                                </label>
                            )}
                        </div>
                    )}
                </div>
            )}

            {kbInputMode === 'n8n' && (
                <div className="space-y-3">
                    <div className={cx(SEGMENTS, 'flex w-full')}>
                        <button type="button" aria-pressed={n8nIngestMode === 'data'} onClick={() => setN8nIngestMode('data')} className={cx(segment(n8nIngestMode === 'data'), 'flex-1')}>
                            {t('knowledge.kbingest_execute_ingest_output_data', 'Execute & Ingest Output Data')}
                        </button>
                        <button type="button" aria-pressed={n8nIngestMode === 'definition'} onClick={() => setN8nIngestMode('definition')} className={cx(segment(n8nIngestMode === 'definition'), 'flex-1')}>
                            {t('knowledge.kbingest_import_workflow_definition', 'Import Workflow Definition')}
                        </button>
                    </div>
                    <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                        {n8nWorkflows.length === 0 ? (
                            <p className={cx('m-0 rounded-[var(--ui-radius-md)] border border-dashed border-[var(--ui-border)] p-3 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {t('knowledge.kbingest_no_n8n_workflows_enabled_for_kb', 'No n8n workflows enabled for KB ingestion. Enable them in Admin → Integrations → Integration status.')}
                            </p>
                        ) : (
                            (n8nWorkflows as N8nWorkflow[]).map((wf: N8nWorkflow) => (
                                <div key={wf.id} className="flex items-center justify-between gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-3 py-2">
                                    <div className="min-w-0">
                                        <div className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{wf.name}</div>
                                        <div className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)}>n8n_run_{wf.slug}</div>
                                    </div>
                                    <Button variant="secondary" size="sm" disabled={kbIngesting} onClick={() => ingestN8n(wf.id)}>
                                        {n8nIngestMode === 'data' ? 'Execute' : 'Ingest'}
                                    </Button>
                                </div>
                            ))
                        )}
                    </div>
                </div>
            )}

            {/* Action row */}
            <div className="flex flex-wrap items-center justify-end gap-2">
                {kbIngestStatus && (
                    <span role="status" className={cx('flex items-center gap-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {kbIngesting && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                        {kbIngestStatus}
                    </span>
                )}
                {kbInputMode !== 'n8n' && (
                    <>
                        {showFile && (
                            <label className={FILE_BUTTON}>
                                <input type="file" accept=".pdf,.txt,.md,.docx,.csv" className="sr-only" onChange={ingestFile} disabled={kbIngesting} />
                                {t('knowledge.kbingest_file', '📎 File')}
                            </label>
                        )}
                        {showDrive && driveConnected && (
                            <Button variant="secondary" onClick={() => setDrivePickerOpen(true)} disabled={kbIngesting}>
                                <GoogleDriveMark />
                                {t('knowledge.kbingest_drive', 'Drive')}
                            </Button>
                        )}
                        <Button variant="secondary" onClick={submit}
                            disabled={kbIngesting || (kbInputMode === 'text' ? !kbTextContent.trim() : !kbUrlInput.trim())}>
                            {kbIngesting ? 'Processing...' : 'Ingest'}
                        </Button>
                    </>
                )}
            </div>
        </div>
    );
}
