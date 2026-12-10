---
title: "0057: Shared content is sealed under a stored key per scope, wrapped to each member with a post-quantum key encapsulation; whether background work may open it is a visible switch per scope"
description: Why projects, Studio apps, a person's data and an organisation's content each get one stored key, how members receive it, what the escrow switch ("allow automations") does on each tier, and what happens when a member leaves.
---

# 0057: Scope keys, per-member wraps and the "allow automations" switch

**Status:** accepted, in effect. **Code:** `server/security/scopeKeys.mts` (get, create, rotate, the escrow switch),
`server/security/scopeKeyCore.mts` (what a scope is, a member's key pair), `server/security/scopeKeyKem.mts` (the wrap
to one member), `server/security/scopeEscrow.mts` (the wrap under the organisation's root key),
`server/security/scopeMembership.mts` (who holds the key, kept in step with who may see the scope),
`server/security/projectScopeKeys.mts` (projects that existed before keys were stored),
`server/security/automationsGate.mts` (the one question background work asks), `server/stores/scopeKeyStore.mts`,
`server/usecases/encryption/scopeEscrow.mts` and the `/encryption` routes of projects, Studio apps and `/me`.
**Enforced by:** `server/security/scopeKeys.pg.test.js`, `server/security/scopeMembership.pg.test.js`,
`server/security/scopeKeyKem.test.js`, `server/security/automationsGate.pg.test.js` and
`automationsGate.jobs.pg.test.js` (every unattended runner stops on a zero-knowledge scope with the switch off),
`server/core/automationRunner/datatableResolve.scope.pg.test.js`, the tenant isolation matrix for the new routes.

## Context

A project's key used to be derived from the organisation's root key and the project id. That made the root key
impossible to rotate without re-encrypting every project, tied a project to the organisation it was created in, and
gave a zero-knowledge organisation no way to share a project's content with a member without the server being able
to read it as well. Studio apps, a person's own datatables and an organisation's content each chose their key in a
different way, and background work (automations at night, Cowork, mailbox hooks) opened whatever it could reach.

## Decision

- **One stored random key per scope**, never derived: `u` a person's own key, `ud` a person's data, `p` a project,
  `a` a Studio app, `o` an organisation's content. Its id is `<type>:<id>:<version>` and is written into every value
  sealed under it (0056).
- **A project that already had content** keeps the key its content was sealed under: the derived key is stored as
  version 1, so no existing value has to be converted, and the root key can be rotated from then on.
- **Members receive the key as a wrap to their own key pair.** Every person gets an ML-KEM-1024 + P-384 key pair at
  the first sign-in or unlock that has their data key in the session; the private half is wrapped under that data
  key. A scope key is wrapped to a member's public key with a hybrid encapsulation (`bf-scope-grant-v1`, key id and
  member in the derivation and the additional data). Adding a member needs only their public key. When the person
  adding them cannot open the key (an administrator who is not a member, on zero-knowledge), the grant waits as
  `pending` and is completed in the next session of a member who can.
- **Escrow is a switch per scope ("allow automations").** On: the scope key is also wrapped under the organisation's
  root key (`sys:ork:<org>`), so the server can open it for background work.
  - Managed tier, without encryption, and an organisation's own content: always on, not shown as a choice.
  - Zero-knowledge: off for a new project, app or account; kept on, visibly, for a scope whose content the server
    could already read before this version. Turning it on happens from a member's session; turning it off deletes
    every escrow wrap and rotates the key. Both are audited (`scope_escrow_enabled`, `scope_escrow_disabled`).
- **Background work asks one question first.** Every unattended runner (Studio triggers, record triggers, webhooks,
  mailbox syncs and hooks, automations on a personal datatable, Cowork, knowledge-base syncs, MCP tokens) calls the
  automations gate for the scope of the data it touches. On zero-knowledge with the switch off it stops with
  `scope_automations_off` (423, "Automations are off for this project/app"), before anything is read or written.
  It never writes plaintext because a key was missing.
- **A member who leaves** loses their wraps, and the key rotates: new content gets a new version, older content stays
  readable for the members who hold the older version and is sealed again lazily (through escrow when it is on,
  otherwise in a member's session).

## Consequences

- On the managed tier nothing changes for users: escrow is always on and every automation keeps working.
- On zero-knowledge, an organisation decides per project, app or person whether automations may read that content;
  the settings show the choice and who made it.
- A person's key pair is wrapped under their data key, which a change of password or PIN, a recovery-key reset, the
  move to OPAQUE and a tier switch all keep. Only when the data key itself is gone for good (the first sign-in after
  an administrator's reset) is the pair replaced, and that person's grants wait for escrow or a member who holds them
  (`server/auth/dekChange.scopeKeys.pg.test.js`).
- The organisation's root key can rotate: it wraps scope keys and is no longer an input to them.
