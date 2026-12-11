import { ShieldAlert } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { KbSource } from './knowledgeApi';

/** The kinds of source whose items come from an encrypted surface (server core/kb/encryptedSources.mts). */
const ENCRYPTED_SURFACE_KINDS = ['meeting_tag'];

/**
 * A knowledge base has to be searchable, so the text of a source that comes from an encrypted surface (a meeting) is
 * readable text here: the server can read it, and so can anyone who may search the base.
 */
export default function EncryptedSourceNotice({ t, source }: { t: TranslateFn; source: KbSource | null | undefined }) {
    if (!source || !ENCRYPTED_SURFACE_KINDS.includes(String(source.kind))) return null;
    return (
        <p data-testid="kb-encrypted-source-notice"
            className="flex items-start gap-1.5 px-3 py-2 rounded-lg border border-[var(--border-default)] text-[var(--text-secondary)]">
            <ShieldAlert className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
                {t('knowledge.encrypted_source_warning', 'This text comes from an encrypted surface. In a knowledge base it is searchable, so it is stored as readable text: the server can read it, and so can everyone who may search this knowledge base.')}
            </span>
        </p>
    );
}
