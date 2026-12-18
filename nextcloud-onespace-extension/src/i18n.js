// SPDX-License-Identifier: AGPL-3.0-or-later
import { loadState } from '@nextcloud/initial-state'

// Only fixed UI text goes through this module. Substitutions remain plain text
// so Vue and DOM textContent apply their usual escaping exactly once.
const token = /\{([A-Za-z][A-Za-z0-9_]*)\}/g
function format(message, values) {
  if (!values) return message
  return message.replace(token, (match, key) =>
    Object.hasOwn(values, key) ? String(values[key] ?? '') : match)
}

// Localised strings belong to the extension, including on native app pages.
const state = typeof document === 'undefined' ? {} : loadState('onespace_beeflow', 'i18n', {})
const messages = state?.messages || {}
export const language = state?.language === 'en' ? 'en' : 'nl'
export function t(source, values) {
  const value = Object.hasOwn(messages, source) ? messages[source] : null
  return format(typeof value === 'string' && value ? value : source, values)
}
