// SPDX-License-Identifier: AGPL-3.0-or-later
// Apply the same restrictions to labels and changes in both Planner and My tasks.
const privateText=/[<>@\p{Cc}\p{Cf}\u2028\u2029]|:\/\/|\b(?:www\.|tel:|data:|mailto:|javascript:|password|wachtwoord|bearer|token|secret|api[ _-]?key|authorization|access[ _-]?key|private[ _-]?key|otp\b|pincode|2fa\b)|\b(?:sk[-_]|ghp_|AKIA)[a-zA-Z0-9_-]{12}|\b[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\b|[a-zA-Z0-9_-]{48}/iu

export function editorText(text,max=100){
  if(typeof text!=='string'||text.length>max||text.length>500)return ''
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- Fixed-width credential and UUID patterns on at most 500 code units.
  const normalized=text.normalize('NFKC')
  return normalized.length<=max&&normalized.length<=500&&!privateText.test(normalized)?text.trim():''
}
