import { useQuery } from '@tanstack/react-query';
import BuildPeoplePanel from './BuildPeoplePanel';
import { collabApi } from './collabApi';
import { useOrgDirectory } from '../rbac/useAppRoles';
import { useMayDo } from './buildRights';
import type { AppDefinition } from '../inspector/appDefinition';

/**
 * The Builders tab of the Roles view: who builds the app next to its owner, and the changes that
 * wait for the owner, with a badge on the tab and on the Roles segment of the header
 * (useWaitingCount). The data model's tables, connections and measures name the changes of the
 * data model; the administrator's directory (or the app's own list of names) the people to add.
 */
export default function BuildersTab({ appId, definition }: { appId: string; definition: AppDefinition | null }) {
    // Only the owner adds people, from the administrator's directory: a builder does not ask for it (403).
    const addsPeople = useMayDo('builders');
    const directory = useOrgDirectory(!!appId && addsPeople);
    const model = useQuery({
        queryKey: ['studio-app-model-names', appId], queryFn: () => collabApi.getModelParts(appId),
        enabled: !!appId, retry: false, staleTime: 30_000,
    });
    const named = model.data?.model ?? {};
    return <BuildPeoplePanel appId={appId} users={directory.users} definition={definition} tables={named} />;
}
