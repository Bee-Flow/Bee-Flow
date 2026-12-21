# Managing Studio packages and reproducing a build

## Enable projects

Studio projects, the visual editor and typed custom components are enabled by default. Set `STUDIO_APP_CODE_COMPONENTS_ENABLED=0` on the **server** to turn them off for every organisation. `STUDIO_APP_CODE_ENABLED=0` turns off both code components and React blocks. An organisation can further restrict the `app_code` and `app_code_components` features; those settings can only turn them off. A package approval cannot override either switch. Custom components can share a canvas with native controls. App and screen creation do not ask for a mode, and existing apps are not converted. Custom components are available in signed-in web apps.

With the supplied Compose files, set the variables in the installation environment and recreate the server through your normal deployment procedure. Apply the same settings and image to every replica. On a direct install, the commented examples are in `server/.env.example`. Existing single React blocks follow `STUDIO_APP_CODE_ENABLED`. Studio project code targets the web runtime.

## Review and admit a release

Only a **platform administrator** can change package policy. Decisions apply to every organisation on the installation. Open **Administration → Modules → App libraries**; this page is server-wide and does not depend on an organisation being selected.

1. Expand **Review package details**. Check the version, licence, release fingerprint, lockfile integrity, dependency list and delivery mode against your reviewed release. Check the package's licence and advisories under your normal supply-chain policy. The compiler trial is a compatibility check.
2. Select **Test release**. The server checks a fixed example with TypeScript 7, builds it with Vite and renders the generated component with React in a separate restricted process. It saves the compiler identity, bundle digest, stage and time. The test alone grants no permission.
3. When all stages pass, select **Allowed**. The server checks the package revision, latest successful test identifier and compiler identity under the settings lock. Reload and retest after a conflict. The audit action `studio_code_vendor_changed` records tests, approvals and revocations.
4. Ask the builder for `app_code_types` to inspect available imports. Import a package by the exact entry name. Rebuild the app, run the app's own tests and publish through the ordinary gates. A package smoke test cannot qualify an app for release.
5. Clear **Allowed** to revoke access. For a server-level block, set `STUDIO_APP_CODE_VENDORS_OFF` to a comma-separated list such as `date-fns,zod` on every replica. The UI cannot override this setting. Remove the environment block and restart the server to return to the stored decision.

The catalogue is part of the installed Bee Flow image. No package name, registry URL, script, source file, Vite plugin or path can be supplied to the trial. A new or updated package must first ship in a reviewed installation. Only one revision per package is installed at a time. These imports run in the isolated app build and browser frame; the catalogue does not add packages or Node.js APIs to Bee Flow's server-side application code.

| Package in this release | Initial behaviour | Delivery |
|---|---|---|
| `decimal.js` 10.6.0 | Disabled until the exact supplied release passes its test and a platform administrator allows it. | Business decimal arithmetic. Bundled from `decimal.mjs` into projects that import it; `decimal.d.ts` supplies types. No dependencies. |
| `date-fns` 4.4.0 | Disabled until the exact supplied release passes its test and a platform administrator allows it. | Vite includes the imported code only in projects that use it. |
| `zod` 4.6.7 | The previously shipped exact revision remains available unless revoked. | Bundled into importing projects. |
| `@tanstack/react-virtual` 3.14.31 | The previously shipped exact revision remains available unless revoked. | Provided by the shared React runtime. |
| `recharts` | Unavailable. There is no reviewed entry and fixture in this image. | None. |

Previous administrator block lists are honoured. The compatibility allowance covers only the original fingerprints for Zod and TanStack. A changed package, dependency, reviewed entry point or fixture needs a new check and approval. The previous version appears in the review screen. A compiler change invalidates pending checks. Existing approvals for unchanged package revisions remain in force. An approval does not grant data, network, navigation or other app permissions. The catalogue is fixed: administrators cannot add arbitrary npm packages. Organisation libraries are separate and have their own organisation-scoped, immutable release pins.

### Effect on running apps and recovery

Revocation blocks subsequent builds that import the package, including imports through organisation libraries. A change to the set of available inputs changes build identity. Publication verifies current inputs and policy again. A revoke followed by a new grant invalidates prior test evidence even if it restores identical compiler inputs.

Existing published apps continue using their saved bundles. Bundled libraries remain in those bytes. The frame supplies its own shared React and TanStack runtime from the deployed image. Revocation does not remove a library from an existing frame, delete code, unpublish an app or terminate an open session. If exposure must stop, use the app's access or unpublish controls and the installation or organisation code switches as appropriate. Reload affected clients.

Restoring a stored draft can recover the source for repair. Making an older snapshot live checks present permissions for the packages it imports, plus model, rule, library, audience and artifact compatibility. It can reuse intact stored artifacts without launching the compiler. If a package has changed, rebuild with the approved release and retest. Earlier manifests with versions alone use the version check. Older pre-manifest components retain the legacy artifact and model checks.

