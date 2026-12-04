// In place of an organisation's page while a platform admin has "All
// organisations" chosen in the dashboard: there is no organisation to work on,
// so the page asks for a choice rather than picking one. With no organisation
// on the server at all, it points to where one is created. Drawn as the kit's
// EmptyState: the page has nothing to show until there is one organisation.

import { ArrowRight, Building2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { navigate } from '@/router/history';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';

/** Whole server > Organisations, where "Add organisation" lives. */
const ORGANISATIONS_PATH = '/app/admin/organisations';

interface ChooseOrgNoticeProps {
    /** The server has no organisations at all. */
    noOrgs: boolean;
    /** The page's own sentence (why it needs one organisation); left out, the general one. */
    text?: string;
}

export default function ChooseOrgNotice({ noOrgs, text }: ChooseOrgNoticeProps) {
    const { t } = useTranslation();
    const action = noOrgs ? (
        <Button variant="primary" onClick={() => navigate(ORGANISATIONS_PATH)} data-testid="admin-create-org">
            {t('admin_no_org.create_org', 'Create an organisation')}
            <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
    ) : undefined;
    const message = noOrgs
        ? t('admin_no_org.no_orgs_yet', 'There is no organisation on this server yet. This page works on one organisation.')
        : text ?? t('admin.scope_choose_org', 'Choose an organisation above to manage it');
    return (
        <div role="status" data-testid="admin-choose-org">
            <EmptyState icon={Building2} message={message} action={action} />
        </div>
    );
}
