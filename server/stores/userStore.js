// @typecheck strict
// User store for app passwords, user management, and groups
// PostgreSQL-backed with envelope encryption
//
// Facade: the implementation lives in ./user/* aggregates behind this stable
// path — every require('../stores/userStore') caller is unchanged. Each
// aggregate exports its public functions; this file re-exports the same
// references under the identical surface this file had before the split.
// Require order matters: schema first (initDB + JSON migration boot side
// effects), then groups before roles, mirroring the original file.

require('./user/schema');
const {
    getAllUsers, getAllUserAvatars, getUserAvatarsByIds, getOrgMembersForDirectory,
    getUser, getUserByEmail, getUserByPasswordResetToken, getUserByEmailVerificationToken,
    createUser, updateUser, deleteUser, getUserByNcUid, hasMirroredNcUsers, findOrgMemberIdByEmail,
    createUserWithSeatCheck, SeatCapExceededError, touchLastSeen, replacePasswordHash,
} = require('./user/users');
const { searchOrgDirectoryNames, directoryNamesByIds, findOrgMembersByIdentity } = require('./user/directoryNames.mts');
const { completePasswordReset } = require('./user/passwordReset');
const { claimNcInstanceForOrganization } = require('./user/orgNcInstance.mts');
const { orgIdsWithVerifiedAdminAtDomain } = require('./user/verifiedAdminDomains.mts');
const { setNcUidIfUnchanged } = require('./user/ncUidLink.mts');
const {
    getAllOrganizations, getSingleOrgId, hasAnyOrganization, getOrganization, getOrganizationByNcInstanceId,
    createOrganization, updateOrganization, deleteOrganization,
    findUnboundOrgByEmailDomain,
    getOrgEnabledIntegrations, setOrgEnabledIntegrations, getOrgEnabledBetaFeatures, setOrgEnabledBetaFeatures,
    getOrgGrantedCapabilities, setOrgGrantedCapabilities,
    getOrgAvailableCapabilities, setOrgAvailableCapabilities,
    getOrgBetaEveryone, setOrgBetaEveryone,
    getOrgEveryoneRevoked, setOrgEveryoneRevoked,
    backfillAutoProvisionedNcOrgNames,
} = require('./user/organizations');
const {
    createPendingNcBinding, getPendingNcBinding, getPendingNcBindingForOrg,
    createPendingNcVerification, verifyPendingNcCode, resetNcVerificationCode,
    retargetNcVerification, countNcVerificationSend, countActivePendingNcVerificationsForOrg,
    createOrgPairingCode, getPendingBindingByPairingCode, consumePairingCode,
    getActivePairingCodesForOrg, deletePairingCode,
    countActivePendingNcBindingsForOrg, markPendingNcBindingApproved,
    markPendingNcBindingDenied, expirePendingNcBindings,
} = require('./user/ncBindings');
const {
    getAllGroups, getGroup, getActiveGroupMemberships, getCostLimitInputs, getImageLimitInputs, createGroup, updateGroup, deleteGroup, getGroupByAzureId, getUserByAzureId,
} = require('./user/groups');
const {
    storeAppPassword, getAppPassword, hasAppPassword, deleteAppPassword,
} = require('./user/appPasswords');
const {
    listSecurityKeys, addSecurityKey, renameSecurityKey, deleteSecurityKey,
    deleteAllSecurityKeys, recordSecurityKeyUse,
} = require('./user/securityKeys');
const {
    getAllRoles, createRole, updateRole, deleteRole,
} = require('./user/roles');
const {
    getAllPlans, getPlan, getDefaultNcPlan, createPlan, updatePlan, deletePlan,
    PlanInUseError,
} = require('./user/plans');
const {
    getAllOrgSubscriptions, getOrgSubscription, setOrgSubscription, deleteOrgSubscription,
    getEffectiveLimits, getActiveSeatCount, getBillingPeriod,
    getConsumerSubscription, setConsumerSubscription, deleteConsumerSubscription, getAllConsumerSubscriptions,
    isManualOverrideActive,
    setOrgSubscriptionRespectingOverride, setConsumerSubscriptionRespectingOverride,
    setOrgSubscriptionWithLock,
    findSubscriptionByStripeCustomerId, clearStripeCustomerIdForOrg, clearStripeCustomerIdForConsumer,
} = require('./user/subscriptions');
const {
    markTrialUsed, hasOrgUsedTrial, hasUserUsedTrial,
    hasEmailUsedTrial, recordTrialHistory, backfillTrialHistory,
} = require('./user/trials');
const {
    logSubscriptionAudit, getAuditLog, getUnresolvedLicenseIssuanceFailures,
    logAccessAudit, getAccessAuditLog, countAccessAuditLog, listAccessAuditActions, claimNotification,
} = require('./user/audit');
const {
    recordConsentAcceptance, getConsentAcceptances, listConsentAcceptances,
    getConsentSummary, setConsentSummary,
    getOptionalConsents, setOptionalConsents,
} = require('./user/consent');
const {
    claimNotificationSlot, getDunningCounts,
    recordStripeEventProcessed, releaseStripeEventProcessed,
    recordPaymentFailureForOrg, recordPaymentFailureForConsumer,
    resetPaymentFailureForOrg, resetPaymentFailureForConsumer,
    suspendPastDueSubscriptions, expireOverdueTrials, cancelStaleIncompleteSubscriptions,
    getDefaultOrgPlanId, downgradeOrgToFreePlan,
} = require('./user/billingLifecycle');

