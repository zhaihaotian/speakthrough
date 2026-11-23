# Brief: backend plumbing (`src/firebase/**`, `src/storage/**`, `src/telemetry/**`, Firebase config files)

You wire Firebase (App Check, AI Logic instance, Remote Config, Auth, Firestore, Hosting), the
on-device archive (IndexedDB) and the telemetry meter.

Read: `CLAUDE.md`, `src/contracts/backend.ts`, `config.ts`, `telemetry.ts`, `report.ts`,
`session.ts`, `factories.ts`; `docs/ARCHITECTURE.md` sections 1 (App Check, gotcha 8), 4 and 6;
`docs/SPEC.md` sections 6 and 7; `firebase-web-config.json` (public web config of project
`speakthrough-ce8dc`); `docs/cloud-check.html` (an init sequence that works on this machine);
the official skills in `github.com/firebase/agent-skills/skills/`
(`firebase-ai-logic-basics`, `firebase-auth-basics`, `firebase-firestore`, `firebase-hosting-basics`);
SDK typings under `node_modules/@firebase/*/dist` (check every option name there).

## Exports

- `src/firebase/index.ts`: `createBackend: CreateBackend`.
- `src/storage/index.ts`: `createLocalArchive: CreateLocalArchive` (IndexedDB through `idb`).
- `src/telemetry/meter.ts`: `createMeter: CreateMeter`.

## Firebase

- `init()`: `initializeApp(config)`, then App Check **before anything else**:
  in dev (`import.meta.env.DEV`) set `self.FIREBASE_APPCHECK_DEBUG_TOKEN =
  import.meta.env.VITE_APPCHECK_DEBUG_TOKEN ?? true`; then `initializeAppCheck(app, { provider: new
  ReCaptchaEnterpriseProvider(import.meta.env.VITE_RECAPTCHA_ENTERPRISE_KEY ?? 'debug-only-placeholder'),
  isTokenAutoRefreshEnabled: true })`. The debug token value lives only in the gitignored
  `.env.development.local`; never print it, never write it anywhere else. Then
  `getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true })`.
- Remote Config: parameter `routing_policy` (JSON). `src/firebase/routing.ts` (no Firebase import,
  unit-tested): `mergeRouting(defaults, remoteJson): RoutingPolicy` validates strictly: known task
  names, mode enum, models only from `ALLOWED_MODELS`, numbers within sane ranges, tasks in
  `CLOUD_ONLY_TASKS` cannot be moved on-device, unknown keys ignored, any invalid field keeps its
  default. `routing()` is synchronous and always valid; `refreshRouting()` fetches and activates
  (short fetch interval in dev, 1 hour in production) and never rejects.
  `remoteconfig.template.json` holds the default as a deployable template.
- Auth: `signInAnonymously()` (non-blocking, never rejects); `signInWithGoogle()` upgrades the
  anonymous account by linking with a popup so history is kept; `signOut()`.
- Firestore (ARCHITECTURE section 6): `users/{uid}` and `users/{uid}/sessions/{sessionId}` holding a
  `SessionSummary` only. Persistent local cache so writes queue offline. `saveSummary` /
  `listSummaries` never reject; without a user they do nothing / return `[]`.
  `firestore.rules`: a user reads and writes only their own documents; session documents are
  validated (types, scores 1–4, sizes) and carry no transcript or code fields.
- Hosting (`firebase.json`, `.firebaserc`): `dist`, SPA rewrite, long immutable cache for
  `/assets/**` and `/pyodide/**`, no-cache for `index.html`. **No cross-origin isolation headers**
  (COOP/COEP break App Check's reCAPTCHA).
- `scripts/check-dist.mjs` (run by `npm run build`): fail if any file in `dist/` contains the debug
  token value (read from `.env.development.local` when present; never echo it) or a source map
  containing it.
- Do not run any `firebase` command that changes the project (no deploy, no rules release).

## Local archive

Database `speakthrough`, stores `sessions` (key `id`, index on `startedAt`) and `problems` (key
`id`). Full transcripts and code stay here, on this device. Tested with `fake-indexeddb`.

## Meter

`record` / `privacy` / `snapshot` / `privacyLog` / `subscribe` / `reset`. `snapshot()` returns the
same object until something changes (it feeds `useSyncExternalStore`). Averages are over successful
calls. Unit-tested.

## Tests

`mergeRouting` (every rejection path), the meter, the archive (with `fake-indexeddb`), the
dist check script on a temp folder, and the pure parts of the summary mapping. Keep every
`firebase/*` import out of the modules those tests load.

Done when your tests pass and `npx tsc --noEmit 2>&1 | grep -E '^src/(firebase|storage|telemetry)/'` is empty.
