# Development notes

`dsh-combo` is an out-of-tree DSH bundle. The package root is the bundle boundary: `package.json` declares `dsh.bundle` and `dsh.client`, and `cordis.patch.yml` inserts the Host row. The Host entry and Client factory share the `dsh-combo` identity.

## Runtime path

1. The Host plugin registers the `dshCombo` unit with `ctx.sessionProjections`.
2. The unit increments on completed `assistant/message` rounds and committed `tool/call` events and clears at `turn/start` or `turn/end`. It publishes `{ combo, tool, changedAt }` as the Client view.
3. The Client plugin registers a component in `shell.overlay` through `ctx.slots.inject()`.
4. `uiSession.adapter.current` is the root adapter's observable current binding. The binding's `key` identifies the Session; `sessions.binding(id).session.projections.faceOf('dshCombo')` returns the projection observable.
5. The Client synchronizes row configuration directly from `configForms.get('dsh-combo')`, listening to changes with 0 HTTP roundtrips. In non-settings profiles, `/dsh-combo/config` serves as an HTTP fallback, recomputed on every request.

## Configuration path

The Host half exports a Schemastery `Config` whose fields are all `.volatile()` and typed with human-readable descriptions. Two consequences follow:

1. DSH's settings service serves the row as a namespace named after the loader entry id (`dsh-combo`), which is what the Client half's `ctx.configForms.get('dsh-combo')` binds. DSH's Plugin Manager and Agent tools inspect these schemas via `Config.listConfigs`.
2. A settings write is committed into the running references without remounting the row, so `index.js` reads `ctx.config` live (`live()`) instead of freezing a snapshot in `apply`, and the config route recomputes per request.

`@deepseek-ai/cordis` and `@deepseek-ai/schemastery` are declared under `peerDependencies` deliberately: DSH's profile resolution reads peer names to route that import to the installation's copy, preventing Cordis dual-instance conflicts while keeping pnpm from fetching duplicate binaries. The package manifest declares `engines.dsh` for runtime compatibility preflight checks.

The Client half registers the configuration page into `plugins.bundle.config` only while the Host serves the namespace (`ctx.configForms.whileServed`), and injects `configForms` softly so a profile without the settings plugin still runs the HUD. Writes go through `form.mutate([{ op: 'set', path: [key], value }], revision)`: a refusal returns `false`, and a revision that moved identifies a conflict rather than a rejected value. After a save the page drops that key's local quick-tune override and calls `refreshConfig()`, so the HUD repaints from the live route.

The package declares required Client package relationships in `package.json` under `dsh.client.inject` (`dsh-client-ui-slots`, `dsh-api-session-controller`, `dsh-client-ui-session`, `dsh-client-ui-settings`, `dsh-client-locale`), which guides DSH module DAG resolution. Client UI texts are dynamically localized through `ctx.locale.bind('dsh-combo')` backed by `locale/en.json` and `locale/zh.json`.

The package exports `./client`, `./package.json`, and `./src/*` with full TypeScript definitions (`index.d.ts` and `client.d.ts`). Ordinary feature plugins should omit `dsh.client.immediately`; DSH reserves that stage-one preload mark for boot infrastructure.

## Architecture & testing

The codebase follows the 5-Layer Pipeline architecture:
- `src/presets.js`: Immutable presets, color themes, sound themes, and tier thresholds.
- `src/state.js`: Pure Event Normalizer and State Machine (`foldCombo`, `normalizeSessionEvent`, `toComboView`).
- `src/audio.js`: Pure mathematical audio synthesis (pitch scales, transient frequencies, pentatonic notes).
- `index.js`: Cordis Host glue registering the projection unit and settings policy.
- `client.js`: React UI in `shell.overlay` with hardware-accelerated animations and `ctx.locale` localization.

Run the test suite with `npm test`. The suite contains 110+ tests covering:
- Unit logic & state folding (`test/host.test.mjs`, `test/state.test.mjs`)
- Client presentation & subagent streaming (`test/client.test.mjs`)
- Full Cordis lifecycle, fiber disposal, and projection checkpoint contract verification (`test/contract.test.mjs`)

For an integration smoke check, install this checkout into a disposable or development profile, inspect `dsh --profile <profile> --dump-config`, start that profile, and confirm the HUD appears after a tool call and disappears at turn end. The same Client module is used by the Web profile and DSH Desktop's embedded Web UI; Desktop installs use the `desktop` profile. Repeat with `enabled: false` and with an idle timeout if those options changed.

The public DSH contract references are linked from the main README. DSH is in developer preview; if an upstream contract changes, update the implementation, fixture, and these notes together.

Projection state version 3 rebuilds earlier checkpoints with thinking included. The last counted turn/step deduplicates model settlements; interrupted messages, non-append surface operations and assistant attempts are ignored. Client-side streaming token tracking (`assistant/live-chunk`) provides paced 40 ms increments with mode switching (`hybrid`, `tokens`, `tools`). Five visual presets (`particles`, `fireworks`, `slash`, `aura`, `glitch`) carry their keyframes directly inside `ComboStyles`. Six synthesized audio themes provide percussive or melodic accompaniment with automatic node disconnection upon completion and a 35 ms burst guard. Config revision 6 delivers live profile synchronization.