/**
 * The additional organisation roles of a user and its groups (stores/orgRoleStore.mts), read by the permission
 * resolver (auth/permissionsResolve.js). A database without the table (one built before ORG_ROLE_DDL ran) has no
 * additional roles: that grants less, never more. Any other error propagates.
 * @param {string | null} userId
 * @param {readonly unknown[]} groupIds
 */
async function getOrgRoleAssignmentsFor(userId, groupIds) {
    try {
        return await require('./orgRoleStore.mts').assignmentsFor(userId, groupIds);
    } catch (e) {
        if (require('../utils/isMissingTable').isMissingTable(e)) return [];
        throw e;
    }
}

module.exports = {
    getAllUsers, getAllUserAvatars, getUserAvatarsByIds, getOrgMembersForDirectory, searchOrgDirectoryNames, directoryNamesByIds, findOrgMembersByIdentity, getUser, getUserByEmail, getUserByPasswordResetToken, getUserByEmailVerificationToken, createUser, updateUser, deleteUser,
    createUserWithSeatCheck, SeatCapExceededError, PlanInUseError, touchLastSeen, replacePasswordHash, completePasswordReset,
    getAllOrganizations, getSingleOrgId, hasAnyOrganization, getOrganization, getOrganizationByNcInstanceId, createOrganization, updateOrganization, deleteOrganization,
    findUnboundOrgByEmailDomain, claimNcInstanceForOrganization, orgIdsWithVerifiedAdminAtDomain,
    getOrgEnabledIntegrations, setOrgEnabledIntegrations, getOrgEnabledBetaFeatures, setOrgEnabledBetaFeatures,
    getOrgGrantedCapabilities, setOrgGrantedCapabilities,
    getOrgAvailableCapabilities, setOrgAvailableCapabilities,
    getOrgBetaEveryone, setOrgBetaEveryone,
    getOrgEveryoneRevoked, setOrgEveryoneRevoked,
    getUserByNcUid, hasMirroredNcUsers, setNcUidIfUnchanged,
    findOrgMemberIdByEmail,
    createPendingNcBinding, getPendingNcBinding, getPendingNcBindingForOrg,
    createPendingNcVerification, verifyPendingNcCode, resetNcVerificationCode,
    retargetNcVerification, countNcVerificationSend, countActivePendingNcVerificationsForOrg,
    createOrgPairingCode, getPendingBindingByPairingCode, consumePairingCode,
    getActivePairingCodesForOrg, deletePairingCode,
    countActivePendingNcBindingsForOrg, markPendingNcBindingApproved,
    markPendingNcBindingDenied, expirePendingNcBindings,
    getAllGroups, getGroup, getActiveGroupMemberships, getCostLimitInputs, getImageLimitInputs, createGroup, updateGroup, deleteGroup, getGroupByAzureId, getUserByAzureId,
    storeAppPassword, getAppPassword, hasAppPassword, deleteAppPassword,
    listSecurityKeys, addSecurityKey, renameSecurityKey, deleteSecurityKey,
    deleteAllSecurityKeys, recordSecurityKeyUse,
    getAllRoles, createRole, updateRole, deleteRole,
    getOrgRoleAssignmentsFor,
    getAllPlans, getPlan, getDefaultNcPlan, createPlan, updatePlan, deletePlan,
    getAllOrgSubscriptions, getOrgSubscription, setOrgSubscription, deleteOrgSubscription, getEffectiveLimits, getActiveSeatCount,
    getConsumerSubscription, setConsumerSubscription, deleteConsumerSubscription, getAllConsumerSubscriptions,
    getBillingPeriod, logSubscriptionAudit, getAuditLog, getUnresolvedLicenseIssuanceFailures,
    logAccessAudit, getAccessAuditLog, countAccessAuditLog, listAccessAuditActions, claimNotification,
    recordConsentAcceptance, getConsentAcceptances, listConsentAcceptances, getConsentSummary, setConsentSummary,
    getOptionalConsents, setOptionalConsents,
    markTrialUsed, hasOrgUsedTrial, hasUserUsedTrial,
    hasEmailUsedTrial, recordTrialHistory, backfillTrialHistory, backfillAutoProvisionedNcOrgNames,
    recordStripeEventProcessed,
    releaseStripeEventProcessed,
    recordPaymentFailureForOrg, recordPaymentFailureForConsumer,
    resetPaymentFailureForOrg, resetPaymentFailureForConsumer,
    suspendPastDueSubscriptions, expireOverdueTrials, cancelStaleIncompleteSubscriptions,
    getDefaultOrgPlanId, downgradeOrgToFreePlan,
    findSubscriptionByStripeCustomerId, clearStripeCustomerIdForOrg, clearStripeCustomerIdForConsumer,
    isManualOverrideActive,
    setOrgSubscriptionRespectingOverride, setConsumerSubscriptionRespectingOverride,
    setOrgSubscriptionWithLock,
    claimNotificationSlot, getDunningCounts,
    // Facade: het schema woont in user/schema.js — migrateDb wacht dáárop.
    initDB: require('./user/schema').initDB,
};
