// In place of a part that the server ties to the caller's own organisation
// (it takes no organisation from the request), while a platform admin works on
// another organisation in the dashboard: showing the own organisation's data
// under another organisation's name would mislead.

import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';

export default function HomeOrgOnlyNotice() {
    const { t } = useTranslation();
    return (
        <div data-testid="admin-home-org-only">
            <Banner tone="info" message={t('admin.org_home_only', 'This part works on your own organisation only. Choose your own organisation above to change it.')} />
        </div>
    );
}
