/**
 * Release switch for n8n and Power Automate files only. Both the import
 * picker and upload endpoint use this value. Run npm run gen:shared after
 * changing it so the editor and server ship the same setting.
 */
export const WORKFLOW_IMPORTS_ENABLED: boolean = false;
