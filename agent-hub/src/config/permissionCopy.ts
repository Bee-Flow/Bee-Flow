import type { DescribedPermission } from './orgRoles';
import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * The words for each permission on the Roles screen, translated. config/orgRoles.ts
 * keeps the English (PERMISSION_CATALOG, the fallback, mirrored to mobile); the keys
 * live in the `permissions` namespace (server/i18n/defaults/en/permissions.js), one
 * literal pair per permission so the key guard can read them.
 */
const KEYS: Readonly<Record<string, readonly [label: string, desc: string]>> = {
    all: ['permissions.all', 'permissions.all_desc'],
    create_agents: ['permissions.create_agents', 'permissions.create_agents_desc'],
    manage_agents: ['permissions.manage_agents', 'permissions.manage_agents_desc'],
    manage_skills: ['permissions.manage_skills', 'permissions.manage_skills_desc'],
    manage_knowledge: ['permissions.manage_knowledge', 'permissions.manage_knowledge_desc'],
    use_meeting_notes: ['permissions.use_meeting_notes', 'permissions.use_meeting_notes_desc'],
    use_automations: ['permissions.use_automations', 'permissions.use_automations_desc'],
    use_datatables: ['permissions.use_datatables', 'permissions.use_datatables_desc'],
    manage_datatables: ['permissions.manage_datatables', 'permissions.manage_datatables_desc'],
    use_webpages: ['permissions.use_webpages', 'permissions.use_webpages_desc'],
    manage_apps: ['permissions.manage_apps', 'permissions.manage_apps_desc'],
    use_apps: ['permissions.use_apps', 'permissions.use_apps_desc'],
    use_solutions: ['permissions.use_solutions', 'permissions.use_solutions_desc'],
    use_approvals: ['permissions.use_approvals', 'permissions.use_approvals_desc'],
    use_forms: ['permissions.use_forms', 'permissions.use_forms_desc'],
    use_notebooks: ['permissions.use_notebooks', 'permissions.use_notebooks_desc'],
    manage_users: ['permissions.manage_users', 'permissions.manage_users_desc'],
    page_settings: ['permissions.page_settings', 'permissions.page_settings_desc'],
    admin_security: ['permissions.admin_security', 'permissions.admin_security_desc'],
    admin_compliance: ['permissions.admin_compliance', 'permissions.admin_compliance_desc'],
    admin_monitoring: ['permissions.admin_monitoring', 'permissions.admin_monitoring_desc'],
    admin_subscriptions: ['permissions.admin_subscriptions', 'permissions.admin_subscriptions_desc'],
    admin_ai_config: ['permissions.admin_ai_config', 'permissions.admin_ai_config_desc'],
    admin_components: ['permissions.admin_components', 'permissions.admin_components_desc'],
    manage_components: ['permissions.manage_components', 'permissions.manage_components_desc'],
    support_inbox: ['permissions.support_inbox', 'permissions.support_inbox_desc'],
    modify_n8n_workflows: ['permissions.modify_n8n_workflows', 'permissions.modify_n8n_workflows_desc'],
    use_n8n_tools: ['permissions.use_n8n_tools', 'permissions.use_n8n_tools_desc'],
    admin_agents: ['permissions.admin_agents', 'permissions.admin_agents_desc'],
    admin_agents_chat: ['permissions.admin_agents_chat', 'permissions.admin_agents_chat_desc'],
    admin_agents_system: ['permissions.admin_agents_system', 'permissions.admin_agents_system_desc'],
    admin_agents_pipeline: ['permissions.admin_agents_pipeline', 'permissions.admin_agents_pipeline_desc'],
    page_chat: ['permissions.page_chat', 'permissions.page_chat_desc'],
};

/** One described permission in the reader's language; one without keys stays as it came. */
export function translatePermission<P extends DescribedPermission>(t: TranslateFn, p: P): P {
    const keys = KEYS[p.id];
    if (!keys) return p;
    return { ...p, label: t(keys[0], p.label), desc: p.desc ? t(keys[1], p.desc) : p.desc };
}
