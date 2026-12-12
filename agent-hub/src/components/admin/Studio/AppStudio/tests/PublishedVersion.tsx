// A publication in the version history: whether it is live, the verdict of its check and when (and on
// which data model) that check ran, and the confirmation that makes it the live version again
// (server: appStudio/goLive/rollback.mts). The confirmation names what a rollback does not bring back,
// and a refusal is said in the person's language from the sentences the server sends as keys with values.

import { Loader2, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorBodyRecord, errorMessage } from '@/utils/caughtError';
import toast from '@/components/shared/Toast';
import { goLiveApi, republishApi } from './goLiveApi';
import type { RepublishAnswer, RepublishApi } from './goLiveApi';
import { GoLiveSaveDialog } from '../tables/MigrationPreviewDialog';
import type { GoLiveSaveRefusal } from '../tables/MigrationPreviewDialog';
import { sayMsg } from './sayMsg';
import type { Msg } from './sayMsg';

/** What the versions listing adds to a publication. */
export interface PublishedInfo {
    lane?: string;
    live?: boolean;
    publishedVersion?: number | null;
    report?: { verdict?: string | null; checkedAt?: string | null; sameModel?: boolean } | null;
    /** For a publication on another data model: the tables it knew that the data model of now lacks. */
    goneTables?: string[];
}

/** How the tests of a publication's check ended, said as that: a live version with a failed test is not a failed publication. */
const VERDICT_KEYS: Record<string, [string, string]> = {
    passed: ['studio_tests.check_tests_passed', 'Tests passed'],
    failed: ['studio_tests.check_tests_failed', 'A test failed'],
    error: ['studio_tests.check_tests_error', 'A test could not run'],
    infra: ['studio_tests.check_tests_infra', 'Tests not run to the end'],
    not_run: ['studio_tests.check_tests_not_run', 'Tests not run'],
};

