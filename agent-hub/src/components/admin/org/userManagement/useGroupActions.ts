import { useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { AdminGroup, AdminMessage, AskConfirm, GroupFormData } from './types';
import { costLimitToInput, parseCostLimitInput } from './costLimitInput';
import { type ApiBody, apiFetch } from '@/api/typedRequest';
import useSaveExtraRoles from './useSaveExtraRoles';
import { toast } from '@/components/shared/Toast';
import { EMPTY_IMAGE_LIMITS_INPUT, imageLimitsToInput, parseImageLimitsInput } from '@/utils/imageLimits';

const EMPTY_GROUP: GroupFormData = {
    id: '', name: '', description: '', permissions: [], roles: [], organizationId: '', allowedAgentTypes: [], allowedTiers: [], orgRole: '', perUserCostLimit: '',
    perUserImageLimits: EMPTY_IMAGE_LIMITS_INPUT,
};

function groupToForm(group: AdminGroup): GroupFormData {
    return {
        id: group.id,
        name: group.name || '',
        description: group.description || '',
        permissions: group.permissions || [],
        roles: group.roles || [],
        organizationId: group.organizationId || '',
        allowedAgentTypes: group.allowedAgentTypes || [],
        allowedTiers: group.allowedTiers || [],
        orgRole: group.orgRole || '',
        perUserCostLimit: costLimitToInput(group.perUserCostLimit),
        perUserImageLimits: imageLimitsToInput(group.perUserImageLimits),
    };
}

/**
 * The request body: the form, with the image limits per member (every
 * deployment) and the budget as a number (self-hosted) or left out. An
 * unusable text is reported in the status line and gives null.
 */
function requestBody(form: GroupFormData, isSelfHosted: boolean, setMessage: Dispatch<SetStateAction<AdminMessage | null>>, t: TranslateFn, editing: boolean) {
    // Creating takes neither the inherited role nor the tiers, and updating takes neither the id nor the name.
    const { perUserCostLimit: typed, perUserImageLimits: typedImages, allowedTiers, orgRole, extraRoles: _extra, id: _id, name, ...common } = form;
    const perUserImageLimits = parseImageLimitsInput(typedImages);
    if (perUserImageLimits === undefined) {
        setMessage({ type: 'error', text: t('image_limits.invalid', 'An image limit is a whole number from 0 to 1,000,000, or empty.') });
        return null;
    }
    const rest = editing
        ? { ...common, allowedTiers: allowedTiers ?? [], orgRole: orgRole ?? '', perUserImageLimits }
        : { ...common, name, perUserImageLimits };
    if (!isSelfHosted) return rest;
    const parsed = parseCostLimitInput(typed);
    if (parsed !== undefined) return { ...rest, perUserCostLimit: parsed };
    setMessage({ type: 'error', text: t('admin_org.cost_limit_invalid', 'Enter a budget above zero, or leave the field empty.') });
    return null;
}

export interface GroupActions {
    groupData: GroupFormData;
    setGroupData: Dispatch<SetStateAction<GroupFormData>>;
    showAddGroup: boolean;
    showEditGroup: boolean;
    openAddGroup: () => void;
    openEditGroup: (group: AdminGroup) => void;
    closeGroupModal: () => void;
    handleAddGroup: () => Promise<void>;
    handleUpdateGroup: () => Promise<void>;
    handleDeleteGroup: (groupId: string) => void;
}

export interface UseGroupActionsOptions {
    loadData: () => Promise<void>;
    setMessage: Dispatch<SetStateAction<AdminMessage | null>>;
    askConfirm: AskConfirm;
    t: TranslateFn;
    /** The per-member AI budget only exists on a self-hosted server. */
    isSelfHosted?: boolean;
}

export default function useGroupActions({ loadData, setMessage, askConfirm, t, isSelfHosted = false }: UseGroupActionsOptions): GroupActions {
    const [showAddGroup, setShowAddGroup] = useState(false);
    const [showEditGroup, setShowEditGroup] = useState(false);
    const [groupData, setGroupData] = useState<GroupFormData>(EMPTY_GROUP);
    const saveExtraRoles = useSaveExtraRoles(groupData.organizationId, t).forGroup;

    const closeGroupModal = () => { setShowAddGroup(false); setShowEditGroup(false); };

    const openAddGroup = () => {
        setGroupData(EMPTY_GROUP);
        setShowAddGroup(true);
    };

    const openEditGroup = (group: AdminGroup) => {
        setGroupData(groupToForm(group));
        setShowEditGroup(true);
    };

    const handleAddGroup = async () => {
        if (!groupData.name) return;
        const body = requestBody(groupData, isSelfHosted, setMessage, t, false);
        if (!body) return;
        try {
            const res = await apiFetch('POST /auth/groups', { body: body as ApiBody<'POST /auth/groups'> }); // requestBody(…, false) is the create shape
            if (res.ok) {
                setMessage({ type: 'success', text: 'Group created successfully' });
                setShowAddGroup(false);
                loadData();
            } else {
                const data = await res.json();
                setMessage({ type: 'error', text: data.error || 'Failed to create group' });
            }
        } catch (err) { setMessage({ type: 'error', text: 'Connection error' }); }
    };

    const handleUpdateGroup = async () => {
        const body = requestBody(groupData, isSelfHosted, setMessage, t, true);
        if (!body) return;
        try {
            const res = await apiFetch('PUT /auth/groups/{id}', { params: { id: groupData.id }, body: body as ApiBody<'PUT /auth/groups/{id}'> });
            if (res.ok) {
                // The main role is saved; the additional roles are a second write. A refusal keeps the form open.
                const extrasRefusal = await saveExtraRoles(groupData.id, groupData.extraRoles);
                loadData();
                if (extrasRefusal) {
                    const text = t('admin_role_pick.saved_group_partial', 'The group was saved, but the additional roles were not: {reason}', { reason: extrasRefusal });
                    setMessage({ type: 'error', text });
                    toast.error(text); // the form stays open over the status line
                } else {
                    setMessage({ type: 'success', text: 'Group updated successfully' });
                    setShowEditGroup(false);
                }
            } else {
                const data = await res.json();
                setMessage({ type: 'error', text: data.error || 'Failed to update group' });
            }
        } catch (err) { setMessage({ type: 'error', text: 'Connection error' }); }
    };

    const handleDeleteGroup = (groupId: string) => {
        askConfirm({
            title: t('admin.sec_delete_group_title', 'Delete this group?'),
            description: t('admin.sec_delete_group_desc', 'Members keep their accounts but lose whatever this group granted them.'),
            confirmLabel: t('admin.sec_delete', 'Delete'),
            destructive: true,
            onConfirm: () => doDeleteGroup(groupId),
        });
    };

    const doDeleteGroup = async (groupId: string) => {
        try {
            const res = await apiFetch('DELETE /auth/groups/{id}', { params: { id: groupId } });
            if (res.ok) { setMessage({ type: 'success', text: 'Group deleted' }); loadData(); }
            else { const d = await res.json(); setMessage({ type: 'error', text: d.error || 'Failed' }); }
        } catch (err) { setMessage({ type: 'error', text: 'Connection error' }); }
    };

    return {
        groupData, setGroupData,
        showAddGroup, showEditGroup,
        openAddGroup, openEditGroup, closeGroupModal,
        handleAddGroup, handleUpdateGroup, handleDeleteGroup,
    };
}