## Reproduce a release

Use the same Bee Flow source revision, Node version from `.nvmrc`, npm 10.9, lockfiles, platform, compiler image, package decisions, app tree, generated SDK contracts, data model, active rule version and organisation library pins. Run the following in a **clean build workspace** at the repository root. The install steps read the pinned repository lockfiles. The application cannot request an install.

```sh
(cd server && npm ci --no-audit --no-fund)
(cd agent-hub && npm ci --no-audit --no-fund)
bash scripts/stage-server-context.sh runtime-bundle
(cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test \
  routes/studioCodeAdmin.test.js appStudio/code/projectCompiler.test.js \
  appStudio/code/orgLibraries.test.js appStudio/code/projectScale.test.js)
```

The server image's `deps` stage runs `npm ci --omit=dev` with the compiler and approved packages in production dependencies. On Linux the server's postinstall compiles `scripts/studio-compiler.c` with `cc`. Keep `package-lock.json` and the launcher `node_modules/.bin/studio-compiler` in the image. Keep the matching Agent Hub build and staged runtime with it.

For this revision the compiler uses TypeScript 7.0.2, Vite 8.4.0, `@vitejs/plugin-react` 6.3.0 and React/React DOM 19.3.1. The server owns the Vite config, strict compiler options, project alias, import resolver and generated entries. It does not read a project's Vite config, plugins, `.env`, public directory or package manager scripts. Lazy chunks and assets are part of the saved artifact. No runtime package download is needed.

Compare the build ID and the digests of the bundle, source map and manifest in the app's build record. The manifest includes the source tree, toolchain fingerprint, exact dependency versions, managed package revisions, library pins, checked files and imports. The fingerprint includes the managed build sources and lockfile integrity values. The listed packages are compiler inputs. A package in this list only contributes JavaScript to a bundled project when imported. Keep the release's original artifact and manifest for recovery.

### Upgrading an existing server

A new Bee Flow image can change the compiler fingerprint even when a project's files remain identical. Published apps retain their saved bundles. Opening a draft does not convert it. On the next save, the server checks the draft against the installed compiler and rebuilds outdated code. If a release still carries an outdated build, use **Build** in the project and run its tests again before publishing. Keep the existing release live until the replacement passes.

Granting another library on the same compiler keeps an unchanged green build usable when the server can verify its manifest and every original dependency. A historical manifest that lacks exact package revisions requires a new build for a new publication. Restoring a saved release has separate checks for the original bundle, tree, versions and permitted imports.

### Adding or updating a catalogue entry

A release maintainer reviews the candidate's provenance, licence, entry points, scripts, transitive dependencies and peer compatibility. Pin the version and integrity in the server manifest and lockfile. Maintain the fixed descriptor and trusted TSX fixture in `vendorCatalog.mts`. Do not copy a new revision into the legacy `shipped` allowance. The installation refuses unknown dependencies and install scripts for managed packages. The current bundler accepts self-contained ESM packages with internal relative JavaScript imports. A new external dependency requires an explicitly reviewed resolver change.

For a frame-provided library, update the matching Agent Hub dependency, frame entry and the trial runtime together. Compare the lockfile versions and integrities for shared dependencies in both installs. Use one React and React DOM runtime. Run the checks above, plus the publication and recovery tests on a staged runtime. Deploy the reviewed server and client together, then have the platform administrator test and approve the installed version.

## Isolation and limits

Use Linux x86-64 or ARM64 with Landlock ABI 1 or later and seccomp enabled for managed builds. The launcher limits reads to compiler inputs, required system libraries and a private project workspace. It restricts writes and blocks sockets for the compilers and the review runtime. A missing launcher, disabled kernel facilities or another Linux architecture prevents managed compilation. Managed builds require Linux isolation even when NODE_ENV is unset. Use a compatible Linux host or VM for development. If Studio reports BF3004, check the installed launcher and the kernel and container policies. The compiler does not retry without its sandbox.

Workers receive a fixed environment without installation secrets. Default server limits are 30 seconds (`STUDIO_APP_CODE_BUILD_MS=30000`) and 1024 MB (`STUDIO_APP_CODE_BUILD_MEMORY_MB`) per compiler process, two concurrent checks per server process (`STUDIO_APP_CODE_BUILD_CONCURRENCY`), 32 MiB for the combined artifact, map and manifest (`STUDIO_APP_CODE_BUILD_OUTPUT_BYTES=33554432`) and 30 build requests per person per minute (`STUDIO_APP_CODE_BUILDS_PER_MINUTE`). Keep finite limits.

When a trial fails at the compiler stage, check the installed lockfile, compiler binaries, sandbox support and limits. For a rendering failure, check the matching React runtime and the trusted example. A missing release usually indicates an uninstalled package, a version mismatch or a missing reviewed type or entry file. Restore a consistent image before retrying. The administration API returns stage and digest information without compiler stderr, app source or server paths.
