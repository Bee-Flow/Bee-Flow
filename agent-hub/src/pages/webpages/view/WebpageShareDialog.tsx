import { useCallback } from 'react';
import ExternalShareSection from '@/components/agents/AgentWizard/pickers/ExternalShareSection';
import useConfirm from '@/components/shared/useConfirm';
import { GROUPS, ORG, PERSONAL } from '@/components/shared/useAudienceActions';
import type { OrgGroup } from '@/api/queries/orgGroups';
import type { WebpageRow } from '@/api/webpageEditorTypes';
import { useTranslation } from '@/hooks/useTranslation';
import { ShareDialog, type ShareCandidate, type SharePerson } from '@/ui/ShareDialog';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { visibilityOf } from '../webpageVisibility';
import { webpageHome } from './webpageHome';

export interface WebpageAudience {
    onSetPersonal: () => void;
    onSetEntireOrg: () => void;
    onToggleGroup: (groupId: string) => void;
}

interface WebpageShareDialogProps {
    open: boolean;
    onClose: () => void;
    page: WebpageRow;
    /** The owner, on a page no Solution manages: the only one who may change who can open it. */
    canManage: boolean;
    orgGroups: readonly OrgGroup[];
    audience: WebpageAudience;
}

const GROUP_PREFIX = 'group:';

/**
 * Who can open a webpage, in the one Share dialog (ui/ShareDialog). A webpage
 * is opened by readers only, so groups are added as viewers; "Only you" and
 * "Whole organisation" are the two other answers, and the public link (anyone
 * with the address, signed in or not) is its own section under them.
 *
 * Widening to the whole organisation is asked first, as the old audience
 * capsule did: one click must not hand a personal page to everyone.
 */
export default function WebpageShareDialog({ open, onClose, page, canManage, orgGroups, audience }: WebpageShareDialogProps) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const { mode } = visibilityOf(page);
    const shared = Array.isArray(page.sharedGroups) ? page.sharedGroups.map(String) : [];
    const nameOf = (id: string) => orgGroups.find((g) => g.id === id)?.name || t('toolbox.webpages.share.unknown_group', 'A group you cannot see');

    const people: SharePerson[] = [
        { id: 'me', name: t('toolbox.webpages.share.owner', 'The owner'), role: 'owner', isYou: canManage },
        ...shared.map((id): SharePerson => ({ id: `${GROUP_PREFIX}${id}`, name: nameOf(id), role: 'viewer', group: true })),
    ];

    const searchPeople = useCallback(async (query: string): Promise<ShareCandidate[]> => {
        const q = query.toLowerCase();
        return orgGroups
            .filter((g) => !q || (g.name || '').toLowerCase().includes(q))
            .map((g) => ({ id: `${GROUP_PREFIX}${g.id}`, name: g.name || g.id, group: true }));
    }, [orgGroups]);

    const groupOf = (personId: string) => personId.startsWith(GROUP_PREFIX) ? personId.slice(GROUP_PREFIX.length) : null;
    const onAddPerson = async (personId: string) => {
        const gid = groupOf(personId);
        if (gid && !shared.includes(gid)) audience.onToggleGroup(gid);
    };
    const onRemovePerson = async (personId: string) => {
        const gid = groupOf(personId);
        if (!gid) return;
        // The last group off is "only you", never "everyone": an empty group list on a published page means the organisation.
        if (shared.length === 1 && shared[0] === gid) audience.onSetPersonal();
        else audience.onToggleGroup(gid);
    };
    const toEveryone = async () => {
        const ok = await confirm({
            title: t('toolbox.webpages.share.org_confirm_title', 'Share with the whole organisation?'),
            description: t('toolbox.webpages.share.org_confirm_body', 'Everyone in your organisation will be able to open this page.'),
            confirmLabel: t('toolbox.webpages.share.org_confirm', 'Share with everyone'),
        });
        if (ok) audience.onSetEntireOrg();
    };

    return (
        <>
            <ShareDialog
                open={open}
                onClose={onClose}
                itemName={page.name || ''}
                home={webpageHome(page)}
                people={people}
                canManage={canManage}
                roleChoices={['viewer']}
                searchPeople={canManage ? searchPeople : undefined}
                onAddPerson={canManage ? onAddPerson : undefined}
                onRemovePerson={canManage ? onRemovePerson : undefined}
            >
                {canManage && <AudienceChoice mode={mode} onPersonal={audience.onSetPersonal} onEveryone={() => void toEveryone()} />}
                <div className="mt-3 border-t border-[var(--ui-border)] pt-3" data-testid="webpage-share-public">
                    <ExternalShareSection webpageId={page.id} webpageName={page.name} readOnly={!canManage} />
                </div>
            </ShareDialog>
            {confirmDialog}
        </>
    );
}

function AudienceChoice({ mode, onPersonal, onEveryone }: { mode: string; onPersonal: () => void; onEveryone: () => void }) {
    const { t } = useTranslation();
    const choice = (id: string, label: string, onPick: () => void) => (
        <button
            type="button"
            aria-pressed={mode === id}
            onClick={() => { if (mode !== id) onPick(); }}
            className={cx(
                'rounded-full border px-3 py-1',
                mode === id ? 'border-[var(--ui-text)] text-[var(--ui-text)]' : 'border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]',
                TEXT_SM, FOCUS_RING,
            )}
        >
            {label}
        </button>
    );
    return (
        <div className="mt-3 flex flex-col gap-1.5" data-testid="webpage-share-audience">
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('toolbox.webpages.share.who', 'Who can open it')}>
                {choice(PERSONAL, t('toolbox.webpages.share.only_you', 'Only you'), onPersonal)}
                {choice(ORG, t('toolbox.webpages.share.whole_org', 'Whole organisation'), onEveryone)}
            </div>
            {mode === GROUPS && (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_XS)}>{t('toolbox.webpages.share.groups_hint', 'Only the groups above can open it.')}</p>
            )}
        </div>
    );
}
