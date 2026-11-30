/**
 * How a screen on a phone opens the sidebar drawer. The hub provides it
 * (AgentHub.tsx); a screen's own top bar shows the menu button through
 * PhoneMenuButton (or the PageHeader, which does it by itself), and a screen
 * without a bar of its own gets PhoneTopBar. Outside the hub (a test, an
 * embed) there is no drawer and so no button. The contexts live in src/ui/ so
 * the PageHeader can read them without importing the shell.
 */
export { PhoneMenuContext, usePhoneMenu } from '@/ui/shellChrome';