/** When a check ran, to the minute, in the person's locale. */
export function checkedWhen(checkedAt: string, locale?: string): string {
    return new Date(checkedAt).toLocaleString(locale, { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** The line under a publication: Live, how its tests ended, and "checked on <date and time>" (", different model"). */
export function PublishedMeta({ info }: { info: PublishedInfo }) {
    const { t, locale } = useTranslation();
    const report = info.report;
    const verdict = report?.verdict ? VERDICT_KEYS[report.verdict] : undefined;
    const date = report?.checkedAt ? checkedWhen(report.checkedAt, locale) : null;
    let checked: string;
    if (!date) checked = t('studio_tests.not_checked', 'Not checked');
    else if (report?.sameModel === false) checked = t('studio_tests.checked_on_other_model', 'Checked on {date}, different model', { date });
    else checked = t('studio_tests.checked_on', 'Checked on {date}', { date });
    return (
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-tertiary)]" data-testid="published-meta">
            {info.live && (
                <span className="rounded border border-[var(--border-default)] px-1.5 py-px font-medium text-[var(--text-primary)]">
                    {t('studio_tests.live', 'Live')}
                </span>
            )}
            {verdict && <span>{t(verdict[0], verdict[1])}</span>}
            <span>{checked}</span>
        </div>
    );
}

/** A refusal in the person's language: the server's sentences (details.msgs), else its English, else a plain failure. */
function refusalText(t: TranslateFn, err: unknown): string {
    const details = errorBodyRecord(err)?.details;
    const msgs = details && typeof details === 'object' ? (details as { msgs?: unknown }).msgs : undefined;
    const said = Array.isArray(msgs) ? msgs.map((m) => sayMsg(t, m as Msg)).filter(Boolean).join(' ') : '';
    if (said) return said;
    const message = errorMessage(err);
    return typeof message === 'string' && message ? message : t('studio_tests.make_live_failed', 'Could not make this version live.');
}

interface RepublishConfirmProps {
    appId: string;
    versionId: string;
    /** The version as the list names it (editor/header/versionEntry.ts versionTitle). */
    title: string;
    /** What the list knows of it: its data model against the one of now. */
    info?: PublishedInfo;
    onDone: (answer: RepublishAnswer) => void;
    onCancel: () => void;
    api?: RepublishApi;
}

/**
 * What the older version does not know, in sentences: the tables gone from the data model since, or
 * only that it was checked on a different data model. The data model is never rolled back.
 */
function modelSentences(t: TranslateFn, info: PublishedInfo | undefined): string[] {
    const gone = info?.goneTables ?? [];
    if (gone.length) {
        return [t('studio_tests.make_live_gone_tables', 'This version knew tables that the data model no longer has: {tables}. The data model is not rolled back, so they do not come back.', { tables: gone.map((name) => `“${name}”`).join(', ') })];
    }
    if (info?.report?.sameModel === false) {
        return [t('studio_tests.make_live_other_model', 'This version was made on a different data model. It runs on the data model of now, which is not rolled back.')];
    }
    return [];
}

/** A refusal of the access check (the version gives more people access than the live one), as the save dialog reads it; null for any other. */
function accessRefusal(err: unknown): GoLiveSaveRefusal | null {
    const body = errorBodyRecord(err);
    if (!body || typeof body.goLive !== 'object' || !body.goLive || typeof body.code !== 'string') return null;
    return { code: body.code, sentence: typeof body.error === 'string' ? body.error : '', goLive: body.goLive as GoLiveSaveRefusal['goLive'] };
}

/**
 * "Make <version> the live version?": what changes, what it does not know, what does not come back,
 * and a refusal's sentence. A version that gives more people access than the live one asks the
 * lines of the check first, as publishing does (and under the strict policy, a second person).
 */
export function RepublishConfirm({ appId, versionId, title, info, onDone, onCancel, api = republishApi }: RepublishConfirmProps) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [refusal, setRefusal] = useState<string | null>(null);
    const [asks, setAsks] = useState<GoLiveSaveRefusal | null>(null);
    const notBack = [
        t('studio_tests.not_back_rows', 'Rows written by the newer version stay in the tables.'),
        t('studio_tests.not_back_mail', 'Mail that was sent stays sent.'),
        t('studio_tests.not_back_writes', 'Writes to outside services stay done.'),
        t('studio_tests.not_back_fields', 'Fields added to the data model stay; this version does not use them.'),
    ];
    const confirm = async (acks?: string[]) => {
        setBusy(true);
        setRefusal(null);
        try {
            const done = acks ? await api.republish(appId, versionId, acks) : await api.republish(appId, versionId);
            setAsks(null);
            onDone(done);
        } catch (err) {
            const access = accessRefusal(err);
            if (access) setAsks(access);
            else { setAsks(null); setRefusal(refusalText(t, err)); }
        } finally {
            setBusy(false);
        }
    };
    const askSecond = async (keys: string[]) => {
        try {
            await goLiveApi.askSecondPerson(appId, keys, undefined, versionId);
            toast.success(t('studio_tests.golive_ask_sent', 'The other builders of this app are asked to acknowledge.'));
        } catch (err) {
            toast.error(refusalText(t, err));
        }
    };
    return (
        <section className="space-y-3 py-2" aria-label={t('studio_tests.make_live', 'Make this the live version')}>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {t('studio_tests.make_live_title_named', 'Make “{title}” the live version?', { title })}
            </h3>
            <p className="text-sm text-[var(--text-secondary)]">
                {t('studio_tests.make_live_intro', 'Everyone who uses the app gets this version again. Your draft stays as it is, and the smoke tests run on this version.')}
            </p>
            {modelSentences(t, info).map((line) => (
                <p key={line} className="text-sm text-[var(--text-primary)]" data-testid="make-live-model">{line}</p>
            ))}
            <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
                    {t('studio_tests.not_back_title', 'What does not come back')}
                </h4>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-[var(--text-secondary)]" data-testid="not-back">
                    {notBack.map((line) => <li key={line}>{line}</li>)}
                </ul>
            </div>
            {refusal && <p role="alert" className="text-sm text-[var(--text-primary)]">{refusal}</p>}
            <div className="flex justify-end gap-2">
                <button
                    type="button"
                    onClick={onCancel}
                    disabled={busy}
                    className="rounded-md border border-[var(--border-default)] px-3 py-1.5 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
                >
                    {t('studio_tests.cancel', 'Cancel')}
                </button>
                <button
                    type="button"
                    onClick={() => { void confirm(); }}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
                >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
                    {t('studio_tests.make_live_confirm', 'Make live')}
                </button>
            </div>
            <GoLiveSaveDialog key={asks?.code ?? 'none'} refusal={asks} saving={busy} onCancel={() => setAsks(null)}
                labels={{ back: t('studio_tests.cancel', 'Cancel'), save: t('studio_tests.make_live_confirm', 'Make live') }}
                onSave={(answers) => { void confirm(answers.goLiveAcks); }} onAskSecondPerson={(keys) => { void askSecond(keys); }} />
        </section>
    );
}
