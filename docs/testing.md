# Testing REA

Use this guide when choosing coverage, pruning tests, or running a verification
lane. For commands, jump to [developer commands](#developer-commands); for engine
prerequisites, use [real-toolchain lanes](#real-toolchain-verification-lanes).

Prefer real public CLI/MCP workflows, then production-boundary integration,
then goldens captured from real producers. Keep module tests for distinct
failures or semantics that stronger workflows cannot reliably reproduce.
Paths, compiled imports, and suite names do not establish test depth.

Prune tests that mirror implementation details or duplicate a stronger claim.
Before deleting a distinct regression, identify the replacement scenario and
assertions. Preserve malformed formats, cancellation, cleanup, permissions,
capacity, target identity, and combinations with distinct interactions.
Trivial helper assertions need no replacement. Remove abandoned production
scaffolding only after checking runtime and verifier consumers, including
compiled imports.

Use representative scenarios rather than Cartesian matrices of equivalent
cases. Share setup without hiding inputs or expected evidence. For successful
`Result` values, throw the typed error before asserting the value; a preceding
`.ok` assertion adds no coverage. Protocol fixtures must reject unmodeled
commands and preserve actual producer reply shapes.

`createTestTempDirectory` in `tests/fixtures/temporaryDirectory.ts` registers
awaited cleanup for each test. File handles and child processes retain their
own teardown hooks.

NES/SNES cartridge adapters share descriptor admission and ownership in
`src/native/cartridgeFile.ts`. Failed cleanup retains the exact handle owner
for retry. When acquisition and cleanup both fail, the existing error-composition
contract preserves `primary_error` and `cleanup_error` diagnostics under
`cleanup_incomplete`. Boundary checks use real files and injected close failures
to verify malformed input, cancellation and retry ownership together.

NES module scenarios share ROM/input/report admission in
`src/domain/nesSource.fixture.ts`, while retaining their literal PRG/CHR ranges,
device assumptions and expected evidence. This helper requires a derived trace;
unsupported and cancellation cases use the raw production boundary. Client
configuration assertions in `tests/support/clientConfiguration.ts` forward every
request argument. `expectClientConfigured` checks the status;
`expectClientUnchanged` checks the entire returned result.

Stateless source-analysis matrices may share a file-owned stdio MCP connection
and retain representative compiled CLI parity checks. Every distinct source
scenario still runs through the public workflow; session-lifecycle scenarios
need their own sessions and cleanup assertions.

The CLI startup boundary observes actual Node module resolution. Complete help
registration must not load analysis implementations for unselected commands.
Positive compiled workflows check SFC cartridge inspection, disassembly and
discovery, managed comparison and process capture, alongside JavaScript analysis
and native-provider status. The process-capture control reports a visible skip
when the host lacks native PTY authority. SFC discovery and disassembly retain their shared
cartridge source admission. Separate catalog and delivery checks verify all
commands, default SDK schemas, Evidence and command-specific cleanup; import
isolation alone does not establish those behaviors.

FC/SFC acceptance uses `tests/support/cliMcpDelivery.ts` for named SDK schema
validation, complete CLI/MCP Evidence parity and text/structured-result parity.
Schema-only checks use `mcpContractsFor` to share that connection's named
catalog and validators. Malformed requests still reach `client.callTool`
unchanged after their separate schema rejection checks.
Test-owned sessions use `connectTestMcp`, which registers teardown before
initialization. File-owned fixtures retain explicit connection cleanup. Cleanup
attempts both the SDK client and transport, preserving either failure.
Explicit capacity workflows also recover and validate retained Evidence through
the existing delivery oracle. `tests/support/advertisedSchemas.ts` caches exact
schema content with a private Ajv registry per schema, preserving reference
bases and allowing different schemas to use the same ID. Board-specific ROM
programs and expected offsets remain literal inputs to the shared checks.

In-memory MCP workflows use `tests/fixtures/applicationMcpHarness.ts` with
caller-selected sessions, SDK identities and server options. It registers test
cleanup before initialization, closes RPC resources before the session and
checks the session's `Result` before releasing ownership. The underlying
`createTestMcp` registry retains failed SDK cleanup stages, coalesces concurrent
cleanup and preserves initialization and close failures together. Successful
stages are not closed again during retry. The ownership boundary uses real SDK
connections with injected close faults; it does not establish real-provider
behavior.

Maximum MMC5, Namco163 and VRC6 PPU projections use the same delivery checks.
The MMC5 frozen-background workflow also retains 1024 controlled multiplier
reads, which push its complete result beyond the default stdio response budget.
The recovered export must retain every Evidence field and pass the bundle validator. The helper exposes
retained-delivery receipts only after those checks pass. The MMC1B/SNROM serial
RAM disable/re-enable regression runs through both public adapters, including
the exact return PC, retained RAM writers and mapper-write replay.

CLI/MCP JSON parity uses Node's strict deep comparison for both structured and
text delivery. The complete 29-workflow MMC5 background diagnostic retained all
fixtures and assertions: 58 strict comparisons agreed with the prior matchers,
and took about 1.4 seconds together rather than 8 seconds. Under normal mixed
workers, the complete strict-parity matrix took about 199 seconds. Its outer
deadline is 240 seconds; both maximum-projection cases retain 180 seconds.
Every case uses the default SDK response budget.

After `tools/list`, the pinned MCP SDK client compiles every advertised output
schema before sending its first tool request. A local macOS measurement with
SDK 2.3.1, Node 24.18.0 and 179 tools took about 11 seconds for this compilation
alone. The acceptance project owns a 90-second cold-workflow deadline, or
120 seconds under coverage, for compiled CLI and default-SDK startup, schema
compilation and analysis. Composed gameplay workflows reached the former
45-second outer limit under the two bounded workers: a controller timeline took
45.7 seconds and serial-input packing took 45.2 seconds before timeout cleanup.
The shared project budget replaces the timeline's temporary per-test override;
all scenario assertions and narrower child/cancellation watchdogs remain intact.
Source and ordinary boundary projects retain their 30-second default, or
60 seconds under coverage. Explicit case-specific deadlines still take precedence.

SFC gameplay stack-transit coverage uses literal cartridges to connect an input
guard, helper INC/DEC, post-return threshold and caller-proposed candidate result
through ordinary PHP/PHB/PHA and matching pulls. Short, cross-bank and nested
calls retain their original physical frame and effect references. Separate
cases cover same-value stack aliases, partial or unknown SP footprints, native
word bus order, zero-write pulls followed by long unchanged corridors, joins,
fresh writes and allocation rejection. Stack effects never become gameplay data
flows; symbolic input/register/flag identities keep their original boundaries.
Staged stack/DMA phases and full WRAM invalidations retain negative coverage.
The public CLI/default-SDK workflow verifies source SHA, Evidence parents and
inline/retained parity after the fixture ROM is removed. These authored programs
verify source derivation, not observed play or commercial-game meanings.

```bash
npm run test:local -- src/domain/gameplay/snesGameplayMemoryStackGraph.test.ts src/domain/gameplay/snesGameplayMemoryStackWriters.test.ts src/application/binaryDiagnostics/CartridgeGameplaySnesStacks.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplaySnesStacks.test.ts
```

Gameplay guide coverage projects the original pending rule owners into a short
reading view without changing the canonical report. Native FC/SFC workflows
verify exact input masks, caller and sampled-button qualifications, historical
conditions, physical RAM effects, register values, comparison thresholds and
candidate meanings before the detailed evidence. Separate tests retain late
scopes, word bytes, unknown facts, original statement identities and allocation
refusals. A before/after native corpus compares every normalized report field
except `draft_text`; CLI/default-SDK workflows retain full Evidence parity and
the complete detailed rule text after ROM removal. A shorter guide does not
establish a game's core loop, physical input effects or commercial-game rules.

Candidate-action reading coverage runs actual authored FC/SFC discovery through
the gameplay projection and original owner summaries. Check the leading
`候选动作摘要` against exact original RAM effect membership, point IDs, widths,
write phases and certainty. Seed stores and shared updates cannot borrow
another effect's gate; word bytes and dummy writes do not add action counts.
The native NES cases retain unknown result values while excluding dummy bus
writes from action items. Unclassified write phases keep the existing
formatter's qualification; this new native corpus does not claim to demonstrate
that phase. Pure load/comparison views with no eligible RAM data write do not
acquire an action item.

The source lane retains exact-mask and late-scope boundaries, address/index
sources distinct from value operands, original candidate condition ownership,
and capacity refusal before new view expansion. `同视图判断` does not assert
that every displayed effect supplies or causes that predicate. Compare the
canonical fields and original indices independently of the changed reading
text; keep the old detailed guide intact. These source cases do not establish
compiled CLI/default-SDK delivery, observed play or commercial-game meanings;
public execution remains a separate parent artifact gate.

```bash
npm run test:local -- src/domain/gameplay/gameplayCandidateAction.test.ts src/domain/gameplay/gameplayPlayGuide.test.ts src/domain/gameplay/gameplayEffectControlConsumers.test.ts src/domain/gameplay/gameplayRuleInputMeanings.test.ts
```

Comparison-memory-source coverage derives real FC/SFC numeric operand paths
to the first actual RAM read and its last final definite writer. Native source
and byte-rule tests separate lhs/rhs, operand/output/write byte coordinates,
word carry/borrow and shift direction, physical/value qualifications and original
proof references. Earlier RMW seeds and pointer/index-only histories do not gain
direct comparison-input witnesses. Structural recipe consumption is distinct
from Boolean influence or changing a result.

Consumer tests use actual native projections and production Pending owners.
They retain same-effect membership, exact branch/flag comparison binding,
partial-scope cuts, non-comparison flag roots, point-specific labels, original
proof-array identity and allocation refusal. A missing scoped certificate stays
unknown rather than becoming an address-only claim. The guide adds reading
lines without new canonical statements or owner/input/guard/update counts.
Use the source lane below separately from compiled CLI/default-SDK verification;
these cases establish no commercial gameplay meaning or observed button effect.

```bash
npm run test:local -- src/domain/gameplay/gameplayComparisonMemorySources.test.ts src/domain/gameplay/gameplayValueByteInputs.test.ts src/domain/gameplay/gameplayComparisonMemorySourceNarrative.test.ts
```

Leading physical-flow coverage reuses authored native cartridges and original
Pending owners. FC INC followed by an actual RAM load/CMP and SFC word DEC
followed by load/CMP retain their exact comparison-byte certificates, final
write phases and logical slots. Separate official memory-result cases retain
native Z/N/C producers directly, including a later same-cell store that does
not replace the earlier flag writer. Actual-read conditions without a numeric
comparison retain their own subject and mask proof. No new CPU evaluation or
register-result alias is introduced by the reading card.

Check the actual supplier, rather than the desired earlier counter event,
when another load or overwrite supplies a condition. Keep complete qualified
joins distinct from unresolved paths, partial words and index-only sources.
Native source tests preserve original report fields, source references,
candidate-edge ownership and parent Evidence; only the leading draft text can
change. Public CLI/default-SDK delivery remains a separate artifact gate, and
neither lane establishes observed input influence or commercial-game meanings.

```bash
npm run test:local -- src/domain/gameplay/gameplayFlowDraftPhysical.workflow.test.ts src/domain/gameplay/gameplayFlowDraftCards.workflow.test.ts
```

Original-update reading coverage reuses the same native effects and original
store-source records. Check RMW operand/result pairs, word logical slots,
final versus dummy phases, carry/decimal inputs, unknown or partial values,
TSB/TRB operands and reads from a cell different from the write target.
Register stores retain complete literal/copy/arithmetic/logical/unary source
graphs without treating that graph as the target RAM's previous value.
Repeated stores of one operation result must not duplicate the operation or
change canonical update counts.

Generic source-graph checks retain topological definitions, every original
input tuple and byte extraction, sampled reads distinct from literal constants,
scope/cycle unknowns and capacity refusal. Native workflows remain separate
from typed malformed-boundary probes and the compiled CLI/default-SDK gate.
Only draft reading text changes; the complete original report, source references,
parent Evidence and unverified game meanings stay intact.

```bash
npm run test:local -- src/domain/gameplay/gameplayFlowDraftUpdate.workflow.test.ts src/domain/gameplay/gameplayValueRecipes.test.ts
```

Original-decision workflows retain four explicit native flag roots: comparison,
register operation, load/transfer and memory update. Check BNE's false Z value
separately from its taken direction, native unknowns against caller choices,
independent flag retirement, historical word widths, scopes and typed BIT
conditions that have no numeric flag root. Leading-card substitutions must
belong to the exact same effect and original comparison; preserve store-before
unknowns, selected bytes, partial values, operand order and wrapped N semantics.
Neither a calculated satisfaction result nor a caller outcome fills a native
flag or creates an update card for a pure register operation.

```bash
npm run test:local -- src/domain/gameplay/gameplayConditionDecision.workflow.test.ts src/domain/gameplay/gameplayFlowDraftDecision.workflow.test.ts
```

Exit-follow-up workflows compare the exact original exit, region metadata,
effect objects and independent local-gate certificates. Shared join writes,
nested guards, same-cell analysis events, possible or unclassified writes and
I/O records must not acquire stronger control or certainty. Qualified call
prefixes keep the actual call/return proof; missing later or unselected returns
cannot extend them. Scope cuts preserve established prefixes, and unknown stops
must not become assertions that no effects exist.

Continuation workflows check one-hop original edge navigation, both actual
conditional choices, missing corridor points, calls and cycles. A next condition
does not make the outer condition a gate for its inner effects or create another
owner, card or update count. Source workflows and compiled public delivery remain
separate evidence.

```bash
npm run test:local -- src/domain/gameplay/gameplayExitConsequences.workflow.test.ts src/domain/gameplay/gameplayExitContinuations.workflow.test.ts
```

Direct-exit flow coverage includes original conditional RAM updates with no
post-update comparison, alongside existing value/physical flow cards. Reuse
native rejoin clones and NES discovery fixtures to ensure such exits are not
silently omitted. Input attribution is not required: an original word store or
constant-masked condition can retain updates without an identified input action.
Check exact exit/effect identities, independent gate qualifications, shared joins,
one-hop next conditions and unchanged canonical owner/update counts. Existing
CLI workflows add assertions without replacing their original evidence checks,
ROM calls, timeouts or work budgets.

Stored-condition sensitivity coverage distinguishes structural consumption from
the exact mathematical condition function. Kernel tests use all three-variable
truth functions and deep iterative graphs; native recipe workflows retain source
aliases, distinct actual reads, 8/16-bit routing, arithmetic C/D and explicit
unknown parameters. Existing main and AND-zero public flows check sensitive,
insensitive and unknown masks plus qualified formal examples, while preserving
the original raw/native flags, caller candidates and canonical assertions.
These checks do not establish executable input interventions or actual gameplay.

```bash
npm run test:local -- src/domain/gameplay/gameplayBooleanFunctions.test.ts src/domain/gameplay/gameplayStoredConditionSensitivity.workflow.test.ts
```

Typed state-predicate reading coverage uses actual FC/SFC native projections
and production Pending owners. Complete identity-only comparison byte paths
can label an original RAM read in `变量条件：`; transformed, partial, unknown
identity or selected-ROM paths cannot become unchanged RAM thresholds. Keep
known dynamic samples distinct from constants, preserve lhs/rhs unsigned
direction and wrapped subtraction-sign semantics, and display word low/high
slots independently of RMW bus order. Unknown native values and caller-selected
exits retain their original qualifications.

Consumer cases check original read-point labels against branch aliases, both
RAM comparison sides, omission or generic sides under partial scope, exact
branch/flag binding, non-comparison owners and allocation refusal. Each action
adds at most one line without expanding original members or canonical indices.
The old same-view judgment, local gates, footer and unverified candidates remain
intact. These authored source checks do not establish observed gameplay,
counterfactual input influence or a commercial game's win/loss rules; compiled
CLI/default-SDK delivery is a separate artifact verification lane.

```bash
npm run test:local -- src/domain/gameplay/gameplayComparisonStatePredicate.workflow.test.ts src/domain/gameplay/gameplayComparisonStatePredicateNarrative.test.ts src/domain/gameplay/gameplayCandidateAction.test.ts
```

Condition-substitution source coverage uses actual authored native projections
and the original Pending owners. It compares substitution of one original
effect's operand/result bytes into the same retained condition, preserving
operand slot order, original write coordinates, different operation/input
widths and genuine constant counterparts. A result is a mathematical predicate
calculation, not execution of two branches or replay of a CPU update. Stores
retain unknown before values, unknown scalar bytes stay unknown, and dummy
writes or earlier flows cannot supply missing operands.

Consumer cases check exact effect-object association without borrowing an
earlier seed, false-to-true reading, stores and native unknown values, a real
XBA word permutation, scope and non-comparison boundaries, labels-only string
capacity refusal and unchanged original owners/indices. Existing candidate
and footer qualifications remain intact. These source cases do not establish
button-press counts, sufficient inputs, observed play or commercial win/loss
conditions; compiled public CLI/default-SDK delivery is verified separately.

```bash
npm run test:local -- src/domain/gameplay/gameplayComparisonStateTransition.test.ts src/domain/gameplay/gameplayComparisonStateTransition.workflow.test.ts src/domain/gameplay/gameplayComparisonStateTransitionNarrative.test.ts src/domain/gameplay/gameplayCandidateAction.test.ts
```

SFC status-value coverage uses real authored native programs to retain numeric
A byte sources through REP/SEP and ordinary memory RMW instructions without
extending the original Boolean/copy channel. Early or later hidden-high
literals, nonzero hidden A.high, opaque high scalars, cleared X/Y highs, calls
and original frontiers remain distinct. Complete old numeric identities can
reach existing comparison-memory-source, typed state-predicate tuple and
8-bit-operation/16-bit-input substitution views; missing identities are not
reconstructed from known native values or bit masks.

Consumer cases keep real full/late game scopes and original-read labels,
preserve original Pending owners/indices and cut a missing status point. A
separate pure-byte variant compares native $A502 with $0002: low byte 2 cannot
replace the native false word equality, original inequality exit or unchanged
Boolean subjects/input proofs. These are native source/projection checks,
not real play, verified input influence, button counts or a commercial game's
threshold semantics. Compiled public CLI/default-SDK delivery remains separate.

```bash
npm run test:local -- src/domain/gameplay/snesGameplayStatusValueSources.test.ts src/domain/gameplay/snesGameplayStatusValue.workflow.test.ts src/domain/gameplay/snesGameplayStatusValueConsumers.test.ts src/domain/gameplay/gameplayComparisonStateTransition.workflow.test.ts
```

Stored-result comparison coverage uses real FC tracing and SFC discovery for
store-then-CMP programs with no intervening RAM reload. Source tests verify
the original shared value byte, separate transport paths, definite physical
store and exact side/slot mapping. Identical word byte values and independent
same-cell stores remain distinct. Unique original sequential order is checked
separately from value identity; other branches, joins, calls, stack/device
work, independent entries, missing coverage, unresolved edges and cycles do
not acquire a history certificate. Unknown native values are not filled in.

Consumer cases preserve old canonical statement and rule-summary prefixes,
including indices of original state supports. They append only a missing
plain condition context with empty state changes; existing Pending owners are
unchanged. Tests retain threshold and same-exit unverified caller candidates,
word byte coordinates, write-point labels, full path/history/branch/flag scope
and labels-only allocation refusal. A separate actual-read/last-writer witness
can coexist without being replaced by the new store relation. These authored
programs establish neither observed gameplay nor input sufficiency or a
commercial game's win/loss meaning. Compiled public execution is a separate
artifact gate.

```bash
npm run test:local -- src/domain/gameplay/gameplayStoredResultHistory.test.ts src/domain/gameplay/gameplayComparisonStoredResults.test.ts src/domain/gameplay/gameplayComparisonStoredResults.workflow.test.ts src/domain/gameplay/gameplayComparisonStoredResultConsumers.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplayStoredResults.test.ts
```

Stored-dependency source cases distinguish unchanged-result identity from
later numeric-recipe consumption. Actual FC/SFC programs cover arithmetic,
AND followed by AND #0, shifts and word byte mappings. They retain the
original per-output-byte path, at least one post-store operation, separate
history qualification and unknown native facts. Constant-output consumption
does not establish Boolean influence. Identity and actual RAM-reload cases
remain distinct rather than being promoted from equal values.
The order boundary requires strictly reversed after-store transformations
and actual non-increasing order for each new transport prefix before it
rejoins the stored identity path. A valid pre-store identity tail retains its
original pre-store history and is not counted as a post-store operation;
future or internally out-of-order prefixes are rejected.

Consumer cases preserve the complete old identity row, original canonical
prefixes and exact condition/candidate ownership. A real mixed word comparison
retains a transformed low byte and an unchanged high byte in one card with
only one fallback owner. Other cases cover every original operation/path/
history/branch/flag scope point and labels-only allocation refusal before new
index or text expansion. They add no owner state change, target-before value,
input effect, action count or observed game result. Compiled public delivery
remains a separate artifact gate.

```bash
npm run test:local -- src/domain/gameplay/gameplayComparisonStoredDependencies.test.ts src/domain/gameplay/gameplayComparisonStoredDependencies.workflow.test.ts src/domain/gameplay/gameplayComparisonStoredDependencyConsumers.test.ts src/domain/gameplay/gameplayComparisonStoredResultConsumers.test.ts
```

Local effect-control coverage checks positive `guard_effect_controls`
certificates from complete NES/SFC discovery prefixes, ending before the first
shared ROM-code frontier. Native authored programs distinguish an outer input
guard, a RAM game-mode guard and INC/DEC candidates from stores shared by both
inner outcomes. Original-event witnesses remain distinct from conservative ROM
site cuts; cloned shared instructions do not establish exclusive effects.
Source cases cover independent entries and bypasses, incomplete or unresolved
control, phases and internal cycles, trace/opposite-path limits, known common
entries as unexecuted cuts, explicit NES discovery operations, and native
single-target SFC BRA/BRL normalization to canonical jumps.

NES code-only frontier cases retain unresolved original event edges and all
candidate ROM coordinates while qualifying only a shared code-entry cut.
Required `boundary_transfer_refs` resolve through canonical
`control_target_frontiers`; they add no candidate state to reachable scope and
grant no value or memory continuity. Consumer scope checks retain the original
edge's source point and certificate proof without borrowing candidate labels
or outcomes. Missing certificates, proof refs or scoped source points cannot
stand in for an event boundary.

Shared checks retain strict packet fields and actual MCP SDK/Ajv2020 conversion,
original proof identities and allocation refusal. Consumer checks preserve
original direct effects and historical `guard_path` ownership, exact typed
`effect_control` support, frozen view membership, possible/unclassified writes,
whole-input versus exact-mask meanings, scope/point labels and unverified
candidate outcomes. Gates add no physical reads, writes or update count and do
not make a whole predicate or an individual input sufficient for execution.
The three source modules below are separate from the compiled CLI/default-SDK
workflow. Run that focused public workflow after its required artifacts are
built; source checks alone do not establish Evidence delivery, observed play,
hardware behavior or commercial-game meanings. No public pass count is claimed
here.

```bash
npm run test:local -- src/domain/gameplay/gameplayEffectControlAdmission.test.ts src/domain/gameplay/gameplayEffectControlsNative.test.ts src/domain/gameplay/gameplayEffectControlConsumers.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplayEffectControls.test.ts
```

Register-operation flag coverage follows authored FC/SFC decrement, shift and
logical results directly into branch conditions, without result stores or an
invented comparison. Native tests retain exact Z/N or C/Z/N ownership, nullable
facts, carry-in versus carry-out, historical SFC width, per-flag retirement and
original control/phase boundaries. Shared admission and consumer checks cover
malformed flag sets, source substitutions, scope and independent RAM views.
CLI/default-SDK workflows connect input guards, real RAM updates, typed result
conditions and caller-proposed outcomes, with full inline/retained Evidence
parity after ROM deletion. These authored sources do not verify commercial
gameplay meanings.

SFC known-load gameplay coverage uses authored native programs in which
`LDA`/`LDX`/`LDY`, the six supported A/X/Y copies and `XBA` retain original
N/Z producer identity after native `condition_value` retires. Checks distinguish
the historical producer width from later M/X settings, word Z's complete byte
sources from N's actual high-byte sign mask, and actual reads from branch-local
aliases or same-value events. Existing unknown/partial retained predicates,
per-flag retirement, local control/frontier/phase boundaries and unsupported
register or pull identities remain separate.

The public CLI/default-SDK cases connect an exact input guard, physical RAM
increment/decrement, known reload and typed BEQ/BMI condition to a caller's
candidate outcome. They check late scopes, original point labels, independent
RAM views, exact-mask versus whole-read meanings, source references and full
inline/retained Evidence parity after fixture ROM deletion. The projection
continues to reuse existing actual-read subjects and physical memory flows;
the separate generic register-result coverage below retains explicit bindings
without adding an arithmetic update. These authored fixtures
do not establish observed input, commercial-ROM coverage or verified game rules.

```bash
npm run test:local -- src/domain/gameplay/snesGameplayLoadedFlags.test.ts
npm run test:focused -- tests/acceptance/applications/snesGameplayKnownReads.test.ts
```

Load/transfer-result coverage uses authored native NES and SFC programs with
bare loads or supported register copies followed directly by N/Z branches.
Shared admission checks the original instruction, platform, historical width,
nullable source/result tuple cardinality, exact native flag owner and branch
proof, unknown facts and per-flag retirement. Register results are separate
from numeric operation nodes and never count as updates. NES TSX is supported;
SFC TSX and other unowned stack/direct-page/pull identities are not. SFC XBA
retains its byte N/Z result independently of accumulator mode.

Distinct consumer cases cover direct RAM reads with independent physical RAM
cards and later same-cell stores, plain IO copies with whole-byte caller
meaning, bare indexed ROM reads with zero updates, a genuine selector INC and
its prior input guard, exact candidate edges, historical word N/Z across SEP,
relevant-null high sources, XBA's existing high-byte transport ancestry,
unknown native flags, cycles, strict graph mappings and allocation refusal.
N follows the last destination slot and Z all slots; a null slot cannot be
filled from another byte, a current register value or native bit knowledge.
The short guide explicitly preserves unknown source slots. Existing value,
comparison, address-selection, memory-result and guide cases retain their own
models and independent views.

The public CLI/default-SDK workflow covers direct indexed loads, input-index
lookup with no update, historical word-result N across mode changes and SFC
word-read lookup with a real word update. It checks original native parents,
physical records and previous numeric nodes, source references, point labels,
whole-read versus bit meanings, exact unverified candidates and late scopes.
Complete inline/retained Evidence stays equivalent after fixture ROM deletion.
These authored programs do not establish physical play, Boolean bit influence,
counterfactual input effects or commercial-game rules.

```bash
npm run test:local -- src/domain/gameplay/nesTraceGameplayRegisterResults.test.ts src/domain/gameplay/snesGameplayRegisterResults.test.ts src/domain/gameplay/gameplayRegisterResultAdmission.test.ts src/domain/gameplay/gameplayRegisterResultConsumers.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplayRegisterResults.test.ts
```

Memory-result flag coverage uses authored NES/SFC programs with direct memory
INC/DEC zero/sign branches and shift/rotate carry branches. Native and shared
admission checks retain the original effect's Z/N or C/Z/N facts, nullable
native flags, exact result refs, original instruction/width and source
qualification. NES dummy writes cannot seed results; SFC word bus order stays
separate from logical result-byte positions. Unsupported combined operations,
TSB/TRB, per-flag clobbers, malformed packets and control/phase boundaries do
not acquire result identity from a matching value or RMW label.

Consumer checks retain all original word operands, one physical update per
effect, standalone updates with missing upstream flows, exact scope cuts,
cycles, independent RAM cards, point labels, exact-mask input meanings and
unverified caller outcomes. They require an explicit effect-to-condition flag
link without a fake reload, operation-before read relabeled as the result or
register-value DAG node. The public CLI/default-SDK workflow checks the native
source and selected drafts through inline and retained Evidence after fixture
ROM deletion. These authored programs do not verify hardware behavior,
physical input or commercial-game rules.

```bash
npm run test:local -- src/domain/gameplay/nesTraceGameplayMemoryFlags.test.ts src/domain/gameplay/snesGameplayMemoryFlags.test.ts src/domain/gameplay/gameplayMemoryResultAdmission.test.ts src/domain/gameplay/gameplayMemoryFlagConsumers.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplayMemoryFlags.test.ts
```

Memory BIT N/V coverage uses authored NES/SFC byte and word operand reads.
Native cases retain exact BIT producers, historical widths, bit 7/6 or 15/14
predicates and original actual-read subjects, including word high-byte masks.
Immediate BIT, later flag writers and control/phase boundaries remain separate.
Consumer cases distinguish operand V from arithmetic overflow, preserve the
earlier physical writer and complete word-update operands, and require that a
pure BIT read adds neither an update nor an effect. Direct SFC input reads keep
unknown native V and its original proof while exact-mask, whole-read, caller
candidate and late-scope associations remain separate.

The public CLI/default-SDK workflow follows original RMW writes through BIT
and a later same-cell store to the exact selected condition and candidate.
It checks independent RAM views, point-qualified meanings and complete inline
and retained Evidence after fixture ROM deletion. Existing memory-result
consumer checks remain in place. This adds no condition schema, value DAG,
BIT write or CPU solver, and these authored programs do not establish hardware
behavior, physical input or commercial-game rules.

```bash
npm run test:local -- src/domain/gameplay/nesTraceGameplayBitFlags.test.ts src/domain/gameplay/snesGameplayBitFlags.test.ts src/domain/gameplay/gameplayBitFlagConsumers.test.ts src/domain/gameplay/gameplayMemoryFlagConsumers.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplayBitFlags.test.ts
```

NES memory BIT Z coverage retains both original sides of A-and-operand zero
tests. Native fixtures distinguish pure structural constants from raw-known
dynamic input recipes, preserve original producers and references, and keep
partial possible-one masks, unknown flags, per-flag retirement and original
control/frontier/phase boundaries. Constant A emits `masked-operand`; a proved
constant operand emits `masked-value`; dual, partial or unproved sources retain
the expression. Constant-side proof remains with global actual accesses and
physical flows; a proved zero expression has no participating subjects.

Consumer cases check both mask directions, exact-role pair acceptance tables,
and joint or ambiguous legacy SFC predicates that preserve their functions
without claiming a single side is sufficient. They retain independent RAM
cards beside a real update chain, exclude later same-cell writes from the
original read, and preserve exact input masks, scope and unverified candidate
edges. BIT adds no effect, update, value-DAG root or `memory_result`.

The public CLI/default-SDK workflow covers constant-A, constant-operand,
dual-input and zero cases, with original physical records, point labels,
candidate meanings, late scopes and complete inline/retained Evidence after
ROM deletion. The `masked-operand` schema accepts matching 8/16-bit widths;
only the NES 8-bit factory gains the new Z projection here. Existing SFC Z
behavior and the older N/V and memory-result regression cases remain separate.
These authored programs do not verify commercial-game meanings, physical
input behavior or hardware execution.

```bash
npm run test:local -- src/domain/gameplay/nesTraceGameplayBitZero.test.ts src/domain/gameplay/nesTraceGameplayBitZeroPhases.test.ts src/domain/gameplay/gameplayBitZeroConsumers.test.ts src/domain/gameplay/gameplayInputPairs.test.ts src/domain/gameplay/gameplayBitFlagConsumers.test.ts src/domain/gameplay/gameplayMemoryFlagConsumers.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplayBitZero.test.ts
```

ROM address-selection coverage uses authored native NES absolute-indexed X/Y
and SFC absolute-indexed X/Y or long-indexed X reads. Producers retain the
original index byte sources and native facts separately from selected ROM
bytes. Shared cases check native-qualified exact reads, widths and nullable
slots, invalid source/read ownership and cycles spanning numeric and address
dependencies. `Access.other` never supplies ROM classification, and shared
admission does not remap the target.

Distinct consumer cases cover a real selector RMW with an independent numeric
RHS RAM card, pure-input lookup with zero updates, one input serving numeric
and address paths, repeated same-PC/equal-valued events, later overwrites,
historical SFC index/read widths with actual stored-value reloads, a missing
high-index source, exact labels/scopes/candidates, strict graph coordinates and
allocation refusal without source mutation. The ordinary condition view and
play guide retain lookup dependencies without inventing an update, arithmetic
operand, result byte, read or write. Existing value, comparison and guide
regression modules preserve their earlier semantics.

The public CLI/default-SDK workflow checks native counter, whole-byte input,
word-read and long-index cases, original numeric provenance, independent RAM
views, original point-qualified meanings, unverified candidates and late
scopes. It compares complete inline/retained delivery after fixture ROM
deletion. Support follows retained numeric store/operation/comparison read
roots and explicit load/transfer register-result roots, including bare
`LDA table,X; BEQ`. These checks do not prove
Boolean bit influence, changed gameplay under another index, hardware behavior
or commercial-game rules.

```bash
npm run test:local -- src/domain/gameplay/nesTraceGameplayAddressSelection.test.ts src/domain/gameplay/snesGameplayAddressSelections.test.ts src/domain/gameplay/gameplayAddressSelectionAdmission.test.ts src/domain/gameplay/gameplayAddressSelectionConsumers.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplayAddressSelection.test.ts
```

Indirect ROM-selection coverage adds authentic official NES
`LDA`/`ADC`/`SBC`/`AND`/`ORA`/`EOR`/`CMP` in `izx`/`izy` and all six SFC data
pointer modes. Original pointer reads own their optional physical flows without
numeric pointer leaves or duplicate top-level flows. Cases separate 16/24-bit
pointers, pre-X/post-Y stages, nullable historical 8/16-bit index identities and
8/16-bit data reads. They cover same-value physical writers, real pointer RMW,
word N's relevant high source with a complete address packet, bank/page
boundaries, partial pointers, located/unlocated stack reads and phase/scope cuts.
DBR/D/SP qualification does not claim upstream source tracking.

Shared cases check strict tuples after actual MCP SDK conversion with Ajv2020,
exact ref/CPU/point/write binding, null flows and unknown identities, malformed
certainty or dummy writes even without optional numeric store bindings, mixed
cycles through stores and RMW operand flows, and resource refusal before growth.
Consumer cases retain independent RAM cards, whole-byte address input roles,
original point labels and unverified exact-edge candidates; pointer reads and
initialization do not by themselves qualify update chains. To check CLI/default-SDK delivery and
retained Evidence after ROM deletion, run the separate focused public workflow
below. Source checks alone do not establish that public result, physical button
influence or commercial gameplay meanings.

```bash
npm run test:local -- src/domain/gameplay/nesTraceGameplayIndirectAddressSelection.test.ts src/domain/gameplay/snesGameplayPointerSelections.test.ts src/domain/gameplay/gameplayPointerSelectionAdmission.test.ts src/domain/gameplay/gameplayPointerSelectionConsumers.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplayPointerSelections.test.ts
```

Computed-comparison gameplay coverage follows actual FC/SFC counter reads and
updates through ADC, shifts or index changes into CMP/CPX/CPY without an
intermediate result store. Comparisons consume complete original operand bytes
and retain native C/Z/N facts; they have no result byte or RAM effect. Distinct
cases cover partial unknowns, historical word width, memory RHS dependencies,
per-flag retirement, control/frontier/phase boundaries, independent RAM cards,
scope and allocation refusal. The register-value CLI/default-SDK workflow
checks authentic parents, source references and inline/retained parity after
ROM removal. These authored sources do not verify commercial gameplay meanings.

Register unary gameplay coverage uses native authored FC/SFC programs to
retain actual counter reads and RAM increments through register shifts,
rotations, index updates and later stores/thresholds. Source cases retain raw
carry, byte/word knowledge, original phase boundaries and unsupported-register
origins while preserving existing Boolean packing. Consumer and workflow cases
check per-terminal scope, cross-byte mappings, independent store/RMW effects,
same-value clobbers, candidate meanings and capacity. Converted schemas check
byte/word cardinality and required raw fields. The register-value public workflow
checks both arithmetic and unary scenarios through CLI/default SDK with inline
and retained source Evidence after ROM deletion. These are source derivations,
not verified physical actions or commercial gameplay rules.

Gameplay draft reading coverage reuses authored FC repeated-poll and SFC
branch cartridges through the native producers and authenticated gameplay
workflow. Exact condition references group views for reading while original
summary indices, effects and evidence remain unchanged. Tests retain independent
same-PC occurrences, late game scopes, mixed machine/caller/hardware parts,
unknowns, allocation refusal and canonical statement navigation. The existing
register-value CLI/default-SDK workflow also checks the numbered reading entries
and canonical details after ROM removal. These remain source-derived drafts,
not verified player actions or game rules.

```bash
npm run test:local -- src/application/binaryDiagnostics/CartridgeGameplayReading.test.ts src/domain/gameplay/gameplayDraftNavigationText.test.ts src/domain/gameplay/gameplayRuleSummaryContract.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplayRegisterValues.test.ts
```

FC/SFC register-value gameplay coverage uses real authored cartridge programs
for an input-guarded ADC/SBC store, an upstream RMW result copied through RAM and
a control transfer, same-value register reloads, and a game scope beginning only
at the terminal condition. Producer cases separately retain incoming carry,
unknown value bits, 2A03 binary arithmetic with D set, SFC decimal/word operations,
actual memory operands, shared prefixes and original phase/frontier boundaries.
The generic consumer keeps stores separate from RMW operands and tests each
visited point's scope, unknown origins, cycles and capacity. Exact byte/word
operand lengths are checked after JSON Schema conversion. The compiled public
workflow checks CLI/default-SDK parity, source SHA and Evidence parents, deletes
the ROM, and compares inline with retained source projection. These conditional
source derivations do not verify physical button effects or game meanings.

```bash
npm run test:local -- src/domain/gameplay/gameplayValueProvenance.test.ts src/domain/gameplay/gameplayValueProvenanceConsumers.test.ts src/domain/gameplay/nesTraceGameplayValueProvenance.test.ts src/domain/gameplay/snesGameplayValueProvenance.test.ts src/application/binaryDiagnostics/CartridgeGameplayRegisterValues.test.ts
npm run test:focused -- tests/acceptance/applications/cartridgeGameplayRegisterValues.test.ts
```

The reversed-presentation contract check is a compiled acceptance workflow:
its child imports the complete server and the default SDK compiles all 179
advertised output schemas before the fifteen handler examples. It retains a
30-second child watchdog and the acceptance project's 90-second outer budget.
The original 20-second control took 17.2 seconds alone and 19.1–19.4 seconds
for two simultaneous unchanged fixture processes; the full run reached that
watchdog before the contract assertions. All advertised schemas, handler calls,
assertions and the 16 MiB capture budget remain unchanged.
The operator-path runtime-reconciliation checks also belong to compiled
acceptance: the original five cases and source-omission assertions are retained,
with a 30-second verifier-child watchdog inside the project's 90-second budget.
Its former ten-second outer deadline included cold application analysis and
the independent verifier-lineage observation.
The compiled analysis-selector CLI journey belongs to acceptance as well. It
retains all eighteen CLI invocations, selector values and assertions unchanged;
the twelve-invocation rejection matrix keeps its explicit 60-second budget,
and the six-invocation named-value matrix uses the project's 90-second budget.
An unchanged 30-second control completed the latter in 18.8 seconds, and two
concurrent real controls took 16.2 seconds each; a complete mixed-worker run
reached its former 30-second whole-test limit. These are whole-journey budgets,
not per-command parsing or process-cancellation latency assertions.
Compiled process workflows with capture, comparison and cleanup allow 45
seconds, or 60 seconds when testing both adapters' cancellation in one case.
JavaScript workflows combining compiled analysis with full SDK discovery allow
45 seconds; the four-fixture mobile convention matrix allows 60 seconds.
The two-capture cumulative filesystem budget matrix also allows 45 seconds.
Cold VRC2 continuation and PE32/PE32+ resource workflows allow 60 seconds,
as do the twelve-invocation CLI selector matrix, application identity matrix
and three signed-path native inspections. The seven-fixture bundle encoding
matrix and two real HAR heap-exhaustion runs plus server recovery allow 90
seconds. The malformed-process-choice matrix also allows 90 seconds: its 22
invalid CLI/MCP pairs and missing-executable checks include 23 cold CLI starts
plus full default-SDK discovery and schema compilation. Its original 60-second
control took 55.8 seconds alone and reached the limit in a concurrent full run;
all inputs and assertions, bounded CLI fanout and scenario/cancellation limits
remain unchanged. A mixed-worker diagnostic of the thirteen previously failing files
retained all 71 tests and passed every original assertion: the PE workflow
took 33 seconds, bundle encoding 59 seconds and HAR exhaustion/recovery 65
seconds. Its temporary 180-second outer deadlines were restored after
measurement; that diagnostic is not a full project or installed-package gate.
Electron CLI cases that inherit the acceptance budget use its 90-second
cold-workflow deadline; explicit case deadlines remain in force. Process
truncation workflows allow 45 seconds.
Paired native Mach-O CLI inspections allow 60 seconds: each makes eight native
command invocations with executable resolution and owned cleanup, and the pair exceeded 45
seconds under mixed workers. These are complete cold workflow budgets.
The scenario deadlines and assertions about finalization and cancellation
latency remain separate. Cancellation waits for the fixture PID within a
startup budget before measuring delivery of SIGTERM. A completed capture may
prepare the same session's default SDK validators before its next timed control
operation; progress observations start afresh and still await terminal cleanup.
Source cancellation cases wait for running progress or the fixture's SIGTERM
marker before aborting, and measure cancellation latency from that abort. Their
cleanup hooks await the capture even if a readiness assertion fails. The
executable-replacement case starts its child-ready wait after running progress
and proves the capture is still active before replacing the path. Its original
target deadline and executable identity assertions remain in place. The
executable-replacement case uses the source project's 30-second outer budget
for file hashing, native preparation and awaited cleanup. Its 1.5-second
scenario deadline and 8-second/2-second readiness checks remain unchanged.
An unchanged isolated control took 3.6 seconds; a mixed-worker run reached the
former ten-second whole-test limit.
The child/grandchild fixture stays alive for ten seconds after its IPC readiness
handshake so native sampling can examine the tree before its root exits.
The process-capacity fixture likewise keeps its delayed child alive for ten
seconds, within the unchanged scenario deadlines, so the retention assertion
does not depend on native sampling catching an 800-millisecond lifetime.

Complete CommonJS export-chain, VRC1 CHR continuation, Taito33 CHR/schema and
semantic-trace CLI/MCP workflows allow 60 seconds. Their baseline diagnostics
retained every original assertion and measured complete workflows at 17–23
seconds, including roughly 11 seconds of cold default-SDK schema compilation.
The CommonJS case includes two analyses and one comparison through each
adapter. Ordinary JavaScript CLI cases use their acceptance project's cold
budget; repeated-content reconstruction retains the boundary 30-second default.
The 20,000-level direct-return parser workflow
retains the default Node stack and 768 MiB heap; its test-owned child watchdog
is 30 seconds, inside a 45-second outer deadline. That watchdog bounds a cold
analysis process, rather than specifying parser throughput. Production limits,
capture scenario deadlines and the 10-second cancellation-latency assertion
remain unchanged.

The getter-receiver and package-JSON public workflows exposed the acceptance
project's former 30-second boundary under a full run. A complete nine-test
control preserved all eleven original matchers, caller arguments and default
SDK behavior: MCP connection/discovery took 4.7–5.0 seconds, followed by
16.3–16.7 seconds for the request and its schema validation. The project owns
the cold-workflow budget rather than adding another per-file exception. This
does not change the SDK response cap, production deadlines or source-test budget.

The finalization fixture installs its signal handlers and keepalive before any
filesystem reporting, then publishes its PID after the initial report. The PID
therefore witnesses readiness to receive SIGTERM. A controlled two-second pause
at the real fixture's first report write reproduced the earlier publication
race on macOS: the old fixture exposed its PID and exited on SIGTERM despite
its ignoring mode. After reordering, it handled that same real signal and
published its PID only after the paused write completed. The probe owns signals
through the retained Node child handle; it does not establish a production
latency or external-provider claim. The public workflows retain their 300 ms
scenario deadline, 20-second grace interval and both 8-second cancellation
assertions.

POSIX ownership snapshots read process metadata without unrelated command
lines. Darwin's whole-table metadata uses the existing native reader's
`KERN_PROC_ALL` snapshot: PID, parent, group, unsigned UID and raw BSD `p_stat`.
The [XNU structure](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/sys/sysctl.h)
and [state constants](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/sys/proc.h)
are checked against the installed SDK. A known zombie becomes `Z`; other status
codes remain `bsd:<code>`. Failed, duplicate, oversized or self-omitting snapshots
fail closed, retaining both producer streams. Native query cancellation awaits
the owned inspection child before its temporary root can be released.
A real-host diagnostic preserved the original three-second descendant-exit
assertion and observed roughly 1.9 seconds waiting for an aborted global `ps`
query, followed by a separate 1.6-second query before the group signal. Native
baseline/identity observations in that diagnostic took about 20–30 ms; these
are observed host timings, not a universal latency claim. The global native
metadata path keeps token and start-identity checks intact. Controlled `ps`
protocol fixtures explicitly use the Linux/ps adapter; native producer and real
Darwin metadata checks cover the kernel path.
The finalization/digest-omission fixture keeps its ignoring child in the
captured root's process group. Its `alive_at_deadline` assertion therefore
examines a known group rather than depending on best-effort sampling of a
detached group before the 1.5-second root deadline. The ignoring mode also
handles SIGHUP so the PTY hangup after root exit cannot end that child before
owned cleanup. A real PTY diagnostic recorded SIGHUP, restored its original
fatal disposition, and reproduced the premature quiescence. The original twelve
workflow assertions and scenario budgets remain intact. Detached token-owned
children omitted by sampling, including preservation of an unowned neighbor,
retain their separate real-process lifecycle workflow.
Darwin's selected-command `ps` UID display is decoded to the unsigned 32-bit
identity before owner comparison (for example, `-2` is `4294967294`). An omitted
command is explicitly null. When a launcher requires command
validation, a selected-PID query supplies it and must agree on PID, parent,
process group and any known UID before the existing command proof proceeds.
Native start identities and run-token checks retain their separate authority.
Sampling likewise selects a bounded subtree from metadata, then reads commands
only for those PIDs and discards observations whose parent, group or session
changed between snapshots. Once an omitted observation proves the sample limit
was reached, the sampler preserves partial coverage and stops further queries.
On Darwin the sampler selects that subtree from the same native metadata owner,
then reads scoped relationships and commands for the bounded selection. It
discards native-to-scoped parent/group changes and scoped session changes;
session identity remains unknown until the scoped query supplies it. A real
CLI cancellation profile observed a global `ps` census taking about 13 seconds
to exit after SIGKILL. Sampling therefore performs no global `ps` query on
Darwin and propagates native inspection failures without a global fallback.

Process-table parsing rejects malformed records, unsafe identifiers, duplicates,
unrequested PIDs and global snapshots that omit REA itself. Named output errors
retain both producer streams. A selected lookup may return no matching PID;
an explicitly empty PID selection performs no query. Cancelled inspection
children use the existing subprocess owner and are awaited before cancellation
settles. The capture's caller signal also stops optional sampling immediately;
late identity-query completion cannot start a run-token query after cancellation
or an awaited sampler stop. Intentional sampler cancellation is distinguished
from an independent producer `AbortError`, which remains a coverage failure.
Four controlled lifecycle cases cover these races without a timing threshold;
process cleanup retains its own identity checks and awaited resource ownership.
The POSIX sampling module tests exercise protocol failures and races;
they do not establish operating-system behavior. The real process boundary and
CLI/MCP lifecycle, capacity and cancellation workflows provide that coverage
on the host where they run.

Detached-process test owners await their complete workflow from
`onTestFinished`, including after a test-body timeout. The capture fixture's
PID marker remains available until cleanup finishes; it records distinct
capture and neighbor run tokens, and cleanup validates the native token and
start identity before signaling either PID. Failed cleanup retains the marker
and preserves the primary and cleanup failures together. Provider fixture
children remain alive while their launcher's IPC channel is open and exit on
disconnect, rather than disappearing after an arbitrary ten-second timer.
Their test finalizers check both group-cleanup results and attempt all owned
groups independently. These fixture changes do not relax production ownership,
capture deadlines, finalization timing or cancellation-latency assertions.
An actual Vitest diagnostic forced the capture case's outer timeout to 200 ms
while preserving its five-second scenario deadlines and every scenario assertion.
The assertions subsequently completed, both children were already gone and the
owner directory was removed before Vitest exited; no post-exit cleanup was needed
(`.cache/project-detached-timeout-proof-result.json`). Source bytes were restored
afterward. This expected-failure diagnostic supplements the ordinary test lane.

The advertised-pattern boundary checks every schema-valued position after SDK
conversion and ignores literal `const`, `enum` and example data. Nonzero FC code
masks and byte domains additionally reject empty sets, wrong widths and invalid
hexadecimal values through validators resolved from their original root IDs;
extracting a subschema without its reference context is insufficient.

Report unavailable authority as a named skip. Await owned cleanup before a
verifier reports success. Native process inspectors are released at Vitest
worker teardown; fork termination does not run Node exit hooks, and per-file
teardown would retire inspectors still needed by other files.

Darwin capture baselines come from one native process identity snapshot, without
reading unrelated command lines or environments. The native producer excludes
zombies and PID zero and retains snapshot failures; the adapter rejects duplicate
PIDs, unavailable identities and a missing REA process. Single-PID inspections
use scoped process-table queries and still bracket ownership tokens with start
identities. Only an empty, diagnostic-free `ps` exit status 1 is a missing PID;
inspection errors and cancellation stay failures. Sampler token reads receive
the sampler's cancellation signal, including cancellation racing a successful
read. Native and injected protocol boundaries cover these rules; synthetic
responses do not establish behavior of an external analysis engine.

Measure slow cases before pruning capacity coverage. Retain inputs beyond the
formerly failing size/depth and distinguish cold runs, warm builds, coverage,
and toolchain conditions when comparing timings.

The installed-package gate (`npm run verify:package`) also executes a synthetic
CNROM source-analysis workflow: instruction tracing, supplied mapper writes and
branch exploration must agree on the AND-conflict CHR selection, retain original
instruction offsets and the cartridge digest, and leave source bytes unchanged.
The installed lane also checks SXROM RAM code under an unknown bank selector: all four physical banks must agree, and all twelve origins for a three-byte instruction are verified against earlier writes. Trace and exploration must preserve identical evidence.
The installed lane also checks caller-provided internal RAM across two unknown
branch outcomes: one path changes a RAM instruction operand through a CPU mirror,
while its sibling retains the input byte. Every instruction byte is independently
checked against ROM, its input index or its earlier writer; replaying each branch
through `trace-nes-code` must match its exploration trace. The ROM is unchanged.
Initial cartridge RAM is verified separately: an SXROM program selects bank 3
that was populated while bank 0 was active, and MMC3 code attempts a protected
overwrite. Both must execute the supplied bytes with their physical bank/address
and input-index provenance, and exploration must match the single-path trace.
The shared byte-source verifier checks known `data_reads` as well as instruction
bytes, including writer/input origins and mapper-derived MMC6 zero values.
Accepted interrupt entry is checked for both NMI and IRQ in the installed CLI.
The handler changes MMC3's selected bank before RTI; the verifier checks exact
return PC, restored flags, stack wrap and the separate entry-write origins of
all pulled frame bytes. This assumes an accepted entry and does not verify
interrupt polling, line timing or asynchronous delivery.
The same installed lane checks 512 KiB SUROM: a RAM trampoline changes the
outer ROM half, then executes the upper half. Source tracing, supplied-write
replay and exploration must agree; ambiguous PPU-selected outer bits leave
both PRG windows unresolved.
Installed verification also covers MMC1 submapper 5 fixed PRG and MMC6 mirrored
RAM. It checks protected RMW stores and independently verifies constant-zero
mapper origins against their recorded control bits, without inventing RAM
writers; source tracing, write replay and exploration must agree. MMC3 submapper 2
fixtures also check horizontal, vertical and four-screen hardwired mirroring
through unknown register writes and a subsequent PRG bank switch, with independent
ROM byte/offset verification.
The same installed lane checks Color Dreams PRG/CHR switching, source-fetch
continuity, explicit AND conflict policy and conservative omitted policy against
supplied-write replay. It also checks Camerica switching from fixed ROM into a
selected bank for legacy iNES and NES 2.0 submappers 0/1, including unknown,
hardwired and single-screen mirroring, source offsets, supplied-write replay and
unchanged ROM bytes. Mapper 34 checks distinguish BNROM conflicts from NINA
register writes, full-byte RAM readback and mixed RAM/ROM instruction sources.
A combined MMC3 scenario follows BRK/RTI through a handler that fills PRG RAM,
protects it against read-modify-write stores and then executes the retained RAM
code. Per-byte ROM offsets, RAM writer provenance and interrupt vector sources
are checked independently against the fixture and the earlier writes.
Partially known saved status bytes retain `known_bits` through stack reads;
the installed verifier checks canonical masks and their earlier write provenance.
Public CLI/MCP regression also restores a known carry flag through an IRQ handler
and RTI, then uses it to resolve a branch in the newly selected MMC3 bank while
the overflow flag remains unknown. A PHP/BIT/BVS workflow reads the saved status
through a RAM mirror, selects an MMC3 bank and executes its code. The same
workflow with an intervening unknown overwrite must stop at the unknown branch,
without reusing stale bit proofs. Both cases check CLI/MCP result and Evidence
identity parity against the actually advertised output schema.
This checks the shipped CLI without a disassembler; it does
not replace the real Ghidra NES lane or establish commercial-game compatibility.

MMC1/MMC3 supplied-write verification also checks every step's post-write
`mapping`, including intermediate unknown windows, fixed banks, physical ROM
offsets and MMC3 CHR inversion. Compiled CLI and stdio MCP results preserve the
same Evidence identity, validate against the SDK-advertised output schema and
agree with interleaved-event replay. Source-code workflows separately cover
MMC1's four PRG modes, MMC3 mode swaps and instructions/calls spanning two
windows. These are conditional synthetic-ROM checks; the per-step report change
does not add a real-Ghidra or commercial-game verification claim.

The optional standard `ppu-memory` profile has source oracles for mirrored
CPU ports, shared scroll/address toggles, buffered and direct palette reads,
shadow nametable refills, partial addresses/stores, DMA/warmup/rendering
uncertainty, MMC2 read-before-latch ordering and compatible MMC1/MMC3 CHR sources.
Source code uploads ROM bytes to CHR RAM, follows NMOS dummy/NOP/RMW port effects,
retains unapplied frontier provenance and replays each explored branch from
immutable PPU memory. A full 8 KiB external upload checks every physical byte and
writer index while avoiding per-operation memory/register copies. Public compiled
CLI/stdio-MCP checks actual converted schemas, event replay, continuation,
exploration, digest and unchanged source files; legacy MMC5/Namco and stable
file-capture fault lanes retain separate regression coverage. These are
conditional supplied-state checks, not PPU rendering, DMA timing/APU execution,
commercial-game compatibility or a real-Ghidra verification claim.

The optional OAM profile checks mirrored CPU ports, attribute wiring zeroes,
readability/open-bus profiles, retention/address corruption, replacement DMA
requests and all 256 rotated physical destinations. Source RAM/ROM copies retain
each earlier writer/input/offset; device pages remain unknown. Public CLI/stdio
MCP checks actual converted schemas, replay, continuation, unapplied frontiers,
branch isolation and a shared source-byte budget. A capacity case retains all
64 RAM-bank origins for each of 256 bytes under the default MCP message budget.
These are qualified dataflow checks, not DMA timing or sprite rendering.

An independent installed-CLI oracle uses different NROM/CHR NVRAM and MMC3 ROM
bytes to check upload origins, buffered reads, partial bank alternatives,
palette/nametable separation, final mapped tile bytes/partial pixels, correlated
nametable alternatives, grayscale codes, replay, exploration and continuation.
It additionally follows a different NROM page through all 256 rotated OAM DMA
destinations and independently checks raw ROM offsets, attribute masks, origins,
event replay, exploration, continuation and atomic budget stops. Both sprite
heights additionally check every pixel and OAM coordinate against independent
ROM offsets, whole-pair flips, transparent palette entries and grayscale codes.
Missing palette, retention or DMA qualifications retain uncertainty. All ten workflow groups
passed with unchanged originals and no remaining descendants (run
`58b4a06a-104b-4c63-9fc1-ae74d296e76e`). This focused package lane does not run
installed Ghidra or the full package release gate.

Optional final pattern-table decoding has independent plane/pixel oracles,
partial RAM writer proofs, MMC2 latch invariance, missing-source and cancellation
coverage. Compiled CLI/stdio-MCP workflows decode a complete uploaded RAM table,
retain all 256/512 KiB MMC3/VRC4 CHR candidates through shared physical pages and
validate partial-pixel constraints against the SDK-advertised schemas. Branch
exploration checks that sibling and prefix tables retain their own committed
memory. Static inspection supplies no implicit PPU accesses or rendering claim.

Final logical nametable decoding additionally checks all 960 cells and 64
attribute bytes, physical mirroring/four-screen pages, exact non-convex palette
alternatives, partial selectors, background transparency and qualified/unknown
grayscale code proofs. Source uploads join tile, attribute, pattern and palette
facts to ROM byte ranges and retained memory writer/initial origins. CLI/stdio-MCP
checks replay, continuation, exploration, actual converted schema constraints and
unavailable wiring. A full CHR upload also requests both decoded facets under the
unchanged default MCP transport budget. These are static map/code interpretations,
not scrolling, sprite composition, RGB or rendering verification.

Pattern pixels additionally retain all fifteen nonempty two-bit index sets,
with each physical source's low/high planes decoded before banks are joined.
An independent source oracle constructs every set from four MMC3 candidates;
separate partial-RAM and sprite tile/table/whole-pair flip cases retain exact
choices and opacity. The public default-budget case fills every pixel with
non-convex candidates while requesting both sprite heights, all scanline
candidates, a pattern table, a nametable and all 512 physical CHR pages. Actual
SDK schemas admit all six canonical `choices` variants and reject empty,
duplicate, unsorted, out-of-range and redundant variants. Old per-table JSON
length assertions were removed in favor of the stronger real-client capacity
workflow; source-page identities and complete candidate lists remain checked.

An independent installed-CLI CNROM oracle uses four different 8 KiB banks and
tile 23 to prove the opaque set `[1,2,3]` while both common plane bytes remain
unknown. It checks the original NOP byte/offset, physical CHR page bytes, OAM
inputs, replay, exploration, continuation, SHA-256 and unchanged files. All eleven
focused PPU/OAM/pixel workflow groups passed with completed temporary cleanup
and no remaining descendants (run `75eea861-cbfc-48b0-8f74-0967ce3eccc4`). This
geometry/pixel lane does not run real Ghidra or the full package release gate.

The optional `apu-registers` model checks conventional CPU audio controls and
qualified frame-unit clocks. Public compiled CLI/stdio MCP follows initialization
of all twenty implemented ports, reads partially known `$4015` status and
explores both frame-IRQ branches into different MMC3 banks. It independently
checks original instruction offsets, raw writer events, the separate effective
timer low/high proofs, pre-acknowledgement counter/IRQ sources, PPU/controller/APU
event identities, replay, continuation, length/envelope/linear/sweep results,
SHA-256 and unchanged source files. Actual SDK schemas reject unsupported clock
models, malformed counter-array lengths, timer high bits and unused port keys;
missing APU clock profiles return a named unsupported result. A separate public
capacity case retains all 1,024 qualified frame clocks and every operation under
the default MCP budget, using shared mapper snapshots and value-stable facts.

Distinct module oracles check every pulse period with every nonzero shift and
both sweep directions, both pulse adder wirings, all concrete envelope
start/divider/decay/period/loop combinations and partial linear reload/control
states. They retain delayed reset versus CPU-write ordering, IRQ pre-read facts,
DMC depletion/acknowledgement uncertainty, contradictory snapshots and history
origins. Separate partial timer/sweep cases compare every compatible physical
completion. A known DMC loop retains positive activity without inventing a new
finish IRQ; possible repeated `$4015` reads keep frame acknowledgement uncertain,
also checked through the public client. An unapplied indirect jump may hypothetically read/acknowledge status;
only its frontier retains that effect, leaving committed IRQ state intact.
Cancellation preserves caller state. Timer low/high bit proofs replaced an
interval representation that lost known low bits across separate CPU writes.
These are explicit-clock control-unit derivations. Automatic frame scheduling,
waveform/timer phase, DMC DMA/output bits, mixing, audio playback and physical
hardware remain unverified by this lane. Host/model tool selection was not
evaluated by these protocol checks.

An independent installed-CLI oracle uses different trainer-free NROM bytes,
twenty audio-control writes and both known frame-IRQ states. It verifies
pre-read status/open-bus proofs, raw write and instruction offsets, separate
timer bytes, negative pulse-1/positive pulse-2 sweep results, held length/linear
counters, delayed mode-5 reset, replay, exploration, continuation, digest and
unchanged originals. A third case checks looping DMC activity alongside possible
repeated status reads and finish-IRQ suppression. All sixteen focused groups
passed (three APU, eleven PPU/OAM/pixel and two full viewport cases), with
completed temporary cleanup and no remaining descendants (run
`709ad604-4ab4-4f8b-9c81-d122c8addea6`). This installed CLI lane does not establish
installed MCP, real Ghidra, commercial-game audio, physical timing or the full
package release gate.

The `cpu-ordered` APU framing profile additionally derives unit clocks from
qualified `apu-cpu-cycle` events. Independent module tables check two full
NTSC/PAL four/five-step periods, three/four-edge reset jitter, unknown parity,
adjacent pulse suppression and scheduled-pulse priority over a coincident reset.
Unknown phase keeps counter/IRQ alternatives; reset branches preserve the
distinction between absent, still pending and completing writes before joining
phase covers. A completed/absent reset cannot retain a contradictory old mode.
Malformed phase limits and the half-implies-quarter invariant are validated.

The public compiled CLI/stdio-MCP lane checks a complete NTSC sequence with
29,833 retained events under the default MCP budget. Four quarter clocks, two
half clocks and three IRQ requests agree with an independent table; status reads
between the last three edges must acknowledge and then see each reassertion.
It checks final envelope/length state, all supplied edges, pooled mapper state,
absolute origins, a PAL half-clock boundary, delayed mode-5 reset continuation,
actual SDK phase bounds and named rejection of unqualified source timing.
These are conventional ordered CPU edges. Within-cycle/deferred physical flag
clearing, waveform/DMC/PPU clocks and actual silicon timing remain outside this
supplied-edge verification lane.

The source `initial_cpu_bus` profile separately checks ordered nominal fetch,
pointer, dummy, stack, vector and write accesses. Public CLI/stdio-MCP workflows
check read-before-edge `$4015` acknowledgement/reassertion, delayed `$4017`
reset during fetches, JSR's self-modified late high operand, committed CPU/bus
state versus failed frontiers, offset-zero branch alternatives, DMA demotion,
pending OAM qualification, event replay, exploration, schema bounds, digest and
unchanged source bytes. MMC1's four modes retain six-action calls spanning
`$BFFF/$C000`; MMC3 swaps and cross-window source offsets agree with the ordinary
untimed profile. No bus record is substituted for a semantic operand source.
The caller-supplied nestest lane additionally compares each nominal cycle count
and absolute index with the reference's `CYC` fields and authenticates bus reads
against original ROM bytes or preceding RAM writers. It does not verify physical
per-cycle addresses, DMA stalls, PPU scheduling or whole-game compatibility.

An independent installed-CLI oracle uses different 128 KiB MMC3 bytes and
checks a call spanning `$9FFE/$A000`, a mode swap inside the callee and both
returns. Every ROM bus read is checked against independently calculated bank
offsets; stack reads identify their preceding writes. Separate RAM code checks
a JSR high operand overwritten by its own stack write. A PAL status-read program
checks read-before-edge IRQ acknowledgement, event replay and exploration; an
accepted IRQ/RTI checks seven plus six actions and their APU event identities.
These eight new workflows and twenty existing APU/PPU/viewport regression groups
passed with unchanged original files, completed temporary cleanup and no live
descendants (run `d8c08aef-711e-46f2-9353-a610637caf2b`). This focused installed
lane does not run real Ghidra or the full package release gate.

CPU-clocked source cartridge IRQs additionally exercise VRC4/VRC6, Bandai
FCG/LZ93D50, FME-7 and Namco 163 through real compiled CLI/stdio MCP contracts.
Independent arithmetic expectations check enable/reload/acknowledge ordering
at source stores and the subsequent edge. A Namco program reads a live counter,
selects a PRG bank, acknowledges and reads both ports again. Read values and
counter/enable snapshots are tied to the exact nested read event; raw write
latches remain distinct. Cartridge/APU clocks share retained event identities
without sharing a cycle count. Replay, continuation and separately explored
partial-counter branches preserve their states and ROM/input byte origins.
Failed indirect jumps retain only hypothetical frontier events. Invalid models,
missing timing, PPU-driven clock rejection and event-index capacity remain named
boundaries. A shared-read regression verifies that APU or counter read ownership
does not prevent a queued Namco DMA packet from advancing chip RAM. No implicit
DMA elapsed cycles, asynchronous IRQ acceptance or physical silicon timing is
established by these workflows.

The default 1,024-instruction CPU-clocked Namco loop additionally returns all
3,072 cartridge events, or 6,144 events when coupled to APU framing, through the
unchanged default MCP response budget. Every elapsed IRQ state has an event
owner while the unchanged mapper/mapping is retained once. This fixes a measured
failure where the 3,073 counter-bearing mapping snapshots produced a 7.15 MiB
CLI result whose complete MCP envelope exceeded 10 MiB. Schema validation rejects
missing or duplicate IRQ owners, and continuation compares resolved states
instead of result-local snapshot indices. The capacity fix preserves all events
and caller instruction budgets.

An independent installed CLI uses different ROM/RAM bytes to check live Namco
counter polling selecting PRG bank 3, high-port enable readback, acknowledgement,
APU event identity, replay and continuation. Six board cases cover VRC4d,
VRC6b, FCG, LZ93D50/X24C01, 5B and Namco enable/reload ordering. Partial-counter
frontier reads are compared with separately enumerated concrete counter values.
All eleven source-IRQ groups, eight bus groups and existing Namco storage/pointer
regressions passed after the snapshot change, with unchanged originals,
completed cleanup and no live descendants (run
`717a8952-ddc8-4513-a959-65a39f63783f`). This lane does not run real Ghidra or
the full package release gate.

The optional source interrupt profile separately checks CLI/SEI/PLP old-I
latency, RTI's earlier restoration, branch opcode/page-crossing samples, NMI
priority, pending requests across budget continuation, masked unknown IRQs,
unknown NMI/boundary decisions, DMA blocking, unknown vectors and identity
capacity. A CPU-ordered APU program samples IRQ before a final `$4015` read
acknowledges the line; its pending response survives. Cartridge branch cases
use actual Namco counter edges and replay all committed events. Automatic
seven-action entries own distinct stack writer identities; failed entries
retain hypothetical prefixes without changing committed CPU/device/request
state. The CLI/MCP lane checks a handler switching its own MMC3 window before
RTI, exact pre/post-switch file offsets, event replay, exploration, schema
validation, malformed flags, missing bus qualification, digest and unchanged
ROM bytes. These are conditional nominal source workflows, not PPU NMI-edge,
MMC3 source IRQ-clock, DMA-stall, hardware or real-game verification.

The independent installed CLI uses different trainer-free 128 KiB MMC3 bytes
and handler/return addresses. Seven interrupt workflows passed with exact
switched-bank offsets, seven-action entry, RTI writer provenance, pending
continuation, exploration, replay and unchanged originals. The same run passed
eleven cartridge-IRQ groups, eight bus groups and Namco storage/pointer
regressions, completed cleanup and retained no live descendants (run
`5632e016-a761-49e3-8e75-425c819ae704`). This focused lane does not run real
Ghidra or the full package release gate.

The ordered source OAM DMA lane checks both caller-qualified get/put phases
independently of the numeric CPU-index parity, exact 513/514-cycle transfers,
all 256 source offsets and `$2004` writes, OAM rotation/attribute bits, NTSC/PAL
APU clocks during stalls, live Namco port bytes and one-time request consumption.
IRQ polls occur on resumed instructions, never on DMA cycles. A queued DMA
precedes accepted entry with disjoint ranges. Complete transfers survive a
following unsupported opcode; failed transfers retain only a budgeted prefix
and preserve committed request/phase/OAM/device state. Replay, continuation,
shared exploration budgets, phase/request contradictions, unresolved internal
register hazards and active cancellation have distinct source coverage.

Actual compiled CLI/stdio MCP validates both advertised schemas and result
parity against an independent trainer-free byte/cycle oracle. Eleven workflows
cover NROM ROM-page DMA, live Namco saturating-port reads, stall clocks, event
replay with an explicit step budget, exploration, zero-budget frontiers and
continuation. Source and public lanes also preserve original bytes and digests.
MMC5/Namco/VRC6 internal register/palette/OAM admission requires null external
wiring and no external cells; their external mux remains unresolved. These
checks do not establish halted `$4000–401F` decode conflicts, DMC arbitration,
PPU scheduling, hardware observations or commercial-game compatibility.

The independent installed DMA oracle passed all eleven workflows with both
phase lengths, Namco live reads, unchanged originals and completed cleanup.
The same focused run passed seven interrupt groups, eight bus groups and legacy
OAM/Namco storage/pointer regressions, with no live descendants (run
`85fe1423-98b0-4b2f-8320-a9084019074c`). This verifies installed CLI behavior;
it does not run real Ghidra or the full package release gate.

The optional conventional `2a03-io` profile has independent public CLI/stdio
MCP oracles for separate internal/external latches, retained `$4015` D5,
all 256 OAM puts and 24 composite internal-register reads. Every external ROM
byte retains its authentic offset while the separate CPU value supplies the
put. Nineteen workflows cover contiguous/per-cycle controller enables,
unknown-enable frontiers, live high-strobe A, unknown-strobe joins with frozen
low reports, event replay, exploration, continuation, zero-budget atomicity,
future-origin rejection and PAL 2A07 admission failure. Actual SDK schemas
validate inputs/results and reject overlapping known-bit sources. Source
tests additionally stop a composite-read budget exactly before the internal
access and preserve both latches and device facts. Public MMC1/MMC3 PRG/CHR
multi-window workflows passed alongside this profile. These conditional
synthetic-ROM checks preserve digests/originals; they do not establish DMC
arbitration, PPU scheduling, physical-console behavior, commercial-game
compatibility or real-Ghidra behavior.

The installed 2A03 I/O oracle passed all nineteen workflows, alongside eleven
DMA, seven interrupt and eight bus groups plus legacy OAM/Namco/chip-RAM
regressions. Temporary cleanup completed with no live descendants (run
`92e19f17-0734-42f6-a7e9-10500c1f97e2`). This focused installed-CLI lane does
not run the full package release gate or real Ghidra.

The optional `dmc-reader-output` profile has independent supplied-grant CLI/MCP
oracles for raw mapped sample bytes, FFFF/8000 wrap, fetch-end IRQ versus buffered
playback, loop/restart/stop behavior and retained sample origins. Twenty workflows
also cover MMC3 mode switches between grants, unresolved addresses/banks,
partial loop/remaining-state joins, direct seven-bit DAC loads, NTSC/PAL CPU
timer edges, continuation, contradictory grants, future origins and unsupported
source DMA without explicit request timing. Actual SDK schemas validate success/unsupported output and
reject invalid PAL timer phases, noncanonical DAC masks and addresses below 8000. Separate public capacity checks reject an over-budget supplied event
list before replay. Source oracles enumerate all DAC levels, saturation/silence/
bit-cycle boundaries and all 32 regional periods, with unknown bit/phase proofs.

Profiling a 29,830-edge APU trace identified repeated strict-union traversal of
the same step array. Existing device-facet presence now selects the matching
strict branch before validation; the output structure and JSON Schema constraints
remain intact. On the local pinned toolchain, one 3,762,771-byte trace's domain
result validation decreased from 10.80 seconds to 0.26 seconds. This is a local
measurement, not a timing guarantee. The original complete-frame CLI/MCP oracle
and its timeout remain unchanged. DMC grants still imply no CPU halt/dummy/
alignment scheduling, internal-register conflicts or OAM arbitration; RAM sample reads, silicon stop bugs,
within-edge DAC races, mixing, hardware audio and real-game compatibility remain
unverified.

The source `2a03-dmc-dma` timing profile has an independent CLI/MCP oracle for
load delay, instruction-inline reload, write-cycle halt retries, OAM setup sharing
and DMC-get priority. Complete boundary transfers retain their own bus proof;
transfers inside unapplied instructions remain frontier facts. A halted internal
port case checks that the actual delivered sample differs from the retained raw
ROM byte, with no fabricated file offset on the delivered value. Replay,
continuation, exploration and exact/short shared proof budgets preserve the
committed device state. Actual SDK schemas reject invalid request delays,
missing sample-outcome identities and fabricated delivered-sample offsets.
Source cases additionally exercise accepted IRQ entry, console-qualified
controller clocks, DMC tails after OAM and source index headroom. Selected timing
also preserves PPU buffers and controller reports across a normal-ROM DMC enable;
subsequent device reads and supplied-event replay must use those same facts. IRQ sampling
uses the physical predecessor at nominal polling points; DMA cycles add no
instruction polls. The explicit-stop scope distinguishes sample delivery,
one-halt abort and a physical get discarded without buffer delivery, preserving
the original stop origin, absolute effective-stop operation identity and actual
bus proof. Stop history defaults unknown;
qualified none or pending delay/origin controls source admission and phase
consistency. Zero-edge `apu-dmc-stop` precedes the due put-cycle access and must
survive complete event replay and continuation. Collision cases include
consecutive RMW off/enable writes and repeated off writes that preserve an
existing stop deadline. Those enable/disable rules use a fixed Mesen reference
qualification, not real-hardware verification. Buffered output, shift and DAC
continue naturally across reader stops.

The initial nonlooping one-byte load scope additionally distinguishes explicit
NTSC duplication enabled/disabled/unknown qualifications. The aligned
pre-boundary case (post-get bits remaining 1, timer remaining 2) preserves the
successful sample and IRQ, copies the newly delivered byte into shift, re-arms
the reader and queues an implicit stop. A subsequent reload can have a sole
aborted halt; a coincident CPU write cancels that halt opportunity. With
post-get timer remaining 1, the next put output boundary schedules reload
immediately: the next get halts, the put dummy applies the stop, and the
following get retains a real raw read discarded without delivery. A write on
the halt get converts this into a sole aborted put if that put is a read;
writes on both edges cancel the request entirely. Both windows require known
post-get put phase; unknown phase retains a stop-window frontier. Natural
output-boundary reloads use delay 0 without phase gating. A caller-supplied
reload delay 1 retains latency but cannot establish get/put phase.
At a proven output-byte
boundary on the sample get, enabled duplication completes a second fetch in the
same held CPU-read burst before nominal execution resumes; disabled duplication
preserves a single fetch, and unknown silicon policy retains a frontier. Each
delivery retains its own bus/sample proof, while shift and buffer origins retain
the first and second delivery respectively. Implicit stop origins and duplicate
request origins retain the triggering absolute APU event and CPU cycle indices;
same-edge output-boundary facts and pending histories must survive replay and
continuation. Source restoration of a pending duplicate must start immediately
after its triggering get; known get phase is contradictory and unknown phase
retains a frontier. Normal reloads and duplicate follow-ups do not retrigger the
initial-load glitch.

These rules use the pinned
[Mesen2 reader reference](https://github.com/SourMesen/Mesen2/blob/b9fa69ddc6d0a331fb103fdb5eef6904305703c2/Core/NES/APU/DeltaModulationChannel.cpp),
its DMA ordering and the
[AccuracyCoin implicit-stop keys](https://github.com/100thCoin/AccuracyCoin/blob/6bee919529289c555803b612b8c9e4f7eaaeeabb/AccuracyCoin.asm#L13267),
with independent source cycle/state oracles. They remain conditional NTSC model
analyses. Timer-one and put-boundary cases use caller-supplied timer phases
under the fixed reference ordering; normal reset reachability and hardware
behavior are not established. OAM shares setup and gives each get priority.
The late-discard path retains its raw get after a shared get halt and put dummy,
including a dummy on the final OAM put. A reload newly queued by that final put
is drained in the same held DMA burst before the CPU resumes. A sole implicit-abort
halt on its final put retains that put in a stop-window frontier and does not
commit the transfer. The additional OAM tail lacks a complete-source oracle.
PAL source DMC scheduling, within-edge audio races, mixer output and
commercial-game/physical-hardware behavior remain unverified.

The source DMC CLI/stdio-MCP oracle passed all fifty-four workflows against
actual advertised schemas, including device reads after a modeled enable,
a final reload with unknown output phase, explicit stop cancellation, aborted
halts and discarded gets. The SDK rejects fabricated delivery identities on
stopped episodes. An earlier focused installation ran the original
twenty-seven workflows plus three controller groups with unchanged originals,
complete temporary cleanup and no remaining descendants (run
`4e561384-6e98-4f35-a703-9bfc8aca307c`). The source suite passed 1,019 tests in
66 files. This focused installed lane does not run real Ghidra or the full
package release gate, and does not establish physical-console or whole-game
compatibility. Both existing APU-frame public regressions passed again with
their original 180,000 ms per-test timeout. The full-frame case decreased from
179,365 ms to 46,809 ms after output-schema guards excluded impossible strict
object union branches before validating their complete original references.
An independent 29,833-event stdio profile measured default SDK `allErrors`
output validation at 5,089.86 ms, down from 144,502 ms; CLI/MCP results remained
equal and cleanup completed. Full branch and nested-value validation remain
enforced. These are local pinned-toolchain measurements, not timing guarantees.

The expanded fifty-four source DMC workflows also passed through both the
installed CLI and default SDK stdio-MCP client, with identical results,
unchanged original ROMs, complete temporary cleanup and no remaining descendants
(run `b3240b51-af89-4960-bf16-a1560e3f570e`). This focused installed lane covers
explicit cancellation, aborted halts, discarded raw gets and pending-stop
continuation; it does not run real Ghidra or the full package release gate.

The subsequent implicit-stop/duplication verification passed all seventy-four
workflows through the actual compiled CLI and default SDK stdio-MCP client.
It covers explicit silicon selection, same-burst duplicate fetches, aligned
implicit aborts, ordinary reloads, retained origin/phase admission, replay,
continuation and shared proof budgets. The public acceptance case completed in
269,200 ms with its original 300,000 ms timeout unchanged. The source suite
passed 1,062 tests in 69 files. Separate boundary and frame regressions passed
all twelve tests in four files; the full-frame and entry cases completed in
57,424 ms and 48,199 ms with their original 180,000 ms per-test timeout unchanged.
These are local pinned-toolchain measurements, not timing guarantees.

A focused installation then passed the same seventy-four workflows through the
actual installed CLI and default SDK stdio-MCP client (run
`33fef668-bf12-4ad7-af7d-018a17acd25b`). Original ROMs remained unchanged,
temporary cleanup completed and no descendants remained. This lane records
`full_package_gate: false`; it does not run real Ghidra or establish physical
hardware or whole-game compatibility. At that verification, timer-one and
sole-halt final-put OAM windows remained frontiers; the timer range has since
been extended as described in the current scope above.

The subsequent timer-phase extension passed the original seventy-four public
CLI/default SDK stdio-MCP workflows again in 256,704 ms, with their original
300,000 ms timeout unchanged. Nineteen additional workflows passed in 97,486 ms
with their original 180,000 ms timeout unchanged. These cover timer-one late
discards, single/double-write collisions, immediate output-boundary reloads,
caller latency without phase inference, OAM tail draining, replay, continuation
and shared budgets. Schema boundary regressions passed ten tests in three files;
the source suite passed 1,078 tests in 70 files. These remain local
pinned-toolchain measurements, not timing guarantees.

A focused installation passed all ninety-three workflows through the actual
installed CLI and default SDK stdio-MCP client (run
`ee2f8607-d8b8-4eab-ab11-e74c71ce1377`). Both original ROMs remained unchanged,
temporary cleanup completed and no descendants remained. This lane records
`full_package_gate: false`. Its caller-seeded NTSC checks qualify the fixed
reference model; reset reachability, physical hardware behavior, PAL source
scheduling and whole-game compatibility remain unverified.

A focused installation also passed the full-frame default SDK stdio-MCP and
CLI comparison and rejected an out-of-range byte in the final trace step.
Temporary cleanup completed with no remaining descendants (run
`f6e579e6-e7ac-4a92-afae-8794326c6a6d`). This installed lane does not run real
Ghidra or the full package release gate.

The installed DMC reader/output oracle passed all twenty workflows, alongside
nineteen CPU I/O, eleven OAM DMA, eight bus, three APU, four APU-frame and three
controller groups. Temporary cleanup completed with no remaining descendants
(run `38f01e6a-4ce5-4866-9841-67734b1efeaf`). This focused installed CLI lane
does not run real Ghidra or the full package release gate.

Accepted IRQ/NMI source entry commits its device events before handler
instruction ranges. The production regression originally reproduced entry
stack writes disappearing while advancing live PPU/controller/APU identities.
Public CLI/MCP checks an IRQ handler reading status and returning through RTI,
plus a handler whose first opcode is unsupported. Entry ranges, restored SP/PC,
original instruction bytes, all three profile identities, replay, exploration,
SHA-256 and unchanged files are checked. Source-only cases retain hypothetical
RTS frontiers separately and test accepted-entry headroom for every profile at
the safe-integer boundary. The shared admission rule reserves the three entry
stack writes in addition to each instruction's event bound.

The independent installed CLI oracle uses different trainer-free NROM bytes,
NMI entry with a wrapped SP of one, and separate NTSC IRQ/PAL five-step tails.
It checks all three pre-acknowledgement status reads, absolute origins, middle-of-
delay continuation, get/put-derived reset timing, unit signals and counter state.
Analyzable and immediately unsupported handlers retain entry ranges; RTI restores
the caller's SP/PC, and supplied-event replay/exploration retain identical facts.
Original instruction bytes, full SHA-256 and unchanged files are checked.
All twenty focused installed groups passed (four frame/entry, three APU,
eleven PPU/OAM/pixel and two viewport cases), with completed temporary cleanup
and no remaining descendants (run `961adb56-fc3a-4709-b1c2-d3860ddd433e`). This
does not establish installed MCP, real Ghidra, commercial-game audio or physical
timing, and is separate from the full package release gate.

The optional `frozen-viewport` projection additionally composes all 256×240
logical pixels from an explicit 512×480 atlas origin. Public compiled CLI/stdio
MCP compares every pixel of three source-DMA branch states with an independent
planar/nametable/first-eight oracle, including both global sprite heights,
atlas wrapping, priority and grayscale. Original instruction/DMA/CHR offsets,
four physical nametable pages, replay, exploration, continuation, unchanged
event indices, Evidence identity and SHA-256 are checked. An atomic DMA-budget
stop must compose only committed OAM. Actual SDK schemas reject invalid origins,
missing coordinates, noncanonical palette order, empty code sets and pixel
references beyond the visible format limit. A separate maximum-capacity workflow
retains both complete viewport modes, all other graphics facets and all 512 CHR
source pages under the unchanged default MCP budget.

Distinct module cases preserve transparent/off-pixel nomination slots, uncertain
Y/X and clipping gates, a hidden back-priority winner blocking later sprites,
opaque palette code zero, right-edge rejection and same-physical-page tile and
attribute correlation. Forced blanking checks low-14-bit `v` palette aliases and
exact unknown-grayscale code alternatives. Runtime pool-reference validation,
missing-profile admission and cancellation retain separate coverage. The
duplicate whole-frame module golden was removed after the stronger source-backed
public workflow passed. These are conditional frozen-state covers with an
explicit origin and conventional EXT-zero backdrop; timed fetches, scroll
reloads, sprite-zero/overflow status, RGB/emphasis, silicon-specific borders and
commercial-game compatibility remain unverified by this lane.

The independent installed-CLI viewport oracle constructs a different trainer-free
four-screen NROM scene, rotated ROM DMA and explicit origin. Both sprite heights
check every visible pixel against independent planar, attribute, nomination and
priority calculations, along with grayscale codes, original instruction/DMA/CHR
bytes, retained OAM, replay, exploration, continuation and SHA-256. All thirteen
focused PPU/OAM/pixel/viewport workflow groups passed with unchanged originals,
completed temporary cleanup and no remaining descendants (run
`91be7961-eb1b-4434-9b1a-7213714bc60d`). This package lane does not run real Ghidra,
commercial games or the full package release gate.

Final OAM sprite decoding independently checks all 64 entries in both 8x8 and
8x16 modes under every horizontal/vertical flip combination. Partial height,
tile/table, orientation, coordinate and grayscale proofs retain uncertainty;
pixel zero has no sprite palette cell. Source RAM uploads through rotated DMA
join earlier CPU writers, physical OAM origins and authenticated CHR pixels.
CLI/stdio-MCP checks branch-local modes, replay, continuation, digest, unchanged
files and actual converted schema rejection of invalid palette/pair selectors.
A 512 KiB VRC4 case retains every CHR page once across both sprite tables while
also requesting a pattern table and nametable under the default MCP budget.
Cancellation preserves supplied state. These are static sprite data proofs,
not evaluation timing, overflow, sprite-zero hits, clipping or composition.

Frozen-OAM scanline nomination checks every stored Y byte in both global heights
against an independent first-eight oracle, including scanline zero, bottom-edge
rejection, transparent patterns, right-edge X, back priority and disabled mask.
All concrete completions of three partial Y bytes independently establish exact
candidate row masks, admission and slot ranges. Public CLI/stdio-MCP checks the
same geometry after source-backed rotated DMA, across branch-local heights,
event replay and continuation. The maximum-source transport case additionally
retains 240 lines, both heights and all 64 possible candidates with unknown Y
under the default client budget. The actual SDK output schema rejects zero row
masks, height-8 row bits beyond row seven and slots outside 0..7. Aggregate
excess is deliberately distinct from the buggy overflow flag. These are
conditional entry-zero nomination proofs, not observed visibility or a timed
secondary-OAM model. Identical ordered candidate lists are pooled per height;
the all-unknown case retains all 240 lines through exactly 9/17 shared sets.
Runtime validation rejects out-of-pool references. Actual SDK constraints also
reject secondary-OAM slot arrays whose length is not two.

A separate CLI/MCP state in that public workflow overlaps all 64 entries with
transparent patterns, X=255, back priority and disabled PPUMASK. Both heights
must nominate only entries 0..7, exclude 8..63 and retain 56 excess matches on
every covered line, without modifying the cartridge.

The independent installed CLI oracle additionally checks all 240 nominations
in both heights against different rotated ROM-backed OAM bytes, preserving
original offsets, event replay, exploration, continuation and SHA-256. All ten
focused PPU/OAM workflow groups passed with unchanged originals, completed
temporary cleanup and no remaining descendants (run
`03d1762d-c894-43a2-b623-da5950996ec3`). No real Ghidra or full release gate was
run for this geometry increment.

Standard-controller checks enumerate all 256 button reports on both ports and
retain high-strobe/live versus low-strobe/frozen phase correlation, partial bits,
the official-pad tail, monotonic DMA uncertainty and tagged admission failures.
Public CLI/stdio-MCP follows ring-counter polling into full/partial RAM bytes,
input-selected MMC3 banks and authenticated instructions. It checks branch-local
strobe state, indexed dummy reads, both RMW stores, explicit button changes,
shared PPU/controller queues, qualified/unknown held DMA addresses, actual SDK
schema rejection of duplicate positions, invalid retained origins, replay,
continuation, SHA-256 and unchanged source files. A default-budget capacity case
retains all 1,024 events and nine compatible report positions per read through
the real client without repeated button-storage images. Source-only checks retain
unapplied DMA frontiers, atomic source-byte budget stops and independent Namco
queue/pointer effects; redundant ring/indexed/RMW module workflows were removed
after the stronger public cases passed. These are held-input protocol proofs,
not captured gameplay, DMC timing, expansion peripherals or real-pad verification.

The independent installed-CLI oracle uses different trainer-free 128 KiB MMC3
bytes, mode-1 PRG windows and two interleaved ring counters. Complete and partial
reports must select the upper switchable bank; unqualified DMA retains an
unmapped target. Both pad reports, every original instruction byte, controller
origins, replay, exploration, tail continuation and SHA-256 are checked. All three
workflow groups passed with unchanged files, completed temporary cleanup and no
remaining descendants (run `55bc1caf-63c2-49ab-a5f7-a0539d3acf31`). This focused
package lane does not run installed Ghidra or the full release gate.

MMC5 has a separate CLI/stdio-MCP workflow for four PRG modes, upper RAM code,
protected RMW stores, a RAM routine switching its own CPU window back to ROM,
uncertain ROM/RAM stores and common-bit branches. It independently checks
canonical physical RAM coordinates, earlier writer/input sources, noncontiguous
ROM offsets, all 144 possible ROM/RAM sources, SHA-256, actual SDK-converted
schemas, supplied-write/event replay and exploration parity. The source lane
also compares every raw selector byte in every mode against an independent mux
table, checks RAM socket aliases/holes, capacity endpoints and sparse native
contexts. An installed CLI oracle uses different ETROM bytes and a mixed
RAM/NVRAM declaration, follows a RAM/ROM instruction boundary, resumes final
state and verifies all 144 sources plus a missing-source stop. These are
conditional supplied-state PRG derivations. These PRG workflows do not verify
rendering, CHR RAM, rendering-qualified CPU writes, IRQ or sound execution;
the event-model lanes below describe their separate verified scope.

MMC5 CPU verification additionally covers immediate multiplier reads, all 65,536
complete factor pairs and every partial-byte pattern with representative partners.
Six public CLI/stdio-MCP source scenarios check product RMW ordering, ExRAM code
copied from ROM, readonly preservation, common-bit branches, unknown overwrites,
rendering-dependent unknown writes, all 1,024 cells and mapper/CPU continuation.
Actual SDK-converted schemas reject invalid cell keys/values and contradictory
CPU register proofs. ROM bytes, SHA-256, factor/mode/byte sources, supplied-write
and read/write event replay, exploration and Evidence identity parity are checked.
Independent installed CLI cases use different factor values, RMW the high product
port, copy a routine to a different ExRAM address, propagate a partial high byte
through TAX/STX and internal RAM, resume CPU proofs, and verify a full readonly
1 KiB input image plus restricted-access unknowns. The source lane checks partial
register arithmetic, comparison, logic and stable unofficial operations against
concrete outcomes, preserves caller inputs and recorded snapshots, and checks
that unknown overwrites clear stale proofs.

These CPU/storage-only checks use supplied-state models and do not verify
rendering-qualified CPU writes, MMC5 IRQ or audio execution.
The native PRG loader was unchanged in this increment; real Ghidra was not rerun.
The isolated installed lane does not replace the full package/release gate or
verify commercial-game behavior.

MMC5 PPU coverage additionally checks every raw CHR bank byte in all four modes
and uses an independent latch-bit wiring table for every write-mode/read-mode
transition at two ROM capacities. Missing write-time modes and undocumented
low latch bits must not become false physical banks. Partial palette bytes are
checked against every concrete compatible byte. Public compiled CLI/stdio MCP
checks source-code CHR/PPUCTRL writes, ignored PPU register mirrors, partial PPUMASK enable/disable gates, A/B qualified
reads and exact ROM offsets, upper-bit capture, ExRAM PPU writes/mirrors,
fill common bits, readonly zero pages, mapper continuation, actual SDK schemas,
invalid inputs, digest and unchanged bytes. The independent installed CLI oracle
uses a trainer-free 256 KiB CHR image, different 2 KiB selectors, last-cell ExRAM
mirrors and uncertain write permissions. Without the background model, rendering extended attributes/split are
reported explicitly as unresolved instead of using ordinary CHR/fill data.
The native PRG loader is unchanged; no new real-Ghidra or full release gate claim
is made by this PPU increment.

MMC5 ordinary CHR byte verification additionally checks exact and common byte
proofs with every compatible physical ROM offset. Public CLI/stdio MCP covers
two indistinguishable bank bytes, differing bytes with shared bits, all 1,024
possible banks, mode transitions, actual advertised schemas, snapshot
continuation and unchanged source files. File-boundary faults after either PRG
or CHR capture must invalidate the whole snapshot before evidence is returned;
missing or incorrectly sized CHR provider output is rejected. Rendering
extended attributes/split and CHR RAM remain unresolved by the ordinary
byte-source lane alone; the background-model lane below uses its authenticated ROM inputs.
An independent installed CLI oracle checks returned bytes and source lists
against a different trainer-free 256 KiB CHR image and 2 KiB selectors.

MMC5 background verification selects explicit `initial.ppu` model
`mmc5-background`. Source oracles cover all 256 split control bytes across 32
screen columns, partial gate/pin/mode joins, all partial eight-bit split-Y
transitions, invalid 240–255 origins, next-line prefetches, CL/SL fine-Y sources,
captured ExRAM attributes, live 5130/5202 banking and the full 2,816-source union.
Missing or contradictory tile context and inactive historical columns must leave
overrides unresolved while preserving known ordinary offsets. Source facts
remain intact when active interpretation is invalidated.

Public compiled CLI/stdio MCP checks extended/split palette and ROM origins,
mid-tile continuation, mixed ordinary/split bit proofs, unknown wiring, the
2,816-source boundary, separate rendering/IRQ clocks, invalid tile coordinates,
actual advertised schemas, Evidence identity and unchanged source digests.
An independent installed CLI oracle uses a trainer-free 512 KiB CHR image,
different bytes/banks/positions and a different palette quadrant. It checks
fine-Y alternatives, held scroll, prefetches, live upper-bit capacity masking,
ExRAM overwrite/latch lifetime, continuation and missing-context sources.
These are caller-qualified conventional derivations. Automatic fetch/frame
classification, CIRAM/CHR RAM contents, sprite/RGB output and physical silicon
timing remain unverified. The PRG loader is unchanged; this lane establishes
neither a new Ghidra run nor the full package/release gate. Host/model tool
selection was not evaluated by these protocol checks.

MMC5 scanline verification uses an explicit conventional stable model, separate
from real-silicon claims. Its producer oracle covers all 65,536 counter/target
pairs, every partial counter with representative comparisons, every partial
comparator, delayed fourth-read clocks, exact snoops, pre-acknowledgement status,
pending/enable independence, explicit M2 idle phases and unknown histories.
Public compiled CLI/stdio MCP covers four source scenarios: ordered bus/status
and frame-qualified ExRAM, all 241 detector clocks in a 965-event trace, and
unknown DMA/PPUSTATUS reset outcomes, and qualified reset transitions from
32 KiB PRG mode to four windows with RAM protection and readonly ExRAM. Captured
CHR latches and storage must survive the reset. The post-reset written latch
leaves CPU access unknown until an exact 5104 write; initial mode-3 assumptions
require a true prior-write fact. Snapshots resume within a still-arming
matching sequence; actual advertised input/output schemas, invalid flags/phases,
clock-model rejection, caller bus-byte provenance, Evidence identity, ROM digest
and unchanged bytes are checked. An independent installed CLI case uses different
2xxx detector addresses and a pattern-table fourth read, partial enable/ExRAM
bytes, exact aliases, source-instruction offsets and mid-filter continuation.
OAMDMA reset and immediate disable-to-idle timing remain joined alternatives.
The 241st-line rule is a post-event conventional profile; boundary transient
pulses, CPU delivery, continuous /RD waveform timing and physical silicon were
not verified. No full package/release gate or new Ghidra run is established by
these event-model checks.

The macOS Ghidra 12.1.4 MMC5 lane passed four local scenarios: default and selected
views at 64 KiB and 1 MiB, including all four PRG modes and upper RAM holes.
Seven contexts, 26 ROM windows and 334 load-image checks passed, including
nonempty pseudocode, cross-window flow, vector isolation and unchanged ROM bytes;
owned processes were completely cleaned up. This local provider lane is separate
from the isolated installed CLI checks and does not establish commercial-game or
physical-hardware compatibility.

The separate installed macOS Ghidra 12.1.4 lane passed a NES 2.0 exponent-encoded
8 KiB MMC5 image mirrored across all four ROM windows: one context, four windows
and 56 checks. It exercised the packed Java preparation script, nonempty
pseudocode, cross-window instructions, vector isolation, CLI/MCP image parity,
unchanged source bytes and complete owned cleanup. This verified the corrected
8 KiB admission boundary; the other four MMC5 provider scenarios above used the
built local runtime. The full package/release gate and commercial ROMs were not run.

The public MMC1/MMC3 multi-window workflow also checks instruction bytes across
noncontiguous ROM bank boundaries and MMC3 R6 mode exchange while R7 changes.
An MMC1 RAM trampoline additionally selects all four PRG modes, calls a `JSR`
spanning the two windows and returns through nested calls; the workflow checks
each original opcode/operand offset, the restored stack pointer, replay and
exploration parity.
The same public workflow resumes a partial MMC1 CHR serial commit from internal
RAM, selects the upper half of a 512 KiB ROM and executes common code supplied
in two possible SXROM RAM banks. It checks both banks' input origins, final
ROM offsets, write/event replay, exploration, snapshot continuation and unchanged
bytes. Removing the outer-bank bit must stop the subsequent ROM fetch. Producer
coverage compares all five-bit CHR proofs and both mux modes against their
concrete completions at 8, 32 and 128 KiB capacities; malformed partial CHR
selectors are rejected by the actual SDK-advertised schema and runtime.
The public CHR workflow checks MMC1 8-to-4 KiB mode changes and MMC3 inversion
plus paired R0 updates against independent ROM offsets. It retains partial raw
selectors, leaves an unresolved MMC1 low bit unknown, resumes mapper snapshots,
and checks CLI/MCP Evidence identity, actual advertised schemas and ROM digests.
MMC1 serial commits with unknown unused address bits must continue into the
proven physical bank, retaining the partial selector through write/event replay,
exploration and snapshot continuation. A missing connected address bit instead
stops instruction fetch. The advertised SDK-converted input/output schemas are
validated alongside CLI/MCP Evidence parity and unchanged ROM bytes.
The same public workflow checks eleven RAM proof scenarios: differing SOROM bank
bytes, missing banks, conflicting branch bits, uncertain bank stores, MMC3
permission joins, unknown overwrites, protected and definite writes, and partial
read-modify-write values. Common bit proofs must resolve the dependent branch
and continue into the selected ROM bank with exact source offsets; unknown
branch bits must stop tracing. Initial-input origins and definite writer origins
are checked separately, including earlier sources retained for common bits.

Namco 163/Mapper 19 has a separate public CLI/stdio-MCP workflow with RAM and
NVRAM declarations. It independently verifies instructions across noncontiguous
PRG windows, a RAM routine preserved against protected RMW writes, all four
external-RAM protection regions, exact writer/ROM origins, full SHA-256,
supplied-write replay, exploration and unchanged source bytes. Supplied PPU
events check mixed CHR-ROM/CIRAM pattern and nametable windows, `$3000` mirrors,
palette exclusion and debug-mode unknowns. Explicit IRQ events check transition
to `$7FFF`, saturation, acknowledgement on either counter port, reads without
acknowledgement, continuation and incompatible clock/model rejection. Actually
advertised SDK-converted schemas are checked with Ajv 2020. Concrete module
oracles cover all 32,768 counter values with both raw high-bit values and partial
byte/enable/pending-IRQ envelopes.

The Namco 163 macOS Ghidra 12.1.4 lane passed five synthetic scenarios: default
iNES/NES 2.0 imports, two selected contexts, a default 512 KiB image and selected
high banks. It verified six contexts, 24 PRG windows and 324 load-image checks,
including nonempty pseudocode, cross-window instructions/flow, vector isolation,
unchanged source bytes and complete process cleanup. Focused isolated package
installation additionally passed independent 512 KiB RAM/NVRAM source workflows
with different banks/bytes, IRQ events and continuation. This is a built local
Ghidra lane plus an installed source-analysis lane; installed Ghidra, the full
release gate, commercial ROMs, physical hardware and sound execution were not
verified. That core-mapper lane did not exercise the optional chip RAM profile.

The separate Namco chip-RAM CLI/MCP lane exercises saturating and wrapping
pointer models, read/write aliases, RMW's read and two stores, indexed page-cross
and store dummy reads, NOP reads and a port-backed indirect jump that continues
through a PRG switch. A separate reference memory/pointer model verifies the
event sequence and final storage. Applied-instruction event ranges, original ROM
bytes, initial-cell and writer origins, event replay, exploration, full digest,
actual SDK-converted schemas and malformed inputs are checked. It also checks
all 128 candidate sources for a common-byte proof, unobserved DMA, null read
addresses and active/inactive audio phase cells. OAM-DMA tests check source pages, deferred requests, replacement before a read, source opcode-fetch draining and pending state at an instruction-budget frontier. Producer tests cover every raw
pointer in both known increment models, partial/unknown models, missing bytes,
uncertain writes and unapplied indirect-jump frontiers. Focused isolated package
verification uses different ROM bytes/addresses and independently checks both
models, RMW cell placement, event replay/continuation, source origins and 128-cell
coverage. These are conditional supplied-state derivations, not observed DMA,
waveform execution, save-file persistence or real-chip timing. The PRG loader was
unchanged; this chip-RAM increment did not rerun real Ghidra or the full release gate.

Installed-package verification also exercises mixed MMC1/MMC3 CPU/PPU events:
4/8 KiB CHR mode changes, odd paired-bank selectors, inversion and unknown
register values. It independently checks trainer-adjusted CHR byte sources,
resumes a partially filled MMC1 serial port from a retained snapshot, and compares
final state, mapping and complete PRG views with a supplied-write replay.
The installed event lane also checks Namco 108 (Mapper 206) submappers 0 and 1:
eight CHR windows, aliased selector writes, ignored mode bits, physical ROM
address masking and partial paired-bank selectors. A missing low bit remains
unresolved for a 1 KiB window but is ignored for a 2 KiB pair. Snapshot
continuation and CPU-write replay must retain identical state and mappings.
The installed event lane also compares raw A12/M2 signals with explicitly
qualified IRQ clocks for Sharp and NEC models. It checks short-pulse rejection,
unknown initial filter history, acknowledge/reload behavior and continuation
from a low-two-M2 snapshot, retaining the cartridge digest and source bytes.
These are synthetic supplied-signal cases, not a real-chip timing claim.

The public mapper-event workflow also interleaves PPU reads with MMC1 serial
commits, MMC3 CHR inversion and unknown register writes, and GxROM AND conflicts.
CLI and MCP must preserve the same evidence identity, immutable before/after
snapshots, trainer-adjusted CHR offsets and unchanged source bytes. These are
supplied-event derivations, not PPU timing or IRQ clock verification.

VRC4 coverage selects all six explicit NES 2.0 wiring profiles on Mapper
21/23/25 submappers 1/2. Public CLI/MCP and the installed NES verifier follow
PRG mode exchange, preserve original instruction offsets, replay supplied
writes and PPU reads, and check the last byte of 512 KiB CHR. State/view
mismatches with VRC2 submapper 3 remain rejected. The real Ghidra NES lane
provides a default and selected-context scenario for each wiring profile;
it checks PRG sources, vectors, cross-window instructions and control flow.
This covers static/source banking, not cartridge IRQ timing, PRG RAM wiring,
clone silicon behavior or commercial-game compatibility.

The VRC4 IRQ lane selects the explicit conventional model and supplies CPU
cycles separately from writes and PPU reads. Public CLI/MCP checks all six
address-line profiles, the 114/114/113 divider intervals, overflow assertion,
acknowledge without phase reload, partial counters, mid-interval continuation,
model/clock mismatches, malformed phases and the caller's event budget. The
module lane additionally checks all 6,561 partial-byte counter patterns against
their concrete one-cycle results. The installed VRC4 verifier exercises the
same divider and continuation through a packaged Mapper 21.2 CLI workflow.
These are conventional model calculations, not a real-chip timing or CPU
interrupt-acceptance proof.

VRC4 RAM coverage selects an immutable internal 2 KiB or external 8 KiB decoder
and a matching single-chip NES 2.0 declaration. Six public CLI/MCP board profiles
copy code through RAM aliases, retain bytes across disable/re-enable, preserve
RMW dummy/final writer indices and execute RAM code that changes PRG mode before
jumping into ROM. Caller-seeded RAM checks canonical physical addresses and
input-index origins even when only RAM-enable D0 is proven. Negative coverage
retains unknown wiring/permission, uninitialized bytes, mixed or mismatched
capacity, noncanonical input locations and RAM code disabling its own fetch.
The installed NES lane's shared source verifier independently canonicalizes
VRC4 RAM coordinates alongside NROM/MMC6 and checks every byte against its
earlier write or input, rather than accepting mirror aliases as separate storage.

Explicit VRC wiring workflows retain all nine VRC2/VRC4 choices through unchanged
legacy iNES and NES 2.0 submapper-0 source captures. Public CLI/MCP checks original
headers/digests, noncontiguous instruction sources, write/event replay, CHR read
sources, exploration and continuation, plus invalid family choices and explicit
header conflicts. Domain coverage additionally rejects mixed static assumptions
and dropped wiring, and checks matching explicit headers. The real Ghidra NES lane
has selected-context scenarios for each profile and header version, preserving
source headers alongside physical bank mappings. These remain synthetic fixture
workflows; real-engine execution must be reported separately from scenario availability.

The local Ghidra 12.1.4 macOS wiring run passed all 18 selected-context scenarios
with 1,800 load-image checks, 36 contexts and 144 PRG windows, unchanged sources
and complete cleanup. The separate installed CLI lane passed all 18 wiring
choices plus the existing VRC4 banking/IRQ checks, also with complete cleanup.
That package lane does not run installed Ghidra or the full package release gate.

VRC6 coverage checks both Mapper 24/26 port decoders, a ROM copy to PRG RAM,
disabled-write retention, RMW writer indices, caller-seeded RAM and 16/8 KiB
PRG switches that fetch one instruction from noncontiguous bank sources. Public
CLI/MCP validates advertised schemas and Evidence parity, source-byte origins,
write replay, exploration, continuation, audio-register facts, explicit IRQs and
CIRAM/CHR-ROM nametable reads including 3000–3EFF mirrors. Domain cases cover all
64 PPU control combinations and all 729 partial proofs of the six PPU bits,
paired/duplicated pages, source uncertainty, small-ROM aliases, RAM capacity
rejection and divider continuation. VRC4's public IRQ regression also exercises
the shared counter owner. `REA_NES_VERIFY_SCENARIO=vrc6` selects the real Ghidra
lane's eight legacy/NES 2.0 default/selected-context cases. The installed NES
lane includes an independent VRC6 byte-source, PPU and IRQ oracle; availability
of these scenarios does not itself establish a passing real-provider run.

The VRC6 local macOS Ghidra 12.1.4 run passed all eight cases, 624 load-image
checks, 12 contexts and 48 PRG windows with unchanged originals and complete
cleanup. The isolated installed-package run passed the complete NES workflow
lane including its four VRC6 RAM/NVRAM cases and independent source/PPU/IRQ
checks, also with no remaining descendants. These results do not establish
installed Ghidra behavior, physical hardware or the full package release gate.

## Behavioral depths

| Depth        | Location                | What it proves                                                                                        |
| ------------ | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| Module       | `src/**/*.test.ts`      | One domain, service, or adapter through its narrow public surface                                     |
| Composition  | `tests/composition/**`  | Provider-neutral session and registry wiring; filesystem access is limited to fixture materialization |
| Boundary     | `tests/boundary/**`     | Exactly one production filesystem, process, network, browser, CLI, or provider boundary               |
| MCP boundary | `tests/boundary/mcp/**` | MCP transport and tool-contract boundaries with isolated sessions and explicit cleanup                |
| Acceptance   | `tests/acceptance/**`   | A compiled CLI or MCP journey; injected providers still make it integration                           |
| Conformance  | `tests/conformance/**`  | Shared provider contracts, parameterized by declared capabilities and explicit opt-outs               |
| Evaluation   | `tests/evaluation/**`   | Deterministic evaluator parsing, scoring, and report generation                                       |

Colocated domain tests may import only their owning domain and inward
dependencies. They do not construct sessions or servers and do not start
subprocesses or network listeners. Colocated application tests exercise one
service through explicit ports and recording adapters, never a CLI or MCP
entrypoint. Composition tests may assemble provider-neutral sessions and
registries but do not cross production filesystem, process, socket, or browser boundaries.
Boundary tests cross one production boundary. Only acceptance tests assemble
the complete runtime or invoke the compiled product surface.

Focused immutable builders and recording ports shared by one test family live
beside their production owner as `src/**/*.fixture.ts`. They are typechecked
with the suite and excluded from package builds; broader runtime and provider
fixtures remain under `tests/fixtures/**`.

`tests/process-global/**` is reserved for cases with a demonstrated dependency
on process-global state. Those tests use isolated forks so environment and
exit-status changes cannot leak between files. Serialize a case only when it
demonstrably shares an external resource that cannot be isolated. Reusable,
test-scoped fixtures live under `tests/support/**`; immutable source artifacts
remain under `tests/fixtures/**`.
The process-global Vitest configuration contract rejects new direct temporary-root
creation outside the workspace seam and its narrowly documented boundary/package
exceptions.

Real Hopper, Ghidra, IDA, browser, package, and managed-code claims belong to their
explicit `npm run verify:*` lanes. The reconstruction-readiness lane also
checks deterministic rerun, tamper, and stale-input handling; those checks do
not execute extracted JavaScript modules. When application runtime behavior is
needed, exercise the actual target through browser, Electron, or process
capture. Real model trials are manual; Vitest covers deterministic evaluator
logic.

`verify:managed` runs the portable PE byte-fixture conformance entrypoint under
`scripts/verify/managed/`, with its byte builder under
`scripts/fixtures/managed/`. It checks static classification, members,
reconstruction, native-boundary relationships and application graphs without
executing fixture PE files. Operator-local manifests and actual ILSpy oracles
remain optional, separately reported checks; the real Ghidra NativeAOT lane has
its own toolchain prerequisites. See [the managed guide](managed-code-analysis.md)
for those configurations. Generated completion-ledger checks use the same owning
entrypoint and include its verifier/fixture files in their cache inputs.

## End-to-end, integration and golden evidence

The optional `verify:qwen-client`, `verify:pi-client`, and `verify:hermes-client`
lanes require an installed native client. Select its executable with
`REA_VERIFY_QWEN_COMMAND`, `REA_VERIFY_PI_COMMAND`, or `REA_VERIFY_HERMES_COMMAND`.
They configure disposable profiles through the public REA CLI, preserve caller
settings and backups, and exercise real stdio MCP calls and skill loading. The
`call` mode checks complete catalog discovery and actual JavaScript Evidence;
pass `-- chat` to check plain chat with REA enabled. Qwen also reads the full
result that its client offloads, and Pi exercises default codemode execution.
Use `REA_VERIFY_RUNTIME_ROOT` to select a production-only installed REA package.
Receipts retain client versions, result digests, host coverage and owned-process
cleanup. These POSIX lanes use a deterministic loopback model, so they do not
prove live model-provider or native Windows compatibility. Qwen, Pi and Hermes
bind both `HOME` and `USERPROFILE` to the disposable account. Qwen and Pi discover
the shared personal skill through their default search paths without an explicit
skill setting; Hermes discovers it through the selected `HERMES_HOME`.
Set `REA_VERIFY_HERMES_STICKY_PROFILE=1` to exercise native Hermes selection of
a named sticky profile with `HERMES_HOME` still pointing to its root.

`verify:gemini-client` requires an installed Gemini CLI (verified with
`@google/gemini-cli@0.63.0`); select it with `REA_VERIFY_GEMINI_COMMAND`.
The optional POSIX lane uses native `GEMINI_CLI_HOME` discovery in an isolated
Git project, checks setup plans, backups and idempotence, activates the installed
personal skill, validates all forwarded input JSON Schemas against their declared
dialect, forwards the complete REA catalog and checks full JavaScript
Evidence for a Unicode path. Use `-- chat` for ordinary chat with REA enabled,
or `REA_VERIFY_RUNTIME_ROOT` for a production-only installed REA package.
The local fixture exercises the real Gemini API adapter, including its
`untrusted_context` tool-result envelope. Token counts are synthetic; live
Google API and native Windows compatibility remain unverified. The lane disables
the client's memory-based relaunch to preserve the caller's Node heap budget.

`verify:opencode-client` requires an installed OpenCode (verified with
`opencode-ai@1.18.35`); select it with `REA_VERIFY_OPENCODE_COMMAND`.
The optional POSIX lane configures isolated XDG roots and `OPENCODE_CONFIG_DIR`,
checks setup plans, backups, preserved JSONC comments and idempotence, activates
the installed skill, validates all forwarded input schemas and verifies complete
JavaScript Evidence for a Unicode path. JSONC is the default fixture; set
`REA_VERIFY_OPENCODE_CONFIG_FORMAT=json` for JSON. Use `-- chat` for ordinary
chat or `REA_VERIFY_RUNTIME_ROOT` for a production-only installed package.
The native core runs with external plugins disabled through `OPENCODE_PURE`;
the local OpenAI-compatible fixture has a caller-declared one-million-token
context and synthetic usage. Skills use an explicit isolated `skills.paths`
directory, so default OS-home discovery remains unverified. Live model APIs and
native Windows are also unverified.

`verify:claude-client` requires installed Claude Code (verified with
`@anthropic-ai/claude-code@2.1.296`); select it with `REA_VERIFY_CLAUDE_COMMAND`.
The optional POSIX lane uses native `CLAUDE_CONFIG_DIR` discovery, an independent
Git workspace, user settings and default built-in tools. It preserves caller
preferences and backups, checks idempotent setup, waits through the native
`WaitForMcpServers` tool when discovery is pending, and validates the complete
catalog and forwarded input schemas. Call mode loads the personal skill through
native `Skill`, checks its full body and verifies named-schema JavaScript Evidence
for a Unicode path. Use `-- chat` for ordinary chat with REA enabled, or
`REA_VERIFY_RUNTIME_ROOT` for a production-only installed package. The local
Anthropic Messages/SSE fixture preserves native resource-hint envelopes in its
request artifacts. Usage is synthetic; live Anthropic API, native Windows and
bare-mode personal-skill activation remain unverified by this lane.

`verify:copilot-client` requires installed GitHub Copilot CLI (verified with
`@github/copilot@1.0.95`); select it with `REA_VERIFY_COPILOT_COMMAND`.
The optional POSIX lane uses native `COPILOT_HOME` discovery, an independent
Git workspace, guarded setup plans, preserved registrations, backups and
idempotence. Native `skill add` registers the isolated installed skill; call
mode loads its full body, validates all forwarded input schemas and checks
named-schema JavaScript Evidence for a Unicode path. When Copilot spills a
large MCP result, the model requests native `view` with `forceReadLargeFiles`
and validates the complete returned Evidence rather than its preview.
Use `-- chat` for ordinary
chat or `REA_VERIFY_RUNTIME_ROOT` for a production-only installed package.
The native offline BYOK adapter uses a loopback OpenAI completions/SSE fixture
and `gpt-5.4` model metadata; model inference and token usage are synthetic.
Set `REA_VERIFY_COPILOT_MODEL` to examine another client model ID and
`REA_VERIFY_COPILOT_WIRE_MODEL` for its backend model name (defaults to the client
ID). Every actual HTTP request's model is checked and recorded separately.
Both `HOME` and `USERPROFILE` point to the disposable account; native `skill add`
still selects the installed skill directory explicitly.

The same native client passed full-profile chat and analysis with the actual
wire model `gpt-4.1` under a distinct BYOK model ID:

```bash
REA_VERIFY_COPILOT_MODEL=rea-gpt-4.1 REA_VERIFY_COPILOT_WIRE_MODEL=gpt-4.1 npm run verify:copilot-client -- chat
REA_VERIFY_COPILOT_MODEL=rea-gpt-4.1 REA_VERIFY_COPILOT_WIRE_MODEL=gpt-4.1 npm run verify:copilot-client -- call
```

These runs retain full canonical input/output schemas, all tools, installed-skill
loading and complete Evidence readback. They use the fixture's requested
one-million-token BYOK prompt setting; effective capacity and live API acceptance
remain unknown. With the built-in `gpt-4.1` model ID, the verified client still
blocks the full input-schema profile before HTTP with
`compaction_static_context_blocked`, even when requesting a larger BYOK prompt
capacity. The effective capacity is unknown. The default verifier preserves
the complete catalog and full schemas. To verify the existing compact profile:

```bash
REA_VERIFY_COPILOT_MODEL=gpt-4.1 REA_VERIFY_COPILOT_SCHEMA_PROFILE=compact npm run verify:copilot-client -- chat
REA_VERIFY_COPILOT_MODEL=gpt-4.1 REA_VERIFY_COPILOT_SCHEMA_PROFILE=compact npm run verify:copilot-client -- call
```

Both native workflows passed with the complete tool inventory. The verifier selects the
profile only in its disposable Copilot registration and records it in the
receipt. Compact advertisements can reduce nested validation structure; the
server still validates complete canonical inputs. This is a tested alternate
workflow, not a fix for the full-profile client/model limit tracked in #1554.
Live model APIs, native Windows and default OS-home skill discovery remain
unverified.

`verify:grok-client` requires installed Grok Build (verified with the official
Linux x64 1.0.50 binary); select it with `REA_VERIFY_GROK_COMMAND`. This optional
POSIX lane isolates `GROK_HOME`, an independent Git workspace and additional
skill roots, disables foreign configuration discovery, guards setup writes,
preserves unrelated registrations/backups and checks idempotence. Call mode
loads the full skill through native `read_file`, queries all REA names and input
schemas through native `search_tool`, and calls analysis through `use_tool`.
If discovery reports `partial`, the native agent diagnoses REA registration and
retries discovery. No startup-timeout override or fixed readiness delay is used.
A larger Unicode-path fixture exercises native result offloading: the full
retained Evidence is validated against its named schema, then native terminal
queries recover the selected export facts, subject and full artifact digest in
the next model request. This verifies useful artifact recovery without claiming
that every offloaded graph fact enters model context. Native line-number and
truncation envelopes remain in the request artifacts. Use `-- chat` for ordinary
chat, or `REA_VERIFY_RUNTIME_ROOT` for a production-only installed package.
The loopback OpenAI completions/SSE custom model declares a one-million-token
context and synthetic usage. Live xAI APIs, native Windows and default OS-home
skill discovery remain unverified.

`verify:commandcode-client` requires installed Command Code (verified with npm
1.79.2); select it with `REA_VERIFY_COMMANDCODE_COMMAND`. Auth, MCP tokens and
sessions use the actual OS home, so provision a disposable POSIX account rather
than overriding `HOME`. Set `REA_VERIFY_COMMANDCODE_ACCOUNT_HOME` to that account's
actual home and create `.rea-client-verification` there with exactly
`Disposable REA client verification account` followed by a newline. The lane
owns that account's `.commandcode` configuration and shared REA skill. Build the
runtime as the checkout owner, then run `node scripts/verify-commandcode-client.mjs`
as the disposable account; the npm shortcut also needs a writable checkout.
The verifier does not create accounts or install clients. It guards setup
targets, preserves an unrelated registration and backups, checks idempotence,
and verifies native default shared-skill discovery and complete activation.
Default deferred-schema delivery stays enabled: the native prompt advertises
every REA tool, exact-name `search_tools` returns every input schema, and a native
shell query recovers the saved catalog's count and digest when the client spills
it. Actual analysis of a Unicode-path fixture delivers full named-schema Evidence
to the next model request. Use `-- chat` for ordinary chat or
`REA_VERIFY_RUNTIME_ROOT` for a production-only installed package. The loopback
OpenAI completions/SSE model is a keyless BYOK endpoint declaring a million-token
context with synthetic usage. A synthetic account-key value satisfies the
client's print-mode gate; native local-only mode refuses hosted API calls.
Updates, telemetry and cron are disabled. Hosted authentication, live models
and Windows remain unverified.

`verify:omp-client` requires installed OMP (verified with the official Linux x64
18.8.7 binary); select it with `REA_VERIFY_OMP_COMMAND`. This optional POSIX lane
isolates the default agent, global config and XDG roots, guards setup targets,
preserves unrelated registrations and backups, and checks idempotence. It
compares native rejection of an invalid profile with REA's refusal to plan
fallback writes. OMP's default `xd://` interface mounts the complete REA catalog
as devices: call mode reads the complete installed skill and tool documentation,
then dispatches analysis through native `write`. It checks full named-schema
JavaScript Evidence with a Unicode path in the next model request. Device
metadata and documentation are distinct from forwarding all JSON schemas as
model functions. Native print-mode MCP readiness uses its defaults.
Use `-- chat` for ordinary chat or `REA_VERIFY_RUNTIME_ROOT` for a production-only
installed package. The loopback OpenAI completions/SSE model fixture declares a
one-million-token context and synthetic usage. Live model APIs, native Windows,
named-profile native execution and default OS-home skill discovery are
unverified; skill discovery uses an explicit isolated custom directory.

`verify:deepseek-client` requires an installed DeepSeek Harness (`dsh`;
verified with `@deepseek-ai/dsh@0.2.0-rc.2`) and Git. Set
`REA_VERIFY_DEEPSEEK_COMMAND` to select its executable. This optional POSIX lane
installs the skill through `rea setup --skill`, writes the native Cordis MCP
patch into an isolated `DSH_HOME`, and binds `HOME` and `USERPROFILE` to the
disposable account. The native default `~/.agents/skills` search path discovers
the installed skill without a `DSH_AGENTS_HOME` override. A separate Git root prevents inherited project skills from
masking a missing installation. The default `call` mode checks skill loading,
complete catalog discovery, the actual forwarded input schemas and regexes,
and full JavaScript Evidence for a Unicode path. Use `-- chat` for ordinary
chat with REA enabled, or `REA_VERIFY_RUNTIME_ROOT` for an installed package.
The fixture uses Harness's custom OpenAI adapter and the one-million-token
context capacity declared by its default DeepSeek Flash model; it does not
establish live DeepSeek API or native Windows coverage. Receipts include
request artifacts, result digests and owned-process lineage.

Full E2E tests invoke the production command dispatcher and real providers,
without fake launchers, runners or responses. `verify:keyed-archive` writes an
actual Foundation binary archive, runs the CLI and a separate stdio MCP
subprocess, checks parity and pagination, rejects an escaping path and checks
an XML graph golden. `verify:asset-catalog` compiles source-owned colors with
`actool`, invokes real `assetutil`, then checks CLI/MCP results, exact catalog
digest, every raw metadata field, pagination and malformed input rejection.
Neither artifact workflow requires Hopper or launches it. Both run in macOS CI.
`verify:macos-bundle` needs only macOS with Command Line Tools. It compiles a
source-owned app with `clang`: a versioned framework, XPC services, an app
extension, a login item, a privileged helper, launchd plists, and a helper tool,
signed ad hoc. It packs the app as a directory, a `ditto` ZIP, and an APFS DMG,
then checks that `inspect-artifact` plus `project-apple-application-graph`
report the same bundle anatomy for all three through the CLI, with stdio MCP
parity. It also checks that the DMG is detached afterwards. The same app
covers `trace-dylib-resolution`:

- each resolution status and finding, with CLI/MCP parity;
- for every traced image, dependencies, rpaths, and install names equal to
  `otool -l`;
- for the main executable and an XPC service, a predicted load order equal to
  the images dyld actually loads under `DYLD_PRINT_LIBRARIES`.

The lane also compiles executable/library pairs with empty embedded directory,
versioned-path, and suffix settings. It checks present and removed dependencies
through CLI and MCP, and compares actual `DYLD_PRINT_SEARCHING` diagnostics for
root-level candidates. These cases distinguish an empty search directory from
an empty versioned scan or a suffix that only repeats the original path.

It runs in macOS CI.

Prepare the native inspector before cases that measure producer output or exit
behavior; keep startup deadlines and cancellation in distinct cases. Run real
process-capture verification separately from package or build checks. On macOS,
new npm processes can become token-unreadable after changing their display
title and prevent verified cleanup during a capture's ownership sweep.

MCP SDK transport tests with recording providers remain integration tests.
They are useful for schema drift and failure projection but do not prove that
Hopper, Ghidra or another substituted engine works. `verify:package` proves
packaging/install behavior and fake-provider integration; use the corresponding
real-provider lanes for engine claims. Packed-bridge checks verify shipped files and Python syntax.
Real Apple dispatch and Interface
Builder verifiers currently prove format integration through production readers.

`verify:hopper` exercises an installed Hopper through the production stdio MCP
server and CLI. It checks source-owned call chains, CFG edges, references and
complete large inventories, then probes unnamed bookmarks, annotation clearing,
batch validation before mutation, malformed addresses and regexes, segment-end
partial reads, and synthetic file-offset rejection. Advertised schemas are
validated in their JSON Schema dialect and successful replies are checked against
their advertised output schemas. Navigation checks cover interior-object cursor
readback and mapped-memory boundaries. Annotation probes verify invalid native
text and duplicate destinations/names before mutation, preserve unselected label
owners, and exercise explicit batch label swaps. Function locals retain observed
names and stack displacements. Graph probes check symbol/interior-address parity
and a source-owned recursive cycle; literal tracing preserves complete queries
and whitespace. Disposable binary copies prove that switching and closing
actually removes the native document, and that CLI byte, function-dossier,
literal-trace results and invalid-address diagnostics agree with MCP.
No provider is mocked in this lane.
Real search probes cover Unicode names, literal metacharacters, case and regex
modes, annotation cache invalidation, complete native fragments of long literals
checked against byte reads, escaped UTF-8/control text, byte-preserving Latin-1
decoding, and Hopper's UTF-16 symbol-name truncation boundary. It verifies native
CallReference classifications across reference and dossier results, retains long
string fragment metadata in dossiers, and exercises pathological regex deadline
and cancellation followed by successful requests in the same native session. When the macOS
Objective-C fixture is present, the lane also verifies native UTF-16 string objects
and their inferred encodings against their actual bytes. Native terminal calls
are checked across reference, instruction, assembly, block-range and procedure-length
projections; block endpoints are normalized using actual native membership.
Exact Objective-C names also exercise named CLI selectors for function, instruction,
decompilation, reference and search operations. A literal `--help` trace query proves
that selector data is preserved independently of global CLI flags.
Unmapped annotation destinations and
oversized later batch names fail before any earlier edit is applied.

`verify:hopper:deadlines` checks the native client's optional request deadlines
on macOS with an owned source-built fixture. Zero and elapsed deadlines must
leave native comments unchanged, including when a synchronous progress observer
delays timer dispatch. It also observes a short analysis deadline and verifies
subsequent wire recovery and clean shutdown. Caller timeout does not interrupt
Hopper's synchronous native operation. Socket boundary tests deterministically
cover active and queued expiry, late replies and timer cleanup.

The Linux demo lane remains a separate `verify:hopper:linux` command. Its
lifecycle checks attempt competing CLI launches for the active target and a
different target, requiring rejection before either can change the owning
MCP session's documents or procedures. Lease boundary tests also preserve
unresponsive or malformed live endpoints while allowing confirmed stale
sockets to recover.

`verify:hopper:fat` is a separate macOS lane requiring installed Hopper and the
existing Xcode clang/lipo toolchain. It compiles arm64/x86-64 thin executables and
one- and two-slice FAT32 containers, verifies exact/interior address mappings
against bytes in the original files, checks CLI/MCP parity, and checks owned
runtime cleanup. Source byte changes, removal, permission denial (for non-root
callers), and nonregular replacement must retain native partial mapping facts,
reject unverified original-file coordinates,
and recover after restoration. Single-slice FAT cases also relocate the slice
without changing its loaded bytes. `verify:hopper:fat64` additionally checks
FAT64 preparation through Hopper's native Mach-O loader, source-container
mappings, profile identity,
malformed and ambiguous slice rejection, and temporary-image lifetime. Both
lanes have been verified on Hopper 6.1.0-demo; this establishes REA's prepared
FAT64 workflow, not native FAT64-loader support.
Cross-architecture fixture compilation is not required by `verify:hopper`.

Golden tests use immutable captured text inputs with producer/source provenance
under `tests/fixtures/golden/`. Expected results are reviewed for the semantic
claim; capture commands do not automatically approve new expected outputs.
Do not call handcrafted utility output or synthetic binary builders real-data
goldens. Keep unsupported binary layouts and malformed boundaries as targeted
regressions until a real fixture establishes equivalent coverage.

`verify:browser` exercises source-map failure isolation and expanded-output limits through the compiled CLI and stdio MCP with real Chrome. It also submits five 2 MiB source-map annotations, checks retained script identities and explicit map omissions, and closes its owned fixture target. Replacement and document-reset behavior has separate producer-boundary coverage.

The raw Chrome fixture launchers use `--password-store=basic` so Linux startup
does not wait for an unlock prompt from a reachable but locked desktop keyring.
Such a stall leaves the initial page unloaded with empty or placeholder CDP URLs;
it does not establish permission to capture that page. See
[the keyring diagnosis](https://github.com/morluto/rea/issues/1384#issuecomment-6093781686).

`verify:browser` also captures a source-owned noise canvas as a real PNG above
8 MiB through the CLI and stdio MCP, with complete byte/digest parity and real PNG
decoding. Its SDK client explicitly permits the larger inline JSON response;
this lane does not establish large image-comparison request transport coverage.

The scenario checks read locale, timezone, device scale and viewport dimensions
from actual page JavaScript through CLI and stdio MCP DOM captures. They also
verify that attached-page emulation is released after success, initialization
failure, action failure and cancellation while the external target stays open.

`verify:browser:network` is a focused real-browser lane for transaction identity,
selected request/response bytes, binary and compressed responses, duplicate
headers, credential and declared-secret redaction, redirects, streaming cutoff,
CLI/MCP parity, and owned-profile cleanup. Set `REA_BROWSER_EXECUTABLE` to an
installed Chrome-family browser. An optional script argument selects an already
installed package's `scripts/rea.mjs` entry point for packaged-artifact checks.
The complete `verify:browser` lane includes these same checks.

After building, `verify:browser:dom` checks empty and HTML-whitespace form
destinations against a native Chrome DOM-property oracle through CLI and stdio
MCP. It requires `REA_BROWSER_EXECUTABLE` and accepts an optional installed REA
entrypoint. The full browser lane includes the same public-adapter assertions
before other fixtures navigate the selected page.

`verify:browser:scripts` checks active script capture → exact-byte export →
existing static JavaScript analysis through CLI and stdio MCP, including
manifest readback, competing query variants, and resolved relative imports.
It uses an installed browser and accepts an optional installed REA entrypoint.
The complete `verify:browser` lane also exercises passive script export through
both public adapters. See [website script export](website-script-export.md).

`verify:browser:modules` compares CLI and stdio MCP traces against an independent
real Chromium module-loading fixture: import-map scopes, package prefixes,
null/backtracking rejection, query/fragment identities, repeated module instances,
lazy and computed unknowns, exact source/map identities and no implicit refetch.
Set `REA_BROWSER_EXECUTABLE`; the optional script argument selects an installed
package entrypoint. The complete `verify:browser` lane and existing conditional
Chrome CI include this verifier. See [module relationships](website-module-trace.md).

## Real-toolchain verification lanes

Each real-toolchain command must require only the host tools needed to prove
its stated claim. Use a host-native fixture for host/provider acceptance, and
place optional cross-target formats or platform-specific runners in separate
commands. Check prerequisites before starting expensive work and name the
missing command, target, and lane in any failure message. A lane must not imply
that a host or target is covered when it was skipped.

Provider admission accepts Ghidra 12.1.x and the JDK range declared by that
installation (`application.java.min` through `application.java.max`). Current
12.1 releases require JDK 21 or newer and set no maximum. The lanes below still
prove behavior on the verified Ghidra 12.1.4 and JDK 21 build.

| Ghidra lane                                | Supported runner/target                                                                                                                                                                                                                | Additional local tools                                              |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `npm run verify:ghidra`                    | Linux x64/arm64 ELF or macOS x64/arm64 Mach-O                                                                                                                                                                                          | Host C compiler, Ghidra 12.1.4, and full JDK 21                     |
| `npm run verify:ghidra:nes`                | Linux/macOS; synthetic iNES/NES 2.0 Mapper 0/1/2/3/4/5/7/9/10/11/16/21/22/23/24/25/26/32/33/34/66/69/71/75/159/180/206/232, MMC1/MMC2/MMC3/MMC4 complete PRG contexts, cross-window flow, independent bank views and qualified entries | Ghidra 12.1.4 and full JDK 21                                       |
| `npm run verify:ghidra:seeds`              | POSIX host; source-owned 32-bit x86 raw fixture; function order and BSS labels                                                                                                                                                         | Ghidra 12.1.4 and full JDK 21                                       |
| `npm run verify:ghidra:swift`              | macOS x64/arm64 Mach-O                                                                                                                                                                                                                 | Host Swift compiler, Ghidra 12.1.4, and full JDK 21                 |
| `npm run verify:ghidra:switch`             | Linux x64 ELF; GCC/Clang optimized and stripped switch fixtures                                                                                                                                                                        | GCC, Clang, GNU nm/objdump/strip, Ghidra 12.1.4, and full JDK 21    |
| `npm run verify:ghidra:aarch64-jump-table` | Any supported Ghidra host; AArch64 ELF; signed/unsigned byte/halfword tables; host ARM64 Mach-O                                                                                                                                        | Clang with AArch64 target support, Ghidra 12.1.4, and full JDK 21   |
| `npm run verify:ghidra:cross-format`       | Any supported Ghidra host; also analyzes AArch64 ELF, x86-64 PE, and x86-64 Mach-O                                                                                                                                                     | `clang`, LLD, and `lld-link` in addition to host-lane prerequisites |
| `npm run verify:ghidra:windows`            | Controlled Windows x64 with native x86-64 PE; `-- --x86` selects native x86 PE                                                                                                                                                         | Ghidra 12.1.4, full JDK 21, and the matching native artifact        |

The optional Swift lane compiles a source-owned fixture and checks modern and
provider-demangled procedure names through real stdio MCP, with and without the
dSYM companion. It checks unfiltered, structs, and literal-name filters,
same-address alias evidence, deduplication, and explicit unresolved categories.
It does not add a Swift prerequisite to the host C fixture lane.

The host lane also verifies namespaced C++ ABI symbols and annotation identity.
That facet requires Ghidra's matching `demangler_gnu_v2_41` native component in
`GPL/DemanglerGnu/os/<platform>/` or `build/os/<platform>/`, in addition to the
native decompiler. The namespace verifier reports missing or non-executable
components before testing the fixture. REA does not build or install them.

Windows native conformance runs with `npm run verify:windows-native` and does
not require Ghidra or Java. An optional independently compiled Windows fixture
adds in-place reparse, breakaway, environment, and token observations.
`npm run verify:ghidra:windows:package` additionally packs and installs REA into
an isolated prefix and runs ordinary-user CLI/MCP operations against their
canonical schemas. Run the controlled fixture generator before that lane, or
supply an installed package root and an explicit fixture as arguments.
The host-native Ghidra lane also verifies native value tracing through the
production CLI and a separate stdio MCP process. It compares complete dependency
graphs, validates Evidence and upstream/workflow profiles, checks capability
discovery, and closes the MCP session. No provider or transport is mocked.
It also validates every advertised input/output JSON Schema and the exercised
MCP outputs, probes address spelling and name/address ambiguity, and checks
direct versus targetless calls, byte-read completeness, invalid input diagnostics,
CLI/MCP parity, atomic annotation rollback, refreshed inventories, unchanged
executable bytes, and discarded edits after reopen. A deliberately long temporary
path exercises private Unix socket allocation and cleanup, including cancellation
after a real headless process launches. Native annotation probes reject NUL and
unpaired Unicode surrogates without partial edits or a broken bridge, preserve
supported Unicode and control text, and check lossless malformed-text diagnostics.
Memory-to-file mapping is checked against original artifact bytes.
The fixture also stores a pointer one byte past a function entry; exact
xrefs, raw procedure references, and CLI/MCP dossiers must retain that data edge.
A valid legacy snapshot reconstructs the former omitted edge under its older
profile; CLI and MCP must reject that binding with a mismatch reason and
recovery advice. The rejected open must preserve the active live session.
Exact external entries must resolve while retaining an empty body; unknown
external addresses remain unresolved and external annotations are rejected.
An adversarial regex over a full 12 KB literal must report stack exhaustion as
a resource constraint, preserve live annotations, and allow complete literal
searches afterward; CLI and MCP must agree on both results and recovery advice.
Real snapshot lifecycle checks retain edited API results as Evidence while
rejecting immutable snapshot saves and imports before and after a repeated
open of the same target. They verify unchanged live annotations and run identity,
absent rejected output files, an unchanged source snapshot, and successful
snapshot import/save after closing and recreating the database. The pristine
snapshot is written by an independent real CLI session.
They also start a real annotation and snapshot close concurrently: the edit
must succeed, the snapshot must be rejected without creating a file, and the
edited session must remain usable until explicitly closed.
Source-admission probes change a caller-owned fixture after `open_binary` but
before the first Ghidra query. They require an actionable `artifact_changed`
error preserving both digests and the selected path, unchanged provider
availability, failed-copy cleanup, and successful recovery after reopening.
After import, deleting that source must preserve the captured database identity.
Instruction inspection and containing-function lookup also agree across
hexadecimal case, leading zeros, and encoded default address-space spellings.
The same source-acquisition workflow exercises missing and directory-replaced
inputs, plus real read-permission denial on a non-root host. Root runs report
that permission-denial check as unverified. Filesystem integration separately checks selected-platform routing and exclusive creation.
Namespace annotation probes compile a separate host C fixture with C++ ABI
symbols, avoiding a C++ runtime prerequisite. Real Ghidra demangling supplies
duplicate leaf names in two top-level namespaces and a nested namespace. The
workflow verifies leaf and qualified renames, repeated reuse of fully qualified
readback, lookup by the returned name, literal namespace-like leaf names,
rejection of empty qualified leaf names without changing comments, CLI
behavior, and independent CLI/MCP database ownership.
Large-result probes compile initialized host-native data sized from the pinned
MCP SDK receive budget. Real byte reads, annotation edits and function dossiers
exceed that budget while preserving the connection and active analysis run.
Successful-result and oversized-error delivery constraints must identify their
successfully retained Evidence records;
export must recover every source byte, complete annotation and original error
diagnostic, with CLI parity
and an unchanged executable. Formatter integration separately checks unacknowledged Evidence recording.
Long ordinary procedure names and encoded address-space selectors must produce
normal validation errors without exhausting Java's regex stack or losing the
private bridge connection. Each rejection is followed by a real provider lookup;
address-like literal names still resolve exactly after annotation.
Malformed annotation readback, memory completeness, and inventory data remain separate
SDK/provider integration cases; success from a real
provider cannot establish rejection of a contradictory provider response.

The Linux switch lane checks dense, sparse-with-holes, shared-body, nonzero,
negative, and nonexact JSON integer labels plus a comparison-only control.
Independent source labels, ELF file bytes, table slots, and bounds branches
define expected case/default destinations. Production CLI and MCP must agree;
debug labels must retain their signed values. For stripped negative fixtures,
the independently checked 32-bit dispatch permits equivalent unsigned labels
only alongside the reported low-confidence `undefined4` parameter; original
source signedness remains unknown and the ABI residual must remain visible.
unsafe labels remain unresolved and every recovered destination is retained.
The compiler oracle also injects malformed records to check that its assertions
reject missing/default-confused labels, wrong destinations, and numeric guesses.
It also invokes the actual bridge methods on detached Ghidra model objects to
check ambiguous dispatches, signed literals, precision bounds, shared targets,
and conflicting labels. This reflection fixture depends on the pinned Ghidra
model and does not claim a compiler produced those synthetic graph shapes.
Pass `--entrypoint /path/to/installed/rea-agents/scripts/rea.mjs` directly to
`scripts/verify-real-ghidra-switch.mjs` to verify an installed package through
the same compiler oracles and CLI/MCP checks.

The cross-format Ghidra lane also analyzes an optimized AArch64 ELF switch
fixture. It checks the recovered case values against the source cases and
requires unresolved table bounds or case mappings to remain visible as
residual unknowns.

`npm run verify:inspector` requires the supported Node.js runtime and installed
REA dependencies. CI runs it on Linux and macOS x64/arm64 and Windows x64. It starts owned loopback
Node Inspector fixtures and verifies discovery and passive observation through
the CLI and stdio MCP, including special filenames, unresolved discovery
locations, and independently resolved loaded scripts. Double-quote filenames
are tested on POSIX only because Windows does not support them.

Node Inspector verification does not establish Electron GUI or other engine
behavior. Browser and Inspector share CDP transport/value and file-location
helpers; their producer workflows remain distinct.

## Android APK analysis

The real Android lane also runs on Windows x64 with its matching bundled native
controls. It verifies bidirectional protocol input, CLI/MCP result parity,
real MCP cancellation/disconnect and Java exit after abrupt CLI owner
termination. The forced Windows exit does not exercise the POSIX SIGTERM
handler and can leave temporary workspace files. `verify:windows-native`
separately checks binary input, backpressure, EOF and pending-write job closure.

`npm run verify:android` requires an existing Java 17+ and an explicit
`REA_JADX_MCP_JAR` for jadx-headless-mcp 0.7.1. Set `REA_ANDROID_TEST_APK` to the
fixed public ApiDemos v6.0.18 fixture. Obtain both with the explicit
`npm run fixtures:android` command; files are SHA-256 verified and
kept under ignored `_reference/`. No Gradle build, Android SDK, emulator or
application execution is required. The lane compares real CLI/MCP package,
class search, class inventory, method decompilation and incoming references.
See [Android analysis](android-analysis.md) for boundaries and resource budgets.

`verify:jeb` requires a caller-started JEB client serving MCP at
`REA_JEB_MCP_URL` (default `http://127.0.0.1:8425/mcp`) with a project
already open, and verifies real CLI client inspection, unit listing coverage,
and method decompilation. The script records the engine's exact response to
`open_jeb_project`; JEB 5.48.0 headless instances do not advertise that tool.
REA does not install or launch JEB; see [JEB analysis](jeb-analysis.md) for
the bring-your-own boundary. Verified against JEB 5.48.0 serving
`jeb-mcp-server` 1.3.0 at four scales: a compiled Java class fixture, a
locally built signed probe APK with a launcher activity (manifest, v1/v2/v3
certificates, dex bytecode, filtered and paginated listing), the published
Signal 8.30.3 universal release APK (109 MB, R8-processed Kotlin/Compose,
four signature schemes, native arm64 ELF units) with MainActivity method
decompilation through both CLI and MCP, and the official Flutter Gallery
2.9.2 release APK (112 MB): per-ABI `libapp.so` Dart AOT snapshot images
analyzed as native code (75k methods on arm64) and decompiled through both
CLI and MCP with explicit unit selection, plus the thin Java wrapper and
decoded manifest. The dedicated Dart snapshot processor and `run_script`
remain GUI-only surfaces in JEB 5.48.0 headless.
Authenticated IPA and macOS application inventory projection is documented in
[Apple application analysis](apple-application-analysis.md).

Synthetic producer regressions run independently:

```sh
npm run test:focused -- tests/boundary/process/jadxIntegration.test.ts tests/boundary/process/androidAnalysisMcp.test.ts
```

## Apktool resource decoding

`npm run verify:apktool -- --apk PATH` exercises both Apktool operations
against a real launcher (`REA_APKTOOL_COMMAND` or PATH) and one APK. No
download or build step is involved. Record: apktool 2.7.0-dirty (Debian
packaging) on Linux with OpenJDK 25, against a signed aapt2-built probe APK
carrying two resource locales — launcher version, on-disk digest agreement
with the reported target identity, apktool.yml metadata projection
(1.2.3, SDK 24–34), manifest package agreement, and both the default and
`de` string tables projected through the locale option. Parser goldens in
`src/apktool/ApktoolDecodeOutput.test.ts` come from the same decode. See
[Apktool resource analysis](apktool-resource-analysis.md) for boundaries and
budgets.

## ADB device acquisition

`npm run verify:adb` exercises every ADB operation against a live device or
emulator through the caller's adb binary (`REA_ADB_PATH` or PATH). No SDK
installation or emulator management is involved; the device-mutating tools
run only in the explicit lifecycle section (`--install-apk` drives a
lane-owned install → resolve → start → observe → force-stop → uninstall
probe). `--pull` acquires a real package and re-digests the pulled files on
disk against the returned SHA-256 values; `--serial` selects a device when
several are attached.

Record: adb 34.0.5-debian on Linux against an Android 14 (API 34) x86_64
emulator. The lane covered the complete observation surface — 337-process
listing, 287 binder services including AIDL `/`-suffixed names, 92 features
including hex GL versions, display size/density, window focus (legitimately
null on headless devices), `settings get global adb_enabled`, bounded
logcat, directory listings — plus a real two-APK split set
(`base.apk` plus `split_probe.apk`, built and installed through
`install-multiple`) pulled with byte-exact digests, a push/pull roundtrip
verified by the device's own sha256sum, a 1.3 MB screen capture with PNG
dimensions, `dumpsys package` projection, and the full lifecycle: unique
resolution before launch, launcher-activity start through
`cmd package resolve-activity` with `am start -W`, the started app visible
in the process listing, force-stop, uninstall, and zero matches after
removal. System-package pulls whose APKs keep non-`base.apk` names report
the `unknown` role with the file-name basis, verified with
`com.android.settings` (single 73.9 MB APK). Parser goldens for
`adb devices -l`, `getprop`, `pm list packages -f`, and `pm path` come from
the same device. See [ADB device analysis](adb-device-analysis.md) for
boundaries and budgets.

## Optional NativeAOT Ghidra analysis

The source parser lane is independent of the optional annotation JAR. Its
synthetic RTR 9.1 PE golden checks captured-byte digest admission, rehydration
into an immutable parser overlay, MethodTable/slot relationships, and frozen
literal extraction; provider tests exercise `inspect_native_load_image` and
address-based `inspect_native_data_type` with the database result still
unavailable. These tests do not establish Windows Ghidra host behavior.

This lane is separate from the default native lane. `build:fixtures:nativeaot`
requires an existing .NET SDK 8.0.416, the platform NativeAOT compiler/linker and
runtime pack 8.0.22. It builds benign sources into ignored `_reference/` and
records independent symbol/directory/SHA oracles; it never executes the target.
Linux also builds stripped, ordinary-native and small malformed/ambiguous/layout
negative inputs. The optional Windows fixture workflow builds a PE on a Windows
runner; analyzing that PE on Linux does not verify a Windows Ghidra host.

Build the clean pinned upstream adapter with `build:ghidra:nativeaot`, then set
`REA_GHIDRA_NATIVEAOT_JAR`. Run `verify:ghidra:nativeaot -- symbols`, `-- stripped`,
`-- ordinary`, `-- unsupported`, `-- malformed`, `-- ambiguous`, and
`-- loader-failure`, and `-- default-native` separately. The loader-failure mode source-builds
a deliberately failing JDK 21 initializer and checks the actual loader cause and
cleanup. The default-native mode verifies ordinary analysis with the optional
extension disabled.
The real MCP lane checks source identity, inline format discovery, metadata
relationships/slots against independent compiler symbols, frozen strings,
pseudocode and owned cleanup. Set `REA_NATIVEAOT_PROOF_CLI=1` for one equivalent
CLI type inspection; this costs an additional full import. Select an unpacked
installed package with `REA_NATIVEAOT_PROOF_PACKAGE_ROOT`, a fixture directory
with `REA_NATIVEAOT_PROOF_FIXTURE_ROOT`, and optional evidence capture directory
with `REA_NATIVEAOT_PROOF_CAPTURE_DIR` (absolute paths).

Keep builds/imports sequential on small hosts; scope `GHIDRA_HEADLESS_MAXMEM`
(e.g. `768M`) to this command and use CPU affinity if needed. REA does not install
or upgrade Java, Ghidra, .NET or native toolchains. See
[the supported layout and provenance](ghidra-nativeaot.md).

## IDA MCP adapter

`npm run verify:ida -- --target /absolute/path/to/program --procedure main`
uses the existing `REA_IDA_MCP_CONFIG` registration. It installs no engine,
Python package, or compiler. The target must already be open in the GUI for
the legacy attached profile; the database-supervisor headless profile opens
a digest-verified private copy. A caller-supplied fixture keeps prerequisites
limited to the selected engine and host. `tests/conformance/ida/inventory.c`
provides an optional small native fixture source with an exported
`rea_fixture_add` function.

The lane invokes the production CLI dispatcher and connects the pinned MCP
client SDK to the production REA server. It verifies function Evidence and
CLI/MCP parity, inventory/search, pseudocode, instructions, xrefs, malformed
input, original-input preservation, and lifecycle cleanup. For headless
analysis it confirms that the owned database IDs disappear from upstream
discovery and private workspaces are removed. For attached analysis it confirms
the existing GUI target remains reachable with the same input identity.
`--package-root` selects an installed/extracted REA artifact. `--report` writes
private local observations with mode `0600`; the console summary contains no
target paths or upstream output.

Adapter and composition tests cover producer parsing, pagination, canonical
entries, external callees, target switches, cancellation draining, snapshot
replay exclusion, ownership failures, and incomplete cleanup. They do not
establish real IDA operation. The initial real workflows cover legacy upstream
1.4.0 on a Windows GUI and the modern supervisor at upstream commit
`c133c3853faa111a9b00ee615c013b720d0c4acd` with Windows x64 IDA 9.3, and the
headless profile on macOS arm64 with IDA Professional 9.1 (build 9.1.250226)
at the same upstream commit, using `tests/conformance/ida/inventory.c` built
with `clang -O0 -arch arm64` and the procedure `_rea_fixture_add` (Mach-O C
symbols carry a leading underscore). Before the headless session waited out
the transient `busy` health a worker can report right after opening, that lane
failed intermittently on that host. Linux headless, modern attached GUI tools,
other engine versions and architectures remain unverified; see the
[provider guide](ida-provider.md).

## DOS Ghidra analysis

`npm run verify:ghidra:dos` requires the supported Ghidra and JDK installation
on Linux x64 or macOS x64/arm64. It generates a source-owned MZ fixture without
a DOS emulator or compiler, then checks real 16-bit decoding, segment
relocation, near/far calls, decompilation, disjoint function body ranges,
stable CLI/MCP observations, unchanged source bytes, and owned process/project
cleanup. Raw p-code address-space selector tokens are reported separately from
the stable observation comparison. Linux x64 and macOS arm64 are verified;
macOS x64 remains unverified. This lane is separate from host-native and optional cross-format
verification. See [DOS analysis](ghidra-dos.md).

`npm run verify:ghidra:com` uses a generated headerless fixture with no compiler,
DOS emulator or game data. It exercises explicit admission, BinaryLoader entry
preparation, measured register context, whole-file byte readback, source offsets,
unmapped PSP/partial reads, actual decompilation, CLI/MCP parity and owned cleanup.
Both segmented-address lanes reject oversized default, explicit-space and encoded-space
coordinates through real reads, function queries and annotation attempts. Rejected
annotations must preserve the live function dossier; CLI and MCP must report the
truncation constraint, while leading-zero coordinates still resolve correctly.
It has the same Ghidra/JDK prerequisites as the MZ lane. Neither lane claims DOS
runtime or PC-98 device execution.

## Apple Interface Builder archives

`npm run verify:interface-builder` compiles the source-owned AppKit XIB into a
real `.nib` with Xcode `ibtool`, wraps it in a temporary app bundle, and runs
the compiled CLI and stdio MCP server with production providers. It compares
their decoded results and checks the view hierarchy, outlet, action, evidence coverage, and truncation
status. Storyboard compilation additionally requires an installed iOS platform.

Keep the provider-specific acceptance path independent from optional
cross-compilers. Cross-format failures belong to the cross-format lane and must
not make native host acceptance unavailable.

## Native platform baseline in CI

Pull requests that change only root `README*.md` files, `docs/`, `AGENTS.md`,
or `CONTRIBUTING.md` run formatting and generated-document validation without
the source-test shards or native package lanes. Classification compares the PR
head with its merge base, so later base-branch changes do not expand that scope.
Static and coverage aggregate jobs remain present and fail if classification
fails. Every code change retains the complete four-shard Linux suite; individual
test files are not selected by imports or filenames.

`scripts/ci/plan.mjs` selects lanes using the ownership table in
`scripts/ci/scopes.mjs`. Provider implementation changes run their real-provider
verifiers and the Linux x64 installed-package/Inspector baseline. Test-only
changes run the Linux suite without native package verification. Website changes
run website checks. Provider workflow changes validate the workflow and run that provider's verifier.
Manual-provider/Android workflow changes run workflow validation only.
Shared process/contract/CLI boundaries, dependencies, packaging inputs, unknown
paths, and changes to the planner select the full baseline. Package script-only
edits select their owning verifier when its entrypoint is identifiable; unknown
or shared script changes select everything. Android build-script edits retain
the Linux suite and workflow validation; real Android verification stays manual.
Renames account for both paths.

Main pushes and manual dispatch retain the full baseline, including all portable
provider lanes and the native matrix below. A `ci:full` PR label selects the full
baseline on the next PR run; manual dispatch can request it immediately. Each
classification job records its selection and broad-fallback reasons in the run
summary. Representative Git-diff cases live in
`tests/boundary/filesystem/ciChangeScope.test.ts`.

`CI required` checks classification and every selected lane, rejecting failed,
cancelled, or unexpectedly skipped work. Existing required check names are
preserved; changing branch protection to require the new aggregate is a separate
repository-settings operation. Newer commits cancel superseded CI for the same
PR or main branch. Release publication has its own concurrency group and retains
its package verification and public-registry canary. Licensed/self-hosted
provider workflows and the Android smoke test retain their explicit triggers.

CI exercises the pinned Node.js runtime on native hosted runners:

| Host                  | Runner             | Baseline checks                                                                          |
| --------------------- | ------------------ | ---------------------------------------------------------------------------------------- |
| Linux x64             | `ubuntu-latest`    | Installed package and real Node Inspector CLI/MCP                                        |
| Linux arm64 (aarch64) | `ubuntu-24.04-arm` | Installed package and real Node Inspector CLI/MCP                                        |
| macOS 15 arm64        | `macos-15`         | Installed package and real Node Inspector CLI/MCP                                        |
| macOS 15 x64          | `macos-15-intel`   | Installed package and real Node Inspector CLI/MCP                                        |
| Windows x64           | `windows-latest`   | Curated capabilities, native controls, installed package and real Node Inspector CLI/MCP |

Package lanes assert the actual Node platform/architecture before verification
and record those values with the Node version. The four-host package matrix
runs up to four jobs concurrently on independent hosted runners with explicit
timeouts and per-runner Node heap/thread limits; Windows retains its curated
capability lane. Package checks cover installation, CLI/MCP discovery,
target-free analysis, configuration backups/recovery, Evidence and owned
lifecycle; Inspector checks execute source-owned loopback targets and special
filename cases.

POSIX package verification resolves the runner's configured npm cache before
creating disposable client homes and passes that location to its child installs.
This reuses the download cache restored by `setup-node` while keeping client
configuration isolated. Installs retain their existing registry and integrity
checks.

The Apple artifact CLI/MCP lane uses one `macos-15` job to avoid adding demand
for scarce macOS runner capacity. It runs the artifact-format and metadata
verifiers, followed by one consolidated focused invocation containing all
existing native and process-boundary regression paths.

The Linux source-test shards download a shared runtime and generated test
metadata snapshot produced by the build job with `npm run test:prepare`. The
snapshot includes `dist/`, generated skills, the MCP tool catalog, product
catalog, and managed-conformance metadata. Each shard still installs the locked
dependencies and runs its assigned coverage-enabled tests; it no longer
regenerates the same metadata independently.

The build job also retrieves the merged timing report from the last successful
default-branch push and includes that same report in each shard's snapshot.
CI assigns discovered files by historical duration, with a deterministic
fallback weight for new files, rather than dividing only by file count. Every
discovered file still belongs to exactly one shard; worker limits, project
ordering, coverage instrumentation, and aggregate thresholds remain unchanged.
Missing or unusable history falls back to Vitest's default assignment. Only
timing data is reused; persistent compile caches remain disabled.

These native baseline checks complement the Linux source-test shards and the
separate Apple-artifact and real-provider lanes. Actual Hopper, Ghidra, IDA,
browser and managed-tool claims require their corresponding verification lanes.
Runner labels follow the [GitHub hosted-runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).

### Termux Android browser smoke test

The **Real Termux browser verification** workflow is manual-only while its
emulator setup is being validated. After the workflow reaches the default
branch, select a revision under **Actions → Real Termux browser verification →
Run workflow**. It boots an Android 11 (API 30) x86_64 emulator, installs the
checksum-verified Termux 0.118.3 APK, and lets the app initialize its bootstrap.
The host stages the selected revision using `git archive HEAD`; no workstation
build outputs or dependencies are copied into Android.

`scripts/verify/termux/emulator.sh` sends a `RUN_COMMAND` intent to Termux's app
service. Root access is limited to staging files, sending the intent, and reading
diagnostics; installation, compilation, Node, and Chromium run as Termux's app
UID. The in-app script installs Termux's Android-linked Node distribution,
checks its version against `.nvmrc`, pins npm from `packageManager`, runs
`npm ci`, and builds with `build:termux`. Termux repository packages, including
Chromium, are resolved at run time; their installed versions are logged.

The verifier leaves Playwright's cache environment overrides unset, requires
a healthy public MCP doctor result, and captures URL plus DOM from a loopback
HTTP fixture through `capture-browser-scenario`. It checks completed steps,
the exact URL, a DOM marker, and reported browser cleanup. This lane covers one
Android emulator and Termux combination, not physical ARM devices, Electron,
or the complete desktop browser suite. A workflow definition alone does not
establish passing Android coverage; inspect its execution receipt.

The `termux-browser-diagnostics` artifact retains the Termux command log, exit
status, and Android logcat on success or failure. The emulator is disposable.

## Developer commands

Use source feedback while editing, explicit boundary checks for the changed
behavior, and complete CI evidence before merging.

| Command                           | Scope                                                                                                                   |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `npm run test:local`              | Dirty source tests via the import graph, without build; explicit source paths run regardless of Git status              |
| `npm run test:focused -- PATH...` | Exact existing test files; compiled boundaries build first, and unmatched paths fail                                    |
| `npm run test:changed`            | Source tests affected since the merge base with `origin/main`, including committed and dirty changes                    |
| `npm run test:fast`               | All domain, service, adapter, composition, conformance, and evaluation tests without build                              |
| `npm run test:boundary`           | Boundary, MCP boundary, process boundary, and process-global projects                                                   |
| `npm run test:mcp`                | MCP boundary project                                                                                                    |
| `npm run test:acceptance`         | Complete compiled CLI and MCP acceptance workflows                                                                      |
| `npm run test:watch`              | Dirty source tests in watch mode, without build                                                                         |
| `npm run test:watch:all`          | Changed tests from every project; builds at startup, so rebuild after production edits before relying on compiled tests |
| `npm run check:changed`           | Cached typecheck/lint and branch-related source feedback                                                                |
| `npm run check:pr`                | Opt-in complete local deterministic gate and generated-file checks                                                      |
| `npm run docs:check`              | Generated-document validation from current source and build outputs                                                     |

For example:

```bash
npm run test:local -- src/config.test.ts
npm run test:focused -- tests/acceptance/applications/runtime.test.ts
npm run test:changed -- --base origin/main
npm run test:changed -- --dry-run
```

`test:focused` accepts exact repository-relative test file paths. Source-only
paths do not build; boundary, acceptance, process-global, or unfamiliar `tests/`
paths build conservatively. Tests use Vitest concurrency and isolated
workspaces; commands do not hold a broad test lock. Build and documentation
writers retain checkout-local locks for their shared output files. Explicit
selections do not use `--changed` or permit zero-test success.
The dry-run option reports the chosen merge base, scope and build prerequisite
without executing tests or building. A missing Git base reports how to fetch
it or select another revision.

Source typechecking needs no compiled runtime or generated test metadata.
`npm run build:cached` compiles the CLI/MCP runtime and its packaged skill.
`npm run test:prepare` also generates the MCP contract test catalog, product
catalog, and portable managed evidence used by the complete suite. Focused
tests prepare those extra outputs only when their selected files consume them.
The MCP test catalog is JSON in `.cache/mcp-tool-catalog.json`; the tracked
test loader supplies its types without making generation a source-check
prerequisite. Run `npm run mcp-catalog:generate` to refresh it independently.
Documentation generation and managed conformance run through their separate
`docs:generate` and `evidence:generate` task graphs.

Changed selection can miss runtime registration, generated data, shell
entrypoints, bridges, or other relationships absent from the import graph.
An empty changed selection means no tests were selected, not verified
correctness. Select relevant boundary files and real-provider lanes explicitly.
Source projects also contain large capacity regressions; `test:fast` promises
no compiled-runtime prerequisite, not a fixed time budget.

Routine iterations and rebases need focused regressions and relevant checks.
Before handing off a PR, run `npm run check` and generated-document checks when
applicable; CI owns the full suite and coverage. Use the full local gate for
broad changes or diagnosing CI, rather than after every edit. Package/install
changes additionally need package verification; provider changes need actual
provider evidence.

Vitest projects use up to two workers, bounded by host parallelism.
`process-boundary` runs later with serial files because process-tree sampling
shares host resources. Acceptance and process-global cases use isolated forks
without serial scheduling. Pure domain/service, composition, conformance,
evaluation, and MCP boundary projects share module graphs; their tests avoid
process-global state and keep resource cleanup test-scoped. Each MCP session
still owns its resources. Adapter, non-MCP boundary, acceptance, and
process-global projects retain per-file isolation. See `vitest.config.ts` for
current settings.

For iterative full-suite diagnosis, `REA_TEST_FAIL_FAST=1 npm run check:pr`
stops after the first failure while awaiting the failed test's cleanup. The
default continues collecting failures. A successful run still covers the full
selection; worker limits, assertions and zero retries remain unchanged. Turbo
includes this explicit option in the test task's environment and cache key.

Vitest worker limits do not bound subprocesses launched within a test. Bound
those batches separately so repeated CLI validation cannot oversubscribe the
runner. Preserve simultaneous launches where concurrency is itself under test.

Build/documentation writers hold checkout-local output locks. Tests do not
hold a broad command lock; `check:pr` finishes tests before document validation.

Vitest's persistent compile cache remains disabled. The `cliTest` fixture shares
a temporary Node compile cache among its fresh CLI subprocesses. The worker
removes it after test-scoped processes finish. Explicit child environment
settings take precedence; children requesting `NODE_V8_COVERAGE` do not receive
the fixture cache. These subprocesses are outside aggregate Vitest coverage;
subprocess coverage attachment remains disabled. Cold-start import checks launch
independently without this fixture cache.

To evaluate persistent compile caching for repeated local runs, opt in for both
cold and warm measurements with an isolated cache:

```bash
NODE_COMPILE_CACHE=.cache/node-compile npm test
```

Do not report the warm result as a cold-suite improvement, and do not enable
the cache in coverage or benchmark CI without first showing that its
instrumentation remains equivalent.

## Coverage and timing

CI owns coverage; aggregate and domain/contract thresholds are maintained in
`vitest.config.ts`. They are glob-specific and never updated automatically.
Coverage does not replace named boundary or real-provider scenarios.

CI runs four native Vitest shards without retries. Each shard emits a blob
report; the merge job produces aggregate coverage plus JUnit and JSON timing
reports, uploads them together, and writes the slowest files to the workflow
summary. Static checks, documentation, build, package verification, and
real-system lanes remain separate jobs so one kind of evidence cannot stand in
for another.

Native package jobs reuse the same workflow's Turbo cache for portable compiled
JavaScript, skills, and catalogs. They retain the normal build and prepack
commands, which restore matching outputs or rebuild on a cache miss. Native
artifacts, dependency installs, package archives, and runtime verification remain
host-local. Keep platform-dependent outputs out of this shared cache.

The PR acceptance target is a median `npm run check:pr` wall time below three
minutes across three warm-build runs on the benchmark host. Keep Vitest caches
cold unless separately identified. A PR that touches packaging or real-system
behavior requires the applicable `verify:*` lanes; packaging and installation
changes also require `npm run verify:package`. The full-gate benchmark measures
that explicit lane, not the routine iteration requirement.

## Apple native metadata and UI

`nativeDmgArtifactReader.test.ts` checks real `hdiutil` refusal, target-access and
checksum failures on macOS. The reader recognizes the observed English and
Simplified Chinese final verification summaries while retaining command output,
exit status and causes; unknown summaries stay explicitly unavailable. A real
filename containing a forged diagnostic line must retain the final command's
format classification. Recorded Chinese summaries provide portable parser
coverage, while actual CRC32 mismatches establish the native integrity case.

The Darwin ownership boundary uses a source-built idle C process for token
absence and an empty environment. The host Node image can carry Apple's
platform flag, whose environment absence cannot be certified from this
observation. Owned-token and title-mutation scenarios still exercise Node;
withheld or ambiguous environments remain unknown.

`npm run verify:apple-dispatch` compiles the Objective-C fixture (classes,
protocols, a property and an `NSString` category) and the Swift
conformance/vtable fixture.

- Each fixture is linked with legacy `LC_DYLD_INFO` binds and with chained
  fixups; on Apple silicon the ObjC fixture is also built as arm64e, which uses
  authenticated pointers.
- The lane inspects the bytes and repeats after stripping local symbols.
- It requires the bound `NSObject` superclass, the external category, and the
  matching `pointer_fixups` coverage. It requires macOS and the host Xcode toolchain; targets are not
  executed. `npm run verify:native-ui` launches exactly one source-owned fixture
  window and requires successful selected-window capture and selected actions.
  An OS permission denial fails the positive lane. `npm run verify:native-ui:permissions`
  allows a host-permission-boundary-only result and explicitly reports
  `positive_e2e: false`; it must not be reported as capture/action proof.
  Both commands reject a changed executable digest and clean up the fixture
  process and helper. These lanes require an interactive macOS desktop. See [native investigation](native-investigation.md)

`npm run verify:native-calls` needs macOS with Command Line Tools (`clang`,
`lldb`, `codesign`, `nm`) and actual debugger access to the owned fixtures.
The lane reports Developer Mode status without treating it as proof of access
or denial, and does not change host settings. LLDB and target entitlements
establish the tested permission boundary.
It compiles `tests/conformance/native/calls.m` and
runs `observe-native-calls` through the CLI and stdio MCP. It checks:

- the receiver class, selector and argument registers of every entry, and that
  breakpoint addresses equal `nm`'s symbol addresses;
- overlapping breakpoint selections retain each selection's hits and share
  the aggregate event limit; callback capture reads the stopped frame before
  LLDB resumes, avoiding stale frame metadata from asynchronous stop events;
- captured stdout and an environment override, plus a 2 MiB flood on each
  output stream with bounded retained prefixes and exact drained-byte counts;
- the event-limit and duration outcomes, with the process confirmed gone;
- that a hardened-runtime copy is refused with `debugger-attach-denied`, and
  that the same copy signed with `get-task-allow` is traced.

### Firmware adapters

Linux-owned provider launches require a procps-compatible `ps` on REA's `PATH`
so ownership can be inspected before launching a child. A missing or incompatible
command fails with an actionable capability error before the launch.

`npm run fixtures:firmware` uses existing Python 3 and a host C compiler to make
an ignored gzip/USTAR firmware fixture and independent offset/hash oracle.
`npm run verify:firmware` requires caller-supplied Binwalk 3.1.0, Unblob 26.6.4
and util-linux prlimit on Linux, with `7z` on `PATH` for the gzip/USTAR
fixture's Unblob extractor. The provider also accepts other 3.1.x and
26.6.x builds and reports them as unverified; this lane proves the audited
releases. It verifies CLI/MCP parity, selected ranges,
unknown chunks, depth limits and extracted child digests. The optional
`REA_FIRMWARE_VERIFY_EXT4=1` lane requires existing mke2fs/debugfs; the separate
`REA_FIRMWARE_VERIFY_GHIDRA=1` lane checks a selected host ELF through real Ghidra.
Neither optional toolchain is a base-lane prerequisite. See
[firmware analysis](firmware-analysis.md) for limits and unverified formats.

### JavaScript source recovery

Build once with `npm run build:cached`, then run `npm run verify:javascript:recovery`.
This focused lane requires Linux x64, util-linux `prlimit`,
`REA_WAKARU_COMMAND` pointing to the official Wakaru 1.14.0 Linux x64 binary,
and `REA_JAVASCRIPT_FIXTURE_TOOLS` pointing to an isolated npm prefix containing
esbuild 0.25.10 and webpack 5.101.3. No global installation is required.
The lane compiles source-owned fixtures, exercises CLI and stdio MCP, verifies
published bytes and provenance, feeds recovered modules into existing analysis,
and compares a finite set of known fixture results. The provider also accepts
other ^1.13.0 releases and reports them as unverified; this lane proves the
audited release. It does not establish
arbitrary recovered-application equivalence. CI installs these prerequisites only
in `.github/workflows/real-javascript-recovery.yml`; the existing `real-browser`
lane uses real Chrome for browser capture and website workflows.

### Captured website source-map lane

`npm run verify:browser:source-maps` checks actual Chromium capture/export and
source-map point tracing through CLI and stdio MCP. It requires absolute
`REA_BROWSER_EXECUTABLE` and `REA_WEB_SOURCE_MAP_COMPILER` pointing to esbuild
0.25.10's `lib/main.js` in a caller-owned isolated installation. Preflight reports
missing prerequisites for this lane. The compiler is used only to generate the
source-owned fixture. No Hopper, Ghidra or application dependency installation
is required.

```bash
REA_BROWSER_EXECUTABLE=/absolute/path/to/chromium \
REA_WEB_SOURCE_MAP_COMPILER=/absolute/path/to/fixture-tools/node_modules/esbuild/lib/main.js \
npm run verify:browser:source-maps
```

`scripts/verify-browser-source-maps.mjs /absolute/path/to/installed/rea.mjs`
checks an installed package after building the verifier dependencies. The separate
conditional `real-web-source-map` CI job supplies Chrome and an isolated pinned
fixture compiler; static/unit checks do not acquire a browser. See
[the source location guide](web-source-location.md) for the verified decoder profile.

### JavaScript large-output lane

`npm run verify:javascript:output` exercises the CLI JSON result surface beyond
the running Node engine's single-string limit. Shared input leaves keep the
fixture's graph small; the verifier writes one temporary output file, checks its
complete byte count and an independent digest, then removes it. It requires only
Node and the built REA runtime, with space for the output plus a 1 GiB reserve.
Run `npm run verify:javascript:output -- jsonl` for compact JSONL coverage. This
opt-in lane is separate from routine tests and the canonical hash check
`npm run verify:javascript:digests`. It verifies serialization rather than an
arbitrary third-party application's parsing cost or MCP client capacity.

### Website runtime attribution lane

`npm run verify:browser:runtime` uses caller-supplied
`REA_BROWSER_EXECUTABLE` and an owned synthetic site/profile. It exercises public
CLI and stdio MCP for precise execution and native listener source locations,
including actual armed progress, Unicode/CRLF digests, repeated source URLs with
distinct script IDs, zero branches and function-only unknowns on repeated
coverage, request initiators and an externally owned page that remains open.

An optional entrypoint argument to `scripts/verify-browser-runtime.mjs` runs the
same checks through an isolated installed package. The conditional
`real-web-runtime` CI job runs only for relevant changes and needs no fixture
compiler. Ordinary unit/static gates acquire no browser. See
[website runtime attribution](web-runtime.md) for effects, resource bounds and
coverage limits.

### Offline binary layout

`npm run verify:binary:layout` requires Linux x64, GCC/binutils, absolute
`REA_PWNTOOLS_PYTHON` with pwntools 4.15.0/pyelftools 0.33/Unicorn 2.1.2 and
absolute `REA_VERIFY_STRACE_COMMAND`. It compiles ephemeral source-owned ELF
fixtures and checks public CLI/MCP, lossless addresses/names, file ranges,
mitigation inferences, malformed/unsupported input, original file hashes and
released process ownership. Exec syscall tracing must identify only the declared
Node/Python launchers; no target binary is executed. Core/debugger claims need
separate verification lanes. Pass an installed package entrypoint as the script's
first argument to verify packaging independently of the checkout.
The valid SHN_XINDEX fixture has 65,281 full section rows; CLI is checked in
the ordinary lane. Its large MCP transfer is opt-in with
`REA_VERIFY_LARGE_ELF_MCP=1` (or the workflow dispatch `large_mcp` input), an
explicit 256 MiB SDK receive buffer and five-minute request timeout. Ordinary
MCP fixtures retain the pinned SDK defaults.

### Offline EVM interface

`npm run verify:evm:interface` requires Linux x64, an absolute
`REA_VERIFY_STRACE_COMMAND`, caller-supplied util-linux `prlimit` and `REA_VERIFY_SOLC_MODULE` selecting the absolute module path for
solc 0.8.30. It compiles source-owned plain/optimized/via-IR Cancun fixtures in
private storage and checks actual CLI/MCP selector evidence, raw/hex identity,
unknowns, malformed carriers and independent cleanup. An optional positional
entrypoint verifies a fresh installed package. It acquires no engine, compiler
or chain dependency and does not execute a contract on a chain.

### Recorded crash evidence

`npm run verify:recorded:crash` is a separate Linux x64 lane. It requires GCC,
GDB, absolute `REA_PWNTOOLS_PYTHON` with the offline ELF profile above,
`REA_PWNDBG_GDBINIT` and `REA_PWNDBG_VENV_PATH` with unchanged pwndbg 2026.09.15,
and `REA_VERIFY_STRACE_COMMAND`. Its disposable CI runner installs GDB, checks out the exact upstream
commit and installs its frozen lockfile in isolated runner storage. No developer
host configuration or core-pattern setting changes.

Fixture generation explicitly runs an owned source-built two-thread program
under GDB to create a recording. Subsequent public CLI/MCP inspection verifies
lossless high registers, signed signals, note source bytes, malformed/missing
notes, unfamiliar owners, optional core-only mapping context and actionable
missing/unsupported plugin errors. A historical-PID collision fixture references
an owned live sentinel; inspection syscall traces reject process attach/memory
access, provider lookups of that PID's `/proc` files and attempted Internet sockets. Traces admit
the observed upstream startup helpers (`iconv -l`, the selected checkout's Git
version lookup) and REA ownership inspection separately from target execution.
This is fixture evidence, not a sandbox claim. Inputs remain unchanged and the
sentinel must stay alive; owned cleanup and empty verifier descendants are required. Pass an
installed package entrypoint as the script's first argument for package coverage.

## Agent evaluation and conformance records

Evaluate native, JavaScript, managed and browser investigation tasks through a
real local Codex CLI with:

```bash
npm run verify:agent
```

The lane runs scenarios sequentially in standalone Codex (`--no-daemon`) with a
disposable HOME and CODEX_HOME under `~/.cache/rea-agent-evaluations/`. Set
`REA_AGENT_EVAL_ROOT` to choose another parent directory outside the OS temporary
directory: current Codex refuses helper aliases under `/tmp`, preventing shell
commands and skill reads even if MCP works. Each owned run directory is removed
after verification unless fixture retention is requested. The lane
installs the packaged skill and MCP registration through public `rea setup`,
rather than copying a skill into a project that also inherits the caller's
skills and configuration. Only authentication is copied, when present, and it
is removed even with `REA_AGENT_EVAL_KEEP_FIXTURES=true`. No user configuration,
rules, plugins or history is copied; shell snapshots and additional agents are
disabled. Existing API-key environment authentication remains available.
The native missing-provider scenario preapproves only `open_binary` and
`close_binary` in the disposable client so it reaches REA's actual provider
boundary instead of stopping at Codex approval. This does not validate a real
native engine or authorize arbitrary runtime execution.

Select a smaller run with `REA_AGENT_EVAL_SCENARIOS`, a comma-separated list of
scenario IDs. `asar-zh` exercises the packaged desktop rubric from a Chinese
request. `javascript-module-view` exercises summary analysis, module paging and
item inspection in a tree with unrelated modules; its routing and text checks
remain heuristic, so review the retained transcript for selector choice and
coverage claims. Set `REA_CODEX_CLI` to an installed Codex executable and
`REA_AGENT_EVAL_MODEL` to an account-supported model. Use an external resource
limit for the whole process tree when testing on a constrained host; a Node
heap limit alone does not bound client and child-process memory.

`missing-target` leaves desktop fixtures visible without selecting one in the
request. It requires zero REA calls and a structured request for an app name or
artifact path. Its `expectedFirstTool` is `null`, and
`targetClarificationPassed` grades that limited routing outcome independently
of analysis prose heuristics. Analyzing a nearby example cannot pass this case.

The packaged desktop and parser-comparison scenarios now assess a closed set of
known fixture claims. Each final answer must be a strict JSON manifest containing
exactly the requested claim IDs, values, Evidence IDs, and Evidence authority and
confidence. Golden values are not included in the prompt. The evaluator checks
exact values against both the fixture oracle and authenticated successful REA
results; an Evidence ID by itself is insufficient. Missing, duplicate, extra,
contradictory, incorrectly sourced, or unsupported claims fail the scenario.

The desktop rubric covers the exposed bridge API and members, renderer and main
IPC operations, and the resolved preload. It binds its Evidence to the exact
packaged artifact path and SHA-256. The parser rubric checks the precise heading
depth addition, discriminant, complete comparison counts, and the explicit limit
on runtime semantics. Its comparison must link to the two delivered source
analyses and use the requested module and export selectors. Boundary tests package
the same source-owned desktop fixture and compare the same source-owned parser
files through actual MCP tool results, then verify that fabricated answers fail.

Per-scenario `factualCorrectness` is `passed`, `failed`, or `not_assessed` within
the `configured_fixture_claims` scope. A pass establishes only the configured
claims, not unrestricted factual correctness. Native, managed, browser,
navigation-context, and address-context scenarios have no factual rubric and
remain `not_assessed`; the managed workflow requires both artifact and member
inspection to answer its type and entry-point question.

The closed factual scenarios request complete producer Evidence on the initial
analysis so their source selectors can authenticate all configured facts.
Summary/page/item workflows are exercised separately by `javascript-module-view`;
its heuristic gate does not establish full-producer factual correctness.

All scenarios retain routing, workflow, validation, repetition, process-exit,
and token-use gates. Configured factual scenarios additionally require a factual
pass. Their answer-text heuristics are diagnostic and do not affect the gate.
Validation counts include complete text-only REA `invalid_request` envelopes
and failed SDK calls whose arguments violate the named current REA contract.
Client approval rejections and provider unavailability remain distinct failures;
truncated JSON previews are not parsed into invented error codes.
Repeated `binary_session` observations separated by a successful `open_binary`
or `close_binary` are treated as lifecycle verification. An unchanged retry,
including one after a failed lifecycle call, still counts as repetition.
Scenarios without a rubric retain the legacy text-heuristic gate.
`answerTermCoverageMet` checks case-insensitive substrings,
`epistemicCuePresent` checks keywords, and `finalCitesEvidence` checks only an ID's
presence. These metrics can still accept fabricated prose and must not be read
as factual assessments. Set `REA_AGENT_EVAL_TRANSCRIPT_DIR` to retain complete
tool results and final answers for review.

Report schema version 4 adds negative routing scenarios with nullable
`expectedFirstTool` and a `targetClarificationPassed` outcome. Consumers must
allow an expected absence of REA calls; this does not make an analysis scenario
pass without its required tools. Version 3 changed the top-level
`factualCorrectness` from a constant
string to an assessment summary with status, scope, and assessed/passed/failed/
not-assessed scenario counts. Scenario records include the factual assessment and
configured claim IDs. The evaluation scope is
`routing_workflow_and_configured_fixture_claims`. Update report consumers for
these changes. The narrower heuristic field names introduced in version 2 remain:
`answerHeuristicsMet`, `epistemicCuePresent`, `answerTermCoverageMet`, and
`requiredAnswerTermGroups`.

Regenerate the managed conformance manifest and Evidence completion ledger from
live verification results, or check them for drift:

```bash
npm run evidence:generate
npm run evidence:check
```

The records preserve unsupported and unverified coverage as explicit unknowns.
Run the matching real-tool prerequisites described in this guide.

### SFC reference discovery slices

The opt-in public lane uses the MIT-licensed
[gilyon/snes-tests v1.4 release](https://github.com/gilyon/snes-tests/releases/tag/v1.4),
pinned to commit `5ecdf555da920f0bd7b157542141965a8120186d`.
Supply the extracted release directory, containing `LICENSE` and `cputest/`:

```bash
REA_SNES_REFERENCE_DIRECTORY=/absolute/path/snes-tests \
npm run test:focused -- tests/acceptance/applications/snesReferenceDiscovery.test.ts
```

Without that explicit directory the test skips, supplies no verification result
and never searches a cache or downloads a ROM. The verifier authenticates the
license, authored assembly, both generated assembly files, both symbol maps,
both expected-result lists and both ROMs against fixed sizes and SHA-256 values
before invoking analysis. The pins and literal expectations live in
`scripts/lib/snes-reference-discovery.mjs`. Changed source, map and ROM digests
are negative controls. All original files are reauthenticated after analysis.
The release ZIP's SHA-256 is
`c3a39e15a9f3789fe143e54dfa035c988204576eafacf97df8ff3546a917c5e9`;
the pinned Git source archive's SHA-256 is
`0bd1d9fc83b4e937fd69b3cbb0cef1959bcdb53ccfb1ca2df4cbb8357e6abe31`.
Shared authored files were compared directly between those archives.

For each ROM, three actual CLI/default SDK workflows check: the reset entry's
unknown-HDMA frontier, the bounded startup DMA prefix under an explicit
`initial_hdma_enable: 0` assumption, and test0000's RAM PC wrapping and returns.
The last slice starts after its initialization call with explicitly supplied
CPU/SP/D/DBR conditions; it does not claim the preceding startup established
them. It requires the actual stores' RAM byte witnesses at `$7EFFFF` and
`$7E0000`, the jump back to `$0082E9`, all four excluded failure branches and
the pending next-test entry at `$00830A`. The nested `save_results` call retains
its original frame. The outer RTS follows recreated bytes to `$0082EC` with
`frame_index: null`; its old call continuation remains unproven. Equal numeric
return addresses do not restore retired ownership.

Nine further slices exercise the author's software interrupts and raw RTI:
basic tests `00b6`, `00b7`, `02f8`, and full tests `0100`–`0103`, `0447`, `0448`.
Their literal maps, instruction counts and expected outputs are owned by
`scripts/lib/snes-reference-interrupts.mjs`. Native software entries save four
bytes; emulation entries start at SP `$0100`, wrap on page 01, and save three.
The checks require the exact bank-zero vector ROM bytes, RAM handler/code
writers, saved P including the emulation break bit, and I/D entry effects.
Handlers jump to the result checks without executing RTI, so their suspended
`$7E8002` continuation remains explicitly unproven after the stack is reset.

Raw RTI slices construct P/PC/PBR bytes with CPU stores and return to `$7E0000`
without incrementing PC. Emulation retains the current PBR, forces M/X and wraps
SP `$01FF` to `$0102`; native mode pulls PBR and ends at `$01F3`. Both restore
the actual N/Z/V/C/I/D flags while retaining null interrupt-frame identity.
The author's text labels full test `0448` as `rts`; its assembly and actual RAM
opcode `$40` identify RTI, which is the operation checked here.
The nested result-saving JSL/RTL keeps its own frame, and its outer reconstructed
JSR/RTS return still has null identity. Tests check result A/X/Y/P/S and all
failure branches against the author's expectations.

All nine slices stop with exactly one pending next-test entry: 98 native or
99 emulation software-entry instructions, or 87 native / 92 emulation raw-RTI
instructions. Those counts come from the independent assembly, including its
21-instruction bank wrapper and 25-instruction result routine. A short matching
prefix cannot satisfy this gate. Twelve mutated graph controls exercise partial
coverage, wrong next entries, saved PC/P, changed RAM handler bytes, invented
interrupt continuations or frame identity, incorrect RTI increment and E/D.
The complete public lane now performs 15 CLI/default SDK workflows and reports
nine `interrupt_slices` with their literal stack facts and remaining uncertainty.
The expanded run passed all 15 workflows in 51.50 s, including 856 checked
instructions across those nine interrupt slices and all 12 graph mutations.
Together with the original discovery slices, its coverage records 1,374 examined
states: 1,288 CPU decodes, 76 DMA bytes, four unresolved DMA states and six
boundary prefetches. All ten pinned artifacts were unchanged. Typecheck/lint
passed in 14.805 s; all 4,644 frozen runtime, source, oracle, test, configuration
and catalog files were unchanged across this run. This expansion changes the
verification lane; its runtime source and compiled artifact are those already
verified by the preceding implementation run described below.

Every workflow validates the named advertised schema, complete CLI/MCP Evidence
parity (or existing complete retained-output recovery), native report semantics,
caller choices and source identity. The JSON report includes artifact pins,
conditions, Evidence IDs, examined counts, pending work and frontier reasons.
These are source-qualified static slices. The author excludes hardware
interrupts and MMIO from this CPU suite, so the report explicitly sets
`observed_execution`, `full_rom_pass` and `hardware_interrupts_verified` to false.
Hardware NMI/IRQ delivery and matched interrupt RTI coverage remain in the
separately authored interrupt workflows.

The authored MDMA verifier additionally checks `initial_hdma_enable: 0`, explicit
null, nonzero masks, a complete empty HDMA schedule and subsequent software
clear/enable writes. Its 15 workflows require caller choices in Evidence and
actual DMA/RAM-code/return behavior; advertised SDK input probes reject negative,
over-byte, fractional, boolean and string masks. Only the initial HDMAEN fact is
supplied: RAM, stack ownership, channel registers and HDMA frame progress still
start empty or unknown. Root validation continues to reject invented ownership.

An earlier recorded external run passed six workflows through actual CLI/default
SDK in 33.40 s. Each qualified reset prefix examined 96 states: 57 CPU decodes,
one boundary prefetch and 38 DMA bytes, with one pending cursor. Each RAM slice
examined 85 CPU states, excluded four failure edges and retained the pending
next test. The source discovery suite passed 56 tests in 111.57 s, including
native capture, interrupt/RTI and HDMA cancellation. Typecheck/lint passed in
17.027 s and the cached runtime/skill build passed in 14.634 s. These receipts
do not turn the bounded prefixes into full CPU-suite or hardware verification.
The accompanying six-file public regression run passed 12 tests in 296.22 s:
15 MDMA workflows, 10 HDMA workflows, 50 NMI/IRQ/RTI workflows, 18 BRK/COP
workflows, 73 stack-copy workflows and seven global MCP schema/catalog checks.
Together with the external lane, this covers 172 analysis workflows across
seven files / 13 public tests. All 4,642 frozen runtime, source, test, oracle,
configuration and catalog files were unchanged across both public runs.

### SFC RAM control-transfer reference

The same pinned v1.4 release supplies a separate opt-in public lane:

```bash
REA_SNES_REFERENCE_DIRECTORY=/absolute/path/snes-tests \
npm run test:focused -- tests/acceptance/applications/snesReferenceControl.test.ts
```

Its 14 workflows use original full-suite tests `026a`–`0277`, which include
the distinct native transfers in basic tests `01b4`–`01bc` and their additional
emulation variants. The verifier shares the original ten-artifact authentication
and caller-path preservation with the discovery lane. It writes no ROM bytes,
downloads nothing and skips explicitly when the directory is absent. Literal
entry/next addresses, source instruction counts and expected results belong to
`scripts/lib/snes-reference-control.mjs`; no production decoder or stack planner
supplies them. The earlier CLI probe retained complete Evidence for all 23
basic/full programs before selecting the full suite to avoid duplicate cases.

The roots skip only each test's seven-byte `LDX/JSL init_test` prologue and
explicitly assume its native CPU, byte M, word X, clear C, SP `$01EF`, D/DBR zero,
I set and decimal clear exit conditions. Empty HDMA and hardware-interrupt
schedules are caller conditions. RAM starts without injected code, pointers or
frame identities. The checks require CPU-store provenance for the RAM transfer
opcodes and pointer bytes, the literal RAM JML to the author's `@ok`, all A/X/Y/P
checks and the pending next test. The complete source paths comprise 1,295
instructions; their exact individual limits include the 21-instruction bank
wrapper and 25-instruction `save_results` routine. A matching setup prefix
cannot satisfy this gate.

The programs cover RAM JMP/JSR absolute, JSL across `$7F` to `$7E`, bank-zero
ROM indirect/indirect-long pointers and RAM indexed-indirect pointers. With DBR
deliberately `$7F`, PBR `$7E` still owns indexed pointer reads at `$7E5000` or
the wrapped `$7E0080`; absolute-indirect ROM reads remain at `$00FFA2` and long
reads at `$00FFA4`. Emulation JSR absolute writes at `$0100/$01FF`, while JSL
writes at `$0100/$00FF/$00FE` and indexed-indirect JSR at `$0100/$00FF` before
restoring SP to page 01. The original source and expected-result list distinguish
these layouts. The titles of full tests `0273/0274` say `JSL $FE8000`; actual
assembly stores `22 00 80 7E`, so the gate preserves that discrepancy and checks
the bytes' `$7E8000` destination.

Seven RAM calls deliberately jump to the result checks without executing their
own RTS/RTL. Their `$7E7003` / `$7F7004` continuations remain unproven, and their
STP sentinels must never decode. The result wrapper pops and recreates its own
return bytes: its numeric RTS target is followed with null frame identity.
The nested `save_results` JSL/RTL retains its own frame and the still-live RAM
caller as parent until the original TXS discards that caller. Sixteen mutated
graphs test partial coverage, wrong banks or pointer writers, changed RAM code,
incorrect emulation stack addresses, invented continuations, recreated-frame
credit, lost nested parents and stale final ownership. Every workflow checks
the advertised SDK contracts and complete CLI/MCP Evidence parity.

This lane qualifies RAM control transfer and stack ownership independently of
the synthetic handler programs. It does not add hardware events to the CPU
suite or establish NMI/IRQ execution in copied RAM on hardware. The separately
authored interrupt and reset-derived hardware-input lanes retain their distinct
claims; all these source-qualified static checks leave `observed_execution`,
`full_rom_pass` and `hardware_interrupts_verified` false for this CPU suite.

### SFC reset-derived hardware-input reference

A second opt-in lane uses the original `hdmaen_latch_test.sfc` in
[undisbeliever/snes-test-roms v20210217](https://github.com/undisbeliever/snes-test-roms/releases/tag/v20210217)
and source commit `78d4cb3de379c5b2c06318bbdb3f0056fb5bd0b5`:

```bash
REA_SNES_HARDWARE_REFERENCE_ROM=/absolute/path/hdmaen_latch_test.sfc \
REA_SNES_HARDWARE_REFERENCE_SOURCE=/absolute/path/snes-test-roms-source \
npm run test:focused -- tests/acceptance/applications/snesHardwareReference.test.ts
```

Supply the unmodified release ROM and the extracted source directory containing
`LICENSE` and `src/`. Supplying either variable requires both; when neither
variable is provided the lane explicitly skips and produces no verification result. It
never downloads, builds, repairs or substitutes an artifact. The pinned release
and source license is MIT (SHA-256
`26db784e630e1690dbdc8bb43709064697b15ec5f842893631b24448d0c9ddaa`),
which differs from the repository's later zlib license. The release ZIP digest is
`00945927bee494317663accaeb21d854b6cdfef674813e6c119877a8eeacb1c4`;
the pinned source ZIP digest is
`e22be675f807f2caa27de4d0671c1454ce47795f9ec9526b8d4de89848e6cf78`.
The selected ROM's SHA-256 is
`196a9ba7885073c9ce7210bc3de35fc82c824554c94742ff6c66816e5ff9ee2b`.
The verifier authenticates that ROM plus six source/license files before invoking
REA, and reauthenticates them after analysis. Both SFC reference lanes share
bounded fixed-size reads and failed-close ownership in
`scripts/lib/pinned-reference-artifact.mjs`.

Five actual CLI/default SDK workflows start at the original reset vector. They
cover omitted events, an explicit empty sequence, one NMI, NMI followed by IRQ,
and a budget cut immediately before NMI admission. No CPU, SP, D/DBR, condition
flags or RAM values are supplied as root overrides. The original instructions
establish native byte modes, SP `$1FFF`, D=0, DBR=`$80`, all 96 defined DMA
register positions cleared, and the initial RAM bytes. The 485-item cut is
derived from the assembly's setup and 8/17/128-iteration reset loops: its pending
entry has no allocated frame, consumed input or interrupt stack writes.

The NMI uses the actual bank-zero vector then JMLs to bank `$80`. Both unknown
STAT78 branch outcomes converge through saved-A PLA and matched RTI. The IRQ
reads TIMEUP and returns to the exact bank-$80 PC after WAI. Checks retain the
dummy fetch, vector ROM bytes, PBR/PC/P push order, saved-byte identities, RAM
read writers, restored flags/registers/SP, and the subsequent main-loop write
of 1 to WRAM `$0100`. Reusing an older equal-valued RAM writer does not replace
the newly protected interrupt-byte identity. Only the actual matched RTI return
edge proves continuation; an already-proved entry gains no duplicate unresolved
continuation edge. Unlisted later WAI inputs remain `wait-resume` frontiers.

The checks follow the pinned machine instructions: `85 00` at `$808042` writes
WRAM `$0000`, and `A5 00` at `$808010` reads that writer with D=0. Source constant
names and comments do not replace these actual addressing bytes. Thirteen graph
mutations test wrong vectors, saved P/PBR, missing frame identity, one-sided NMI
branches, register/I restoration, resumed RAM writes, removed waits, changed
dummy reads and prematurely consumed pending inputs. Changed-digest and oversized
ROM controls must fail before any REA invocation.

This is conditional static analysis of an independent hardware-test program.
`interrupt_events` remains a caller assumption after device gating. No measured
PPU/IRQ timing, automatic interrupt generation, observed hardware execution or
HDMA latch-test pass is claimed; the report explicitly retains these limits.

The recorded two-file actual CLI/default SDK run passed all 20 workflows in
55.09 s: the five reset-derived hardware-input scenarios took 33.869 s, and the
existing 15 gilyon slices took 53.630 s under the shared reader. All 25 graph
mutations and five artifact controls passed. The new scenarios examined 2,775
states, including 2,772 CPU decodes and three qualified interrupt entries; the
485-item scenario retained its unexamined NMI entry. Typecheck/lint passed in
5.497 s, and all 1,148 repository test files were discovered exactly once.
The run kept all 4,648 frozen runtime, source, oracle, test, configuration and
catalog files unchanged. Runtime sources and compiled artifacts were unchanged
by this verification increment; no new device-timing claim follows from it.

### NES reference CPU trace

After building, supply local copies of the public
[nestest ROM](https://www.qmtpro.com/~nes/misc/nestest.nes) and
[Nintendulator reference log](https://www.qmtpro.com/~nes/misc/nestest.log):

```bash
node scripts/verify-nes-reference-trace.mjs /absolute/path/nestest.nes /absolute/path/nestest.log
```

NESdev's [emulator test guide](https://www.nesdev.org/wiki/Emulator_tests)
identifies this comparison lane. The
[Nintendulator author's June 25, 2020 update](https://www.qmtpro.com/~nes/nintendulator/index.php?news=all)
describes the published log revision. The verifier neither downloads nor
redistributes these artifacts. Its strict `nestest-nintendulator` profile requires
ROM SHA-256 `f67d55fd6b3cf0bad1cc85f1df0d739c65b53e79cecb7fea8f77ec0eadab0004`
and log SHA-256 `627c8e180b1a924dfa705c5dc6958fad7ab75a62de556173caf880ccc1337540`.
Unknown profiles, changed files or other artifact digests are rejected before
tracing.

The gate requires all 8,991 published reference states, 8,990 applied
instructions and after-states, and 26,547 committed nominal CPU cycles. The final
reference row is RTS (`60`) at `$C66E`, cycle 26,554. Its unknown stack return
must remain an unapplied `unknown-control-target` frontier with six hypothetical
cycles at indices 26,554–26,559, no writes and no mapper events. Those cycles are
not committed. The verifier supplies no initial RAM or return-stack bytes and
reports `full_rom_pass: false`: this is complete coverage of the declared
reference interval and frontier. A matching short prefix or an unexpected early
frontier cannot pass.

Mapper 0, the first reference row's PC/register state and its `CYC` index seed
only the first segment, using the qualified `nmos-6502-bus` profile. Later
segments carry the actual preceding committed CPU, mapper and bus finals. Their
sorted RAM input comes only from authenticated preceding writes, with
`ram_handoff` records linking each supplied byte to its original Evidence ID,
segment, instruction and write. Reference rows check continuity; they never
reseed segment boundaries or repair missing memory.

The qualified bus profile determines an RTS frontier from SP and retained stack
bytes: unknown SP is `unknown-stack`, while a known SP with an unknown return
address is `unknown-control-target`. Segments therefore require no private
JSR-depth state in the continuation contract; the final reference frontier keeps
the same meaning when a fresh source context resumes actual CPU/RAM facts.

Each accepted segment runs through the actual CLI and default SDK stdio MCP
client, validates advertised schemas and requires exact adapter parity. A local
full CLI Evidence baseline is approximately 8.15 MB of JSON, or 17.53 MB in the
MCP text-plus-structured representation, exceeding the unchanged default response
budget. A named MCP response-budget constraint retains the attempted Evidence
identity, advances no continuation input, and retries with
`ceil(max_instructions / 2)`. Accepted instruction-budget segments advance only
their verified committed prefix; other failures do not become budget retries.

The JSON report retains requested and resolved input paths, both digests,
segment Evidence IDs, actual handoff states, RAM writer proofs, rejected budget
attempts, examined counts and the final frontier. Comparisons cover PC,
instruction bytes and original ROM offsets or RAM provenance, next PC, CPU
after-state, nominal cycle counts and consecutive absolute bus indices. Known
bus reads must match original ROM or a preceding RAM writer; a same-instruction
writer must precede its read. Unresolved reads remain separately counted.
Operand annotations, physical per-cycle addresses and PPU/APU fields are not
compared.

The public acceptance case is explicitly opt-in:

```bash
REA_NES_REFERENCE_ROM=/absolute/path/nestest.nes \
REA_NES_REFERENCE_LOG=/absolute/path/nestest.log \
npm run test:focused -- tests/acceptance/applications/nesReferenceTrace.test.ts
```

Without either environment variable, the case explicitly skips and supplies no
verification result; it never falls back to cached artifacts. Supplying either
variable requires both caller-selected paths.

A historical full CLI baseline matched 8,990 instructions and after-states,
including RAM code, and 26,547 nominal cycles. That run authenticated 23,842 known
bus reads and retained 433 unresolved reads, including dummy accesses and the
last frontier's unknown stack bytes/return address.

The continuous main verifier passed through the actual CLI and default SDK
client (run `ef48f611-8654-4284-8a98-4fde66e77b0b`). Its initial 8,991-instruction
request received the recorded response-budget rejection; two accepted segments
then applied 4,496 and 4,494 instructions. The second segment carried 44
authenticated RAM writer facts. Together they matched all 8,990 instructions
and after-states, 26,547 committed cycles, 23,842 verified reads, 433 unresolved
reads and two RAM-backed instructions. The final unknown-return frontier retained
its six unapplied cycles. Cleanup completed with no verified descendants
remaining.

Actual compiled public acceptance passed twenty tests across eight selected
files in 283.10 seconds. One is the independent reference acceptance case,
checking all 8,990 transitions and 26,547 committed cycles, real rejection of a
matching 933-instruction prefix and default-budget retries. The selected suite
also covers RTS whole/continued traces with unknown SP and the nonbus profile,
MMC1/MMC3 PRG/CHR windows, Namco 163 and VRC6 retained PPU memory, seven
advertised-schema tests and five server/catalog identity tests. The twenty-test total is
the selected regression suite, not twenty reference cases.

The source/core regression passed 1,201 tests in 87 files, with three additional
CPU-bus regressions checked separately. The final pure gate checks passed
79 tests in three files: 43 explicit artifact/profile cases, 26 segment cases
and ten bus cases. These overlapping source runs are recorded separately and
are not a combined distinct-test count.

The isolated installed-package run passed through the actual CLI and default
SDK client (run `e401feac-2904-4561-b74f-cfa260c87494`). Across the verification
and negative checks, seven attempts produced six accepted CLI/MCP exchanges
and one actual default-budget constraint. Both the default 4,496 + 4,494 split
and a separate 4,495 + 4,495 + 0 frontier-only split matched 8,990 instructions,
26,547 committed cycles, 23,842 verified reads, 433 unresolved reads and two
RAM-backed instructions. The zero-instruction final segment retained unchanged
CPU, mapper and bus state at cycle 26,554, with six unapplied frontier cycles
at indices 26,554–26,559. Its dummy read of `$01FD` retained `$C6` and the
preceding writer's absolute instruction index 8,978 through the RAM handoff.
The installed lane also rejected the real 933-instruction prefix, preserved
original requested paths, and confirmed unchanged ROM and log bytes. Cleanup
completed with no verified descendants remaining. This focused package check
has `full_package_gate: false` and does not rerun the full release gate.

These lanes establish no whole-ROM pass, physical bus accuracy, DMA stalls,
IRQ/PPU/APU execution or commercial-game compatibility.

The real Ghidra NES verifier includes `mmc1-outer-default` and `mmc1-outer`
for a source-owned 512 KiB MMC1 cartridge. The selected case checks lower/upper
half isolation across 32 KiB and fixed-first/fixed-last modes, per-window source
bytes, vectors, cross-window flow and nonempty decompilation. Baseline profiles
are associated with the cartridge digest, so different capacities sharing a
Mapper number are not mistaken for the same input.

The `mmc1-partial-write-trace` scenario starts with a four-bit serial snapshot
whose mirroring bit is unknown, supplies only proven D7/D0 write bits,
commits known PRG/CHR mode fields, and sends
the resulting PRG view directly to Ghidra. Its checks include source-window
bytes, qualified vectors, cross-window flow and nonempty decompilation while
the mirroring field remains unknown. Select it after building with
`REA_NES_VERIFY_SCENARIO=mmc1-partial-write-trace node scripts/verify-real-ghidra-nes.mjs`;
the matching default context is included for isolation checks. Supply the same
Ghidra/JDK environment as the complete lane above.

The `mmc3-partial-write-trace` scenario supplies only the three address bits
needed by its 64 KiB PRG fixture in R6/R7 writes, plus known target and mode
bits in partial bank-selector writes. It retains the partial register
values, derives complete PRG contexts for both mode orders and passes those
contexts into the same real Ghidra checks. Select it with
`REA_NES_VERIFY_SCENARIO=mmc3-partial-write-trace` and the command above.

The `mmc1-fixed` real Ghidra scenario checks NES 2.0 submapper 5 as a fixed
32 KiB PRG image, including CLI/MCP load-image parity and real decompilation.
Source-analysis acceptance separately writes PRG and CHR registers, verifying
that only CHR mapping changes and no conditional PRG views are invented.

The `mmc6-default` real Ghidra scenario checks Mapper 4/submapper 1 PRG
windows, cross-window flow, vectors and CLI/MCP load-image parity. Source
acceptance separately checks mirrored internal RAM, protected read-modify-write
stores and constant-zero operand provenance at a 512-byte boundary. This does
not verify cycle-accurate MMC6 IRQ delivery or commercial-game execution.

The `mmc3-hardwired` real Ghidra scenario checks Mapper 4/submapper 2
through CLI and MCP, including four PRG windows, cross-window instructions
and flow, vector alias isolation, unchanged ROM bytes and process cleanup.
Source/public-adapter fixtures separately verify that mirroring-register
writes, including unknown values, preserve header-selected mirroring while
PRG bank switching remains active. This does not verify IRQ timing.

The compiled `nesMapperTrace` acceptance workflow compares CLI and stdio MCP
CHR evidence for MMC1 4/8 KiB mode transitions and MMC3 1/2 KiB window inversion.
It verifies each known window against independently identifiable 1 KiB source
pages, including trainer offsets. Unknown MMC3 inversion retains only windows
whose physical banks agree in both possible modes; other source offsets remain
null. These checks establish ROM mapping, not PPU execution or rendered pixels.

The `mmc3-mc-acc` and `mmc3-nec` real Ghidra scenarios check submappers 3
and 4 independently through CLI/MCP, including four PRG windows, cross-window
control flow, vector isolation, nonempty pseudocode and source preservation.
The compiled mapper-write workflow admits both variants; source RAM tests
distinguish unestablished MC-ACC wiring from NEC MMC3 permissions. These
scenarios do not establish the variants' distinct IRQ timing.

The compiled code-trace workflows additionally exercise MC-ACC and NEC MMC3
programs that switch R6 while executing from the affected window. They check
the next instruction's original ROM offsets, CLI/MCP Evidence equality, mapper
write replay, exploration agreement and unchanged source bytes. A successful
conditional source trace is not an observed gameplay or IRQ-timing result.

Deprecated MMC1 submappers 1/2/4 have capacity-conflict rejection tests and
compiled CLI/MCP source workflows for SUROM/SOROM/SXROM. The workflows verify
outer PRG switching, retained RAM code, source offsets and exploration agreement.
The `mmc1-surom-old`, `mmc1-sorom-old` and `mmc1-sxrom-old` real-Ghidra
scenarios independently verify their default two-window PRG contexts through
CLI/MCP, cross-window flow, vector isolation, nonempty pseudocode and unchanged
source bytes. RAM execution and outer-bank switching remain covered by the
source workflows rather than Ghidra execution.

NROM RAM source tests cover 2/4/8 KiB RAM and NVRAM mirrors, explicit/blocked/unknown
external write permission, internal-RAM separation and unsupported declarations.
Public CLI/MCP workflows execute a retained RAM trampoline through aliases,
compare exploration, and ensure omitted permission does not create RAM facts.
They do not verify physical switch state or Family BASIC peripherals.

NROM RAM boundary tests additionally exercise operand fetch across 2/4 KiB
mirror wraps and the 8 KiB RAM-to-ROM boundary. They verify per-byte ROM/RAM
provenance, the second write of a mirrored RMW instruction, and retention of a
known opcode's proof when the following mirrored operand remains unknown.

The installed-package NES lane independently constructs NROM RAM mirror-boundary
programs for 2 KiB RAM, 4 KiB NVRAM and 8 KiB RAM. It verifies mixed ROM/RAM
instruction bytes, RMW writer origins using raw header-based canonical addresses,
exploration agreement, and absent/false write-permission frontiers.

Mapper 180 source tests and compiled CLI/MCP workflows verify fixed-low versus
switchable-high windows, masked complete contexts, unresolved reset vectors,
pre-write ROM-byte AND conflicts and subsequent instruction bank changes.
Mapper replay and exploration must agree. The `inverted-unrom-selected` real-Ghidra scenario first inspects independent
candidate banks, then verifies three caller-selected contexts, six windows,
cross-window instructions/flow and vector isolation through CLI/MCP. It also
checks nonempty pseudocode, unchanged ROM bytes and complete process cleanup.

The separate `inverted-unrom` real-Ghidra scenario verifies unselected Mapper
180 candidate views: the low fixed window is readable, unqualified `$C000`
remains unmapped, candidate-to-fixed calls resolve, and fixed-to-unknown calls
do not bind to an arbitrary overlay. Original bytes and process cleanup are
verified independently of the selected-context scenario.

MMC3 IRQ event acceptance covers explicit conventional Sharp/NEC counter models
through CLI and stdio MCP: reload, disabled counting, enable without immediate
assertion, acknowledge, zero-latch differences and snapshot continuation. Domain
checks compare unknown counter/flag/latch projections with the full concrete
eight-bit state envelope for both models. Public event checks also start with
omitted IRQ flags, acknowledge the line and recover known state through an
explicit reload, enable and qualified clock. These checks establish
supplied-clock derivation only; they do not validate physical A12 filtering,
consecutive-reload silicon glitches, real-chip timing or CPU interrupt delivery.

A12-filter domain and public event checks cover zero/two/three/long low-M2
intervals, high-level M2 falls, repeated levels, IRQ acknowledge, unknown phase
sets and snapshot continuation. Supplied signal ordering is verified; physical
capture, clock frequencies and CPU interrupt delivery are not established.

MC-ACC IRQ checks distinguish falling-edge pulses 1/9/17 from standard MMC3
filtering, verify C001 phase reset and unknown phase recovery, and retain low/high
level history across snapshots. CLI/MCP checks cover submapper 3, digest and source
preservation, snapshot continuation and equivalent qualified-clock results.
The tests use synthetic signals; no physical MC-ACC cartridge was verified.

NMI/IRQ entry-selector workflows verify distinct handler/vector byte offsets,
CLI/MCP Evidence parity, exploration parity and unchanged source bytes. Domain
coverage also checks unknown MMC1 upper-window vectors and RESET behavior. Entry
selection preserves supplied SP/I and never fabricates a hardware stack frame;
BRK continues to exercise its separate real instruction stack writes.

Mapper 232 Quattro fixtures cover both submappers with independent outer/inner
selector expectations. The installed NES lane follows an outer-group write
while executing from the upper window, verifies the next opcode's new ROM
source, then selects and jumps into the lower window. It checks write replay,
exploration, unknown reset-vector handling, digest and unchanged source bytes.
The `quattro-0-selected` and `quattro-1-selected` real-Ghidra scenarios inspect
unselected candidate views followed by three complete two-window contexts,
including source offsets, cross-window flow, vector isolation and pseudocode.
These fixture definitions do not establish real-cartridge timing or gameplay.

Namco 108 / Mapper 206 has separate `namco108-default`, `namco108-selected`
and `namco108-fixed` real-Ghidra scenarios. They distinguish a conventional
four-window context from submapper 1's fixed 32 KiB PRG, check source digests,
CLI/MCP loaded-image agreement and nonempty pseudocode, and preserve the source.
The installed NES lane additionally executes an R7-selecting source program
through both boards and compares its offsets, mapper replay and exploration.
Quattro partial-selector installation checks retain one proven logical outer
bit across mapper replay, source tracing and exploration on a 128 KiB ROM,
without exporting a fabricated complete PRG context.

Real Ghidra NES validation includes Irem G-101 (Mapper 32) mode-0/mode-1
contexts and submapper 1's hardwired mode-0 contexts. Run the `g101-selected`
and `g101-hardwired` scenarios through `scripts/verify-real-ghidra-nes.mjs`.
Each checks its matching default board first, compares analysis profiles,
verifies all four PRG windows and original file offsets, exercises cross-window
instructions/calls and vector isolation, and checks CLI/MCP image parity.
This is synthetic static-import evidence; CHR rendering, cartridge RAM and
commercial-game compatibility are separate unverified claims.

Installed NES verification includes G-101 RAM and NVRAM declarations separately.
A ROM routine writes code into cartridge RAM; that routine changes both the PRG
selector and mode before jumping back into ROM. The verifier independently
checks every instruction/data source, compares mapper replay and exploration,
and repeats from caller-supplied initial RAM to check input origins. A separate
submapper 1 case checks that control writes leave fixed mode-0 PRG and one-screen
B mirroring intact. Digests and unchanged ROM bytes are checked in all cases.

Taito Mapper 33's real Ghidra scenario `taito33-selected` includes its matching
default view and three explicit PRG views. Two raw selector pairs alias the same
physical banks and must remain distinct contexts. The installed NES verifier
also covers code-derived PRG writes, replay/exploration parity, and mixed CHR
windows through the 512 KiB boundary. An unknown selector low bit must leave
both halves of a 2 KiB CHR pair unresolved, unlike MMC3's ignored low bit.
Snapshot continuation, source offsets, digests and ROM immutability are checked.

The Taito Mapper 33 acceptance workflow compiles the actual `list_tools`
input/output schemas with Ajv's JSON Schema 2020-12 validator. It validates
normal events, a partial-register continuation and the CLI/MCP Evidence
responses. Noncanonical partial-byte masks, values outside a byte, incorrect
register-array lengths and extra fields must fail both that advertised schema
and the public MCP handler. This covers the SDK-converted client contract,
not only the source Zod definitions.

VRC1's real Ghidra `vrc1-selected` scenario checks the default PRG view and
three explicit views, including two raw selector sets that alias the same
physical banks. It verifies all four windows, original ROM offsets,
cross-window instructions/control flow, vector isolation, nonempty pseudocode
and CLI/MCP image parity. The installed NES lane follows a source routine
through all three switched PRG windows and compares mapper replay with source
tracing and exploration. Its event workflow checks split CHR high/low writes,
partial high-bit proofs, snapshot continuation and trainer-adjusted CHR offsets.
These synthetic workflows do not establish Vs. System behavior or game
compatibility.

Mapper 22's real Ghidra `vrc2a-selected` scenario verifies its default view and
three explicit views, retaining raw selectors even when physical banks alias.
All four windows, original offsets, cross-window instructions/control flow,
vector isolation, pseudocode and CLI/MCP image parity are checked. The installed
NES lane also traces PRG switching and mirroring D0, then exercises all eight
swapped CHR register pairs, the final byte of the 128 KiB CHR range, partial
nibble writes, snapshot continuation and CPU-write replay. These supplied-source
workflows do not validate Microwire/latch reads or cartridge RAM.

Explicit VRC2b/VRC2c real Ghidra scenarios are `vrc2b-selected` and
`vrc2c-selected`; each includes the matching NES 2.0 submapper-3 default view.
Raw selectors that alias the same physical banks retain separate contexts.
The installed NES lane shares its VRC2 PRG workflow across all three variants,
checks ambiguous legacy headers return unsupported, and checks the distinct
CHR port wiring of Mapper 23/25 through the final byte of 256 KiB. Unlike
VRC2a, an unknown selector low bit must leave a CHR source unresolved. State,
source offsets, snapshot continuation, write replay and ROM immutability remain
part of those assertions. Microwire/latch behavior is not covered by these cases.

VRC2b loopback source tests use explicit `latch_present` wiring assumptions.
Public CLI/MCP and the actual advertised 2020-12 input/output schemas check both
D0 values, initial-state and CPU-write origins, unknown/absent wiring, branch
resolution and mapper replay. The installed NES lane also checks RMW dummy and
final writes. Its byte-source verifier independently finds the latest eligible
6000–6FFF write and proves D0 against it, or requires an unchanged initial-state
assumption. All other bits stay unknown, and no RAM origin is fabricated.
Electrical behavior, bus decay/history and EEPROM protocols remain unverified.

VRC2c RAM coverage admits only a single explicitly declared 8 KiB chip on
Mapper 25/submapper 3. CLI/MCP workflows copy code into RAM, change CHR,
mirroring and PRG registers there, then execute ROM bank 2. Every RAM instruction
byte must identify its earlier writer or caller input, while ROM bytes are
checked against original offsets. Both RAM and NVRAM declarations are tested;
an unwritten upper RAM address remains unknown despite trainer/persistence
metadata. Supplied-write replay and exploration retain the same final mapping
and source evidence. The installed NES lane repeats both declarations and
caller-seeded execution with its independent byte-source verifier.

Bandai Mapper 16/159 coverage distinguishes FCG-1/2 direct IRQ counters from
LZ93D50 reload latches and their separate low/high CPU register decoders. Source
fixtures cover all three chip/mapper combinations under legacy iNES, explicit
NES 2.0 and NES 2.0 submapper-0 headers, with immutable chip choices, noncontiguous
BFFF/C000 instruction bytes, all eight CHR windows, replay, continuation,
exploration and explicit IRQ events. Actual SDK-advertised schemas are validated
with Ajv 2020; CLI/MCP Evidence identity and original headers/digests agree.
Counter module coverage compares every partial byte proof on both sides of a
16-bit borrow against a concrete arithmetic envelope; unknown enables preserve
common facts. Capacity edges, extra nametable RAM, mismatched storage/chips and
EEPROM-to-CPU-RAM projection are checked separately. This foundation suite omits the optional EEPROM serial model, which has its
own source/public/installed coverage below.

`REA_NES_VERIFY_SCENARIO=bandai` selects twelve real Ghidra default/selected
context scenarios. The local macOS Ghidra 12.1.4 run passed all twelve with 606
load-image checks, 21 contexts and 42 PRG windows, unchanged originals and
complete cleanup (run `4e64978f-a97b-44b4-874b-e84a521f4b18`). These are synthetic
fixtures with the local runtime, not installed Ghidra or hardware/commercial-game
verification. The installed NES workflow includes an independent Bandai oracle;
its presence alone does not establish a passing installed run.

The separate isolated installed-package Bandai CLI oracle passed all nine
chip/header combinations with complete cleanup and no descendants (run
`3ce6d905-76d9-4c62-a71e-3c0901a7032c`). This focused run verifies packaged source
analysis/replay/exploration/continuation, explicit IRQs and the EEPROM RAM
boundary; it does not run installed Ghidra or the full package release gate.

Optional Bandai Xicor EEPROM coverage exercises Mapper 159/X24C01 and both
four/sixteen-byte X24C02 page profiles through MSB-first reads, ninth-clock ACKs,
repeated START, whole-chip sequential rollover, page-buffer overwrite, busy NACK
and explicit completion. Partial data/address proofs join possible writes with
retained committed cells. Missing bytes/readiness, lost serial history, unknown
pending buffers, duplicate/out-of-range locations and incompatible capacity/chip
choices remain explicit boundaries. Source fixtures use a proven serial D4 bit
to select a PRG bank and fetch a cross-window instruction, validating every ROM
byte and exact control writer/input-byte provenance. Public CLI/MCP tests check
SDK-advertised schemas using Ajv 2020, Evidence identity, replay, exploration and
unknown-branch frontiers. The independent installed oracle uses different
trainer-free ROM offsets, pointers and data from the source fixtures. This lane
does not establish analog timing, physical EEPROM behavior or real save files.

The final EEPROM increment passed 778 source tests in 38 files, all three
public CLI/MCP profiles and the Bandai/VRC2 regressions. Its independent isolated
installed run passed nine Bandai header/board combinations plus three EEPROM
profiles, including busy polling and ignored attempted rewrites before
completion, with complete cleanup and no descendants (run
`1ca0e1bd-5eb4-40bc-be38-0407556ca9c2`). This verifies the tested packaged offline
analysis lane; installed Ghidra, hardware and the full release gate remain
outside that run's scope.

Mapper 69 source coverage uses FME-7/5A/5B profiles, ROM/RAM transitions, copied
RAM code, disabled writes, RMW provenance and instructions spanning both
7FFF/8000 and BFFF/C000. Independent cases cover partial command destinations,
ROM/RAM source agreement and disagreement, 64 possible physical RAM input
origins, 2 KiB canonical mirrors, chip capacities and explicit gate rules. The
shared Bandai/FME-7 word-counter owner retains the existing exhaustive partial
byte/borrow checks; FME-7 tests separately verify independent count/IRQ enables,
direct counter writes, acknowledgement, uncertainty, family rejection and exact
continuation. Actual CLI/MCP schemas, source bytes, Evidence parity, CHR reads,
replay, exploration and all required RAM origins are checked publicly.
`REA_NES_VERIFY_SCENARIO=fme7` selects sixteen real Ghidra scenarios spanning
legacy/NES 2.0, ROM/RAM-selected contexts, all three variants and 512 KiB FME-7.
The new vector case distinguishes a mapped low-window ROM target from an
unobserved RAM target. The installed oracle uses different trainer-free ROM
banks and data; scenario availability alone is not a verified provider result.

The local macOS Ghidra 12.1.4 Mapper 69 run passed all sixteen cases with 1,655
load-image checks, 29 contexts and 133 PRG windows, unchanged originals and
complete cleanup with no descendants (run
`d407ab1f-fec9-41ba-a8eb-3ae3f5609cf7`). Default, selected-ROM and selected-RAM
contexts include low-window vector classification and 512 KiB high-bank cases.
This is local-engine synthetic fixture evidence, not an installed Ghidra,
physical hardware or commercial-game claim.

The final Mapper 69 source regression passed 793 tests in 40 files. Public
CLI/MCP passed all three chip profiles with RAM/NVRAM and the mixed-source,
64-origin, CHR and IRQ workflows; the EEPROM public regression also passed.
The separate isolated installed oracle passed six chip/storage combinations plus
mixed-source and 64-bank checks, unchanged originals and complete cleanup with
no descendants (run `a999ef97-a431-4218-9f04-4914526c2201`). This focused package
scope excludes installed Ghidra and the full release gate.

### Mapper 65 / Irem H3001 verification

The 2026-10-15 H3001 increment passed 1,112 source tests in 74 files. These
cover the existing NES domain and Ghidra context adapters as well as H3001
banking, partial proofs and IRQ semantics. An independent review additionally
checked 1,500 partial counter/flag combinations. The complete local check passed
six tasks and architecture guards across 1,235 source files.

Compiled validation passed 38 tests in eight files, including the new 21-workflow
H3001 CLI/default-SDK stdio MCP oracle, MMC1/MMC3 PRG/CHR regressions, existing
source IRQ workflows, target admission and advertised JSON Schemas. H3001 checks
include original trainer-aware offsets, both PRG modes, ignored C000 writes,
eight CHR windows, CIRAM mirroring, RAM/NVRAM origins, counter continuation and
explicit zero-start alternatives. Reproduce the public H3001 lane with
`npm run test:focused -- tests/acceptance/applications/nesH3001.test.ts`.

Real macOS Ghidra 12.1.4 passed the default context and three selected contexts:
200 image checks across sixteen initialized windows, CLI/MCP parity, cross-window
instructions/control flow, vector isolation, nonempty pseudocode and unchanged
originals (run `d4575ca5-5f80-413b-8dce-63b09713526b`). Cleanup left no descendants.
This is local-build provider evidence; it does not establish installed Ghidra
behavior, physical IRQ timing or commercial-game compatibility.

A separate isolated pack/install run passed all 21 H3001 workflows through both
the installed CLI and the default SDK client, with advertised input/output schema
validation, unchanged originals and complete cleanup with no descendants (run
`f9264220-d516-40b1-a63b-f3f25d7265e2`). The reusable oracle is wired into
`scripts/verify-package-nes.mjs`; this focused installed check did not rerun the
full package release gate. IRQ zero-start and terminal behavior remain conditional
reference models rather than project hardware observations.

### Mapper 67 / Sunsoft 3 verification

The 2026-10-15 Sunsoft 3 increment passed 1,128 source tests in 77 files,
including independent decoder/partial-mirroring oracles, single-bank aliases,
unknown write phase, live counter byte writes, underflow stop and continuation.
The complete local check passed six tasks and architecture guards across 1,237
source files. Compiled validation passed eleven tests in five files: the new
21-workflow CLI/default-SDK stdio MCP oracle, H3001/source-IRQ regressions,
filesystem capture and advertised JSON Schema checks. Reproduce the public lane
with `npm run test:focused -- tests/acceptance/applications/nesSunsoft3.test.ts`.

Real local macOS Ghidra 12.1.4 passed default and selected contexts for both
16 KiB and 256 KiB PRG images: five contexts, ten initialized windows and 158
image checks. These cover cross-window instructions/control flow, vector
isolation, nonempty pseudocode, unchanged originals and CLI/MCP image parity
(run `5b2d8893-c930-4b64-be78-cfb1eaa63383`). Cleanup left no descendants.
This is local-build synthetic fixture evidence, not installed Ghidra or a
commercial-game compatibility result.

A separate isolated pack/install run passed all 21 Sunsoft 3 workflows through
the installed CLI and default SDK client, including advertised input/output
schemas, exact CLI/MCP parity, unchanged originals and complete cleanup without
descendants (run `5074de82-5535-4519-b8e6-4038deef9d6f`). The reusable verifier is
wired into `scripts/verify-package-nes.mjs`; the focused installed run did not
rerun the full package release gate. IRQ ACK rules follow published cartridge
measurements; underflow and source subsequent-edge timing remain qualified
conditional models with the external IRQ input inactive.

### Mapper 76 / Namco 109 and Mapper 87 / J87 verification

The 2026-10-15 early-mapper increment passed 1,143 source tests in 80 files,
plus eight static admission/view tests in a separate new file. Coverage includes
all partial J87 latch proofs across supported CHR capacities, the D0/D1 swap,
6000–7FFF source writes and event replay, Namco109 R2–R5 four-window CHR,
16 KiB PRG aliases, original trainer-aware offsets and explicit storage/profile
rejection. The Namco108/109 regressions distinguish a known physical bank from
an incomplete logical selector: small-ROM mappings can resolve while a complete
PRG view remains unavailable. The complete local check passed six tasks and
architecture guards across 1,239 source files.

The reusable independent oracle in
`scripts/verify-package-nes-early-mappers.mjs` covers 24 workflows, including
source execution across PRG windows, partial selectors, pattern-table and CIRAM
origins, continuation, unchanged originals and the Mapper206 logical-view
regression. Reproduce the compiled CLI/default-SDK stdio MCP lane with
`npm run test:focused -- tests/acceptance/applications/nesEarlyMappers.test.ts`.

Compiled validation passed thirteen tests in six files: all 24 early-mapper
CLI/default-SDK workflows with advertised input/output schema validation and
exact adapter parity, existing Namco108 workflows, MMC1/MMC3 PRG/CHR window
regressions, filesystem capture and the complete advertised JSON Schema checks.

Real local macOS Ghidra 12.1.4 passed six synthetic scenarios: Namco109 default
and selected contexts for 16 KiB and 128 KiB PRG, and J87 fixed 16/32 KiB PRG.
The five selected/default Namco109 contexts and fixed J87 images comprise
23 initialized windows and 325 image checks, including CLI/MCP parity,
Namco109 cross-window instructions/control flow and vector isolation, nonempty
pseudocode and unchanged originals (run
`80275545-a7a6-467c-a96d-f270556b9c34`). Cleanup left no descendants.
Reproduce with `REA_NES_VERIFY_SCENARIO=early-mappers` and
`scripts/verify-real-ghidra-nes.mjs` using the documented Ghidra/JDK environment.
These are local-build provider results; installed Ghidra, physical timing,
clones and commercial-game compatibility remain unverified.

A separate isolated pack/install run passed the same 24 workflows through the
installed CLI and default SDK client, with advertised schema validation, exact
CLI/MCP parity, unchanged originals and complete cleanup without descendants
(run `acbe243a-4890-4614-b929-8edc39f64340`). The reusable oracle is wired into
`scripts/verify-package-nes.mjs`; this focused installed check does not rerun the
full package release gate or establish installed-provider behavior.

### Mapper 68 / normal Sunsoft 4 verification

The 2026-10-16 Sunsoft 4 increment passed 1,172 source tests in 85 files.
New cases cover raw register decoding, normal-board qualification without
rewriting legacy headers, 16 KiB aliases, the fixed final bank at 256 KiB,
all supported CHR capacities and explicitly declared 8 KiB RAM/NVRAM permission.
The PPU cases retain ROM/CIRAM alternatives, unavailable backing, read-only ROM
writes, conditional CIRAM writes, PPUDATA buffer continuation and same-page
tile/attribute correlation. A pressure case retains all 128 compatible ROM pages
plus both CIRAM pages in every logical nametable and checks cancellation; no
candidate truncation is used. The complete local check passed six tasks and
architecture guards across 1,243 source files. Test discovery found all 966 test
files exactly once.

The independent oracle in `scripts/verify-package-nes-sunsoft4.mjs` has
25 workflows covering source/replay/exploration parity, original PRG/CHR offsets,
RAM gate transitions and RAM-backed code, ROM nametable routes, mixed-source
proofs and continuation. Its background oracle checks all 61,440 viewport pixels
against independently chosen tile, attribute and pattern bytes. Reproduce the
public CLI/default-SDK stdio MCP lane with
`npm run test:focused -- tests/acceptance/applications/nesSunsoft4.test.ts`.

Compiled validation passed 23 distinct tests across six files, including all
25 Sunsoft 4 workflows, Mapper76/87 regressions, existing PPU/viewport workflows,
filesystem capture and advertised JSON Schema checks. The DMA exploration budget
case was separately reverified after correcting its stale path-count assertion:
the first budget frontier stops exploration and preserves the unvisited sibling
in `pending_paths`. It measures retained JSON bytes and requires truly empty OAM
cells, rather than matching an empty object subset, to prove no partial upload.

Real local macOS Ghidra 12.1.4 passed six synthetic Sunsoft 4 scenarios:
default and selected contexts for 16 KiB and 256 KiB PRG, a caller-qualified
128 KiB legacy image, and the capacity-qualified 256 KiB legacy profile.
Seven contexts, fourteen initialized windows and 226 image checks cover
original offsets, CLI/MCP image parity, cross-window instructions/control flow,
vector isolation, nonempty pseudocode and unchanged originals (run
`3fa6435b-cf84-4090-ae8a-c5f8a3392f5b`). Cleanup left no descendants.
Reproduce with `REA_NES_VERIFY_SCENARIO=sunsoft4` and
`scripts/verify-real-ghidra-nes.mjs` using the documented Ghidra/JDK environment.
This is local-build provider evidence; installed Ghidra, Dual Cartridge System,
physical timing, clones and commercial-game compatibility remain unverified.

A separate isolated pack/install run passed all 25 Sunsoft 4 workflows through
the installed CLI and default SDK client, including advertised input/output
schemas, exact CLI/MCP parity, original ROM preservation and complete cleanup
without descendants (run `e43bb846-f80c-47f6-b8db-b6ab5bf6d15a`). The oracle is
wired into `scripts/verify-package-nes.mjs`; this focused run does not rerun the
full package release gate or qualify installed Ghidra.

### Mapper 73 / Konami VRC3 verification

The 2026-10-16 VRC3 increment passed 1,196 source tests in 89 files. New cases
cover all register-address aliases, raw and partial nibble proofs, 16 KiB PRG
aliases and the fixed final bank, complete logical selectors, storage admission,
and the fixed 8 KiB CHR RAM window without invented backing bytes. IRQ cases
check every concrete counter in both modes against independent transitions,
partial-byte alternatives, all control bytes, repeated overflow, whole-word
enable reloads and ACK without reload. In particular, copying the acknowledge
enable bit can legally enable the IRQ while the last raw control write has E=0.
The complete local check passed six tasks and architecture guards across
1,245 source files. Test discovery found all 972 test files exactly once.

The independent oracle in `scripts/verify-package-nes-vrc3.mjs` has 24 workflows
covering source/replay/exploration parity, trainer-aware PRG offsets, CHR RAM
uploads and unobserved contents, RAM-backed code, IRQ continuation and unchanged
originals. Its source IRQ program checks 42 independently counted nominal CPU
edges. Reproduce the public CLI/default-SDK stdio MCP lane with
`npm run test:focused -- tests/acceptance/applications/nesVrc3.test.ts`.
These cases qualify the published conditional counter model; they do not
establish physical IRQ phase or a VRC3-specific OAM/DMC stall experiment.

Compiled validation passed 31 distinct tests across eleven files, including
all 24 VRC3 workflows, MMC1/MMC3 PRG and CHR windows and serial/register writes,
MMC3 signal filtering, other source IRQ models, VRC6, filesystem capture and
advertised JSON Schema checks. The VRC6 test uses the canonical resolver for
pooled CPU-only IRQ snapshots while retaining every expected counter and line
value. Canonical catalog identity preserves shared schema references instead of
expanding them past the runtime string limit; actual `binary_session` and all
catalog identity checks pass through the default SDK. The two live identity
cases allow 60 seconds for negotiation and full-catalog validation; measured
runs took 11.9 and 10.5 seconds, exceeding their former ten-second allowance.

Real local macOS Ghidra 12.1.4 passed five synthetic VRC3 scenarios: default and
selected contexts for 16 KiB and 128 KiB PRG, plus a legacy image with storage
facts left unknown. Six contexts, twelve initialized windows and 192 image
checks cover original offsets, CLI/MCP image parity, cross-window instructions
and control flow, vector isolation, nonempty pseudocode and unchanged originals
(run `8bda6a41-f708-4664-a1b0-70b7e2e255e2`). Cleanup left no descendants.
Reproduce with `REA_NES_VERIFY_SCENARIO=vrc3` and
`scripts/verify-real-ghidra-nes.mjs` using the documented Ghidra/JDK environment.
This is local-build provider evidence; installed Ghidra, physical timing, clones
and commercial-game compatibility remain unverified.

A separate isolated pack/install run passed all 24 VRC3 workflows through the
installed CLI and default SDK client, with advertised input/output validation,
exact CLI/MCP parity, unchanged originals and complete cleanup without
descendants (run `b355f4e8-51ab-4cd5-bdb7-ec48bcd3afac`). It also validates
installed `binary_session` output and complete catalog identity. The oracle is
wired into `scripts/verify-package-nes.mjs`; this focused run does not rerun the
full package release gate or qualify installed Ghidra.

### Mapper 78 / qualified Cosmo Carrier and Holy Diver verification

The 2026-10-16 Mapper 78 increment passed 1,218 source tests in 92 files. Its
twenty new module/layout cases cover every CPU register alias, all canonical
CPU byte proofs against every ROM byte and the symmetric partial-ROM cases,
both-driver partial proofs, every compatible physical PRG bank, both mirroring
polarities, capacity aliases and complete logical selector identity. Admission
checks preserve caller-selected variants and legacy header facts, reject
conflicting submappers/storage, and distinguish the historical legacy flag from
actual four-screen backing. The complete local check passed six tasks and
architecture guards across 1,246 source files. Test discovery found all 977 test
files exactly once.

Source instructions, supplied writes and event replay now share the owner for
pre-write immutable ROM proofs. Fixed-ROM and RAM-code regressions begin with
an uncertain lower bank, derive a known latch from compatible ROM bits and CPU
zeros, and continue fetching the selected bank's original bytes. They check
actual CPU/path results, precise source offsets, prefix continuation and event
replay, so a separately reconstructed mapper summary cannot hide an inconsistent
source execution.

The independent oracle in `scripts/verify-package-nes-irem78.mjs` has
27 workflows covering both board variants, old-bank AND conflicts, cross-window
instructions, source continuation, compatible CHR sources, CIRAM routing and
CPU 2007 buffering. It includes a separate source-fetch regression and an
explicit legacy flag/CIRAM case. Reproduce its public CLI/default-SDK stdio MCP
lane with `npm run test:focused -- tests/acceptance/applications/nesIrem78.test.ts`.

Compiled validation passed 67 distinct tests in seven files, including all
27 Mapper 78 workflows, the forty-test source-code suite for existing boards,
MMC1/MMC3 windows and supplied writes, filesystem capture, live catalog identity
and advertised JSON Schema checks. The existing malformed-input case now uses
an unrecognized mapper; the valid MMC5-state/Mapper4-ROM mismatch is separately
reverified as non-error `unsupported` Evidence with the original header, digest,
caller choice and exact CLI/MCP parity. No malformed-input coverage was removed.

Real local macOS Ghidra 12.1.4 passed eight synthetic Mapper 78 scenarios:
default and selected contexts for both submapper-qualified boards, 16 KiB PRG
aliases, an explicitly qualified historical legacy flag and a caller-qualified
submapper-0 image. Ten contexts, twenty initialized windows and 316 image checks
cover original offsets, CLI/MCP image parity, cross-window instructions/control
flow, vector isolation, nonempty pseudocode and unchanged originals (run
`7e938188-fc00-4be5-91f2-8f68bef140a5`). Cleanup left no descendants. Reproduce
with `REA_NES_VERIFY_SCENARIO=irem78` and `scripts/verify-real-ghidra-nes.mjs`
using the documented Ghidra/JDK environment. These are local-build provider
results; installed Ghidra, physical electrical behavior, clones and
commercial-game compatibility remain unverified.

A separate isolated pack/install run passed all 27 Mapper 78 workflows through
the installed CLI and default SDK client, with advertised input/output schema
validation, exact adapter parity, unchanged originals and complete cleanup
without descendants (run `73fd214c-9464-4ca7-8c93-d6a41375c511`). Installed
`binary_session` and catalog identity were also validated. The oracle is wired
into `scripts/verify-package-nes.mjs`; this focused check does not rerun the
full package release gate or establish installed-provider behavior.

### VRC6 retained PPU memory verification

The 2026-10-16 VRC6 PPU-memory increment passed 1,235 source tests in 94 files.
The complete local check passed six tasks and architecture guards across
1,246 source files. Test discovery found all 980 test files exactly once.

The candidate owner checks all 64 B003 control values, partial control and raw
bank proofs, duplicated pattern halves, and forced A10 before physical-capacity
masking. Operation-local packets capture immutable facts while later packets
observe mapper mutations. Shared byte cases cover authenticated CHR ROM,
qualified 2 KiB CIRAM or null backing, explicit unknown CIRAM alternatives,
read-only ROM and conditional CIRAM writes retaining earlier origins. CPU 2007
checks preserve captured buffer values/sources after bank changes or later
memory writes, including retained-prefix continuation and source/event replay.

Frozen graphics cases pair low/high pattern planes within each physical source
and tile/attribute bytes within one nametable page. Maximum-capacity cases retain
all 258 ROM/CIRAM nametable alternatives, original ROM offsets and pooled source
pages without candidate truncation. Nametable and viewport cancellation occurs
after processing has started and leaves supplied state unchanged.

The independent oracle in
`scripts/verify-package-nes-vrc6-ppu-memory.mjs` defines 22 workflows for the
public CLI/default-SDK stdio MCP and isolated installed-package lanes.

Actual compiled validation passed 31 distinct tests across eight files:
19 application tests across six files cover the two new VRC6 PPU-memory cases,
existing VRC6, Sunsoft 4, PPU, viewport and sprite workflows; twelve tests across
two more files validate advertised schemas and live identity. The new
22-workflow routine completed in 82.545 seconds; the separate maximum combined
graphics-facet case completed in 26.389 seconds. That maximum-case acceptance
admits complete default-budget delivery or an explicit transport constraint;
its passing result alone does not identify the delivery branch.

A separate isolated installed-package run passed all 23 workflows: the
22-workflow routine and one maximum combined-facet case (run
`147205cd-2caf-4075-abf2-9bf5029a7294`). The actual installed CLI and default SDK
stdio MCP client passed advertised output-schema validation, exact adapter
parity, `binary_session`, catalog identity and unchanged-original checks. The
installed maximum case delivered its complete result inline under the unchanged
default SDK budget (`maximum_combined_delivery: complete-inline-default-sdk`).
Cleanup completed with no verified descendants remaining.

The package CLI verifier explicitly captures up to 10 MiB of complete JSON,
replacing `execFile`'s default 1 MiB capture limit; the MCP receive budget remains
unchanged. This is a focused package check, with `full_package_gate: false`,
and does not rerun the full release gate. This increment adds no Ghidra provider
result, commercial-gameplay claim, generated PPU/NMI scheduling or physical
silicon-timing evidence.

### Namco 163 retained PPU memory source verification

The 2026-10-16 Namco 163 PPU-memory increment passed 1,254 source tests in
96 files, including nineteen new cases: nine candidate-owner cases and ten
shared-memory cases. The complete local check passed six tasks and architecture
guards across 1,246 source files. Test discovery found all 983 test files
exactly once.

The candidate owner preserves raw and partial selector/control proofs, CHR-ROM
and CIRAM source identity, capacity aliases and explicit debug alternatives.
At maximum admitted CHR capacity, normal pattern windows retain 258 sources
and nametable windows retain 226; possible debug adds one unknown branch to
each. Shared-memory cases check bidirectional pattern/nametable aliases to the
same physical CIRAM store and conditional writes that retain prior origins.
CPU 2007 buffers preserve captured values and sources after later memory writes,
bank changes and debug-write invalidation. Missing ROM snapshots retain known
offsets with nullable bytes, and a sole unknown source remains unresolved in
pattern, sprite and viewport facets.

Frozen pattern cases decode paired low/high planes within each physical source
before joining pixel alternatives. Nametable and viewport cancellation occurs
after processing has started and leaves supplied state unchanged. The
independent 23-workflow oracle in
`scripts/verify-package-nes-namco163-ppu-memory.mjs` has passed its source-boundary
checks.

Actual compiled validation passed 34 distinct tests across ten files:
22 application tests across eight files cover the new and existing Namco 163
and chip-RAM workflows, PPU, sprites, viewport, VRC6 PPU memory and Sunsoft 4;
twelve tests across two more files validate advertised schemas and live identity.
The new 23-workflow routine completed in 111.476 seconds; the separate maximum
combined-facet case completed in 32.168 seconds. Passing that maximum-case
acceptance alone does not identify its delivery branch.

A separate isolated installed-package run passed all 24 workflows: the
23-workflow routine and one maximum combined-facet case (run
`dc0e086d-cbeb-470e-82bf-512358c6244f`). The actual installed CLI and default SDK
stdio MCP client passed advertised input/output-schema validation, exact adapter
parity, `binary_session`, catalog identity and unchanged-original checks. The
installed maximum case delivered its complete result inline under the unchanged
default SDK budget (`maximum_combined_delivery: complete-inline-default-sdk`).
Cleanup completed with no verified descendants remaining. This is a focused
package check with `full_package_gate: false`; it does not rerun the full release
gate.

Provider and static-import code did not change, so this increment adds no new
Ghidra/provider verification. These conditional byte and frozen-graphics results
do not establish observed gameplay, audio-debug electrical behavior, generated
PPU/NMI scheduling or physical silicon timing.

### MMC5 retained PPU memory verification scope

The 2026-10-16 MMC5 increment composes the existing qualified background event
pipeline with retained ordinary CHR ROM, optional two-page CIRAM, the unique
mapper-owned ExRAM store and generated fill/zero sources. Source-boundary checks
cover raw/partial register facts, bidirectional CPU/PPU ExRAM writes, conditional
destination joins retaining earlier origins, reset/access uncertainty and
absolute ExRAM event origins before `initial_ppu.next_event_index`. Captured
ExRAM, fill and zero PPUDATA buffer facts survive later storage/register changes
and continuation. Raw external `$3Fxx` accesses use the nametable underlay;
CPU palette accesses retain their separate internal overlay.

Ordinary frozen graphics preserve physical-source plane pairing and independent
sprite/background query roles. One viewport can retain both role-tagged blocks
at the same logical address. A maximum pattern pool retains 1,024 ROM pages
plus one rendering-unknown branch. Existing qualified extended/split events
advance their ordered pipeline through generic PPU memory, while historical
per-tile captures do not qualify frozen whole-table backgrounds. Without the
separate query qualifications added below, overrides remain explicit unknowns.
Source MMC5 IRQ selection remains
unsupported; supplied event IRQ in-frame facts qualify restricted ExRAM writes
without inferring PPU clocks from CPU instructions.

Source verification passed 90 files / 1,231 tests. The final retained-memory
boundary run passed 17/17 tests, including three cases added after that full
regression. The nine ExRAM owner tests and seven frozen-graphics tests were
already included in the full regression; these overlapping counts are not
additive. The final `check:fast` and documentation checks also passed.

The independent authored-ROM oracle in
`scripts/verify-package-nes-mmc5-ppu-memory.mjs` defines 33 routine workflows for
shared storage, five nametable source identities, old-buffer history and replay,
exact PPU-register mirror differences, source rollback, qualified background
events and frozen graphics. A second acceptance case checks maximum combined
facets under the unchanged default SDK budget. It accepts complete inline
delivery or an explicit response constraint retaining complete Evidence identity;
neither path may truncate source candidates. Run both public cases with:

```bash
npm run test:focused -- tests/acceptance/applications/nesMmc5PpuMemory.test.ts
```

Actual compiled CLI/default-SDK verification passed both new acceptance cases
in 141.41 seconds: the 33-workflow routine completed in 107.718 seconds and the
separate maximum-combined case in 32.963 seconds. Seven existing regression
files also passed 27 tests covering MMC5 CPU/PPU/rendering/IRQ, shared PPU,
advertised schemas and server/catalog identity. Together these completed runs
cover 29 distinct tests across eight files; the repeated maximum case is counted
once. Maximum delivery still accepts either complete inline output or the
explicit recoverable default-budget constraint described above.

Isolated installed-package verification completed under run
`dcf2da54-8391-4659-a91c-32b1b041823a`. All 33 routine workflows delivered complete
inline Evidence through the installed CLI and default SDK client, with schema
validation and exact adapter parity. The separate 34th maximum-combined workflow
returned a complete CLI result and an explicit recoverable default-response
budget constraint through MCP
(`maximum_combined_delivery: explicit-recoverable-default-response-budget`).
The constraint preserved canonical retained Evidence identity without truncating
source candidates; the default SDK budget was unchanged.

Installed catalog identity matched 175 tools, 132 CLI commands and six prompts.
The original ROM remained unchanged, cleanup completed and verified process
lineage had no remaining descendants. This is a focused package check with
`full_package_gate: false`, rather than the full release gate. This scope adds
no Ghidra/provider result, observed game frame, automatic fetch classification,
physical silicon timing or sound claim.

### MMC5 frozen per-row background projection verification scope

The 2026-10-16 frozen-projection increment adds optional `ppu_mmc5_background` geometry
for selected nametable and viewport facets. Each selection independently
supplies `first_screen_column` and `split_y_at_origin`; atlas coordinates do not
establish the screen column, and captured tile history or `$5201` does not supply
the query counter. The frozen traversal keeps exact split-coordinate images
through the 239/255 wrap rule, including initial attribute-row coordinates
240–255 and partial/null counter facts. Nonzero viewport fine X retains 33
intersecting columns with the explicitly qualified modulo-32 screen-column
mapping.

Source-pair, pattern-set, branch and exact geometry-row pools preserve tile,
attribute, CHR bank, fine row and palette correlation. Low/high planes stay
paired before pixels join; equal physical ExRAM bytes remain coupled across
their tile/palette/bank roles. Each facet owns its original-byte
`chr_source_pages`; projection `chr_pages` references those snapshots rather
than duplicating them. Qualified nametables identify their 64 attribute summaries
as `effective-quadrant-envelope`; the new per-row projection supplies exact
correlated interpretations. Omitted qualifications preserve unresolved overrides
and the earlier output shape. Query construction never commits PPU accesses,
history, latches, writer changes, event indices or IRQ clocks.

Final source verification passed 92 files / 1,255 tests. The separate output-schema
union guard run passed one file / 22 tests. `npm run check` completed all six
tasks, and architecture guards passed across 1,257 source files. Runtime
preparation and documentation checks also passed. The independent authored-ROM
oracle in
`scripts/verify-package-nes-mmc5-frozen-background.mjs` defines 29 public workflows
for adjacent per-cell palettes, extended 4 KiB banks, ExRAM aliases and retained
writer origins, mixed-path color correlation, CL/SL/unknown row wiring, fine-X
edge geometry, exact wrap images, source replay/continuation/exploration and
invalid facet/mapper qualifications. It also checks that frozen projections
preserve committed state and original ROM bytes.

A separate maximum acceptance case selects an always-split qualified nametable
with all 256 initial split-Y coordinates, every 4 KiB CHR bank and all 1,024
physical ExRAM bytes. Its independent original-byte oracle checks complete
geometry images, 1,024 source pairs, all 1,024 original CHR page snapshots and
paired pixel/palette samples. The installed workflow sequence includes this as
the 30th workflow after the routine 29. CLI delivery must remain complete; the
unchanged default SDK may return complete schema-valid parity or an explicit
recoverable response constraint with the same canonical retained Evidence
identity. Neither path may clip source candidates. Run both public cases with:

```bash
npm run test:focused -- tests/acceptance/applications/nesMmc5FrozenBackground.test.ts
```

Actual compiled CLI/default-SDK verification passed six files / 28 distinct tests
in 350.94 seconds. The new two-case suite passed the 29-workflow routine in
166.279 seconds and the separate maximum in 35.126 seconds, with both original
180,000 ms timeouts unchanged. The other tests cover the qualified MMC5 rendering
pipeline, shared PPU (11), viewport (two), advertised schemas (seven) and
server/catalog identity (five).

Isolated installed-package run `9c2f6178-3caa-44f0-bcf7-aa03e9ce0c03` passed all 29
routine workflows and the separate maximum: 30 total workflows/calls through
the installed CLI and default SDK MCP client. The maximum qualified projection
delivered its complete result inline under the unchanged default SDK budget
(`maximum_qualified_delivery: complete-inline-default-sdk`). Schema validation,
complete Evidence parity and catalog identity passed; the catalog contained 175
tools, 132 CLI commands and six prompts. Original ROM bytes remained unchanged.
Cleanup completed, and verified process lineage had no remaining descendants.

This is a focused package check with `full_package_gate: false`; the full release
gate was not rerun. This scope adds no Ghidra/provider verification, physical
fetch/scroll scheduling, silicon timing, observed frame or commercial gameplay
claim; source MMC5 IRQ selection remains unsupported.

### Rooted NES code and data discovery verification scope

`discover_nes_code` / `discover-nes-code` adds a static worklist over caller-selected
vector/numeric roots and compatible bank contexts. Verification must preserve
full raw mapper identity, cross-window instruction offsets, known mapper-write
effects, abstract loop convergence and unresolved indirect/return boundaries.
The initial increment used explicit after-call candidates with unknown
callee-dependent CPU/RAM/writable mapper facts. The matched-return extension
below supersedes that immediate continuation behavior. Data references retain
source and RAM-writer evidence without automatically becoming code roots.

Coverage checks independently partition physical PRG bytes, including decoded
and referenced overlap and context/mirror aliases. Every requested root must
survive node/work-item/context budget exhaustion as a resolved root or an
explicit pending/frontier reason. Unknown bytes are not proven data; worklist
exhaustion is not a whole-ROM or gameplay completeness result. Application
boundary checks cover immutable additional-root disagreement before source
capture, writable-root differences, global board selection, PRG-only capture
and pre-cancellation. Public workflows must validate the actual named input and
output schemas, complete CLI/default-SDK Evidence parity, catalog availability
without an active target, original paths/digests/bytes and owned cleanup.

On 2026-10-16, the NES source regression passed 93 files / 1264 tests in 79.48 s.
This includes nine discovery derivation tests covering MMC1 serial history,
after-call invalidation, dependency-loss frontiers, root budgets, vector and
physical coverage, graph guards, RAM fixed-point convergence, original mapper
bus-driver proofs and actual in-flight cancellation. The separate application
service lane passed three tests, including eight immutable-profile disagreement
cases before capture, writable-root differences, global board selection,
PRG-only capture, typed failure preservation and pre-cancellation. The separate
output-union guard passed one file / 22 tests. These lane counts are reported
separately, without adding them to the 1264-test NES total.

Final TypeScript checking passed. The full check completed six tasks in 17.288 s,
and architecture guards also passed over 1268 source files. Discovery found all
996 test files exactly once. Artifact preparation passed in 9.231 s and
documentation checking passed in 16.835 s.

Actual compiled CLI/default-SDK verification passed five files / 15 tests in
121.63 s. The new discovery acceptance test covered 16 authored workflows in
53.609 s; the existing source-exploration and MMC1/MMC3 multi-window tests passed
in 23.534 s and 90.233 s respectively. Seven advertised-schema tests and five
server/catalog identity tests passed in 24.407 s and 31.711 s. A regression
preserves resolved physical source bytes when an MMC3 logical bank selector is
only partially known. It emits no complete PRG view and preserves unknown raw
selector bits instead of deriving them from the ROM capacity mask.

Isolated installed-package run `cb91b0f5-a878-41f3-9cde-b90ec55bdab3` passed all
16 workflows, including MMC1 serial-context identity, through the installed CLI
and default SDK MCP client. Full schema validation, complete Evidence parity
and catalog identity passed; the catalog contained 176 tools, 133 CLI commands
and six prompts. Original ROM bytes remained unchanged. Cleanup completed, and
verified process lineage had no remaining descendants.

This is a focused package check with `full_package_gate: false`; the full release
gate was not rerun. Generated catalogs derive the operation and command from
the canonical sources; earlier verification counts and identities above remain
historical records. The authored fixtures establish no new Ghidra/provider,
physical timing, commercial-game, observed execution or whole-ROM completeness
claim.

### Matched NES call and return discovery verification scope

Automatic callee analysis must propagate a matching RTS's raw mapper, CPU and
RAM effects together to the proper caller continuation. Invocation identity
includes entry context, CPU/RAM value facts and frame qualification, so two
callers of the same CPU address do not exchange return effects. Nested and
recursive dependencies must converge without an unbounded call-string key or
an immediate unknown-state continuation. Physical stack bytes and opaque
relative frame proofs remain distinct; unproven stack modifications, mismatched
returns, root RTS and unmodeled RTI do not establish a matched return. An opaque
entry that later restores known SP can establish a physical target through the
current RTS's two actual stack reads when that target matches the caller.
Every resolved `return` requires non-null continuation and summary identities;
a known physical root RTS target uses `stack-jump` with those identities null.
Advertised JSON Schema and runtime guards must both reject malformed matching IDs.

Cross-pool guards must retain each invocation, call subscription, return
summary, analysis and RAM-writer witness relationship. Stable write identities
use node, physical RAM address and value proof; appended analysis evidence
does not enter the abstract RAM lattice or invocation value fingerprint.
Invocation inputs and return outputs use exactly 64 references into pooled
32-byte RAM pages. Unknown writes remain in evidence while later unknown RAM
reads can still lack complete writer attribution.

The distinct RAM/evidence source lane passed six tests covering stable write
identity across repeated analyses and physical mirrors, full/partial/unknown
write proofs, origin joins, provenance-independent value memoization,
provenance-sensitive immutable page sharing and all 2048 physical RAM cells
through 64 page references. The final NES source regression passed 95 files /
1282 tests in 79.58 s, including this helper lane. The separate output-union
guard passed 22 tests. The full check passed in 18.184 s, architecture guards
passed over 1277 source files, and discovery found all 999 test files exactly once.

Actual compiled CLI/default-SDK verification passed six files / 16 tests in
163.22 s. The matched-return acceptance test covered 13 authored workflows in
55.282 s and checked actual advertised-schema rejection of malformed matching
identities; the original discovery test covered 16 workflows in 70.932 s.
The existing MMC1/MMC3 multi-window and source-exploration tests passed in
102.225 s and 25.425 s respectively. Seven advertised-schema tests passed in
22.207 s; five server/catalog identity tests passed in 25.299 s.

Isolated installed-package run `745e8317-a345-4aff-b52c-ca1a5ce59406` passed all
29 authored workflows: the original 16 discovery workflows and 13 matched-return
workflows. Checks covered correlated callers, stack qualification, recursive
fixed-point convergence and return budgets, alongside rooted CFGs, raw mapper
and MMC1 serial-context identity, correlated dispatch and physical coverage.
The installed CLI and default SDK MCP client passed complete Evidence parity,
schema validation and catalog identity; the catalog contained 176 tools,
133 CLI commands and six prompts. Original ROM bytes remained unchanged.
Cleanup completed, and verified process lineage had no remaining descendants.
This was a focused package check with `full_package_gate: false`; the full
release gate was not rerun.

Budgets preserve pending instruction work and lazy return deliveries, with
in-flight cancellation and no preallocated call-by-return Cartesian product.
Earlier discovery verification counts and installed identities above remain
historical records; this extension adds no observed execution, hardware timing,
whole-ROM, commercial-game or provider verification claim.

### Finite NES indexed-table discovery verification scope

Finite indexed reads must retain each selected byte's original full/partial
proof and its conditional `partition_index`. Partition zero is empty; canonical
selection maps use instruction-node/register sites and replace a revisited
site's value without adding an unbounded execution history. Analysis witnesses
retain the selected value and proven equal-register group. Node CPU summaries
must contain only facts common to every executed analysis, while pending states
and unexamined alternatives stay explicit.

Distinct register-relation checks cover the 15 canonical A/X/Y/SP equivalence
masks, semantic copy overwrite, intersection joins, actual opcode write sets,
stack movement, LAX/LAS, partial-proof compatibility and finite loop convergence.
Matching unknown or numeric envelopes must not create a must-equal relation.
Indexed low/high bytes, mapper writes and control-flow targets must preserve
their pairing across X/Y copies, RAM pointer writes and call/return boundaries.
Actual table reads remain data references until a modeled control transfer
establishes a code target. A known physical RTS target that differs from its
caller can continue as `stack-jump` in the same invocation; a handler's later
RTS can then establish the actual matched return. Unknown-SP relative stack
bytes remain unmodeled rather than invented.

Public verification must cover all 256 possibilities of an unconstrained byte,
partial selectors, zero-page/index and indirect-pointer wrapping, shared RAM
writer evidence, caller-local/callee-local partition composition, malformed
cross-pool witnesses, actual cancellation and lazy budget cutoffs.
`max_partitions` includes the empty partition; `max_work_items` also charges
refinement work. `pending_refinements` must retain unexamined cursors without
first allocating a product of candidate sets. Bit proofs remain conservative:
branch-range/CPX constraints and a table's apparent source length do not narrow
unknown values automatically.

The positive `max_partition_selections` budget defaults to 65536 retained
assignments, counted as the sum of every partition's selection-map length.
Reused canonical maps must not be charged again; a new map must fit in full
before it is appended to the pool.
This bounds actual pool expansion from many long selector maps, independently
of `max_partitions`, without shrinking the byte candidate domain.
`partition-selection-budget` must retain the blocked refinement or return
cursor so the cutoff cannot silently lose work.

The final NES source regression passed 97 files / 1299 tests in 82.32 s.
Targeted producer checks passed 38 tests in 2.58 s; the distinct register-relation
helper passed eight tests. These source scopes are included in the NES total,
not added to it. Separate filesystem/service checks passed three tests covering
46 workflows (original discovery 16, matched returns 13, indexed tables 17) in
12.27 s. The output-union guard passed 22 tests in 4.39 s. The final full check
completed six tasks in 13.413 s, architecture guards passed over 1282 source
files, and discovery found all 1002 test files exactly once.

Actual compiled verification passed seven files / 17 distinct tests across
runs. The initial seven-file run took 198.64 s and passed six files / 16 tests;
the original discovery test encountered an explicit default-SDK receive-budget
constraint on the complete loop result. After adding retained-delivery checks,
that test's 16 workflows passed independently in 63.086 s (64.87 s total run).
The original verifier's semantic assertions and SDK budget were unchanged.
The new 17-workflow table test passed in 73.625 s; matched returns passed in
59.715 s, MMC1/MMC3 multi-window verification in 105.893 s and source exploration
in 24.041 s. Seven advertised-schema tests passed in 24.632 s and five
server/catalog identity tests in 32.091 s.

The new full-256 table case produced a 2,367,833-byte compact result with complete
CLI/default-SDK parity. The original joined-loop case retained a complete
12,681,882-byte Evidence JSON result: `worklist-exhausted`, four nodes, 10,758
analyses and 257 partitions. Its CLI output remained complete; the unchanged
10 MiB default SDK receive boundary returned `resource_constraint` with the
canonical retained Evidence identity. An exact-ID `get_evidence_bundle` summary
confirmed `complete-record` retention, then `export_evidence_bundle` wrote the
full bundle to the requested path. Actual advertised-schema and canonical bundle
validation passed, and the exported full Evidence record equaled every CLI
field. The other 15 original discovery workflows retained complete inline parity.

Isolated installed-package run `8289df48-bff3-4000-b2f6-03d06bec5b03` passed all
46 workflows: original discovery 16, matched returns 13 and indexed tables 17.
The installed CLI and default SDK MCP client delivered 45 complete Evidence
results inline with exact parity. The loop result retained complete Evidence
`ev_6a9fab56e920fb53a600d9e2e3b3575d1fbac39edc9ca6fe6466b2883bdcee15`
and exported a 12,856,727-byte bundle. The installed package's canonical bundle
parser and actual advertised bundle schema accepted the result; the full retained
Evidence record equaled every CLI field. Catalog identity passed with 176 tools,
133 CLI commands and six prompts. Original ROM bytes remained unchanged.
Cleanup completed, and verified process lineage
had no remaining descendants. This was a focused package check with
`full_package_gate: false`; the full release gate was not rerun.

Earlier records above remain historical. No real-ROM game-semantic golden has
been verified; authored table fixtures and the separate nestest CPU reference
interval do not establish game-state meanings, resource formats, complete game
logic, commercial-ROM compatibility, gameplay, hardware timing or new provider
behavior.

### Current-SP-relative NES stack discovery verification scope

Discovery retains actual known/partial stack bytes without selecting an absolute
SP. Its finite 256-slot ring uses current-SP-relative offsets and eight pooled
32-byte pages; push/pop shifts wrap rather than extending a call-history chain.
PHA/PLA and PHP/PLP preserve byte/status facts and independent relative writer
witnesses. Calls and returns carry this store directly. Relative writer offsets
describe the original write, while read origins describe the current logical
offset; neither namespace substitutes for physical RAM addresses or writers.
Invocation value keys contain the actual byte facts and exclude provenance growth.

Return summaries distinguish `physical-bytes`, `relative-bytes` and
`opaque-token` proofs for `stack_target`. Byte-proven noncaller RTS targets can
continue as `stack-jump` within the current invocation, followed by a handler's
actual matched return. Unknown aliases and unlocated SP assignments invalidate
unsupported facts; coherent physical RAM mirrors and relative bytes must not
silently disagree. Recursive ring states remain subject to invocation/work
budgets, without a guessed call-depth cutoff. The earlier unknown-SP dispatch
frontier recorded above describes the previous increment.

The broad NES source regression passed 101 files / 1319 tests in 84.95 s
(`.cache/nes-relative-root-source-all-final.log`). After the final coordinate
qualification fix, the focused regression passed eight files / 58 tests in
3.78 s (`.cache/nes-relative-root-final-focused.log`), and TypeScript checking
passed. The 11 distinct relative store/evidence helper tests cover all 256 shift
displacements, inverse rotation, wrap/overwrite, partial joins, unknown cells,
immutable sharing, separate writer pools and all 256 slots through eight page
references. These scopes overlap the broad source lane and are not added to
its test count.

Source diagnostics accepted an unchanged produced graph and rejected both
joint forgeries: snapshot-cell/read/target changes without supporting writer
bytes, and writer/write-origin offset changes inconsistent with the opcode's
current-SP coordinate. Relative cell values must equal the common bits of their
write witnesses; origin qualification uses the actual instruction and SP facts.
These checks supplement the namespace, mixed physical/relative read and
return-summary guards.

The full check completed six tasks in 16.956 s
(`.cache/nes-relative-root-check.log`); architecture guards separately passed
over 1288 source files. Artifact preparation passed in 5.716 s
(`.cache/nes-relative-root-prepare.log`), documentation checking in 8.703 s
(`.cache/nes-relative-root-docs.log`). After the maintained original-ROM test was
registered, final discovery found all 1008 test files exactly once
(`.cache/nes-relative-root-discovery-final.log`).

Actual compiled CLI/default-SDK verification passed eight files / 18 tests in
one 252.20 s run (`.cache/nes-relative-root-public.log`). This includes original
discovery 16, matched-return 13, indexed-table 17 and new relative-stack 16
workflows, plus the existing MMC1/MMC3 multi-window and source-exploration tests,
seven advertised-schema tests and five server/catalog identity tests. The
maintained opt-in Thwaite acceptance separately passed one file / one test in
27.610 s (29.78 s total run; `.cache/nes-relative-root-thwaite-public.log`).
Together these are nine files / 19 distinct tests across two runs.

Installed synthetic run `7124cb81-cd9d-4bee-9246-7ae975aea965` passed all 62
workflows (`.cache/nes-relative-root-installed-final.log`): 60 complete Evidence
results delivered inline with exact CLI/default-SDK parity, and two complete
retained deliveries. Their exported cumulative-ledger bundles contained
14,629,612 and 48,107,787 bytes. Evidence-specific filenames preserve earlier
exports. Catalog identity passed with 176 tools, 133 CLI commands and six
prompts; original ROM bytes remained unchanged. Cleanup completed with verified
process lineage and no remaining descendants.

The focused original-ROM golden uses the author's
[Thwaite 0.04 release binary](https://github.com/pinobatch/thwaite-nes/releases/download/v0.04/thwaite.nes),
SHA-256 `a2df24d9c9f72e56c2fdc4c703becc47a5700ad0158da8208247635ebeb3779c`,
and independently checked source/byte correspondences at commit
`ccd27ccbe3e201755b86c1b5f932b2e11ba74110`: the
[state dispatcher and eight handler labels](https://github.com/pinobatch/thwaite-nes/blob/ccd27ccbe3e201755b86c1b5f932b2e11ba74110/src/main.s)
and [35 level records](https://github.com/pinobatch/thwaite-nes/blob/ccd27ccbe3e201755b86c1b5f932b2e11ba74110/src/levels.s).
The source golden passed in 4.94 s. Built run
`6b507c3e-db43-4128-aac0-34277e2b07ab` and installed run
`568b030c-c8cb-40bb-a4bf-c6df29aba7ca` both passed this one workflow, with reports
under `.cache/nes-semantic-thwaite/{source,built,installed}-golden-report.json`
and runtime logs `.cache/nes-relative-root-thwaite-{built,installed}.log`.
The installed golden reused the same immutable package prefix as the synthetic
run, with a fresh ledger. Those separate installed runs cover 63 workflows in
total; they are not a single 63-workflow run.

Golden Evidence
`ev_0769ea357d6b4cf82a6ba1f8d4c6d4112c66638692ebfbf203296040f0131f8b`
contained 5,176,271 bytes. The default SDK returned the canonical transport
`resource_constraint` and retained the complete record; its 5,176,575-byte
export passed whole-bundle advertised-schema validation, canonical Evidence
authentication and full CLI-record parity. The analysis preserved all 128
CPU-compatible even selectors while verifying the eight source-labelled
handlers and 35 resource records. It stopped at the explicit 4000-work-item
budget with 1156 pending items. Original ROM bytes remained unchanged, and
both runtime golden runs completed cleanup with verified lineage and no
remaining descendants.

The maintained test requires an explicit caller-supplied absolute path:

```bash
REA_TEST_NES_THWAITE_ROM=/absolute/path/thwaite.nes \
npm run test:focused -- tests/acceptance/applications/nesThwaiteSemantics.test.ts
```

Without that environment variable it skips; it never downloads, patches or
executes the ROM and does not fall back to cached artifacts. These focused
package runs retain `full_package_gate: false`; the full release gate was not
rerun. Source-to-binary bit identity remains unknown. Eight source table entries
do not narrow the derived 128-even-index domain. This focused original-game
correspondence does not establish whole-game semantics, path feasibility,
gameplay, commercial-ROM compatibility, hardware timing or new Ghidra/provider
behavior.

### NES static branch condition verification scope

Discovery uses the specific source analysis's C/Z/N/V flag for all eight
conditional branches. Known flags retain only compatible successors; unknown
flags retain two cloned conditions. Each branch edge requires
`condition: {flag, value}` and each nonbranch edge requires null. The branch
analysis itself preserves unconditioned `cpu_in`/`cpu_out`, frame, relative stack
and register-relation facts. Node CPU envelopes join historical analyses and
must not replace an edge's `analysis_index` witness. Conditions do not invent
register byte facts, RAM contents or absolute SP. Signed relative targets wrap
at 16 bits; an unknown zero-offset branch retains both edge kinds, with the
common target allowed to join their flags back to unknown.

The named runtime report guard checks original opcode bytes, exact-analysis
flag compatibility, relative targets and unchanged invocation/context/partition
ownership. Advertised JSON Schema separately checks condition shape and
branch/nonbranch qualification; it does not establish dynamic cross-pool
arithmetic semantics. At that branch-only increment, exact byte domains,
general result/compare predicates and CMP/CPX/CPY range narrowing remained
unmodeled. Source table lengths must not
shrink an otherwise compatible index domain.

Targeted source regression passed 240 tests: 13 branch producer tests, 12
matched-return tests, 200 source-trace tests, five exploration tests and ten bus
tests. Three distinct malformed cross-pool cases passed in 1.83 s. TypeScript
and targeted lint checks passed. The independent ten-workflow public oracle
passed through the filesystem/service source boundary and converted SDK schemas
in 4.01 s; its largest 24-root matrix result was 229,157 bytes, with the other
results no larger than 126 kB. The broad NES source regression passed 103 files /
1335 tests in 81.34 s; targeted source scopes are included in that total rather
than added to it. The combined filesystem/service source lane passed 74
workflows in 31.75 s: 72 synthetic workflows (previous 62 plus ten branches) and
two original-ROM Thwaite workflows. These source checks do not establish
actual compiled or installed CLI/MCP behavior.

The source check completed six tasks in 17.51 s, with architecture guards
separately passing over 1291 source files. Discovery found all 1011 test files
exactly once. Artifact preparation passed in 4.633 s and documentation checking
in 9.421 s.

Actual compiled CLI/default-SDK acceptance passed ten files / 20 tests in one
330.12 s run (`.cache/nes-branches-root-public.log`). Eight application tests
covered original discovery, matched returns, indexed tables, relative stacks,
branch conditions, Thwaite, MMC1/MMC3 multi-window analysis and source exploration.
Two MCP boundary files contributed 12 advertised-schema and server/catalog
identity tests. The same run explicitly supplied `REA_TEST_NES_THWAITE_ROM`
and passed both original-ROM workflows, including the local CLC/BCC branch
witness. These checks include actual compiled CLI/default-SDK parity and the
current catalog identity.

The maintained synthetic acceptance is:

```bash
npm run test:focused -- tests/acceptance/applications/nesCodeDiscoveryBranches.test.ts
```

It covers all eight polarities with known/unknown flags, partial proofs,
PHP/PLP and call/return flag dataflow, join/reanalysis, zero displacement,
signed/wrapped targets, caller-qualified MMC1/MMC3 bank contexts and honest
budget frontiers. Local advertised-schema corruption checks and runtime
semantic corruption checks retain their separate scope.

The original Thwaite dispatcher golden remains rooted at `$CDA5` with 4000
work items, preserving 128 even selector candidates, eight source-labelled
handler correspondences and 35 level records. A separate `$E729` root with
`max_work_items: 2` checks the original CLC/BCC bytes: exactly three decoded
bytes and only the `$E72F` successor, left pending without decoding later code.
This local branch witness does not claim the skipped BIT is globally
unreachable through other callers. The explicit caller-supplied original-ROM
path and pinned digest requirements remain unchanged.

Isolated installed-package run `fce3562f-566b-4528-b5a0-c3eadbc01138` passed all
74 workflows in one run (`.cache/nes-branches-root-installed.log`), including
the 72 synthetic and two original-ROM workflows. Installed CLI/default-SDK
MCP and catalog identity checks passed with 176 tools, 133 CLI commands and
six prompts. There were 71 complete inline Evidence deliveries and three
complete retained deliveries, with exported cumulative-session bundles of
14,818,412, 48,465,501 and 61,239,874 bytes. The third bundle contains the
original-ROM workflow's cumulative session; these are bundle sizes, not
individual Evidence body sizes.

The installed `$CDA5` dispatcher run processed 4000 work items and retained
907 pending items while preserving all 128 even selectors, eight source-labelled
handlers and 35 level records. The independent `$E729` run retained only the
three decoded CLC/BCC bytes and pending `$E72F` target. Both original-ROM
workflows verified unchanged input bytes. Cleanup completed with verified
process lineage and no remaining descendants. This is a focused package check
with `full_package_gate: false`, not a rerun of the full release gate.
Source-to-binary bit identity, whole-game semantics, gameplay, hardware timing
and new provider behavior remain unverified.

### NES exact CPU byte-domain discovery verification scope

Current A/X/Y/SP sets retain all compatible byte values, including nonconvex
sets that cannot fit a common-bit proof. `byte_domains` pools nonempty unsigned
256-bit hexadecimal bitmaps with exact population counts. Per-analysis input/
output snapshots, invocation inputs, return summaries and branch-conditioned
snapshots preserve domain ownership. Indexed refinements and pending cursors
retain `source_domain_index`; nonbranch edge domain/predicate fields are null.

Independent C/Z/N predicate slots distinguish current-result zero/MSB tests
from CMP/CPX/CPY comparisons against actual known operands. Sources bind the
original node/register/kind/operand to its particular supporting analyses.
Semantic copies transfer carriers, register/flag writes invalidate obsolete
relations, joins union domains and keep only common predicate semantics, and
call value keys exclude source-history growth. Known unary/constant images can
retain holes. Complex binary operations conservatively recover the executed
ALU envelope. Exact memory domains and RAM load/store aliases remain unmodeled;
register conditioning must not alter memory bytes or fabricate writer evidence.
Unknown-address RMW continuations must also invalidate affected CPU results
and flags, rather than pruning later branches using pre-RMW facts.

The first 11 independent authored workflows cover CPX #10/BCC exactly 0..9,
CPX #5/BMI wrapped 0..4 plus 133..255, general result-Z tests, independent carry
and N/Z sources, register/flag/unknown-operand invalidation, X/Y copied table
pairs, union/nonzero-hole persistence, matched-call effects, MMC3/MMC1 bank
writes with original physical provenance and lazy source-domain budget cursors.
Expected values come from literal 6502 byte operations, without importing the
production domain, ALU, decoder or mapper derivations.

A twelfth workflow adds three independently rooted local ROL/ROR/ARR cases.
Literal branches join A={1,128}, CMP #128 establishes carry from that same A,
then rotation, TAX and original-table reads must retain ROL={1,2} and
ROR/ARR #255={0,192}. The oracle computes each image using the concrete
incoming A's carry and checks the compare/result predicate sources and
supporting analyses. This is a local carry relationship, not a general binary
arithmetic relation. Verification of the expanded twelve-workflow scope is
recorded separately below.

The source filesystem/service boundary and converted SDK output schemas passed
the initial 11 workflows in one 9.26 s test run
(`.cache/nes-discovery-domains-owned-source.log`). The largest complete Evidence
result was 599,160 bytes. This initial measurement verifies the maintained
public oracle against source workflows; later source and runtime results are
recorded separately below.

After the local carry-owner change, the expanded source filesystem/service and
converted-schema lane passed all 12 workflows in one 9.54 s test run
(`.cache/nes-discovery-domains-owned-source12.log`). The rotation workflow's
complete Evidence was 75,002 bytes; the largest result in this run was 600,448
bytes. The initial eleven-workflow measurement above remains historical.

The broad NES source regression passed 105 files / 1357 tests in 93.47 s
(`.cache/nes-domains-root-source-all.log`). A separate filesystem/service source
lane passed eight files / nine tests covering 96 workflows in 54.50 s
(`.cache/nes-domains-root-public-source.log`): 84 synthetic workflows (previous
72 plus 12 domains) and 12 original-ROM workflows (Thwaite two, Nova five and
MMC3 demo five). The full check completed six tasks in 15.921 s; architecture
guards separately passed over 1300 source files. Discovery found all 1015 test
files exactly once. Artifact preparation passed in 12.83 s and documentation
checking in 9.536 s.

Actual compiled CLI/default-SDK verification passed 23 distinct tests across
two runs. The initial 12-file / 23-test run took 386.69 s and passed 22 tests
(`.cache/nes-domains-root-public.log`). Its original discovery test's 16 semantic
workflows passed, but an old mandatory-retained assertion rejected the loop's
now-complete inline delivery. After accepting either complete inline parity or
authenticated complete retained delivery, that one file / one test passed
independently in 63.839 s (65.82 s total run;
`.cache/nes-domains-root-public-base-final.log`). Source/package/catalog identity,
ROM fixtures, analysis budgets and the default SDK's 10 MiB receive budget
were unchanged. This is not a claim that the initial 12-file run was all green.

The maintained acceptance command is:

```bash
npm run test:focused -- tests/acceptance/applications/nesCodeDiscoveryDomains.test.ts
```

The test separately checks advertised local bitmap/branch-snapshot shape and
the named report's runtime cross-pool semantics, with complete CLI/default-SDK
Evidence parity required. Earlier original-ROM/branch records remain historical.

Isolated installed run `6c6e81df-cd08-47bc-bed5-180a65a44c1b` passed all 96
workflows in one run (`.cache/nes-domains-root-installed.log`). The installed
CLI, default SDK MCP and catalog identity checks passed with 176 tools, 133 CLI
commands and six prompts; combined catalog digest was
`e70e80d7064afd1ca11ca3e48951234f19aae0c7240ae4e478e8956552460cf1`.
There were 94 complete inline and two complete retained Evidence deliveries.
The recursive case and original Thwaite dispatcher exported cumulative-session
bundles of 49,714,614 and 69,697,586 bytes respectively; these are whole bundle
sizes, not individual Evidence body sizes. The original joined loop delivered
completely inline. Cleanup completed with verified process lineage and no
remaining descendants.

The installed original Thwaite `$CDA5` query processed 4000 work items and
retained 778 pending items, preserving all 128 even candidates, eight
source-labelled handlers and 35 level records. Its independent original
CLC/BCC query still retained three decoded bytes and pending `$E72F`.
Original input bytes remained unchanged. Earlier 1156/907 pending counts
describe their respective historical increments.

Five original
[Nova the Squirrel v1.0.6a release-binary](https://github.com/NovaSquirrel/NovaTheSquirrel/releases/download/v1.0.6a/nova.nes)
workflows checked SHA-256
`e4780e90b9d1587489bfb797d2ca395be21371ea9262fa9f87f99324ec6960ab`,
the original SOUND_BANK=6 serial setter/call, MMC1 initialization and header-declared
32 KiB NVRAM capacity with qualified bank-0/bank-3 isolation and permissions.
The asset was published 2019-04-30; the recorded tag commit
`02a3913f72713ec2e3d1c34fbd39541cd45179a0` is a 2023-04-14 README-only commit.
The verified
[release-era boot.s](https://github.com/NovaSquirrel/NovaTheSquirrel/blob/58f9a72808d3a8ea47fe451f9957f8f13f68934b/src/boot.s)
and [recorded-tag boot.s](https://github.com/NovaSquirrel/NovaTheSquirrel/blob/02a3913f72713ec2e3d1c34fbd39541cd45179a0/src/boot.s)
correspondences do not establish a bit-identical whole build. Query mode/serial
baseline and SP=255 remain explicit qualifications. TestForSXROM uses original
instructions without injecting initial RAM; a separate original LDA `$7FFF`
query selects four caller-provided bank markers A0..A3. Those markers are
assumptions, not recovered game or save contents.

Five workflows checked the author's
[nesdoug 33_MMC3 distribution](https://raw.githubusercontent.com/nesdoug/33_MMC3/d03805b13ed0d4d696744a8f6ad578e9882fc0eb/BUILD/hello_mmc3.nes)
at commit `d03805b13ed0d4d696744a8f6ad578e9882fc0eb`, SHA-256
`4fe7f2bec4823c1194744a5e53d1f917cedb804d4cc5fabed9460a316a7dfe68`.
This is an author teaching demo, not a complete game golden. Checks covered
matched two-window initialization and the known BNE setter, plus both complete
original Alpha/Gears 8 KiB CHR blocks and all 1024 corresponding 2bpp tiles.
The README's Feb2023 label is distinct from the pinned distribution commit's
2026-02-12 date. Legacy RAM metadata stays unknown; these bytes do not establish
observed rendering or whole-game behavior.

The original-ROM acceptances opt in independently:

```bash
REA_TEST_NES_NOVA_ROM=/absolute/path/nova.nes \
npm run test:focused -- tests/acceptance/applications/nesBankedSemantics.test.ts
```

```bash
REA_TEST_NES_MMC3_DEMO_ROM=/absolute/path/hello_mmc3.nes \
npm run test:focused -- tests/acceptance/applications/nesBankedSemantics.test.ts
```

An omitted variable skips the corresponding test. These verifiers preserve
caller paths and original bytes, check pinned digests and never download,
build, patch or execute a ROM or silently substitute a cached artifact. All
96 installed workflows verified unchanged originals. This is a focused package
check with `full_package_gate: false`; the full release gate was not rerun.
No source table length, guessed call depth, complete game semantics, observed
gameplay, bit-identical source build, hardware timing or new Ghidra/provider
behavior is established by these checks.

### NES current-value and internal-RAM alias verification scope

The 2026-10-16 increment gives static discovery one exact current-value owner
for A/X/Y/SP and the 2048 physical internal-RAM bytes. CPU RAM mirrors share a
variable; actual copies, stores and reloads preserve nonconvex domains. C/Z/N
predicates can retain a RAM-only carrier after the CPU register is overwritten.
ROM, I/O and cartridge PRG-RAM reads do not become internal-RAM aliases. This
extends the earlier CPU-only domain scope recorded above; those verification
records remain historical.

Actual write witnesses retain their original exact domain and analysis support.
RAM metadata separately preserves possible initial bytes, actual known-address
writers and possible unlocated writes. Conditional branch/index/stack-alias
proofs restrict current values without inventing an initial writer or changing
an earlier store. Sparse current-value snapshots include 65 variable-page and
64 RAM-provenance-page references; relative-stack domains use their own writer
namespace. Independent runtime guards check canonical alias groups, domain
projections, witness support, read origins, pooled references and resource
accounting. A branch refinement of SP changes compatible coordinates rather
than moving the relative stack.

Four pure owner files passed 24 tests in 0.77 s
(`.cache/nes-discovery-values-owned-four.log`): seven current-value algebra cases,
six physical evidence cases, five relative evidence cases and six relative-stack
cases. These distinguish copy relationships from coincident constants, preserve
proofs when a leader is overwritten, intersect alias equivalence at joins,
union nonconvex domains, retain actual unknown writers and initial alternatives,
check immutable page sharing, and cover all 2048 RAM cells and 256 relative slots.
Proof-only all-byte cells retain evidence without changing value-only invocation
identity. After extracting the metadata-cell join owner, its six physical
evidence tests passed again in a separate 0.816 s run
(`.cache/nes-values-owned-ram-join-final.log`), including writer-union and
initial/unlocated-write alternatives. These six are a repeat of that owner
suite, not six additional distinct tests.

The independent authored public verifier
`scripts/verify-package-nes-discovery-values.mjs` passed all ten workflows through
the source filesystem/application service, named report parser and SDK-converted
output schema in one 11.45 s run
(`.cache/nes-discovery-values-owned-source-final.log`). Literal 6502 expectations
cover:

- Stable unknown-RAM recursion without inventing a zero/base case for a nonzero
  callee input. The selected limit honestly stopped at 64 invocations.
- Physical `$0020`/`$0820` mirrors and RAM-only comparison carriers, preserving
  exactly 0..9 without fabricated initial writers.
- Nonconvex `{1,128}` STA/reload and unknown-SP PHA/PLA, plus independently equal
  constants that must not become aliases.
- TSX/CPX/BEQ conditioning of previously unknown SP followed by a known-SP PLA,
  with an independent stack-alias proof and no invented physical push writer.
- Independent PPU-status reads, preserving all 256 alternatives on the second
  read; these are static unknown-I/O interpretations, not a PPU timing test.
- Matched callees that preserve conditioned RAM or overwrite it with 42,
  unknown-address stores that invalidate affected relationships, and a join of
  actual-write/initial-byte alternatives that must lose an unshared alias.
- Atomic representation-budget exhaustion. A limit of 192 retained 149 records,
  both requested roots and pending work, with no committed partial analysis.

The largest complete compact Evidence body in this source run was 2,064,454
bytes for the unknown-store workflow; the largest retained representation was
88,303 records. The joined-source workflow retained all 256 compatible table
values with valid conditional support. Cancellation remains a separate
production-boundary check rather than a claim from these ten public workflows.

The `max_value_state_records` default is 2,097,152. It charges retained snapshot
references, page entries, byte domains, witness memberships and origins, with
interned records charged once and instruction/branch/return admission atomic.
The source profiles in `.cache/nes-values-profile.json` completed the following
fixtures; these are local measurements, not a universal completeness bound:

| Source fixture           | Retained records | Termination        |
| ------------------------ | ---------------: | ------------------ |
| Unwritten-RAM recursion  |        1,855,492 | worklist-exhausted |
| Joined loop              |          273,777 | worklist-exhausted |
| Full internal-RAM upload |          913,446 | worklist-exhausted |

The recursive profile alone retained 1,768,513 relative-writer support
memberships, so instruction/node limits do not bound this representation cost.
The lower public budget preserves an honest `value-state-budget` frontier rather
than reducing compatible byte candidates.

The maintained original Thwaite verifier now has three source-verified workflows.
Its added `$DDEB` query follows the original LDA `$00` / CMP #2 / BCC and checks
the `$DDF7` reread after A is clobbered and `$02` is written: `$00` retains exactly
2..255, with an initial-byte possibility and no fabricated actual writer.
The independent `$02` write keeps its own writer/domain proof. The complete
three-workflow source run passed in 10.59 s; source-to-binary build identity and
whole-game semantics remain unknown.

Maintained actual CLI/default-SDK checks are:

```bash
npm run test:focused -- tests/acceptance/applications/nesCodeDiscoveryValues.test.ts
```

```bash
REA_TEST_NES_THWAITE_ROM=/absolute/path/thwaite.nes \
npm run test:focused -- tests/acceptance/applications/nesThwaiteSemantics.test.ts
```

The synthetic acceptance requires complete CLI Evidence and either full inline
default-SDK/schema parity or an explicit canonical transport constraint followed
by authenticated complete retained export. It does not increase the SDK's
10 MiB receive budget or truncate the oracle.

Final broad source verification passed 110 files / 1375 tests in 105.74 s.
A separate filesystem/service lane passed nine files / ten tests covering 107
workflows in 68.22 s. The full check passed six tasks in 23.536 s, with architecture
guards separately passing over 1312 source files. Final metadata preparation
passed six tasks in 16.215 s; the cached build and documentation checks also
passed. The final delivery check passed two tasks in 15.258 s.

Actual compiled CLI/default-SDK verification passed all 13 files / 24 tests in
one 425.28 s run (`.cache/nes-values-root-compiled-final.log`). Fresh isolated
installed verification passed all 107 workflows, with 103 complete inline and
four strict retained deliveries (`.cache/nes-values-root-installed-final.log`,
run `bc74d561-10b8-4d93-abfe-e6ab760d665f`). Each retained result verified the
canonical transport constraint, schemas, authenticated complete export,
`parseEvidenceBundle` and complete field equality with CLI Evidence. Exported cumulative-history
bundles were 5,538,503, 18,239,904, 26,317,494 and 54,031,104 bytes; these are
whole bundle sizes, not individual Evidence bodies.

Installed catalog identity passed with 133 CLI commands, 176 tools and six
prompts, combined digest
`df9133104da9042b4a46287e5570a15eab469a8515f6ad95ea515c4aaf1bf362`.
Original inputs remained unchanged. Cleanup completed with verified process
lineage and no remaining descendants. This focused check retains
`full_package_gate: false`; no new Ghidra/provider, observed gameplay, hardware
timing or whole-ROM/game behavior is established.

### NES review-fix verification scope

The authored `scripts/verify-package-nes-review-fixes.mjs` oracle checks four
public workflows. A legal FME-7 request supplies 16,644 ordered writes and must
retain all 8,193 independently enumerated PRG selector views; an equivalent
CPU-write event replay must retain the same complete set. Two literal MMC3
programs change R6 from 0 to 2 before exhausting either the OAM or DMC retained
source-byte budget. Their top-level exploration views must equal both admitted
path views even when the budget ends exploration.

```bash
npm run test:focused -- tests/acceptance/applications/nesReviewFixes.test.ts
```

The acceptance checks actual CLI/default-SDK input and output schemas and
complete Evidence parity. Large requests use a local JSON input file rather
than an oversized process argument. Large responses must either arrive inline
or return the canonical transport constraint followed by authenticated complete
retained export, bundle parsing and full CLI equality; the SDK receive buffer
remains at its default 10 MiB.

Final source verification passed four domain files / 279 tests in 6.16 s
(`.cache/fix-nes-source-final.log`). The OAM/DMC lane passed four files / 54 tests
in 12.78 s (`.cache/fix-nes-exploration-source.log`); its seven exploration cases
overlap the first lane. The native-file long-view lane passed two files / 24
tests in 33.58 s (`.cache/fix-nes-view-collection-tests.log`): the 22 view-contract
cases overlap the first lane, while two independent 16,644-write/event workflows
verify complete source Evidence and named reports. The separate native-file
cancellation case passed in 704 ms: after real ROM capture, a 50 ms cancellation
timer interrupts 50,000 supplied MMC3 writes with `AnalysisCancelledError`, no
successful Evidence, unchanged original bytes and awaited cleanup. These lanes
cover nine distinct files / 329 distinct tests; overlapping domain cases are not
counted twice.

The new actual compiled CLI/default-SDK acceptance passed one test covering all
four workflows in 109.55 s (`.cache/fix-nes-compiled.log`). Fresh isolated
installed verification also passed all four workflows
(`.cache/fix-nes-review-installed.log`, run
`d8299110-89cd-4c40-b784-531dae85702f`). Its two large complete Evidence bodies
were 27,466,449 bytes for supplied writes and 26,839,638 bytes for events. Both
used the canonical transport constraint and authenticated complete retained
export, with installed report/bundle parsers, advertised schemas and full CLI
field equality. The exported bundles were 27,466,753 and 54,306,392 bytes; the
second includes both retained records. The OAM and DMC results arrived inline,
with complete structured and text Evidence equality.

The existing compiled mapper suite passed ten cases in the same initial run.
Its partial MMC3 selector case exposed an old oracle that treated a proven
physical bank as a complete raw selector. The corrected case requires null
views and an empty export while the upper selector bits remain unknown; its
focused rerun passed one case / ten skipped in 32.06 s
(`.cache/fix-nes-partial-compiled-final.log`). Existing physical mappings, source
offsets, schemas and Evidence parity remain checked. Final `check:fast` passed,
and test discovery found all 1,031 test files exactly once.

Installed catalog identity passed with 135 CLI commands, 178 tools and six
prompts, combined digest
`a8fe780e561a58cd4f1b3e3a6bab76e14ec32fd32f8af8ca67a7e5301e6356ab`.
Original inputs remained unchanged. Cleanup completed with verified process
lineage and no remaining descendants. This focused check retains
`full_package_gate: false`; these authored fixtures do not establish observed
gameplay, Ghidra or other external analysis provider behavior, or hardware timing.

## SFC / SNES rooted code discovery verification scope

The maintained `scripts/verify-package-snes-discovery.mjs` oracle uses authored
literal bytes and CPU/file coordinates independently of the production decoder
and mapper. Fifteen workflows cover divergent 8/16-bit decodings at a branch
join, per-root assumptions, repeated roots and CPU mirrors, nested JSL/JSR
targets across banks, long jumps, finite loops, known-carry exclusions and
unknown-carry refinement before XCE. Indirect transfers, status pulls, WRAM,
interrupt/wait and unproven return boundaries remain explicit. HiROM fetches
wrap the PC inside its program bank, and ExHiROM jumps relate the upper physical
partition to a lower ROM bank. Unsupported and ambiguous headers retain source
identity without an invented graph.

The default 4,096-item capacity case retains 4,096 decoded NOP states and one
pending successor, checking every source byte's original offset. A separate
4,096-call case retains every JSR, unresolved continuation and pending callee.
Its complete Evidence exceeds the default SDK's 10 MiB envelope after the
structured and escaped-text projections expand. Public verification requires
the canonical transport error, retained summary, authenticated complete export,
bundle parsing and full CLI field equality, without changing the receive cap.
A separate producer-boundary test rejects any read of pending successors at an exhausted
budget and validates graph identity/count consistency. Native-file tests share
the complete digest/header admission with sequential disassembly, reject
same-sum instruction substitutions and cancel after capture before publishing
Evidence. Originals remain unchanged.

```bash
npm run test:focused -- tests/acceptance/applications/snesDiscovery.test.ts
```

The final source lane passed seven files / 42 tests in 6.80 s
(`.cache/sfc-discovery-source-final.log`), including all fifteen authored
workflows and both cancellation boundaries. The initial compiled lane passed
all three SFC acceptance files in 118.85 s (`.cache/sfc-discovery-compiled.log`),
including existing cartridge and sequential-disassembly workflows. After adding
the dense-call transport case, the final discovery acceptance passed its fifteen
workflows in 64.84 s (`.cache/sfc-discovery-compiled-final.log`). Actual
SDK-converted input/output schemas, malformed inputs, partial/unavailable
outputs and complete CLI/MCP Evidence parity were checked.

Fresh isolated installed verification passed seventeen workflows and four
invalid-input checks (`.cache/sfc-discovery-installed-final.log`, run
`a90ce8b4-1b56-4dc8-a775-68705cfe6d5f`). It used installed named report parsers,
advertised schemas and the default SDK receive cap. The NOP graph's compact
Evidence was 2,491,041 bytes and arrived inline; the dense-call Evidence was
5,689,069 bytes and used the canonical transport constraint followed by complete
authenticated retained export. The 8,323,238-byte bundle includes earlier
retained records and preserves every field of the dense-call CLI record.
The two additional installed workflows checked sequential disassembly and a
cross-bank cartridge address lookup against the same source.

Installed catalog identity passed with 136 CLI commands, 179 MCP tools and six
prompts, combined digest
`7ed277a2e6c85c2984713ef410d1b66c0027b624cca0dd2781934fc71db1debf`.
Cleanup completed with verified process lineage and no remaining descendants.
Final `check:fast` passed, and test discovery found all 1,034 files exactly once.
This initial discovery run retains `full_package_gate: false`. Those fifteen
workflows did not exercise matched returns; whole-game recovery and external
analysis providers were outside their scope. Model-assisted tool selection was
not evaluated.

The additional maintained `scripts/verify-package-snes-control-flow.mjs` oracle
has ten workflows with literal opcodes and independently authored expectations.
It checks nested JSR/RTS and JSL/RTL, returned M/X/carry contexts, PHP/PLP status
restoration, isolated frames for separate callers of one callee, RTS after a
bank-changing JML, and RTL restoring the saved bank. Ordinary emulation calls
use opaque page-01 positions; a CLC/XCE/REP/LDX/TXS initialization derives a
concrete native stack position without a caller-supplied SP. Emulation JSL and
indexed-JSR boundary cases retain native-style byte positions and reject a
false matched return. Unbalanced pushes, mismatched RTS/RTL, stack replacement,
E-mode changes, native unknown SP and potential stack/device writes remain
unresolved. A safe long WRAM store preserves its frame; a two-byte store crossing
the low WRAM mirror into I/O cannot do so.

Indirect cases authenticate original pointer bytes for bank-zero JMP/JML,
PBR-relative indexed JMP/JSR, PHX/PLX-restored X and 16-bit index/table wrapping
in HiROM. RAM pointers, missing X and a partially readable three-byte pointer
retain reasons and their authenticated prefixes. An unknown indexed callee
still retains the proven saved call bytes. Four-work-item output retains both
unreturned frames and its pending callee. The default 4,096-call capacity case
retains 4,096 distinct frames, 8,192 shared byte records, every unresolved
continuation and the pending successor; whole call chains are not copied into
each state. The actual CLI/default-SDK lane checks complete inline Evidence or
the canonical transport constraint and authenticated complete retained export.

The extended source lane passed eight files / 48 tests in 9.97 s
(`.cache/sfc-return-source-final.log`). It includes the previous fifteen
workflows, the ten new workflows, graph-proof corruption rejection, hardware
stack-capacity invalidation, digest admission and both cancellation boundaries.
`check:fast` passed, and discovery found all 1,035 test files exactly once.
The compiled CLI/default-SDK lane passed all three SFC acceptance files / four
tests in 154.61 s (`.cache/sfc-return-compiled.log`), including twenty-five
discovery workflows and the existing twenty-two cartridge and fifteen sequential
decoder workflows. New root-SP guards were checked against the actual converted
input schema and handler. Both dense-call graphs used complete retained delivery
when their expanded MCP envelopes exceeded the unchanged default receive cap.

Fresh isolated package installation passed twenty-seven workflows and nine
invalid-input checks (`.cache/sfc-return-installed-final.log`, run
`5a666611-c254-4a11-a301-0f0f93053038`). Installed named report/bundle parsers,
advertised schemas and the default SDK checked complete CLI/structured/text
parity or authenticated retained recovery. The qualified 4,096-call graph's
compact Evidence was 9,249,170 bytes, retaining all 4,096 frames and 8,192 stack
bytes. Its complete 20,208,536-byte exported bundle included earlier records;
every field of the graph's CLI Evidence matched its retained record. The
unknown-SP dense-call graph also passed retained recovery. Installed catalog
identity remained 136 CLI commands, 179 MCP tools and six prompts, with combined
digest `e46122de7052085d9948b867facd886373201479b6f86c9167e1ab5c34fe944f`.
Original files remained unchanged. Cleanup completed with verified process
lineage and no remaining descendants. This focused run retains
`full_package_gate: false`; these conditional static proofs do not establish
observed CPU execution, RAM-pointer values, interrupt frames, whole-game recovery
or external analysis-provider support.

## SFC / SNES immediate width condition verification scope

`scripts/verify-package-snes-width-condition.mjs` maintains 44 authored workflow
groups shared by native capture with the named output contract, actual
CLI/default-SDK delivery and the package hook. Literal opcode/operand bytes,
register outcomes, caller returns and table addresses import no production
CPU/status interpreter. Both digests, exact roots/work budgets, original ROM
coordinates, RAM writers and unchanged input files are checked.

The original AND control keeps A.high/D.high equal in both widths: its known
zero high byte stays zero under the actual word AND. A further control starts
from A=D=$046B: byte AND #$01 keeps that high-byte class, while word AND #$EA01
changes A.high from $04 to $00 and retires it. Both alternatives retain their
actual RAM callee and caller returns. Value identity follows the proved
operation; physical writes and protected stack/frame identity remain separate.
The original AND alternatives retain both authenticated width-specific
instructions and converge after SEP once their values, flags and aliases agree.
The changed-high control keeps its two distinct RAM call and return paths.

All twelve immediate-M/X opcodes retain two conditional lengths: ORA, AND,
EOR, ADC, BIT, LDA, CMP, SBC, LDY, LDX, CPY and CPX. Each parent's authenticated
opcode is retained before operands; `width-byte`/`width-word` qualify its flag
without executing REP/SEP or CPU/device effects. Word mode establishes native
E. Saved unknown P from PLP, intact native NMI/IRQ RTI and a constructed partial
RTI can reach these checks and continue through RAM code and caller returns.
The constructed RTI retains a null original frame. Retired stack aliases cannot
be revived by a later width choice.

Original caller identity, RAM versions and input progress survive the check.
Known native/emulation controls introduce no extra split. Unknown E retains its
byte alternative while word mode establishes native E. ROM and copied WRAM
immediates, 16-bit PC wrap into mirrored WRAM and unavailable high operands keep
their exact fetch evidence. Missing operands apply no instruction effects.
Indexed X choices select separate literal ROM tables and retain their distinct
RAM caller chains. Equal post-SEP values can reconverge, while differing flags
or registers remain separate. Width-independent memory instructions keep their
joined effects without a length check. DMA/HDMA complete first, supply one
retained RAM writer and are not replayed by a check. Six budgets stop before
the check, after both pending children or after only the byte instruction.

`src/domain/snesWidthCondition.test.ts` compares qualification with independent
concrete E/M/X possibilities, including proven index-high one bits. It preserves
input immutability, flags, physical SP and frame/stack identity. A reader oracle
proves that a budget ending at the check reads only the opcode. ROM/RAM graph
controls reject missing or extra bytes, wrong opcode/family, RAM writers,
invented reads/writes/status/events, child facts, duplicate/excluded edges,
return proof, transfer/interrupt priority and coverage. Native report controls
reject a wrong ROM offset and a same-family opcode conflicting with the other
retained ROM witnesses. The initial RAM/immediate and indexed-table controls
failed before implementation (`.cache/sfc-width-condition-before.log`); their
positive behavior now lives in the shared workflow.

Existing PLP/live-width controls now assert both conditional lengths when a
prior value-width link has been retired, and still prove that fixed-width flags
cannot recover that link. Their authored bodies include valid explicit byte
and word paths instead of falling through filler. Sequential disassembly
retains its unknown-width frontier. Discovery replaces that obsolete frontier
with a mode condition, removes its unused `required_flag` and counts E/M/X
checks together in `mode_states`. The raw decoder's failure type binds an
unknown-width result to M/X and an unavailable fetch to null at its own boundary.

These are conditional static derivations, without hardware/emulator execution,
historical optional-write replay, automatic interrupts or whole-game coverage.
Caller work limits and existing cancellation still bound the shared queue.
Isolated installation and the complete package gate require separate checks.

The complete SFC source run passed 30 files / 232 tests
(`.cache/sfc-width-condition-source-final.log`), including all 43 new native
capture workflows with the named output contract and report-forgery controls.
Typecheck/lint passed (`.cache/sfc-width-condition-fast-final.log`). Test discovery
found all 1,088 files exactly once
(`.cache/sfc-width-condition-test-discovery.log`).

The complete rebuilt SFC delivery/schema run passed 32 files / 60 tests
(`.cache/sfc-width-condition-public-final.log`), covering all 846 authored SFC
workflow groups through actual CLI/default SDK. All 43 new width groups passed
with complete retained Evidence and text/structured parity, including merged
continuations and missing operands. Advertised input/output Schema validity,
generated-catalog constraints and output union guards passed with the extended
mode flag/cause, both width edge kinds and the discovery frontier field removal.
These checks do not establish hardware/emulator execution, isolated installation
or the full package gate.

## SFC / SNES E condition verification scope

`scripts/verify-package-snes-e-condition.mjs` adds 35 authored workflow groups
shared by native capture with the named output contract, actual CLI/default-SDK
delivery and the package hook. Literal instructions, vectors, physical read
addresses, raw return banks and RAM code import no production mode/interrupt
interpreter. Both artifact digests, exact roots/work budgets, every retained ROM
coordinate and unchanged input files are checked.

Unknown E before NMI/IRQ/BRK/COP or RTI retains a `mode-condition` checkpoint,
then `mode-native` and `mode-emulation` edges to the same CPU address. The check
performs no event progress, bus reads, stack movement, status replacement or
CPU/device effects. It retains RAM versions and existing frame identity. The
children qualify E without executing XCE; emulation requires page-01 SP and
byte M/X, while native keeps established widths. Each selected path performs
its own vector, saved frame or RTI byte count and retains its raw CPU bank.
Unknown-I IRQ splits I first; masking itself needs no E choice.

Native/emulation handlers produce different RAM programs, return through RTI
and complete the pre-existing RTS caller. Equal vectors/bytes keep both mode
contexts. Known E, native SP and masked IRQ controls avoid an unnecessary
check. Missing handlers retain only their affected frontier. Unknown native SP
cannot prove its return, while a qualified opaque emulation frame can resume
and establish a fresh physical RAM call. Saved unknown widths/flags and partial
raw P preserve their actual restoration constraints.

Constructed RTI retains a null frame even when its target equals an original
caller. Native PBR and emulation's current PBR remain separate, including raw
bank-zero aliases. Page-01 wrap cases read different status/PC bytes and reach
different RAM callees. Partial SP can become concrete under the emulation
assumption without inventing a native high bit; possible native WMDATA pulls
retain bounded port uncertainty while the emulation path performs its proven
reads. A handler's XCE can make E unknown immediately before RTI. Selecting the
native alternative can complete the intact original frame; selecting emulation
cannot match a four-byte native frame. A prior same-value stack alias retires
that identity on both alternatives and no mode check revives it.

RAM-resident BRK/COP retain their original opcode/signature before either
child's pushes overwrite them. A suspended WMDATA PC is read once by each actual
hardware entry and never by its parent E check. DMA/HDMA complete first and
supply one path-local RAM writer without replay during mode qualification.
Four hardware budgets and three software budgets retain exact pending states
before/after the check or actual entries without fetching handlers or RAM code.

`src/domain/snesModeCondition.test.ts` compares E qualification with independent
concrete page-01 possibilities, width constraints and proven index-high bits.
It checks input immutability, flags, partial SP and existing byte/frame identity.
Forged graphs for all five causes reject wrong/missing source bytes, invented
reads/writes/status, premature event consumption, incorrect child facts/modes,
duplicate/excluded edges, return identity, coverage and transfer priority.
Native capture also rejects a forged checkpoint ROM offset through the report's
cartridge mapping. A reversed BRK/COP opcode/signature initially passed the
unordered retained-byte lookup (`.cache/sfc-e-condition-order-before.log`).
The shared instruction-source reader now binds each byte to its bank-local
prefix position before decode; the forged order is rejected without changing
producer instruction effects. The earlier duplicate positive module cases and unreachable
unknown-E RTI join have been removed after their behavior passed the shared
workflow. Initial NMI/constructed-RTI controls failed before implementation
(`.cache/sfc-e-condition-before.log`).

`mode_states` now counts E and immediate-width checks together, separately from `decoded_states` and
`interrupt_states`. Work limits and cancellation use the existing queue; this
adds two alternatives for a physical one-bit mode condition. These are
conditional static derivations without hardware/emulator execution, generated
interrupts, cycle timing or whole-game coverage. Isolated installation and the
full package gate require separate verification.

The complete SFC source run passed 29 files / 229 tests
(`.cache/sfc-e-condition-source-final.log`), including all 35 new native-capture
workflows with the named output contract. Typecheck/lint passed
(`.cache/sfc-e-condition-fast-final.log`), and test discovery found all 1,086
files exactly once (`.cache/sfc-e-condition-test-discovery.log`).

The complete rebuilt SFC delivery/schema run passed 31 files / 59 tests
(`.cache/sfc-e-condition-public-final.log`), including all 803 authored SFC
workflow groups through actual CLI/default-SDK delivery. All 35 new E groups
passed with full retained Evidence and text/structured parity. Advertised input
and output Schema validity, generated-catalog constraints and output union
guards passed, including the new mode state, both edge kinds and `mode_states`.
The earlier delivery run was cancelled after the source-order control exposed
the validation gap; only this complete rebuilt run establishes the final
public result. This does not establish hardware/emulator execution, isolated
installation or a full-package gate.

## SFC / SNES IRQ mask condition verification scope

`scripts/verify-package-snes-irq-condition.mjs` adds 24 authored workflow groups
shared by native capture with the named output contract, actual CLI/default-SDK
delivery and the package hook. Literal instructions, vector locations, RAM code,
mask conditions, saved-I relationships and raw CPU aliases import no production
IRQ interpreter. Both artifact digests, exact roots/work budgets, original files
and retained ROM coordinates are checked.

Unknown I produces a conditional checkpoint and both clear/set continuations.
That checkpoint consumes no event, dummy/vector read or stack byte, preserves
I/D and all RAM/configuration/caller facts, and qualifies only the selected
child's I. The existing input is then entered or masked exactly once. Native and
emulation paths execute different handler-modified RAM programs and retain
matched caller returns. Emulation preserves its raw bank-zero RTI/RTS alias.
Explicit null and omitted I remain distinct inputs; known I and NMI controls
introduce no extra split.

Unknown E now follows both E-qualified entry paths through the E condition
lane; missing handler bytes and unqualified stack backing retain their
affected boundaries while the masked path remains reachable. WAI resumes both
qualified alternatives. NMI followed by IRQ, nested IRQ inside an NMI handler,
adjacent IRQ inputs, partial saved status, decimal mode and word M/X preserve
their own state and frame effects. Equal RAM contents still retain distinct
I paths. DMA/HDMA writes complete before the IRQ condition, with one transfer
writer inherited by the masked code path and no replay on either child.
Four exact budgets stop before the checkpoint, after both pending
children, or after their actual input checks without fetching a future handler
or RAM instruction.

`src/domain/snesInterrupt.test.ts` independently checks a literal vector/mask
table for every NMI/IRQ/BRK/COP, E and I combination. Conditional-graph controls
reject premature event progress even with matching child copies, invented bus
reads/frames/status/device effects, duplicate/excluded alternatives, wrong child
I and discarded caller identity. The initial caller/RAM control failed because
both I paths were absent (`.cache/sfc-irq-condition-before.log`); its behavioral
coverage now lives in the shared workflow. Existing unknown-I input controls
assert the new conditional/entered/masked outcomes. The E condition lane now
follows both mode alternatives for their unknown-E controls.

The two alternatives follow the physical one-bit I condition; caller work limits
retain pending successors and interrupt checks remain cancellable with the
existing discovery queue. `interrupt_states` includes conditional checks as well
as actual entered, masked and unresolved input states. These are conditional
static paths, without hardware/emulator execution, automatic device gating,
cycle timing, persistent IRQ level inference or whole-game coverage. Isolated
installation and the full package gate require separate verification.

The complete SFC source run passed 28 files / 227 tests
(`.cache/sfc-irq-condition-source-final.log`), including all 24 new native
capture workflows with the named output contract. Typecheck/lint passed
(`.cache/sfc-irq-condition-fast-final.log`).

The complete SFC delivery/schema run passed 30 files / 58 tests
(`.cache/sfc-irq-condition-public-final.log`), including all 768 authored SFC
workflow groups through actual CLI/default-SDK delivery. Complete retained
Evidence, text/structured parity, advertised input/output Schema validity and
output union guards passed on the rebuilt runtime, including the conditional
outcome and both I edge kinds. Test discovery found all 1,084 files exactly once
(`.cache/sfc-irq-condition-test-discovery.log`). This does not establish
isolated-package installation or a full-package gate.

## SFC / SNES common stack read prefix verification scope

`scripts/verify-package-snes-stack-pointer.mjs` now maintains 72 authored
workflow groups, adding twenty common-prefix cases to its previous 52.
The shared native capture, named output contract, actual CLI/default SDK and
package hook use literal instructions, byte values, read addresses and frame
relationships without importing a production stack interpreter. Both artifact
digests, original bytes, exact roots/budgets and retained ROM coordinates are
checked.

Unknown-width PLA/PLX/PLY retain the mandatory low-byte read and common flags at
native or unknown E, enabling fresh RAM code and matched calls. Mandatory
WMDATA reads commit exactly one increment; an optional second-byte port access
retains zero/one uncertainty and selects no source byte. RTS/RTI retain late
actual port reads after earlier unknown values. Unknown-E RTI controls now
follow separate native/emulation paths with each mode's actual P/PC/PBR reads,
page-01 wrap and restored status, as covered by the E condition lane. Fixed-count RTL can follow a complete known
read footprint with a null frame and partial final SP. NMI/IRQ handlers preserve
the original interrupt frame until an unknown-width pull retires it, then
derive RAM code from the mandatory byte and establish only a fresh JSL/RTL.
Exact work budgets stop before/after the pull without fetching future RAM code.

`src/domain/snesStackPointer.test.ts` compares common read prefixes and final
SP bits against concrete 16-bit pointers, physical E/count rules and native
pull wrapping. Schema controls reject omitted common reads, speculative suffix
bytes, invented I restoration and selected E. Two initial RAM-call/RTI controls
failed on the missing mandatory reads (`.cache/sfc-stack-prefix-before.log`);
their behavioral coverage now resides in the shared workflow. Earlier RTI and
unknown-width controls assert the exact new prefixes while preserving
unresolved targets, joined SP and retired frame identities. The superseded
unknown-E RTI join has been removed; its controls now assert each selected
mode's complete physical read order and distinct result.

The stack owner now commits both definite prefix reads and possible suffix
effects for derivation and semantic replay. The superseded blanket stack-port
heuristic and separate unknown-width pull path have been removed. At most
three mode/count alternatives and four fixed byte positions are examined;
production code does not enumerate unknown pointer values. These are conditional
static effects, without hardware/emulator execution, automatic interrupt/HDMA
delivery or whole-game coverage. Isolated installation and the full package
gate require separate verification.

The complete SFC source run passed 28 files / 224 tests
(`.cache/sfc-stack-prefix-source-final.log`), including all 72 shared native
stack-pointer workflows and the named output contract. Typecheck/lint passed
(`.cache/sfc-stack-prefix-fast-final.log`).

The complete SFC delivery/schema run passed 30 files / 58 tests
(`.cache/sfc-stack-prefix-public-final.log`), including all 744 authored SFC
workflow groups through actual CLI/default-SDK delivery. Complete retained
Evidence, text/structured parity, advertised input/output Schema validity and
output union guards passed on the rebuilt runtime. Test discovery found all
1,084 files exactly once (`.cache/sfc-stack-prefix-test-discovery.log`). This
does not establish isolated-package installation or a full-package gate.

## SFC / SNES data read footprint verification scope

`scripts/verify-package-snes-data-footprint.mjs` maintains 43 authored groups
through native capture and the named output contract, compiled CLI/default-SDK
delivery and the SFC package hook. Literal operand bytes, pointer writes,
port cursors, caller/return relationships and expected uncertainty import no
production decoder or address interpreter. Every group retains caller roots,
work budget, original bytes, both artifact digests and ROM/RAM read witnesses.

The matrix covers absolute X/Y, long X, direct X/Y, stack-relative, pre-indexed
indirection and short/long post-indexed Y reads. It distinguishes physical
WRAM, adjacent bank carry and 24-bit wrap, byte and word indices, masked index
bits, N/Z-related exclusions and an unknown DBR or D. Partial pointer byte
values and bit masks retain conservative address envelopes without selecting
operands. Direct-page emulation wrap, non-aligned indexed-indirect high-byte
wrap and an unknown-E optional high byte preserve their distinct rules.

One possible WMDATA access across a word or optional-high operand retains the
common upper cursor bytes and its correlated zero/one domain. Pointer-only,
operand-only and both-phase controls retain the combined increment spread;
two possible accesses to `$0600` preserve the known `$06` middle byte.
Excluded accesses preserve the port for
an actual WMDATA copy to executable RAM, a fresh JSL/RTL and its caller return.
NMI controls change an index, preserve/restore it with PHX/PLX, or perform an
unlocated handler read. RTI resumes with those actual register effects; old
saved flags cannot qualify a changed index. Partial-SP reads preserve fresh
RAM calls without granting original frame identity after a stack pivot.

`src/domain/snesDataAddress.test.ts` independently enumerates complete forward
8/16-bit masked index domains for literal address and flag cases, comparing
more than 500 port-membership queries with the inverse checks. Contradictory
register/flag combinations have no admitted CPU state. The source delivery
control rejects erased proven cursor facts and fabricated unselected operand
reads. Existing malformed, cancellation, capacity and stack-ownership checks
remain in their original workflows.

The named SDK schema, complete CLI/MCP Evidence and text/structured parity are
checked by the public delivery helper. These are conditional static effects;
they do not locate an unknown operand, emulate peripheral responses or prove
hardware timing. The package hook is maintained; a fresh installed-package
gate and hardware/emulator comparison are separate verification scopes.

### SFC complete SP copies through XBA

The literal XBA matrix in `scripts/verify-package-snes-xba-copy.mjs` exercises
19 programs and six exact cuts through the production discovery service and
actual CLI/default SDK. A copied RAM body exchanges a TSC word twice, keeps its
order through X/Y/D word transfers or PHA/PHX/PHY/PHD saves, then qualifies SP.
Its last word pull combines a distinct constant low-byte push with the still
owned original high. The resulting RAM pointer discovers `$7F0084` and returns
through the original NMI/IRQ RTI and outer JSR, or the plain caller. The checks
require the actual CPU RAM writers and retained opaque frame identities.
Byte M does not narrow XBA. A comparison of the exchanged word can qualify SP
before the second exchange, and neutral word arithmetic retains the witness.

Unknown replacement, an unrelated word, a byte write and an unproved TCS pivot
cannot acquire the original continuation in their selected programs. The index
truncation case now retains only the surviving source-high byte and does reach
its RAM pointer, with no full-word identity. The nonneutral arithmetic case's
derived target is unprepared and retains its original return boundary. TCS does
not interpret an exchanged expression as an affine SP offset.
Eighteen structurally valid graph mutations attack order, offset, source state,
physical SP, frame identity, transfers, saved words and false new witnesses.
The public lane validates the named converted SDK schemas and complete Evidence
parity, and rejects four malformed uses of `byte_swapped`. Cuts immediately
before/after each exchange and RTI retain exact examined counts and pending
successors without crediting the outer caller. Independent concrete byte
arithmetic tests qualify each register in both directions. These checks establish
conditional static analysis, without target execution or automatic hardware
interrupt timing.

```bash
npm run test:focused -- tests/acceptance/applications/snesXbaCopy.test.ts
```

### SFC byte sources through XBA

`scripts/verify-package-snes-xba-slices.mjs` adds 18 literal programs and ten
before/after cuts. It reuses the preceding fixture's ROM setup, without importing
a production decoder, register solver or stack planner. Exchanged low and high
fragments keep their actual source byte through byte and word X/Y/D transfers,
register pushes/pulls, truncation, low-byte replacement and arithmetic. Three
unchanged-input CLI controls recovered their RAM targets and six original
RTI/caller returns with exactly unchanged stack-byte and frame pools.

The programs require actual CPU writers at `$7F0084`, `$7F0184` or `$7F0284`,
their literal indirect pointer bytes, saved-source metadata and matched original
returns. Constants can resolve values and intact returns without acquiring an
SP-copy witness. A same-value stack overwrite cannot restore the retired source.
Page-geometry checks use independently computed push/pull addresses at ordinary
and native-style byte/page/word boundaries. All eleven possible source/physical
clips are additionally checked against 1,024 independent finite sets; no
production geometry or membership helper supplies those expected sets. Eighty
byte-projection cases recover word SP in both directions without borrowing the
other accumulator byte or inventing ownership.

A destructive cross-width pull consumes the saved NMI status. Its surviving
value fragment still resolves RAM code, but RTI reads old PC/caller bytes as
P/PC/PBR and follows a constructed `$1F8084` target with null frame identity.
The original interrupt and caller stay unproven. Its unchanged 512-item limit
retains the subsequent ROM-mirror path and pending work. Additional RTI cuts
stop immediately before/after that constructed transfer, retaining the unfetched
target exactly. These are bounded conditional paths, not completed execution
of the corrupted successor or hardware interrupt timing.

The source consumer rejects 25 structurally valid changes to byte order, source
offset, origin, full-word identity, physical SP/frame claims, saved fragments and
resurrection of consumed interrupt status. Real CLI/default SDK delivery checks
complete Evidence parity, the named converted schemas and six malformed byte
source shapes. The report retains every caller choice, source digest, original
ROM byte and cutoff pending state.

```bash
npm run test:focused -- tests/acceptance/applications/snesXbaSlices.test.ts
```

### SFC logical byte translations

`scripts/verify-package-snes-logical-copy.mjs` adds 23 authored programs and
twelve before/after cuts. Independent value and high-byte differences preserve
existing SP sources through AND/ORA/EOR, including a neutral high byte with a
replaced low byte, bits already clear/set, and modulo-byte top-bit changes.
Partial RAM operands use their actual examined write witnesses; unknown bits
remain independent. Variable differences retain unknown targets. Constants can
resolve intact RAM/RTI/caller paths without acquiring a copied-byte witness.

The shared XBA fixture builds ROM setup only. Literal byte relations, partial
operand masks, RAM target opcodes, CPU writers, original RTI/caller edges,
status restoration and cutoff pending states import no production ALU, copy
or frame planner. The source consumer rejects 25 structurally valid changes
to source identity, offsets, byte order, operand knowledge and frame credit.
The public consumer verifies all 35 workflows through actual CLI/default SDK
delivery with complete Evidence and the named converted contracts. Original
ROM bytes, both SHA-256 fields and caller-selected roots/budgets remain intact.

Four unchanged-input CLI controls recover four prepared RAM targets and eight
original returns while preserving every stack byte and call-frame record
(`.cache/sfc-logical-copy-behavior-control.json`). A separate primitive check
compares 720,654 AND/ORA/EOR byte-difference cases against independently
enumerated concrete input/output values, including every partial-byte product
against thirteen constants in both directions, every pair of concrete bytes,
and 4,096 pairs of partial products. Production checks per-bit contributions;
it never enumerates possible SP addresses. These are bounded conditional
static paths; they do not establish runtime execution or hardware timing.

```bash
npm run test:focused -- tests/acceptance/applications/snesLogicalCopy.test.ts
```

### SFC complete word differences from byte pairs

`scripts/verify-package-snes-byte-pair.mjs` adds 19 authored programs and sixteen
before/after cuts. Independently proved byte differences form a complete numeric
word difference only when all admitted input lows have one carry. Existing
ordinary SP sources can then discard one, two, eight or 128 owned local bytes
through TCS/TXS without losing their original RAM NMI/IRQ and caller returns.
Byte and word EOR/ORA, a partial RAM operand, ordinary calls and TXS transfers
retain their actual source, physical uncertainty and saved status. Unwritten
high bytes keep their old producer even when their numeric zero contribution
helps prove a word difference.

Unknown carries, an unproved high difference, a partial operand's unknown
top bit, exchanged SP sources and unrelated loads/constants cannot invent a
complete affine source. A proved negative borrow can reserve 128 unowned
positions while keeping the 134 saved identities; an immediate RTI reads the
gap and still cannot complete the original frames. A reservation extending
outside writable stack backing retains no protected frame.
The source consumer rejects 25 structurally valid edits to these proofs,
source/operand provenance, actual stack discards and RTI/frame credit. All 35
workflows share the literal oracle through native capture, CLI/default SDK and
the package hook, with exact parameters, unchanged ROM bytes and both digests.
Cuts stop before and after the ALU, TCS and RTI without applying pending effects.

Four unchanged-input CLI controls recover eight original returns with identical
stack-byte and call-frame pools. Their TCS keeps six protected bytes after
discarding the actual 128 locals (`.cache/sfc-byte-pair-behavior-control.json`).
A primitive additionally compares 236,196 byte-pair combinations against
independent concrete word arithmetic across every partial low-byte product,
nine low differences and four high-page differences. Runtime combines proofs
at the ALU owner and never enumerates SP addresses. These are bounded conditional
static paths; neither full-ROM execution nor hardware timing is established.

```bash
npm run test:focused -- tests/acceptance/applications/snesBytePair.test.ts
```

### SFC / SNES local stack allocation verification

`scripts/verify-package-snes-stack-allocation.mjs` supplies twenty authored
programs and 28 before/after cuts, shared by native file capture, actual
CLI/default SDK delivery and the package hook. Literal machine bytes and
ownership expectations use no production stack, address or ALU planner.
NMI/IRQ handlers execute copied RAM code, reserve/release local space through
TCS or TXS, nest RAM calls and further reservations, and restore the original
RTI/caller relationships. Concrete and partial native SP, emulation page wraps,
compatible mode changes, local word writes, partial gap pulls, parent aliases,
same-value status overwrites, native underflow and an overfull page ring retain
their distinct outcomes. Emulation uses original bank-zero continuations;
native paths retain their original 24-bit bank identities.

Unowned holes allocate no saved byte or value witness. Same-SP `d,S` writes
retain both their correlated displacement and physical WRAM footprint; copied
RAM instruction bytes retain their actual writers. Unreleased gaps and damaged
frames grant no original-return credit. Budget cuts preserve pending work;
the exact final unresolved RTI retains queue exhaustion without inventing a
pending successor. Both SHA-256 fields, input roots/budgets and original ROM
bytes remain intact across all 48 workflows. The source consumer rejects 22
structurally valid edits to gap distances, saved edges, frame ancestry, local
write correlation, read sources, status restoration and original return credit.

A separate primitive compares sparse stack-relative reads and same-SP aliases
with independently constructed native/page bus addresses for six low-byte
masks, all compatible values, three gaps and sixteen displacements. It also
checks a word pull that crosses an unowned gap into one saved byte without
selecting a physical SP. Existing growing-stack checks retain bounded ancestor
visits. These are conditional static paths; they establish neither whole-game
execution nor hardware interrupt timing.

Existing regressions additionally require a native `$1FED -> $0010`
reservation to retain its three original bytes across MDMA and a nested RAM
call, while an I/O pivot still loses protected ownership. A native `$01ED ->
$00ED` transfer keeps a 256-position gap; an immediate RTL remains unresolved.
Rewinding after partial frame consumption retains only the two surviving
identities, with no revived original frame. Correlated stack writes preserve
disjoint handler instructions while retiring the overwritten saves; surviving
low-byte SP sources remain partial when the saved high byte was overwritten.
The original v1.4 control-transfer cases 0272/0274/0277 retain their complete
physical saved bytes after the wrapper returns in native mode and TXS selects
`$01EF`. Their leading gaps are respectively 15, 65,294 and 65,295 positions;
the native word coordinates preserve the source's page-crossing saves. All
three original call continuations still remain unproven. The independent gate
checks these distances and rejects a forged emulation-page distance for the
native continuation.

Deep-stack resource checks use 64 and 4,096 saved bytes. An unanchored absolute
read with no selected SP visits no saved bytes; relative reads of the top two
bytes retain a constant visit bound. Relative indexing extends only through the
requested position while later physical/anchored queries can extend the same
bounded index. The earlier absolute query visited 8,192 saved-byte records for
the 4,096-byte case despite returning unknown.

```bash
npm run test:focused -- tests/acceptance/applications/snesStackAllocation.test.ts
```

### SFC / SNES fixed stack coordinates across XCE

`scripts/verify-package-snes-xce-stack.mjs` adds fifteen authored programs and
22 before/after cuts, shared by native capture, CLI/default SDK delivery and
the package hook. Physical native saves and branch-located opaque saves keep
their original positions while SP projects to page 01. Temporary RAM children,
round-trip mode changes, SP restoration and RTI/RTS/RTL then prove the original
interrupt and caller returns. Emulation page-wrap sources retain their original
page coordinates after entering native mode. Eight-byte local gaps preserve
the anchor's source `head_gap`. Two 303-byte saved segments ensure that a mode
change does not impose the emulation ring's capacity on fixed physical memory.
The larger programs keep their actual 1,024-item budget to cover setup and the
300 real local saves; the ordinary programs retain 512.

Same-value writes to original native status retire the protected identities;
writes confined to the new emulation page preserve disjoint old saves. A
handler that never restores SP retains an unproven return and cannot borrow
old P/I/D from another address. A still-unlocated old SP gains no guessed
anchor. Literal expectations import no production decoder, stack projection or
mode planner. The source consumer rejects 22 structurally valid changes to
source coordinates, E, origin, head gaps, bounds, nested caller ownership,
saved status and return credit. All 37 workflows retain the original ROM,
both digests, exact caller assumptions and the requested cutoff boundaries.

Eight unchanged-input CLI controls recover ten additional original return
proofs while preserving original saved-byte/frame records and actual RAM
writers. These are bounded conditional static paths, not target execution,
whole-game recovery or hardware interrupt timing.

```bash
npm run test:focused -- tests/acceptance/applications/snesXceStack.test.ts
```

### SFC / SNES independent stack replacement and RAM returns

`scripts/verify-package-snes-stack-pivot.mjs` supplies 23 authored programs and
20 before/after cuts, shared by native capture, actual CLI/default SDK delivery
and the package hook. TCS/TXS select partial temporary stacks while physical or
exact branch-located original saves keep their source coordinates. Native and
emulation NMI/IRQ handlers restore SP and prove their original RTI and caller
returns; ordinary long calls also retain their original RTL. A wholly unknown
native target is not assumed writable and performs no intervening push.

Fresh opaque children above an older absolute anchor use their current-SP
correlation for `d,S` reads and nested pushes. One child copies its own saved
`$6B` return byte into RAM, calls the resulting RTL code and then completes the
handler's original return chain. No physical SP or original byte address is
invented. Eight-byte local gaps, an existing source anchor and two 306-byte
saved segments retain their actual bounds; the larger programs use 1,024 work
items and ordinary cases retain 512. Literal layout guards keep setup separate
from the suspended routine and the RAM body separate from its child.

Same-value writes to old status bytes retire identity. Unrestored pointers and
still-unlocated old saves grant no original return or borrowed status. The
source consumer rejects 26 structurally valid forgeries of anchor geometry,
origins, gaps, bounds, caller ancestry, relative reads, RAM writer sources,
saved status and return credit. All 43 workflows preserve exact root choices,
work limits, original ROM bytes and both artifact digests. These are bounded
conditional static paths, without target execution or hardware timing claims.

```bash
npm run test:focused -- tests/acceptance/applications/snesStackPivot.test.ts
```

### SFC / SNES owned condition sources through PLP

`scripts/verify-package-snes-plp-predicates.mjs` shares 35 literal programs and
32 before/after cuts across native capture, actual CLI/default SDK delivery
and the package hook. Byte/word comparisons, N/Z values, separate BIT owners,
nested PHP/PLP, RAM interrupt handlers and partial native/emulation SP retain
original sources whose register bytes remain continuous. CPX/CMP/CPY and
REP/SEP can replace all current flag owners without losing the saved relation;
native NMI and emulation IRQ exercise the same rule. The original status identity must match the
actual pull; ordinary data, raw PLA/PHA repushes, overwritten P and truncated
register sources gain no borrowed relation. Reloading the same unknown masks
also invalidates continuity. Corrected status processing lets
the actual PLP/RTI pull own restoration instead of clearing its inputs first;
the former extra RTI live-input argument and frame-only query name are removed.

Native/emulation handlers can consume only their interrupt P, resolve a RAM
callee, discard remaining PC/PBR saves and return an untouched outer caller.
That interrupt frame remains retired and its own continuation stays unproven.
A separate D=1 teardown case keeps its real decimal ADC and unproved outer
return; the binary teardown explicitly executes CLD. Neither source facts nor
stack byte/writer records are repaired to manufacture a return.

The source consumer rejects 46 structurally valid forgeries of live/saved
origins, register/width/operand fields, flag ownership, raw reads, invented
physical positions, parent/bound metadata, lost interrupt frames, status and
RAM writers, missing/forged register continuity and sparse status parents.
All 67 workflows preserve caller roots, original files and both
digests, with unchanged 512-item ordinary budgets. Cutoffs around PLP, RTI,
indirect calls, copied code and stack discards retain pending work without
crediting an unexamined outer return. These are conditional static derivations.

The domain resource check consumes 65,536 original status saves using exactly
65,535 pool lookups. Each state has at most nine byte identities and two bounds;
the final consume removes them and restores the empty-stack semantic key.
Tail aliases retire sparse parents outside the retained bound. Separate width
checks distinguish untouched lows/proven zero highs from cleared unknown highs.

### SFC / SNES original register saves across interrupt handlers

`scripts/verify-package-snes-register-restore.mjs` shares 24 literal programs
and 10 before/after cuts across source capture, actual CLI/default SDK and the
package hook. PHA/PLA, PHX/PLX, PHY/PLY, PHD/PLD and PHB/PLB recover saved byte
identities across native/emulation handlers, opaque SP, nested NMI, byte/word
transfers, XBA, and PHP/PLP. Source register tags distinguish equal unknown
masks at one P save. Unrelated bytes, later reloads and truncated high bytes
keep their unresolved targets. The TCD-before-save program now follows its
explicit A/D equality and restores the saved condition through D.

The source consumer rejects 23 structurally valid forgeries of saved sources,
byte identities, explicit transfers, actual RAM reads, sparse parents, nested
restores, D/DBR bytes and original return credit. All 34 workflows preserve
roots, the ordinary 512-item budget, source files and both digests. The loop
program keeps an older P owned across repeated unknown PHX/PLX values. Its
RAM value witness can be reused only through an identical captured value
source; every physical write and protected byte remains independently owned.
It must exhaust its queue in fewer than 40 examined states and cannot prove
the untouched caller's return. A separate domain check covers the same finite
state closure. Producer/value-source ownership is shared with the existing
SP-copy restore path, replacing its separate instruction-source interpretation.

```bash
npm run test:focused -- tests/acceptance/applications/snesRegisterRestore.test.ts
```

```bash
npm run test:focused -- tests/acceptance/applications/snesPlpPredicates.test.ts
```

### SFC / SNES register copies across status restoration

`scripts/verify-package-snes-register-aliases.mjs` adds 14 literal programs and
10 cuts shared by source, actual CLI/default SDK, and the package hook. Native
NMI/IRQ and emulation IRQ, PHP/PLP, TCD, TAX/TAY and PHA/PLB cover copies before
the first save and surviving copied values after the original register changes.
The same 512-item limit, roots, ROM bytes, digests, RAM writers and original
frame returns are checked. Narrowed/reloaded/unrelated copies and overwritten
P keep their targets unproven. Relation registers name current carriers while
actual producer indices, operands and historical widths remain unchanged.

The source consumer rejects 20 report forgeries of copy classes, captured save
identities, restored carriers, producers, widths, operands and frame ownership.
Three domain cases check acquired partial bits after source/flag replacement,
word-to-byte knowledge projection and impossible equal-byte word comparisons.
Each current equality partition has at most eight links and grants no stack
ownership; the existing 65,536-save resource and balanced-loop checks remain.

```bash
npm run test:focused -- tests/acceptance/applications/snesRegisterAliases.test.ts
```

### SFC / SNES flag-specific saved bytes

`scripts/verify-package-snes-flag-bytes.mjs` shares 16 literal programs and
10 before/after cuts across native capture, CLI/default SDK and the package
hook. Native/emulation NMI/IRQ, PHP/PLP and nested saves cover word signs whose
original high byte survives low-byte writes. BIT word masks cover high-only and
low-only dependencies. Two controls retain distinct current N/Z carriers from
one actual producer. Reloaded highs, overwritten P, lost tested lows and
comparison cases retain the original input snapshot and their surviving high
byte; the literal BPL can now qualify RAM without borrowing the replaced low
byte identity. Distinct alternate RAM tables
prevent an incorrect sign qualification from looking like the expected target.
Roots, the ordinary 512-item limit, ROM bytes, digests, original producers and
RAM writers remain checked on every workflow. Cuts retain pending work without
borrowing an outer return.

The source consumer rejects 20 structurally valid report forgeries of restored
owners, historical widths, original identities, BIT operand snapshots, shared
producers and original status ownership. Domain cases additionally cover
unknown operand bits and the exact byte requirements of each flag. The partial
direct-page regression also checks that A retains its original high identity
after its low identity changes, allowing N to use A directly instead of
requiring the old full-value D fallback.

```bash
npm run test:focused -- tests/acceptance/applications/snesFlagBytes.test.ts
```

### SFC / SNES exchanged current byte views

`scripts/verify-package-snes-byte-projection.mjs` shares 22 literal programs
and 10 cuts through native capture, actual CLI/default SDK and the package
hook. Word N/BIT/zero sources, byte N/zero sources in high bytes, complete
word/byte comparisons, a DBR word-sign projection, nested PHP, repeated NMI and
live comparison C across XBA retain actual origins, widths and operand masks.
The nonzero comparison distinguishes logical `$8001` from physical `$0180`.
Distinct alternate RAM tables expose an incorrect qualification as a different
target. Reloaded sign bytes and overwritten P keep their original proof boundaries.
An incomplete comparison can now qualify its surviving original low byte while
the lost high byte remains unknown. Constructed P may still execute independently known
RAM code without borrowing the original return frame. Inputs, ROM bytes,
digests, the ordinary 512-item limit and original RAM writers remain checked.

The source consumer rejects 25 structurally valid changes to projections,
widths, operands, byte identities, saved status and live C ownership. Domain
cases use concrete subtraction flags, literal physical masks, byte-high zero
truth, missing DBR bytes and repeated-view composition. SDK conversion and
actual clients check the new optional literal-true field. Three actual-SDK
negative probes reject explicit false on primary N/Z, independent N and
comparison projections.

```bash
npm run test:focused -- tests/acceptance/applications/snesByteProjection.test.ts
```

### SFC / SNES conditions across split physical bytes

`scripts/verify-package-snes-split-conditions.mjs` shares 22 fixed byte programs
and 10 before/after cuts through native capture, CLI/default SDK and the package
hook. Word CMP, ordinary Z and masked BIT Z survive in X.low/DBR, X.low/Y.low
and reversed DBR/X.low carriers. NMI, IRQ, native/emulation RTI, nested PHP/PLP,
live comparison C and complete register rejoining retain the original producer,
width and operand snapshot. An intact D copy keeps its ordinary register view.
Distinct alternate RAM tables expose incorrect byte order or qualification.

Reloaded low/high bytes and overwritten P cannot borrow original byte or P
identity. Other continuous bytes can retain a partial comparison: the high-reload
case now reaches its low-byte RAM query while the unrelated reload stays unknown.
An unknown comparison operand retains its unknown snapshot. A carry bound that
proves the high byte alone still leaves the low-byte RAM target unresolved.
Inputs, fixed ROM bytes, roots, digests, the ordinary 512-item budget and original
read/write witnesses remain checked. Cuts retain pending work without completing
an unexamined RAM child or outer caller.

The source consumer rejects 26 structurally valid mutations of byte carriers,
identities, flag ownership, operand snapshots, rejoining and false RAM indices.
Concrete word subtraction truth sets check both physical carriers jointly,
including partial operands and carry/borrow. Additional domain checks cover
contradictory shared-byte constraints, selective retirement, original P identity
and strict split/register schemas. Fourteen actual-SDK negative probes reject
incompatible width/projection/register forms, missing bytes and nonexistent
physical byte names on both comparison and N/Z outputs. These are conditional
static-analysis checks; they establish no full-game execution or hardware timing.

```bash
npm run test:focused -- tests/acceptance/applications/snesSplitConditions.test.ts
```

### SFC / SNES partial comparison inputs

`scripts/verify-package-snes-partial-compare.mjs` shares 16 fixed programs and
10 cuts across native capture, actual CLI/default SDK and the package hook.
NMI/IRQ, PHP/PLP, nested saves and live carry retain either original word byte.
`input_snapshot` captures only known producer input bits, at the original width;
null source positions never bind replacement bytes. Comparisons use the original
operand and carry/borrow relation. A reconstructed A word with an unrelated high
byte cannot acquire complete original identity. A DBR view can retain the low or
high original byte without fabricating a second physical byte.

The fixed inputs include unknown high bounds, an unknown right operand, loss of
the queried byte, overwritten P and loss of both original bytes. These cases
retain unknown RAM targets. Original reads, writers, roots, digests and the
ordinary 512-item limit remain checked. Existing comparison regressions now recover a surviving high byte through BPL,
or a surviving low byte through BEQ. Native index truncation and byte-only saved
copies retain the word producer and a null original high source; a current
independently known zero high byte can complete the actual RAM index. A byte
transfer into an index with an unrelated unknown high byte stays unresolved.
Their ROMs and caller inputs remain unchanged.

The source consumer rejects 25 structurally valid forgeries of missing/current
byte positions, original snapshots, operand values, status ownership and false
RAM indices. Concrete original-value truth sets independently vary either
surviving byte, its unrelated replacement and C/N/Z. Separate tests check unknown
operands, omitted historical bounds, simultaneous XBA aliases, strict schemas
and snapshot-bearing semantic keys. Eighteen actual-SDK negative probes reject
empty carriers, incompatible projections, malformed snapshots and nonexistent
physical bytes. These are conditional static derivations, without full-game
execution or hardware interrupt timing.

```bash
npm run test:focused -- tests/acceptance/applications/snesPartialCompare.test.ts
```

### SFC / SNES original condition relations through RTI

`scripts/verify-package-snes-return-predicates.mjs` shares 20 authored programs
and 18 before/after cuts across native capture, actual CLI/default SDK delivery
and the package hook. Byte/word CMP/CPX/CPY, N/Z value and BIT relations cross
intact NMI/IRQ or BRK/COP frames. Nested native/emulation interrupts preserve
each original source. A handler may replace N/Z while the earlier comparison
still owns C, or replace Z while an older N source survives; RTI restores the
original owners and drops handler-only relations. Branches then prove the
index used by an indirect RAM call, whose RTS and outer RTL keep their actual
saved frames and copied instruction writer.

Flag-only replacement by a new comparison producer or SEP now restores the
original condition through independently continuous register bytes. Register
replacement, changed index high bytes and actual status overwrites retain
their unresolved or constructed results. Equal masks alone grant no register
identity. The source consumer rejects 26 structurally valid forgeries of
source origins, widths, operands, active flags, interrupted inputs, restored
relations, RAM writers, call ancestry and original return credit. The cuts
bound RTI, indirect calls and RAM instruction discovery without crediting a
pending outer return. All 38 workflows preserve exact roots, the 512-item
ordinary budget, original bytes and both digests. No target ROM is executed.

Module checks independently exercise restored comparison flags, mismatched
producer/register/width/operand snapshots and split N/Z source continuity.
The implementation selects the saved source from RTI's actual first owned P
slot, independently of its later PC/PBR match; replay checks that same source
and the actual pulled P. Complete frame and nominal continuation proofs still
require their original saved bytes and exact raw return target. Equal bits and
handler-only predicates never reconstruct the P source.

```bash
npm run test:focused -- tests/acceptance/applications/snesReturnPredicates.test.ts
```

### SFC / SNES multiple source stack positions

`scripts/verify-package-snes-multi-anchor.mjs` shares 19 literal programs and
12 before/after cuts across native capture, actual CLI/default SDK delivery
and the package hook. Native/emulation NMI/IRQ handlers use two or three
independently selected partial stacks, retain separately examined source
coordinates and restore their original RTL/RTI/caller chain. Page wrapping,
eight-byte unowned gaps and physical older saves keep their distinct rules.
Addressed reads reach both older sources while a new relative child copies
its own saved `$6B` into RAM and calls the resulting RTL. Balanced repeated
calls restore the prior source and exhaust the worklist within the unchanged
512-item budget. Same-value aliases retire the affected old tail; unrestored
SP and still-unlocated new saves gain no borrowed return proof.

The source consumer rejects 32 structurally valid forgeries of source births,
coordinates, prefix bounds, opaque tails, gaps, ordered older sources, caller
ancestry, retired spans, return credit and copied RAM provenance. Ten actual
converted-SDK probes reject invalid source fields, empty older lists and
recursive entries. The flat schema has at most 65,536 total sources, derived
from one distinct opaque saved identity per source at creation and the native
stack capacity. All 31 workflows preserve caller roots, limits, ROM bytes and
both digests; none executes a target ROM or proves hardware interrupt timing.

The existing staged-pointer binding program additionally distinguishes the
operation-start `origin_state` from the first push phase's `created_state`.
The former supplies the old SP and source prefix; the latter records when
the source was actually introduced. Its 36-workflow binding matrix checks
the late indirect pointer against those saved bytes and rejects four added
forgeries of that provenance, bringing its semantic total to 29.

Module checks cover all eight native/page combinations across three disjoint
sources, sparse gaps, current bounds and source retirement. A separate
4,096-source check keeps fresh child reads bounded without scanning older
saved pools, then verifies an older coordinate and the current ownership
limit. Semantic keys include every source position; examined births remain
provenance rather than preventing convergence.

```bash
npm run test:focused -- tests/acceptance/applications/snesMultiAnchor.test.ts
```

### SFC / SNES bounded anchor-coordinate queries

Saved-byte parents always precede their children in the append-only pool, as
enforced by discovery validation. A coordinate lookup can therefore stop when
its remaining ancestry frontier is older than an uncached requested byte.
The miss consumes no retained bound or offset, so later older and cached reads
still use the correct source coordinates. No SP, physical address or saved-byte
identity is inferred from this ordering rule.

`snesStackPosition.test.ts` checks 120 descending-parent forests with sparse
gaps, different current/anchor bounds, native and emulation anchor coordinates,
absent siblings and repeated interleaved queries. Separate resource checks put
new opaque children above 64-, 512- and 4,096-byte old anchors. Reading the top
two child bytes previously visited 68, 516 and 4,100 pool entries; the compiled
control now visits four in each case. A subsequent old-coordinate read remains
correct and bounded, and cached values cannot cross the current ownership
limit. These module checks measure deterministic pool accesses rather than
hardware timing or noisy end-to-end duration.

Nine unchanged-input CLI controls preserve every field of complete Evidence
as parsed JSON, including IDs, source coordinates, original saved bytes/frames,
RAM writers, unknowns and return relationships. The existing public stack-pivot
and stack-read matrices remain the delivery consumers; no budgets, cases or
SDK receive limits are reduced.

```bash
npm run test:local -- src/domain/snesStackPosition.test.ts src/domain/snesStackWindow.test.ts
```

## SFC / SNES bounded read footprint verification scope

`scripts/verify-package-snes-port-footprint.mjs` adds 26 authored workflow groups
shared by native file capture with the named output contract, actual
CLI/default-SDK delivery and the package hook. Literal instruction bytes,
addresses, cursor values, frame relationships and pending boundaries import no
production address or pointer interpreter. Exact roots and work budgets, both
artifact digests, original bytes and retained ROM coordinates are checked.

Partial SP bits exclude WMDATA for unqualified PLA/PLX/PLY/PLB/PLD/PLP and
RTS/RTL/RTI reads, including native SP wrap. Byte-index tables, masked word X,
bank wrapping and physical RAM PBR distinguish disjoint reads from possible
port access. An X-derived nonzero predicate excludes the sole possible port
entry while an unrelated A predicate does not. Unknown word X remains possible.
No unqualified read selects a speculative stack byte or table entry.

Possible reads join zero/one WMDATA increments and preserve only shared cursor
bytes. Carry and 17-bit wrap controls keep an unresolved cursor after an
insufficient partial reset. Where the remaining bytes are proven, a later
low-address reset permits an actual port copy to RAM and a fresh JSL/RTL pair.
An NMI handler exercises that RAM call after changing to partial SP; it cannot
revive its retired original RTI frame. Exact budgets stop before/after the
unqualified pull without fetching a future port byte or RAM instruction.

`src/domain/snesWramPort.test.ts` retains two independent concrete oracles:
forward 16-bit bounded address addition against masked indices and literal I/O
windows, and all compatible 17-bit cursors with zero/one increments. Production
checks invert at most four port candidates rather than enumerating unknown
addresses. Schema controls reject invented low-byte certainty and erased
common upper bytes. Two initial RAM-call/branch controls failed on the erased
cursor (`.cache/sfc-port-footprint-before.log`); their behavioral coverage now
lives in the shared native/public workflow.

Unknown writes and unbounded DMA spans retain conservative invalidation. These
checks establish conditional static effects, without hardware/emulator
execution, automatic interrupt/HDMA delivery, whole-game coverage or additional
device readback. The package hook is maintained; isolated installation and the
full package gate need separate verification.

The complete SFC source run passed 28 files / 222 tests
(`.cache/sfc-port-footprint-source-final.log`), including all 26 new native
capture workflows and the named output contract. Typecheck/lint passed
(`.cache/sfc-port-footprint-fast-final.log`).

The complete SFC delivery/schema run passed 30 files / 58 tests
(`.cache/sfc-port-footprint-public-final.log`), including all 724 authored SFC
workflow groups through actual CLI/default-SDK delivery. Complete retained
Evidence, text/structured parity, advertised input/output Schema validity and
output union guards passed on the rebuilt runtime. Test discovery found all
1,084 files exactly once (`.cache/sfc-port-footprint-test-discovery.log`). This
does not establish isolated-package installation or a full-package gate.

## SFC / SNES complete indirect-control read verification scope

`scripts/verify-package-snes-pointer-reads.mjs` adds sixteen authored workflow
groups shared by native file capture and the named output contract, actual
CLI/default-SDK delivery and the existing package hook. Literal instructions,
bus addresses, source values, port cursors and frame relationships import no
production decoder or mapper. Exact roots, work budgets, both artifact digests,
original files and retained ROM coordinates are checked.

JMP `(abs)`, JML `[abs]` and indexed JMP/JSR retain every addressed pointer
byte after an earlier unknown value. Known or unknown WMDATA values still
advance a proven port address once. Bank-zero tables remain bank-zero in RAM
code; indexed tables use PBR, including physical WRAM banks without CPU I/O
aliases. Word-table and bank-zero long-pointer wraps retain the actual
post-wrap RAM bytes. A missing middle byte, wholly unknown RAM tables and
unknown X keep explicit unresolved targets. Unknown X reads no guessed entry;
possible I/O and physical RAM bank cases retain their distinct port effects.

An NMI handler's unresolved indexed JSR keeps its parent RTI frame and new RTS
frame while preserving the late port read. Source values do not establish a
callee or completed return. The complete reads supplement existing ROM/RAM
pointer, hidden-register and port controls whose old prefix assertions omitted
remaining real reads; these now assert every remaining byte and exact cursor.

`src/domain/snesControlFlow.test.ts` independently checks fixed read counts,
address order, bank wrap and every known/unknown byte pattern for all four
opcodes. The initial control failed on the missing second read
(`.cache/sfc-pointer-reads-before.log`). Separate schema controls reject omitted
or reordered bytes, erased port effects, fabricated targets/reasons, forged
instruction modes, duplicate or missing pointer owners and guessed unknown-X
reads. Pointer interpretation uses authenticated decode and the ordered memory
replay; the superseded prefix/target interpretation has been removed.

The added record count is bounded by each instruction's fixed two/three-byte
format. Unknown-width optional operand bytes remain unselected. These checks
establish conditional static bus effects, without hardware/emulator execution,
automatic interrupt delivery or additional device readback support. The package
hook is maintained; isolated installation and the full package gate need
separate verification.

The complete SFC source run passed 28 files / 218 tests
(`.cache/sfc-pointer-reads-source-final.log`), including all sixteen new native
capture workflows and the named output contract. Typecheck/lint passed
(`.cache/sfc-pointer-reads-fast-final.log`).

The complete SFC delivery/schema run passed 30 files / 58 tests
(`.cache/sfc-pointer-reads-public-final.log`), including all 698 authored SFC
workflow groups through actual CLI/default-SDK delivery. Complete retained
Evidence, text/structured parity, advertised input/output Schema validity and
output union guards passed on the rebuilt runtime. Test discovery found all
1,084 files exactly once (`.cache/sfc-pointer-reads-test-discovery.log`). This
does not establish isolated-package installation or a full-package gate.

## SFC / SNES control outcome and WAI verification scope

`scripts/verify-package-snes-control-outcomes.mjs` maintains twenty literal
workflow groups shared by native cartridge capture, the named output contract,
actual CLI/default-SDK acceptance and the SFC package verifier hook. Its opcode
bytes, vector locations, expected PCs and frame relationships import no
production decoder or control interpreter. Roots, work budgets, both artifact
digests and unchanged original files are checked.

STP, NOP, direct JMP/JML, BRA/BRL and all three indirect JMP forms retain their
exact outcomes alongside another independent root's real call and return.
Unknown X selects no table entry; unknown RAM pointer bytes keep an unresolved
target and their source boundary. Extra explicit target roots prevent unrelated
reachability checks from concealing a missing successor. Omitted and explicitly
empty interrupt schedules leave WAI unresolved; a future NMI cannot wake STP.

Composed WAI cases suspend an active caller, enter native/emulation NMI handlers,
rewrite executable WRAM, return through matched RTI, execute RAM and finish the
original caller. Masked IRQ wakes without entering a handler. Unknown I keeps
both paths and their distinct RAM code. One/two-item budgets retain the unfetched
input checkpoint or handler while preserving the qualified wait outcome.

The initial real-file native control accepted a fabricated STP-to-call edge
between independent roots (`.cache/sfc-control-outcomes-stop-before.log`).
Nineteen structurally valid native report mutations now check invented stopped
successors, removed/redirected/duplicated fallthroughs, foreign frame witnesses,
removed or retagged jumps, detached pointer evidence, invented known pointer
targets, and erased/changed/duplicated unknown-pointer or WAI boundaries. Only
custom semantic validation issues establish rejection; SDK-converted JSON
Schemas validate structure and do not express these graph relationships.

Ordinary outcome validation derives expected edges from the authenticated
decoded instruction and the single indexed pointer owner. Existing call,
branch, return, interrupt, block-move and DMA owners retain their own semantics.
No public fields or wake scheduling rules were added. These are conditional
static derivations from authored cartridges and explicit inputs, without
hardware/emulator execution, measured timing or whole-game compatibility.
The package hook is maintained; isolated installation and the full package gate
require separate verification.

The complete SFC source lane passed 35 files / 290 tests in 63.24 s
(`.cache/sfc-control-outcomes-source-final.log`), including all twenty new
positive groups and nineteen native semantic controls. The focused new matrix
also passed separately (`.cache/sfc-control-outcomes-matrix-final.log`).
Typecheck/lint passed in 13.747 s
(`.cache/sfc-control-outcomes-fast-first.log`), and discovery found all 1,105
test files exactly once (`.cache/sfc-control-outcomes-test-discovery.log`).

The rebuilt public lane passed 15 files / 22 tests and 327 shared workflow
groups in 546.62 s (`.cache/sfc-control-outcomes-public-final.log`). It includes
all twenty new groups, hardware/software interrupts, IRQ I and E/M/X
qualification, direct/indirect control flow, call proofs, RAM pointers/code,
block moves, MDMA/HDMA and cartridge-bound Evidence. Actual CLI/default-SDK
delivery preserves complete field parity, including retained-output recovery
and existing rejection probes. Seven MCP checks validate SDK-converted
advertised schemas and the generated nonrecursive catalog; they do not claim
the custom cross-graph semantics checked by the native controls.

## SFC / SNES interrupt boundary verification scope

The existing native-file interrupt and software-interrupt oracles retain all
26 NMI/IRQ and 18 BRK/COP groups. Their producer-boundary callbacks additionally
reject 29 structurally valid report mutations: invented target/return
boundaries after matched RTI, failed-entry messages on followed transfers,
interrupt/return boundaries assigned to STP, coordinated but fabricated
continuation diagnostics, erased or duplicated boundaries, missing/reordered
BRK signature evidence, hardware boundaries borrowing a real dummy-read byte,
and missing/duplicate/empty-source boundaries on an unresolved RTI.

The initial native ROM control accepted an invented `interrupt-target` frontier
after a fully returned NMI (`.cache/sfc-interrupt-boundaries-before.log`). The
corrected guard derives boundary presence, diagnostics and source bytes from
the entry outcome and original-frame proof. A known RTI transfer remains
distinct from proof of the originating interrupt's continuation. Existing
memory replay owns vector values and actual return bytes. Source-indexed
boundary lookup replaces a full frontier scan per unresolved interrupt.

The distinct partial-vector module case keeps both actual vector reads and
its partial facts; four semantic mutations reject erased/duplicate or borrowed
instruction-byte boundaries. Reordering otherwise complete frontiers remains
valid. A separate resource counter examines derived literal graphs with 128,
256 and 512 nested NMI frames, each without a proved return, and bounds source
frontier visits linearly. It does not infer hardware interrupt timing or claim
an execution benchmark. No public fields or diagnostic strings changed.

The complete SFC source lane passed 35 files / 291 tests in 77.47 s
(`.cache/sfc-interrupt-boundaries-source-final.log`). The native 44-group
oracle and all 29 report controls also passed separately
(`.cache/sfc-interrupt-boundaries-native-final.log`). Typecheck/lint passed in
16.238 s (`.cache/sfc-interrupt-boundaries-fast-final.log`).

The rebuilt public lane passed 9 files / 16 tests and 229 shared workflow
groups in 356.93 s (`.cache/sfc-interrupt-boundaries-public-final.log`). Actual
CLI/default-SDK delivery covers hardware/software interrupts, IRQ conditions,
WAI/control outcomes, complete indirect reads, raw return banks, constructed
and RAM-backed stack returns, and cartridge-bound source Evidence. Complete
field parity and retained-output recovery use the default SDK receive limit.
Seven MCP checks validate SDK-converted advertised schemas and the generated
nonrecursive catalog; native semantic controls establish boundary ownership.

These are conditional static derivations from synthetic cartridges and explicit
input schedules. SDK-converted JSON Schemas validate structure; custom native
semantic controls establish the graph relationships. No isolated installation,
full package gate, hardware/emulator execution or whole-game compatibility is
claimed for this increment.

## SFC / SNES physical stack bus verification scope

`scripts/verify-package-snes-stack-bus.mjs` shares 25 literal workflow groups
between native cartridge capture, actual CLI/default-SDK delivery in
`tests/acceptance/applications/snesStackBus.test.ts` and the SFC package hook.
It imports no production decoder, mapper or stack interpreter. Exact caller
roots/budgets, both SHA-256 digests, original files, bus order, addresses, byte
positions, values and fresh/unproven frame relationships are checked.

NMI/IRQ and BRK/COP pushes into read-only ROM preserve copied RAM code without
allocating saved-frame identities. CPU/PPU/APU I/O and four DMA-configuration
writes retain their bus admissions. A four-byte WRAM-port push configures its
cursor then writes an executable RTL; a push crossing unmapped/WRAM or
WRAM/ROM boundaries retains its actual late/prefix RAM writes. Ordinary PHA,
PHP, PEA and direct/indexed JSR/JSL use the same physical plan. A RAM JSL keeps
its late bank operand when its earlier push is an ignored ROM write. Full and
partial saved status remain distinct. A constructed ROM RTI can reach the
suspended CPU address without proving its original interrupt continuation.

Known-zero NMI, PHA and JSL controls proceed, while a masked IRQ resumes.
Eight former stack-MDMA checkpoint cases moved into the stronger staged
continuation oracle; their duplicate fixtures and boundary-only assertions were
removed. Four module checks independently count early/late operand reads, prove
the zero-enable late fetch, preserve pending hardware dummy reads at a work
limit and observe cancellation after a stack-triggered DMA source read.

Nine structurally valid native report mutations reject missing/changed bus
events, wrong ignored-ROM admission, invented frame identity, protected-stack
sources assigned to unowned RAM writes, reordered port writes/byte positions
and wrong write provenance. Physical writes have their own value source;
unqualified ownership no longer implies an unlocated write. Four bus events
and byte index three follow the native interrupt's actual four-byte format.

The original real-file control lost a copied RAM RTL after four ignored ROM
pushes (`.cache/sfc-stack-bus-before.log`); its corrected control passed
(`.cache/sfc-stack-bus-rom-after.log`). The shared matrix and native semantic
controls passed (`.cache/sfc-stack-bus-matrix-final.log`). During full regression,
malformed PEA/PER operands exposed an early metadata access; the guard now uses
only authenticated complete decodes, preserving nonthrowing malformed-input
validation. Temporary diagnostics and the superseded one-off fixture were
removed.

The earlier physical-bus baseline source lane passed 36 files / 295 tests in 61.11 s
(`.cache/sfc-stack-bus-source-final.log`), including malformed-input, cancellation
and capacity controls. Typecheck/lint passed in 14.229 s after the public schema
probes were added (`.cache/sfc-stack-bus-fast-public-final.log`). Discovery found
all 1,107 test files exactly once (`.cache/sfc-stack-bus-test-discovery.log`).

That earlier baseline public lane passed 14 files / 21 tests and 330 shared workflow
groups in 523.28 s (`.cache/sfc-stack-bus-public-final.log`). It includes all
33 new groups plus existing hardware/software interrupts, IRQ conditions,
complete indirect reads, call proofs, raw return banks, constructed/RAM-backed
returns, RAM copying, partial-value reuse, MDMA/HDMA and cartridge-bound source
Evidence. Actual CLI/default-SDK delivery retains full parity and authenticated
retained-output recovery with the default receive limit. Three new
SDK-converted output probes reject a fifth I/O write, byte index four and a
protected identity attached to an `unowned-stack` source. Seven MCP schema
checks validate the complete advertised and generated nonrecursive catalog;
native semantic controls establish cross-record ownership.

These are conditional static derivations from authored cartridges. Stack MDMA
continuation is now verified separately below. Hardware timing, emulator
execution and whole-game compatibility are not established. The package hook
is maintained, without a fresh isolated-installation or complete package-gate
claim for this increment.

## SFC / SNES stack-triggered MDMA continuation verification scope

This historical baseline used a post-transfer same-opcode check. The retained
CPU-byte verification below supersedes that check and admits execution of a
known opcode read before MDMA even when transfer changes its address. Its
initially unknown source still cannot be replaced by a future RAM witness.

`scripts/verify-package-snes-stack-dma.mjs` shares 47 literal workflow groups
between native file capture, actual CLI/default-SDK delivery in
`tests/acceptance/applications/snesStackDma.test.ts` and the SFC package hook.
It imports no production decoder, stack interpreter or DMA planner. Original
files, caller roots/budgets, SHA-256 identity and complete retained graphs remain
part of the public verification.

The programs exercise NMI/IRQ, both IRQ mask hypotheses, BRK/COP, PHA/PHP,
PHK/PHB/PHD, PEA/PER/PEI and direct/indexed JSR/JSL. Each native stack write can
suspend its remaining bus phases for MDMA and resume with resulting RAM/port
facts. Cases include a WMDATA dummy read before transfer, JSL enables at all
three push positions, PEI pointer capture before DMA, changed late RAM operands
and post-transfer indirect tables. Primary ares CPU bus and pending-DMA code
establish the extra CPU step before transfer; JSL's post-PBR idle, an additional
push, the indexed high operand, vector low and successor-opcode read are covered
separately. The high operand/vector-low byte can precede DMA while later reads
follow it. Successor opcode checks are explicit derivations, separate from
actual pre-transfer bus reads; changed or initially unavailable opcodes do not
become executable merely because DMA later writes known code. Early instruction bytes keep their original
witnesses, including an overwritten opcode; equal pointer bytes may retain an
earlier value witness while their later physical DMA events remain recorded.
An unavailable late byte retains its historical prefix and no guessed callee.
Unknown M/X retains both stack-width paths; partial saved status and unknown
DMA enable/configuration retain conservative uncertainty.

A handler can pivot SP and establish new RAM calls/returns without proving its
original I/O-backed interrupt frame. Raw RTI from unavailable device bytes stays
unresolved; an independently constructed WRAM RTI has a target with no original
frame identity. Per-phase cutoffs retain exact pending stack/DMA cursors, partial
SP movement, input position and bus effects. A 4,096-item limit leaves one
suspended cursor after 3,972 DMA bytes, with no later push/vector/handler claim.
Native cancellation after capture publishes no partial Evidence; a module
counter separately proves cancellation after the first DMA source read.

Thirty-two structurally valid native report mutations reject altered cursor
lineage/position, historical source bytes, early/late fetch witnesses, event/SP
progress, bus-read order, interrupt flags, trigger/target edges, indirect RAM
versions missing/duplicate/invented frontiers, queued-trigger retirement, DMA start
ordering, latched vector bytes, pre-transfer indexed operands, fabricated future
RAM witnesses and changed post-transfer opcode checks. Four SDK-converted structural
probes reject excessive source/read/write counts and an out-of-format push
position. These supplement the existing malformed-input, cleanup, cancellation
and cartridge-source controls.

The final source lane passed 36 files / 297 tests in 87.04 s
(`.cache/sfc-stack-dma-verified-source.log`). Typecheck/lint passed in 15.146 s
(`.cache/sfc-stack-dma-verified-static.log`); test discovery found all 1,108 files
exactly once (`.cache/sfc-stack-dma-test-discovery.log`). The runtime/packaged-skill
build passed in 12.423 s and artifact preparation in 4.711 s
(`.cache/sfc-stack-dma-verified-build.log`,
`.cache/sfc-stack-dma-verified-prepare.log`).

The rebuilt public lane passed 15 files / 22 tests and 368 shared workflow
groups in 600.32 s (`.cache/sfc-stack-dma-verified-public.log`). This includes all
46 new groups, 25 retained physical-bus controls, hardware/software interrupts,
RAM copying and stacks, constructed/raw-bank returns, call proofs, value reuse,
MDMA/HDMA and cartridge-bound Evidence. Actual CLI/default-SDK delivery retained
full result parity and complete retained-output recovery at the default receive
limit. Seven MCP schema tests validated the canonical and generated catalogs;
four converted-schema probes and the then-31 native semantic controls covered
their distinct structural and cross-record constraints.

A final fixture-only extension covers a missing indexed-JSR high operand read
before MDMA. The transfer writes a known byte afterward, but the original failed
read stays latched and no callee is selected. Its cached-failure mutation raises
the native semantic controls to 32. The expanded 47-group native matrix passed
in 13.82 s (`.cache/sfc-stack-dma-failed-read-native.log`), and typecheck/lint
passed again in 13.218 s (`.cache/sfc-stack-dma-failed-read-static.log`). The same
expanded CLI/default-SDK matrix passed in 126.38 s
(`.cache/sfc-stack-dma-failed-read-public.log`). Runtime code and build artifacts
were unchanged; this adds one unique workflow to the full-lane receipt above,
for 369 unique public workflow groups across the final verification scope.

The maintained SFC package hook is covered through shared oracles here; no fresh
isolated installation or complete package-gate run is claimed. These are authored
static cartridges and caller-qualified events, without emulator or hardware
execution, measured master-clock timing or whole-game compatibility receipts.

The phase ordering was checked against the primary ares implementations of
[CPU bus accesses](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/memory.cpp),
[pending DMA](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/timing.cpp)
and [call/return instructions](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-pc.cpp).
These sources guide the static model; they are not an emulator execution receipt.
Master-clock timing and whole-game coverage remain outside this verification
scope. Execution of a changed cached opcode was outside this historical
baseline and is covered by the following increment.

## SFC / SNES retained CPU bytes across MDMA and interrupts

`scripts/verify-package-snes-prefetch.mjs` shares 29 authored workflow groups
between native capture, actual CLI/default-SDK delivery in
`tests/acceptance/applications/snesPrefetch.test.ts` and the maintained SFC
package hook. Its literal programs and expectations import no production
decoder, memory interpreter or transfer planner. Files, caller roots/budgets,
SHA-256 identities and complete retained graphs remain verified.

A real-file before control decoded a newly written STP instead of an earlier
JSL (`.cache/sfc-prefetch-before.log`). The reverse case in the existing MDMA
oracle exposed a false call: a previously read STP was replaced by a newly
written JSL. Both now execute the actual earlier opcode, while later operands
use the post-transfer RAM version. The latter case remains a negative control
for invented calls instead of changing the program to avoid the behavior.

The 21 program cases include absolute/long/word MDMAEN stores, known-zero and
unknown enables, missing configuration, initially unknown opcodes and later
unavailable operands. They exercise retained JSL/RTL/RTI and BRK/COP opcodes,
new or redirected RAM return bytes, unknown M/E alternatives, conditional and
masked IRQ, NMI, later HDMA operand writes and MVN/MVP idle-step controls. A
stack-triggered transfer followed by NMI verifies that a pre-transfer WMDATA
read is reused as the interrupt dummy exactly once. RTI resumes with a fresh
RAM fetch, without resurrecting a discarded boundary byte. Intact original
returns and separately constructed destinations retain distinct frame proofs.

Seven budget cutoffs retain pending enables, earlier reads and active transfer
cursors. At 4,096 work items, the capacity case contains 49 decoded states,
one boundary read and 4,046 DMA bytes, with no premature execution of its cached
opcode. Two module counters separately establish the physical ROM-read order,
absence of opcode refetch and exact cancellation after the CPU read before
any DMA source access. These controls supplement native after-capture
cancellation and the existing malformed-input and partial-transfer coverage.

Twenty-six structurally valid native forgeries reject altered cached values
and producers, future RAM witnesses, unconsumed or substituted opcodes,
invented reads, pending-trigger/cursor mismatches, orphan pool entries, changed
late operands, IRQ/RTI cache lifetimes, mode/HDMA retention and false block-move
prefetches. Four SDK-converted structural probes reject a second boundary
read, an invented write, an out-of-range byte and a negative pool index. The
existing 47-group stack-DMA matrix and its 32 semantic controls now use the
same retained-byte owner instead of the superseded post-transfer equality
check.

The final source lane passed 37 files / 300 tests in 79.97 s
(`.cache/sfc-prefetch-final-source.log`). Typecheck/lint passed in 5.398 s
(`.cache/sfc-prefetch-final-static.log`), and discovery found all 1,110 test
files exactly once (`.cache/sfc-prefetch-test-discovery.log`). The runtime and
packaged-skill build passed in 11.273 s, followed by artifact preparation in
4.48 s (`.cache/sfc-prefetch-final-build.log`,
`.cache/sfc-prefetch-final-prepare.log`).

With runtime, source and shared oracles unchanged during execution, the rebuilt
public lane passed 16 files / 23 tests and 398 workflow groups in 632.51 s
(`.cache/sfc-prefetch-final-public.log`). It includes all 29 new groups and
the complete preceding 369-group interrupt/RAM/call/transfer/Evidence scope.
Actual CLI/default-SDK delivery preserved full results and complete retained
output at the default receive limit. Seven MCP schema checks validated the
advertised and generated catalogs; the new converted-schema probes and native
semantic forgeries verified their separate structural and cross-record rules.

This model follows primary ares implementations of
[CPU bus accesses](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/memory.cpp),
[pending DMA](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/timing.cpp)
and [interrupt admission](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/cpu.cpp).
Interrupt and HDMA inputs remain caller-qualified static assumptions; no
master-clock sampling time, emulator/hardware execution, real-game compatibility,
fresh isolated installation or complete package-gate receipt is inferred.

## SFC / SNES ordinary trailing writes before MDMA

`scripts/verify-package-snes-dma-grace.mjs` shares 39 literal workflows between
native capture, actual CLI/default-SDK delivery in
`tests/acceptance/applications/snesDmaGrace.test.ts` and the maintained SFC
package hook. It imports no production decoder, address resolver or DMA planner.
The before control stops on its first absolute word store and discovers no
post-transfer RAM call (`.cache/sfc-dma-grace-before.log`).

A later scalar CPU write following a possible nonzero MDMAEN write consumes
the pending CPU step and completes through its bus owner. The trigger retains
that actual `grace_write`; the active cursor starts after its effects without
reading a successor opcode first. Known-zero enables remain ordinary writes.
Word STA/STX/STY and high-first word RMW therefore use fresh post-transfer RAM
code, while the last-write byte-RMW control still executes its old retained
STP. HDMAEN changes precede DMA planning, including an initially unknown HDMAEN
made zero by the high store byte. Unqualified HDMA, unknown channel masks and
unknown indexed-RMW results preserve their actual later writes and unresolved
transfer facts instead of a fabricated continuation.

The 31 programs cover absolute/long/indexed/direct/indirect/stack-relative
stores, STX/STY/STZ, zero enables, known and unknown operand widths, TSB/TRB and
indexed INC. Existing incoming WRAM pointer facts exclude I/O without a bus
read; an I/O-capable unknown width retains `dma-width` before pointer/operand
reads or writes. A long-store checkpoint authenticates all four instruction
bytes. The original common-width WRAM-indirection oracle remains unchanged,
including its pointer counts and optional high write. NMI, both IRQ mask
hypotheses and HDMA consume fresh RAM after transfer; intact caller returns
and frame-free returns after SP pivots retain separate proofs.

Seven cutoff workflows preserve the completed CPU write, active cursor and
later calls/returns. At 4,096 work items, 46 decoded states precede 4,050 DMA
bytes, with no boundary read or premature successor fetch. Two new module
counters independently establish the DMA-before-opcode order and exact
cancellation after the first DMA source read without fetching that opcode.
The earlier final-write counter controls remain in the same module.

Twenty-two structurally valid native mutations reject changed later-write
addresses, values, sources, width/position, missing bus effects, incorrect
pending/active facts, stale RAM code, invented byte-RMW grace writes, altered
mode sources, interrupt dummy bytes and HDMA operand witnesses. Four converted
schema probes reject out-of-range values/addresses/positions and a fifth
checkpoint instruction byte. Actual files, roots, budgets, SHA-256 identities
and complete retained graphs remain verified by the shared oracle.

The final source lane passed 37 files / 303 tests in 82.58 s
(`.cache/sfc-dma-grace-final-source.log`). Typecheck/lint passed in 15.328 s
(`.cache/sfc-dma-grace-final-static.log`), and discovery found all 1,111 files
exactly once (`.cache/sfc-dma-grace-test-discovery.log`). The runtime and
packaged-skill build passed in 12.097 s, followed by artifact preparation in
4.716 s (`.cache/sfc-dma-grace-final-build.log`,
`.cache/sfc-dma-grace-final-prepare.log`).

The rebuilt public lane passed 18 files / 25 tests and 444 workflow groups in
744.56 s (`.cache/sfc-dma-grace-final-public.log`), with source, shared oracles
and runtime unchanged throughout execution. This includes all 39 new groups,
the preceding 398-group interrupt/RAM/call/transfer/Evidence scope and all seven
unchanged data-indirection groups. Actual CLI/default-SDK delivery retained
complete output and default-limit recovery. The four new converted-schema
probes passed, and seven MCP checks validated the canonical and generated
nonrecursive catalogs.

The ordering follows primary ares
[word-store implementations](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-write.cpp),
[RMW implementations](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-modify.cpp)
and [pending-DMA handling](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/timing.cpp).
These are conditional static derivations from authored cartridges and qualified
events. No emulator/hardware execution, master-clock timing, whole-game
compatibility, isolated installation or complete package-gate receipt is claimed.

## SFC / SNES partial-SP native-style stack verification

`scripts/verify-package-snes-relative-stack.mjs` shares 37 literal workflows
between native file capture, actual CLI/default-SDK delivery in
`tests/acceptance/applications/snesRelativeStack.test.ts` and the maintained
package hook. Its 29 authored programs and eight work cutoffs import no
production decoder, stack/address planner or mapper. The initial PEA/RTS
control, captured before the cases were split from the stack-return oracle,
loses the `$808100` target with a partial `xE` SP
(`.cache/sfc-relative-native-before.log`).

Partial SP now qualifies native-style emulation movement only when every bus
access stays in page 01. For `n` pushes the minimum compatible low byte must
be at least `n-1`; for `n` pulls the maximum must be at most `255-n`. The final
high-byte adjustment alone proves no read. The existing opaque byte chain and
complete frames remain available without a selected physical SP or fabricated
RAM push witness. Possible crossings, native/unknown E and lost ownership keep
their explicit boundaries. Late RAM call operands still require disjoint
prefix footprints; indirect tables are read after push invalidations.

The literal cases cover PEA/PER/PEI and raw RTI/RTL targets, D/DBR and program
bank transport, JSL/RTL frames, caller trampolines, unknown saved data and
NMI/IRQ/BRK/COP handlers copied to RAM. Handlers save D/DBR, select the handler
bank, call a RAM child, restore registers and RTI. C/V and I/D are restored;
the source N flag stays explicitly unknown. Cases distinguish a last write
at `$0100` from a subsequent native pull through `$0200`, preserve possible
late-operand aliases, retire a table writer overwritten by possible pushes,
and reject revival of an older frame after resetting SP to equal partial bits.
Cutoffs before/after PEA, JSL, RTL and RTI retain only examined effects and
pending successors. The existing 72-workflow SP oracle now requires a fresh
opaque JSL frame when recovered emulation SP is `$01EE` or `$01EF`, while the
earlier unknown-width PHA retains no byte/frame ownership.

An independent model constructs literal full-word and page-wrapped bus
sequences for all 6,305 nonconcrete eight-bit SP products, one-to-four bytes,
both directions and both stack styles. It checks complete qualification,
common final bits and the absence of selected addresses; the producer uses
constant-time bit bounds. Twenty structurally valid semantic mutations reject
wrong byte values, invented physical positions, discarded or revived frames,
stale table writers and fabricated restored registers. The discovered frontier
projection gap is also closed: each blocked state owns one exact record, with
its original address, reason, message and source bytes. Changed, duplicate or
missing projections are rejected by the native report guard.

The final source lane passed 41 files / 313 tests in 109.14 s
(`.cache/sfc-relative-native-final-source.log`). The 37-workflow/20-mutation
native control and exhaustive movement model passed together in 8.66 s
(`.cache/sfc-relative-native-final-controls.log`). The updated 72-workflow SP
oracle passed its final native rerun in 6.81 s
(`.cache/sfc-relative-native-pointer-control.log`). Typecheck/lint passed in
5.692 s, runtime/packaged-skill build in 11.78 s and artifact preparation in
6.134 s (`.cache/sfc-relative-native-final-static.log`,
`.cache/sfc-relative-native-final-build.log`,
`.cache/sfc-relative-native-final-prepare.log`). Discovery assigned all 1,120
test files exactly once (`.cache/sfc-relative-native-test-discovery.log`).

The rebuilt public lane passed 16 files / 23 tests and 494 workflow groups
in 778.92 s (`.cache/sfc-relative-native-final-public.log`). It covers all 37
new groups, the preceding 353-group opaque-alias scope, and discovery,
late-prefix and interleaved-call regressions. All eight existing converted-SDK
rejection probes and seven global MCP schema/catalog checks passed. Named
contracts, complete CLI/default-SDK Evidence/text parity and retained capacity
recovery remain verified. All 3,813 frozen runtime, source and shared-oracle
files stayed unchanged during the run. This is a focused public receipt,
without an isolated installation or a complete package-gate rerun.

The movement rules follow the primary ares
[stack helpers](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/memory.cpp),
[data-stack instructions](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp)
and [call/return instructions](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-pc.cpp).
These are conditional static derivations from authored cartridges and qualified
events, without emulator/hardware execution, clock timing, whole-game or
complete package-gate claims.

## SFC / SNES correlated stack-pointer verification

The relative-stack oracle now shares 57 literal workflows: 39 programs and 18
before/after budget cutoffs. Ten added programs reproduce repeated JSL/RTL,
same-common-bit convergence, native unknown-width count spreads, fresh versus
retired RAM pointer writers, correlated NMI/IRQ/BRK/COP handlers and MDMA/HDMA
copies that enable RAM calls. The prior actual-CLI repeated-call control
followed the first RTL and lost the second return. The fresh native before
control fails on the same second continuation
(`.cache/sfc-sp-domain-before.log`).

`sp_domain` owns additional modular SP candidate geometry at the producing
boundary. Known-mode translations and contiguous count spreads retain these
correlations while `sp_bits` remains the common-bit projection and `sp_value`
remains the singleton. Page-01 and bank-zero word domains have distinct width
semantics. Equal common bits with different candidate geometry cannot merge;
producer origins remain separate witnesses. Representation-incompatible mode
unions widen conservatively. Domain facts cannot grant saved-byte ownership or
resurrect a previously invalidated RAM writer.

The new handler cases save D/DBR, call a RAM child, restore registers and RTI;
C/V, N/Z and I/D retain their saved values. MDMA/HDMA copies preserve the active
SP domain and allow a fresh RAM child call before the original RTL. Count
spreads can retain an SP domain with no additional common bits and a
`page_01_domain` footprint wider than four bus positions. Fresh pointer writers
outside that footprint survive; writers retired by earlier unknown pushes
stay unavailable after XCE narrows SP. Added cutoffs bracket JSL, RTL, RTI,
MDMA and HDMA while these domains are live.

An independent literal model checks all 65,536 eight-bit mask/offset pairs,
exact membership and common bits, and restoration after balanced movement.
Representative page/word spreads cover native translation, wrap and count
joins. Production queries use bounded mask/range arithmetic without enumerating
SP values. Thirty-two structurally valid semantic mutations reject stale
pointers, root-invented domains, changed geometry/origins, lost correlations,
wrong mode projection, discarded saved frames and altered frontier projections.
Actual CLI/default-SDK delivery also probes eight structural corruptions for
each SP-domain width through the advertised named output contract.

The existing 36-workflow stack-footprint oracle requires the exact
`[$1800,$1901)` write footprint after an uncertain PLP and PHA/PHX; widening the
pointer to common bits previously included `[$17FF,$1A00)`. The 72-workflow SP
oracle now bounds its unknown-width loop at 256 work items and requires a
pending SP domain for exactly `$00F0..$0170` after 128 pushes. It checks actual
bounded progress rather than depending on early convergence after losing SP
precision. The shared footprint owner emits equivalent contiguous translated
sets as ranges and retains sparse/wrapping domains.

The final source lane passed 42 files / 315 tests in 102.90 s
(`.cache/sfc-sp-domain-final-source.log`), including cancellation after large
interrupt/RTI and HDMA schedules. Typecheck/lint passed in 13.554 s, the
runtime/packaged-skill build in 11.665 s and artifact preparation in 4.586 s
(`.cache/sfc-sp-domain-final-static.log`,
`.cache/sfc-sp-domain-final-build.log`,
`.cache/sfc-sp-domain-final-prepare.log`). Discovery assigned all 1,121 test
files exactly once (`.cache/sfc-sp-domain-test-discovery.log`).

The rebuilt public lane passed 17 files / 24 tests and all 550 workflow groups
in 818.81 s (`.cache/sfc-sp-domain-final-public.log`). It covers the 57-workflow
correlation oracle, the updated 36-workflow footprint and 72-workflow SP
oracles, and the interrupt/RAM/call/transfer/discovery regressions. All 24
converted-SDK rejection probes passed: 16 for the new SP-domain widths and
eight existing page-footprint probes. Seven global MCP checks validated the
canonical and generated nonrecursive schemas. Named contracts, complete
CLI/default-SDK Evidence/text parity and retained-capacity recovery passed.
All 4,524 frozen runtime, TypeScript source/test and shared JavaScript-oracle
files stayed unchanged (`.cache/sfc-sp-domain-public-integrity.json`).

These are conditional static derivations from authored cartridge bytes and
qualified events. No emulator/hardware execution, clock timing, whole-game
compatibility, isolated installation or complete package-gate coverage is
claimed.

## SFC / SNES correlated stack-read verification

`scripts/verify-package-snes-stack-reads.mjs` initially shared 41 literal workflows:
33 programs and eight before/after work cutoffs. Native file capture, actual
CLI/default-SDK delivery in `tests/acceptance/applications/snesStackReads.test.ts`
and the maintained package hook use the same oracle, which imports no
production decoder, address resolver, port owner or stack planner.

The unchanged CLI before control retains SP candidates `$20FF/$2100` but
mistakes `LDA $82,S` for a possible WMDATA read. Its real candidate addresses
are `$2181/$2182`; the phantom zero/one increment loses the following port
value and RAM callee at `$7E0700`
(`.cache/sfc-stack-read-domain-before-evidence.json`,
`.cache/sfc-stack-read-domain-before-summary.json`). The fresh native before
control fails on that same unexpected cursor widening
(`.cache/sfc-stack-reads-native-before.log`).

Stack-relative data/pointer reads and fixed/unknown-width native pulls now
query the complete canonical SP candidate domain against the inverted physical
word read span. A bounded query examines only the instruction's bus positions,
without enumerating possible SP values or selecting missing bytes. Common-bit
projections still supply conservative ordinary write envelopes; this change
refines read-side WMDATA admission. True possibilities retain zero/one cursor
increments, including second-byte-only and unknown-width cases. Disjoint reads
preserve the cursor for CPU copies or ROM-to-WMDATA MDMA/HDMA copies of RAM
code, without weakening the existing WRAM bus exclusions.

Literal cases cover ordinary and indirect stack-relative operands, byte/word
and optional high bytes, raw/partial status and D/DBR/index pulls, and native
`$FFFF/$0000` wrap with no additional common SP bits. Unlocated RTS/RTL/RTI
remain unresolved without fabricated saved bytes or targets. RAM NMI/IRQ and
BRK/COP handlers pivot SP, preserve the disjoint port cursor, copy/call a fresh
RAM child and restore a raw RTI target. The earlier interrupt frame remains
retired even after its numerical SP is restored; the child owns its fresh
frame. DMA/HDMA cases require the exact original ROM read, data-derived RAM
write and actual port event. Cutoffs bracket scalar reads, unknown-width
pulls, a RAM handler read and the HDMA transfer byte.

Twelve structurally valid semantic mutations reject phantom cursor increments,
selected reads invented for unlocated operands/pointers/pulls, loss of a true
possible increment, discarded SP geometry, revival of a retired interrupt
frame and changed DMA/HDMA write values.

The exact original CLI control passed after rebuilding, with identical request
parameters and original SHA-256. Its cursor now stays at `$00600`, RAM `$7E0700`
decodes as RTL and frame 0 returns to `$808040`
(`.cache/sfc-stack-read-domain-after-evidence.json`,
`.cache/sfc-stack-read-domain-after-summary.json`). The native 41-workflow and
12-mutation control passed in 6.65 s
(`.cache/sfc-stack-reads-mutation-controls.log`). The final source lane passed
43 files / 316 tests in 106.13 s, including large interrupt/RTI and HDMA
cancellation checks (`.cache/sfc-stack-reads-final-source.log`). Typecheck/lint
passed in 15.033 s, runtime/packaged-skill build in 11.533 s and artifact
preparation in 4.922 s (`.cache/sfc-stack-reads-final-static.log`,
`.cache/sfc-stack-reads-final-build.log`,
`.cache/sfc-stack-reads-final-prepare.log`). Discovery assigned all 1,123 test
files exactly once (`.cache/sfc-stack-reads-test-discovery.log`).

The rebuilt public lane passed 13 files / 19 tests and all 395 workflow groups
in 622.21 s (`.cache/sfc-stack-reads-final-public.log`). The 41 new groups run
alongside data-read and data-indirection, partial-SP, native/opaque return,
hardware/software interrupt, WRAM-port and DMA/HDMA regressions. Seven global
MCP checks validated canonical and generated nonrecursive schemas; the 16
existing converted-SP-domain rejection probes also passed. Named contracts,
complete CLI/default-SDK Evidence/text parity and retained-capacity recovery
remain verified. All 4,528 frozen runtime, TypeScript source/test and shared
JavaScript-oracle files stayed unchanged
(`.cache/sfc-stack-reads-public-integrity.json`).

This is conditional static analysis from authored local cartridges and
qualified events; emulator/hardware
execution, whole-game compatibility, isolated installation and a complete
package-gate run remain unverified.

## SFC / SNES mandatory stack-port read verification

The shared stack-read oracle now retains 64 literal workflows: 50 programs
and 14 before/after budget cutoffs. It extends the preceding 41-group receipt
with mandatory word operands and indirect pointers, native pulls and unresolved
returns, SP pivots in RAM NMI/IRQ/BRK/COP handlers, and ROM-to-WMDATA MDMA/HDMA
copies after a definite cursor increment. The former pointer-first-possible
case is now a mandatory pointer read: both SP alternatives actually hit WMDATA.
The original scenarios and their genuine zero/one controls remain present.

The actual CLI before control has SP `$217E/$217F` and executes PLD. Its two
possible bus sequences are `$217F,$2180` and `$2180,$2181`, each reading WMDATA
once. The old zero/one increment loses the next known port byte and RAM callee
(`.cache/sfc-mandatory-port-before-evidence.json`,
`.cache/sfc-mandatory-port-before-summary.json`).

The port owner now distinguishes no read, possible zero/one and definite one.
A read span inverts only its architectural byte positions, then queries whether
any SP can hit the port and whether any SP lies outside every mandatory hit.
Optional high bytes participate in the possible set only. Range queries never
enumerate SP values. Scalar data and pointer phases stay separate, as do actual
selected reads and derived unlocated effects. A definite increment creates no
operand/pointer/return byte witness and cannot grant a missing or retired frame.
The common cursor transition also owns concrete reads, writes and uncertain
writes; the prior possible-read-only interface has been replaced throughout
the producers and proof replay.

Native word pulls retain the certain increment even when its byte position is
unknown. Optional-width pulls keep zero/one where their short alternative can
miss WMDATA. Unlocated RTS/RTL/RTI keep null targets and frames. A mandatory
pointer read can precede an unknown RAM write that loses code while retaining
the known cursor. RAM handlers still distinguish a fresh child's saved frame
from the raw RTI target after an SP pivot. MDMA/HDMA cases require the actual
ROM source, exact physical WRAM write and real port event at the post-read
cursor. Added cutoffs bracket mandatory scalar/native reads and the RAM handler.

An independent literal model covers all 6,561 low-byte known/unknown products,
fixed one-to-four-byte spans and optional suffixes, plus inverse word wrap and
non-I/O banks. It compares complete forward read counts to the three-state
classification. Twenty structurally valid semantic mutations reject missing,
optionalized or doubled definite increments, false promotion of a possible
read, invented byte positions, revived frames and altered transfer writes.

The exact original CLI control passed after rebuilding with identical request
parameters and SHA-256. The cursor advances from `$00600` to `$00601`, and a
subsequent real port read supplies the RTL copied to `$7E0700`. Its fresh frame
returns to `$808042`; the unlocated PLD retains no selected data reads and D
stays unknown (`.cache/sfc-mandatory-port-after-evidence.json`,
`.cache/sfc-mandatory-port-after-summary.json`). The 64-workflow/20-mutation
native control and independent model passed together in 8.57 s
(`.cache/sfc-mandatory-port-final-controls.log`). The final source lane passed
43 files / 317 tests in 88.17 s, including large interrupt/RTI, MDMA and HDMA
cancellation checks (`.cache/sfc-mandatory-port-final-source.log`).
Typecheck/lint passed in 14.089 s, runtime/packaged-skill build in 12.621 s and
artifact preparation in 7.19 s (`.cache/sfc-mandatory-port-final-static.log`,
`.cache/sfc-mandatory-port-final-build.log`,
`.cache/sfc-mandatory-port-final-prepare.log`). Discovery assigned all 1,123
test files exactly once (`.cache/sfc-mandatory-port-test-discovery.log`).

The rebuilt public lane passed 16 files / 22 tests and all 488 workflow groups
in 739.20 s (`.cache/sfc-mandatory-port-final-public.log`). The complete
64-workflow stack-read matrix runs alongside the preceding data, pointer,
return, hardware/software interrupt, WRAM-port and DMA/HDMA coverage, plus
stack-bus, block-move and interleaved-call consumers of the replaced internal
read interface. All seven global MCP schema/catalog checks and the 16 existing
converted-SP-domain rejection probes passed. Named contracts, complete
CLI/default-SDK Evidence/text parity and retained-capacity recovery remain
verified. All 4,528 frozen runtime, TypeScript source/test and shared
JavaScript-oracle files stayed unchanged
(`.cache/sfc-mandatory-port-public-integrity.json`).

These are conditional static derivations from authored local cartridges and
qualified events. Emulator/hardware execution, clock timing, whole-game
compatibility, isolated installation and a complete package gate remain
unverified.

## SFC / SNES bidirectional SP-copy value verification

The maintained `scripts/verify-package-snes-stack-conditions.mjs` oracle now has
53 literal-cartridge workflows: 42 programs and eleven work-limit stops. It
adds sixteen programs and five cutoffs to the conditional-copy matrix below,
with native-file/named-contract, actual CLI/default-SDK and package-hook consumers.
Expected bytes and CPU/WRAM targets remain independent of production planners.

Qualified SP facts refine still-live A/X/Y/D copies before control continuation.
Byte relations preserve hidden high-byte unknowns; word projection uses physical
page 01 before addition and retains translated/wrapped geometry. Register,
mode and SP knowledge closes to a fixed point without CPU effects, new frame
ownership or candidate enumeration. The domain lane compares all 6,561
emulation SP products at both copy widths and six offsets against concrete sums,
plus wrapped/transformed word geometry, closure idempotence, input immutability,
partial provenance and contradictory/missing copy relations.

New programs store recovered A/X/Y/D values into RAM pointers and call discovered
RAM children. They cover intervening pushes, byte increments, independent
overwrites, separate sibling values, partial bits stored/reloaded after copy
retirement, and native/emulation/common-E roots. Native and emulation NMI/IRQ
handlers dispatch through the derived pointer, return from a fresh nested call,
then match RTI to the suspended RAM routine and the outer caller. The emulation
page-boundary JSL/RTL case separately retains its known pointer and unresolved
return; it cannot borrow the successful page-contained case's frame identity.

Native semantic checks reject 34 structurally valid forgeries, including fourteen
new mutations of projected values, partial-bit provenance, RAM writers, pointer
targets, sibling data and return identity. Converted SDK checks retain the six
SP/copy probes and add four malformed partial-register probes.

The unchanged CLI control is `.cache/sfc-copy-values-control.smc`, SHA-256
`0cca732cce94a09a20753f342b58b7ca8ad4a896d6baa03fc68839efbb1d1fe6`.
Before the change, SP was already `$0A00` and A still had its live SP-plus-three
relationship, but A.low and the stored pointer stayed unknown. With identical
bytes, parameters and digest, A becomes `$0A03`, the pointer targets `$7F0A03`,
and the RAM child's RTL matches original frame 0 at `$808085`. SP is unchanged;
historical byte coordinates remain null and no physical stack writer is invented
(`.cache/sfc-copy-values-{before,after}-{evidence,summary}.json`).

The final source lane passed 56 files / 337 tests in 107.09 s, including native
file capture, cancellation, interrupt/RTI and DMA/HDMA regressions
(`.cache/sfc-copy-values-final-source.log`). Typecheck/lint passed in 14.052 s,
runtime/packaged-skill build in 14.743 s and artifact preparation in 4.736 s.
Discovery assigned all 1,145 test files exactly once
(`.cache/sfc-copy-values-final-static.log`,
`.cache/sfc-copy-values-final-build.log`,
`.cache/sfc-copy-values-final-prepare.log`,
`.cache/sfc-copy-values-discovery.log`).

The actual CLI/default-SDK lane passed sixteen files / twenty-two tests and all
628 workflow groups in 939.89 s (`.cache/sfc-copy-values-final-public.log`). It
includes the expanded 53-workflow matrix, seven global MCP schema/catalog
checks, ten converted-schema rejection probes and the preceding stack-value,
arithmetic/copy/unwind, mode, hardware/software interrupt and stack-bus/DMA
regressions. Default receive limits, complete CLI/structured/text Evidence
equality and authenticated retained recovery remain unchanged. All 4,636 frozen
runtime, source, test, oracle, configuration and catalog files stayed unchanged
(`.cache/sfc-copy-values-public-integrity.json`).

These are conditional static authored-cartridge checks. Real-game execution,
emulator/hardware timing, isolated installation, a complete package gate and
host/model tool selection remain outside this increment's verification scope.

## SFC / SNES conditional stack-pointer copy verification

The original conditional-copy increment introduced 32 literal-cartridge
workflows: 26 programs and six work-limit stops. The independent oracle
runs through native file capture and the named output contract, actual compiled
CLI/default-SDK delivery, and the SFC package hook. It imports no production
stack, branch, address or value planner into its expected results.

The programs qualify A/X/Y/D copies of SP through byte/word equality, inverse
zero and sign branches without executing TCS/TXS. They cover constant register
offsets, intervening pushes, translated candidate geometry across a byte boundary,
unknown E, separate sibling positions, unrelated constants, overwritten copies,
retired frames and later physical pushes. Located PEA bytes construct a RAM
indirect target; the discovered RAM child returns to the original caller.
Native/emulation NMI and IRQ handlers run in RAM, locate their saved status and
PC/PBR bytes, make a fresh nested call and return through RTI to the suspended
RAM routine. D/I and the original caller relationship remain independently checked.
Earlier opaque coordinates remain null while later pushes record actual writers.

Native semantic checks reject 20 structurally valid mutations of SP qualification,
copy offsets, source identities, RAM targets, historical coordinates and interrupt
return facts. The actual converted SDK schema rejects six malformed SP/copy facts.
The domain lane checks all 6,561 emulation SP bit products against three concrete
translated byte targets, word candidate geometry and copy widths/masks, mode
qualification and the absence of identity from unrelated equal values. Production
queries use bounded binary/domain constraints without enumerating physical SPs.

The unchanged CLI control is `.cache/sfc-stack-conditions-control.smc`, SHA-256
`f32268896a6f402b531404fce98fbfdaa61f82efc97131f23528ab4e6b8a5cdc`.
Before this increment, the copied A value was qualified but SP remained unknown;
absolute reads could not locate the saved PEA bytes and the RAM target was
unresolved. With the same input and parameters, the branch proves SP `$0100`,
the reads retain their original stack indices and values `$00/$0A`, the pointer
targets `$7F0A00`, and that RAM child's RTL matches frame 0 at `$8080CD`.
Historical stack coordinates stay null and no physical stack write is invented
(`.cache/sfc-stack-conditions-{before,after}-{evidence,summary}.json`).

The source lane passed 55 files / 333 tests in 103.30 s, including cancellation,
interrupt/RTI and DMA/HDMA regressions
(`.cache/sfc-stack-conditions-final-source.log`). The domain lane separately
passed all three tests in 1.31 s
(`.cache/sfc-stack-conditions-final-domain.log`). Typecheck/lint passed in
16.127 s, runtime/packaged-skill build in 11.481 s and artifact preparation in
5.189 s. Test discovery assigned all 1,144 files exactly once
(`.cache/sfc-stack-conditions-final-static.log`,
`.cache/sfc-stack-conditions-final-build.log`,
`.cache/sfc-stack-conditions-final-prepare.log`,
`.cache/sfc-stack-conditions-discovery.log`).

The public lane keeps the default SDK receive cap and requires complete
CLI/structured/text Evidence equality or authenticated retained recovery.
It passed all sixteen files / twenty-two tests and 607 workflow groups in
890.15 s (`.cache/sfc-stack-conditions-final-public.log`), including seven
global MCP schema/catalog checks and all six converted-SP/copy rejection
probes. The new matrix runs with the preceding located/relative stack-value,
arithmetic/copy/unwind, native/common-mode, hardware/software interrupt and
physical stack-bus/DMA coverage. All 4,635 frozen runtime, source, test, oracle,
configuration and catalog files remained unchanged
(`.cache/sfc-stack-conditions-public-integrity.json`).

These are conditional static authored-cartridge checks. Real games, emulator or
hardware execution, full package installation and host/model tool selection are
not established by this increment.

## SFC / SNES opaque stack-relative value verification

`scripts/verify-package-snes-relative-values.mjs` shares 26 literal workflows
between native file capture, actual CLI/default-SDK acceptance and the package
hook: twenty programs and six before/after work-budget cutoffs. The oracle
imports no production decoder, stack planner or memory helper. It saves known
bytes with a partial or unknown SP, reads `d,S` or `(d,S),Y`, and checks literal
RAM values, pointers, discovered code and exact call/RTI ancestry. Physical SP
and saved-byte coordinates stay unknown throughout those programs.

Coverage includes native/emulation/common-E reads, word operands, a high byte
at displacement 256, status bits and their producer, an ALU operand that restores
SP after discarding local saves, a pointer with only a known high byte, unknown Y,
NMI/IRQ handlers that construct and call RAM code, a complete 256-byte emulation
ring at offset zero, overflow retirement, possible emulation word/page crossings
and stack-relative store aliases. Native checks reject 22 structurally valid
semantic forgeries of byte identities, offsets, values, guessed physical
coordinates, return ancestry, RAM write provenance, partial status, duplicate
query reads and retired/crossing bytes. The actual SDK lane rejected eight
converted-schema probes for malformed relative witnesses.

`src/domain/snesRelativeValues.test.ts` independently compares all 6,561
emulation SP bit products against concrete word addition at offsets 0, 1, 2,
127, 128, 254, 255 and 256. It checks that a cached ancestry entry beyond a
shortened live segment grants no proof. This is a domain geometry check; the
shared native/public programs establish the real file-provider and adapter
behavior. The addressing facts follow WDC W65C816S datasheet sections 3.5.23–24
and 7.1, not an emulator or measured 5A22 timing.

`source: "stack-relative"` retains the original stack identity and word-relative
displacement with null physical coordinates. A pointer can retain a proved high
byte without inventing its low byte/address; complete relative bytes can resolve
an indexed operand even while `base_address` is null. Side-effect-free DMA width
queries reuse the same value/known-bit owner. In bank 00, a proved WRAM-only
destination therefore preserves unknown M and the possible high write without
splitting DMA-width modes or publishing extra reads. The before-fix regression
is `.cache/sfc-relative-values-width-query-before.log` and the focused repaired
result is `.cache/sfc-relative-values-width-query-after.log`.

The unchanged compiled CLI control and request are retained in
`.cache/sfc-relative-values-control.smc` and
`.cache/sfc-relative-values-control-input.json`, SHA-256
`8752acae9d1876c3fc27610a106d7e41f4b0e6011973b57fb13b1f0af75b5c00`.
Before this increment, the two relative LDA instructions have null SP and no
data-read/value witnesses; the copied RAM pointer stays unknown and `$7F0A00`
is not discovered (`.cache/sfc-relative-values-before-evidence.json`,
`.cache/sfc-relative-values-before-summary.json`).

The rebuilt CLI preserves those exact parameters and digest, proves the two
relative values as 0 / `$0A`, discovers `$7F0A00`, and follows the original
frame 0 back to `$80809D`. SP and saved-byte coordinates remain null and no
physical stack writer is added (`.cache/sfc-relative-values-after-evidence.json`,
`.cache/sfc-relative-values-after-summary.json`).

The final source lane passed 53 files / 329 tests in 103.92 s, including DMA,
large interrupt/RTI and HDMA cancellation
(`.cache/sfc-relative-values-final-source.log`). Typecheck/lint passed in
14.383 s, runtime/packaged-skill build in 12.693 s, artifact preparation in
4.539 s, and discovery assigned all 1,141 test files exactly once
(`.cache/sfc-relative-values-final-static.log`,
`.cache/sfc-relative-values-final-build.log`,
`.cache/sfc-relative-values-final-prepare.log`,
`.cache/sfc-relative-values-discovery.log`).

The actual CLI/default-SDK lane passed fifteen files / twenty-one tests in
813.59 s, covering 575 workflow groups and seven global MCP Schema checks
(`.cache/sfc-relative-values-final-public.log`). It includes the new relative
matrix, located-stack, SP arithmetic/copy/unwind, native/common-mode and
hardware/software interrupt regressions, and physical stack-bus/DMA
continuations. All eight converted-schema probes passed. Hash comparison
confirmed all 4,628 frozen runtime, source, test, oracle, configuration and
catalog files were unchanged throughout that run
(`.cache/sfc-relative-values-public-integrity.json`).

These are conditional static proofs from authored local cartridges and explicit
caller events. Real-game, emulator/hardware, timing, isolated installation and
a complete package gate remain unverified.

## SFC / SNES located opaque stack verification

`scripts/verify-package-snes-stack-binding.mjs` shares 36 literal workflows
between native file capture, actual CLI/default-SDK acceptance and the package
hook: 26 authored programs and ten before/after work-budget cutoffs. The oracle
imports no production decoder, stack planner or memory helper. It establishes
partial SP through ordinary cartridge instructions, then uses TSC, a low-byte
CMP branch and TCS without changing the original opaque byte/frame records.
The conditional SP-copy increment can establish the concrete position at that
branch, before the later TCS executes.

The matrix covers native/emulation and common-E RTL, RTS, NMI/IRQ handlers,
RTI status restoration, nested RAM calls, ordinary/relative/indirect/WRAM-port
reads, partial status pulls, direct execution of stack bytes, MVN copies into
RAM code, staged indexed-JSR pointer reads, MDMA data reads, HDMA descriptor
and indirect-table reads, and an opcode prefetched before DMA overwrites it.
Sibling SP constraints keep distinct locations for the same retained stack
identity. Retired bytes, same-value aliases, unrelated writes and an emulation
JSL/RTL page crossing retain their explicit boundaries.

`SnesStackView` owns current path position and bounded ancestry. Uncompleted
physical pushes leave the earlier segment anchored to the operation-start SP.
Located reads retain a `stack_index` and actual bus route; historical physical
coordinates stay null and no RAM write is fabricated. The ordered memory owner
uses the same view for data, instruction fetch and write aliases, with cached
ancestry bounded by current ownership. Copies create ordinary RAM write events
and never transfer frame identity. Saved partial status bits retain their
original producer. Public evidence advertises the new stack read/instruction
variants; replay verifies their temporal byte/position and authenticated prefetch.

The source matrix rejects 29 structurally valid semantic forgeries: wrong or
equal-value stack identities, locations and bus routes; fabricated historical
physical positions; missing reads; dropped witnesses; return/interrupt ancestry;
port increments; partial status; staged, MDMA and HDMA sources; cross-branch and
retired-byte borrowing; substitution of current RAM for an earlier opcode; and
an unavailable-fetch boundary that hides a known live stack instruction.
Staged sources also reject missing, earlier/later or borrowed creation phases
while preserving the separate operation-start coordinate witness.
The actual SDK lane also rejected nine converted-schema probes for missing
stack indexes/access routes, invalid physical offsets/values, stray RAM writer
fields, and data-only routes or nullable values used as instruction sources.

The unchanged compiled CLI control is retained in
`.cache/sfc-stack-binding-control.smc` and
`.cache/sfc-stack-binding-control-input.json`. Before this change, TCS proves
SP `$0000` while frame 0 still owns three opaque return bytes, but RTL reads
unknown RAM at `$0001..0003` and remains unresolved
(`.cache/sfc-stack-binding-before-evidence.json`,
`.cache/sfc-stack-binding-before-summary.json`). The rebuilt CLI keeps those
parameters and SHA-256
`51adf005ef77ffb89f60dfd875e51613548efb3e922f7c044eebc4ce83865e14`,
reads the three bytes with their original stack identities, and follows frame 0
back to `$808049`. Saved-byte coordinates remain null and no physical stack
write event is invented (`.cache/sfc-stack-binding-after-evidence.json`,
`.cache/sfc-stack-binding-after-summary.json`).

The final source lane passed 51 files / 327 tests in 110.80 s, including large
interrupt/RTI and HDMA cancellation (`.cache/sfc-stack-binding-final-source.log`).
Typecheck/lint passed in 14.715 s, runtime/packaged-skill build in 13.575 s,
artifact preparation in 4.838 s, and discovery assigned all 1,138 test files
exactly once (`.cache/sfc-stack-binding-final-static.log`,
`.cache/sfc-stack-binding-final-build.log`,
`.cache/sfc-stack-binding-final-prepare.log`,
`.cache/sfc-stack-binding-discovery.log`).

The actual CLI/default-SDK lane passed fourteen files / twenty tests in
826.83 s, covering 549 workflow groups and seven global MCP Schema checks
(`.cache/sfc-stack-binding-final-public.log`). It includes the new matrix,
SP arithmetic/copy/unwind, mode/native/relative/pointer/width-stack regressions,
hardware/software interrupts and physical stack-bus/DMA continuations. The nine
new converted-schema probes passed. Hash comparison confirmed all 4,623 frozen
runtime, source, test, oracle, configuration and catalog files were unchanged
throughout that run (`.cache/sfc-stack-binding-public-integrity.json`).

These are conditional static proofs for authored local cartridges and
caller-qualified events. Real-game, emulator/hardware and timing behavior,
isolated installation and a complete package gate remain unverified.

## SFC / SNES arithmetic stack-pointer copy verification

`scripts/verify-package-snes-stack-arithmetic.mjs` shares 49 literal workflows
between native file capture, actual CLI/default-SDK acceptance and the package
hook: 37 programs and twelve before/after budget cutoffs. Its oracle imports
no production ALU, translation or stack planner. It covers byte/word INC/DEC,
X/Y steps, input carry/borrow, constant RAM operands, neutral logical operands,
partial operand bytes, decimal known differences, unknown C/D/M/E, byte wrapping,
block-move counter/index updates and fixed-point convergence. Unknown M keeps
a word relationship only when both widths prove the same difference; otherwise
only their common low-byte relationship survives.

The instruction producer supplies a constant value translation separately from
result masks and flags. Binary ADC/SBC use incoming carry and constant operand
bits. Byte accumulator operations preserve hidden A.high; internal ALU carry
or known input/output low bytes can prove their signed word difference.
INC/DEC retain architectural C/V. Decimal alternatives use proved concrete
differences and join with binary alternatives only when those differences agree.
Register assignment applies this proof to an existing SP copy, never inventing
one from equal masks. Exact target SP values take precedence over wider geometry;
earlier opaque pushes acquire no fabricated physical writer or coordinate.

The matrix puts its code in WRAM bank 7F so broad bank-zero SP domains do not
overwrite the arithmetic program. Explicit MDMA/HDMA alias cases separately
retire saved bytes and frames. Transfer-created RAM children, native/emulation
NMI, native IRQ and COP handlers retain qualified calls and actual RTI status.
Emulation handlers return in the suspended program bank. Twelve cutoffs retain
examined arithmetic/transfer/return effects and pending successors exactly.

The native test rejects 24 semantic forgeries of offsets, widths, producer
origins, incoming carry, byte-wrap differences, decimal adjustment, block steps,
unknown-width joins, exact SP, retired frames and RTI status. The 49-workflow /
24-forgery control passed in 7.28 s
(`.cache/sfc-stack-arithmetic-forgery-controls.log`). The final source lane passed
50 files / 326 tests in 99.86 s, including large interrupt/RTI, MDMA and HDMA
cancellation (`.cache/sfc-stack-arithmetic-full-source.log`). It also checks
architectural C/V preservation after the final carry-proof refinement.

The unchanged CLI control copies `TSC; PHP; DEC; INC; TCS; RTL` into `$7E0900`.
The earlier DEC/INC loses the copy despite balanced arithmetic, so TCS retires
the four-byte segment and RTL is unresolved
(`.cache/sfc-stack-arithmetic-before-evidence.json`,
`.cache/sfc-stack-arithmetic-before-summary.json`). The rebuilt CLI accepts the
same parameters and unchanged digest. Its TCS discards only the local PHP byte,
retains frame 0 with all three opaque return bytes and follows RTL to `$808037`.
SP stays null and the skip performs no data reads
(`.cache/sfc-stack-arithmetic-after-evidence.json`,
`.cache/sfc-stack-arithmetic-after-summary.json`). Typecheck/lint passed in
15.591 s, runtime/packaged-skill build in 13.964 s and artifact preparation in
4.694 s. Discovery assigned all 1,136 test files exactly once
(`.cache/sfc-stack-arithmetic-final-static.log`,
`.cache/sfc-stack-arithmetic-final-build.log`,
`.cache/sfc-stack-arithmetic-final-prepare.log`,
`.cache/sfc-stack-arithmetic-discovery.log`). The compiled public lane passed
thirteen files / nineteen tests in 795.24 s, covering 513 workflow groups and
seven global MCP Schema checks (`.cache/sfc-stack-arithmetic-final-public.log`).
It includes the new arithmetic matrix, prior SP-copy and live-unwind matrices,
mode/native/relative/pointer/width regressions, hardware/software interrupts,
and physical stack-bus/DMA continuations. Existing converted output-schema
probes remained intact. Hash comparison confirmed all 4,562 frozen runtime,
source, test, oracle and configuration files were unchanged throughout the
public run (`.cache/sfc-stack-arithmetic-public-integrity.json`).

These are conditional static derivations from authored local cartridges and
caller-qualified events. Emulator/hardware execution, real-game compatibility,
isolated installation and a complete package gate remain unverified.

## SFC / SNES live stack unwind verification

`scripts/verify-package-snes-stack-unwind.mjs` shares 38 literal workflows
between native file capture, actual CLI/default-SDK acceptance and the package
hook: 28 programs and ten before/after budget cutoffs. Its oracle imports no
production stack or address planner. It covers multiple local saves, A/X and
concrete-pointer restoration, emulation page wrapping, native word underflow,
byte-X high-byte mismatches and lost native/emulation geometry. It also skips
one or two complete nested calls, consumes an entire frame, and partially
consumes then rewinds a physical frame without restoring its old identity.

Native and emulation NMI/IRQ/BRK/COP handlers discard their locals before RAM
subcalls and RTI. An unknown-I IRQ retains entered and masked paths. A handler
can abandon its own interrupt frame via RTL while retaining its actual I/D
effects, or a child can discard its call frame and execute RTI from the intact
interrupt ancestor. Abandoned call/interrupt continuations remain unresolved;
only the actual complete matching return proves its selected ancestor.
MDMA/HDMA create RAM children without changing SP-copy relationships. Aliases
that retain only local bytes, two PC bytes, or no live prefix cannot recover
older frames when TCS later restores the pointer.

`discardSnesStackPrefix` owns byte/frame retirement for ordinary pulls and
proved pointer movement. It follows at most the currently owned segment,
preserves complete remaining ancestors and keeps the unchanged-caller shortcut
for nested-return validation. Pointer movement reads no skipped stack bytes,
restores no status and retains exact candidate geometry when qualified. A
retired frame cannot return merely because the raw RAM target is still known.
The unused numeric-SP override of `clearSnesStackFacts` was removed; pointer
updates stay with their owner so copy relations cannot outlive a hidden pivot.

The native matrix rejects 22 semantic forgeries covering discarded-byte counts,
active heads and frames, candidate domains, copy offsets, physical projection,
ancestor parents, aliased ownership, constructed returns, interrupt status and
RTI frame selection. The final 38-workflow / 22-forgery control passed in 6.91 s
(`.cache/sfc-stack-unwind-final-controls.log`). The full source lane passed
49 files / 325 tests in 108.74 s, including large interrupt/RTI, MDMA and HDMA
cancellation (`.cache/sfc-stack-unwind-full-source.log`); it preceded the final
child-to-RTI scenario and its two additional mutation controls above.

The unchanged CLI control copies `TSC; PHP; TCS; RTL` into `$7E0900` and calls
it with partial native SP. Its earlier TCS discarded all four owned bytes and
RTL remained unresolved (`.cache/sfc-stack-unwind-before-evidence.json`,
`.cache/sfc-stack-unwind-before-summary.json`). The rebuilt CLI accepts the
same parameters and unchanged digest, discards just the local PHP byte and
retains the three-byte frame 0. RTL follows `$80802B`; SP and opaque byte
coordinates remain null, and TCS has no data reads
(`.cache/sfc-stack-unwind-after-evidence.json`,
`.cache/sfc-stack-unwind-after-summary.json`). Typecheck/lint passed in
14.097 s, runtime/packaged-skill build in 12.488 s and artifact preparation in
6.19 s. Discovery assigned all 1,134 test files exactly once
(`.cache/sfc-stack-unwind-final-static.log`,
`.cache/sfc-stack-unwind-final-build.log`,
`.cache/sfc-stack-unwind-final-prepare.log`,
`.cache/sfc-stack-unwind-discovery.log`). The compiled public lane passed twelve
files / eighteen tests in 615.85 s, covering 464 workflow groups and seven
global MCP Schema checks (`.cache/sfc-stack-unwind-final-public.log`). It includes
the new unwind matrix, the updated nonzero-copy-offset control, prior
mode/native/relative/pointer/width regressions, hardware/software interrupts,
and physical stack-bus/DMA continuations. Existing converted output-schema
probes remained intact. Hash comparison confirmed all 4,556 frozen runtime,
source, test, oracle and configuration files were unchanged throughout the
public run (`.cache/sfc-stack-unwind-public-integrity.json`).

These are conditional static derivations from authored local cartridges and
caller-qualified events. Emulator/hardware execution, real-game compatibility,
isolated installation and a complete package gate remain unverified.

## SFC / SNES hidden-high SP qualification verification

`scripts/verify-package-snes-high-stack.mjs` shares twenty-four workflows between
native capture, actual CLI/default-SDK delivery and the SFC package hook:
sixteen literal programs and eight work-limit cutoffs. Its oracle imports only
the cartridge fixture. High-only A witnesses participate in inverse SP
qualification and register projection through their actual high-byte mask;
current A.low cannot supply unwitnessed SP bits. Known SP.low from another copy
resolves carry/borrow, while masked modular-domain intersections retain partial
observations and mode geometry without enumerating physical addresses.

The programs qualify before or inside native NMI/IRQ/BRK/COP handlers, restore
a saved high relation, use only a sign observation, and locate SP from a
two-candidate page crossing without a low copy. The addressed read of an older
caller return byte supplies `$6B` to a WRAM child, which then returns through
its new call frame, RTI and the outer caller. Late qualification preserves null
historical caller/interrupt coordinates; only later physical pushes receive
addresses and actual write witnesses. Independent constants, word clobbers,
inconsistent high/low constraints and same-value aliases keep their boundaries.
CPX/CMP and successive immediate-BIT masks independently qualify the hidden high
byte; both NMI and IRQ reach the stack-derived RAM child. Eight cutoffs retain
qualification, the stack read, the RAM write and pending
child entry without claiming unexamined calls or returns.

Native checks reject twelve structurally valid changes to SP, slice identity,
read value/index, historical coordinates, frame models, masked values, excluded
edges and retired ownership. Four actual SDK probes cover the word-SP bound,
stack index, access route and mixed stack/RAM writer fields. Independent domain
checks recover every one of 65,536 native SP values from separately witnessed
high/low expressions with an unrelated A.low, alongside translated/wrapped
domains, partial source masks, mode alternatives, partial geometry, high-only
projection, provenance, input immutability and convergence. The existing 6,561
emulation bit-product checks remain.

The unchanged late-qualification CLI control is
`.cache/sfc-high-register-qualification-late.smc`, SHA-256
`6dadcd6a5e08512113555e4bf62956697c024e2526be6ff8c24ac11af7ad32dc`.
Its caller retains word SP in A and byte SP.low in X, changes A.low, then enters
NMI. CPX/CMP qualify X as `$00` and A as `$13AB`; only A.high has a live SP
relation. The four-byte interrupt offset makes current SP `$12FC`, rather than
the `$13A7` obtained by borrowing unrelated A.low. Before this increment, SP
stays unknown, the addressed `$1301` read has no value, and the `$7E1200` child
cannot be decoded. With the same bytes and parameters, the read derives `$6B`
from original stack index 2, the child decodes as RTL, RTI resumes the
RAM caller and its RTL follows frame 0 to `$80816C`. All seven older stack
coordinates stay null; only the later child call has physical writes. An early
qualification variant and an independent-constant negative control are retained
separately (`.cache/sfc-high-register-qualification-*-{before,after}{,-summary}.json`).
The baseline's three restored source files matched the exact hashes from the
previously verified runtime before rebuilding; new sources were restored before
the after run (`.cache/sfc-high-register-qualification-baseline-sources.json`).

The earlier CPX/CMP increment's source lane passed 59 files / 333 tests in 99.14 s, including the
new matrix, existing native/emulation, width/copy/binding regressions and large
DMA, BRK/RTI, NMI/IRQ and HDMA cancellation workflows
(`.cache/sfc-high-stack-full-source.log`). The focused native-forgery and domain
controls passed three files / fourteen tests in 9.75 s
(`.cache/sfc-high-stack-forgery-controls.log`). Typecheck/lint passed in 13.725 s,
runtime/packaged-skill build in 12.893 s, and all thirteen touched files passed
formatting checks.
Artifact preparation passed in 5.494 s, and discovery assigned all 1,153 test
files exactly once (`.cache/sfc-high-stack-final-{static,build,prepare}.log`,
`.cache/sfc-high-stack-discovery.log`). Current before/after controls also verify
unchanged ROM digests and exact parameters, retained unknown historical
coordinates and the absence of invented physical writers for earlier pushes
(`.cache/sfc-high-stack-behavior-control.json`).

That increment's actual CLI/default-SDK lane passed eight files / fourteen tests in 433.88 s:
247 workflow groups plus seven global MCP schema/catalog checks. It covers all
sixteen new workflows and four shape probes, existing inverse-copy, saved-copy,
high/low restoration, NMI/IRQ, fifteen pinned Gilyon slices and five reset-derived
hardware-test-ROM scenarios (`.cache/sfc-high-stack-final-public.log`,
`.cache/sfc-high-stack-final-public-report.json`). The new matrix completed in
73.765 s under its 180-second outer watchdog. Default SDK receive limits and
complete CLI/structured/text equality or authenticated retained recovery remain
unchanged. All 4,657 frozen runtime, source, test, oracle, configuration and
catalog files remained unchanged throughout that run
(`.cache/sfc-high-stack-public-integrity.json`).

These are conditional static derivations. Automatic delivery, device timing,
real-game/emulator/hardware execution and a complete package gate are not
established.

## SFC / SNES accumulator width verification

`scripts/verify-package-snes-accumulator-width.mjs` shares fourteen workflows
across native capture, actual CLI/default-SDK delivery and the package hook:
ten programs and four work-limit cutoffs. Literal outcomes cover all six
accumulator ASL/LSR/ROL/ROR/INC/DEC opcodes, two known-width controls, and RAM
NMI/IRQ handlers. Expected values import only the cartridge fixture, with
original ROM bytes, digests, roots and caller budgets checked on every call.

Unknown M now uses `accumulator-width` before a register RMW executes. Its
single authenticated opcode and both alternatives preserve incoming A, flags,
SP copies, event indices, RAM and any held MDMA opcode. Each child derives its
own high byte, carry, N/Z and value translation. The shared data classification
owns both access-width and accumulator-width admission and flag targets; the
old separate memory-width helper is removed. The shared scalar/accumulator ALU
now receives qualified widths, so its superseded unknown-width result join is removed.
Unknown carry and decimal mode retain their existing common-bit semantics.
At that increment, index steps and transfers retained their separate
value-to-width links; the later register-width increment below supersedes them.
Fixed-width XBA/TCD/TDC/TSC do not gain speculative M choices.

The literal programs spill the result, change to byte mode, exchange A/B and
write an opcode to RAM. Their word path produces RTL; byte siblings stop or
execute ROR then stop. RAM NMI/IRQ handlers return through their child and RTI
to the interrupted caller, restoring unknown saved M and the original Z while
keeping the handler's acquired A. Width selection cannot qualify an older P.
Independent byte/word INC controls establish both physical outcomes. Cutoffs
before/after the checkpoint and ALU child retain pending work without spilling
values or generating unexamined RAM code.

Native checks reject fourteen structurally valid changes to cause/flag/opcode,
premature values, missing width selection, borrowed high bytes, carry/N,
restored M/Z and RAM opcode provenance. Four converted SDK probes cover cause,
flag, byte bounds and encoding capacity. The MDMA prefetch matrix adds an
accumulator case and two ownership forgeries, retaining the old opcode even
after its RAM location is overwritten. The stack-arithmetic matrix preserves
both common translations and distinguishes word-return ownership from byte
wrap retirement; its formerly joined-width forgery now uses a valid but wrong
byte copy. That increment migrated its live-M forgery to TXA; the later
register-width increment replaces it with a fixed producer-width forgery.

Four unchanged actual CLI controls preserve their original artifacts and inputs
(`.cache/sfc-accumulator-width-{inc,asl,nmi,irq}-input.json`). Before this change,
each loses A.high bits and yields no RAM RTL return. The INC control SHA-256 is
`045d3d8788d22177b9084a313a1bc174ba75dd035b4ca13f0d7058d41a99fb7f`;
the NMI control is
`f3db6adb8d4e6585d27e61c7d6270249ca96dd85f56fe974787465c6a8d9d5ac`.
The before and after CLI runs completed with verified process lineage and no
descendants. Each unchanged ordinary control now returns through the generated
RAM RTL; both hardware-event controls return through child frame 3, RTI frame 1
and outer frame 0. RTI restores M=null, C=false and Z=true while the handler's
A.low=$6B survives. Caller inputs and effective parameters, including the
omitted/default 8,389,120-byte acquisition budget, match the baseline exactly
(`.cache/sfc-accumulator-width-behavior-control.json`). This separates explicit
caller choices from observed effective defaults.

The full source lane passed 64 files / 341 tests in 120.36 s, retaining large
MDMA, HDMA, BRK/RTI and NMI/IRQ cancellation coverage
(`.cache/sfc-accumulator-width-full-source.log`). Focused accumulator and stack
arithmetic checks passed two files / two tests covering 63 workflows and
38 semantic forgeries; the prefetch matrix passed its 31 workflows and
30 semantic forgeries. Typecheck/lint, build, preparation and documentation
checks passed, and discovery assigned all 1162 test files exactly once.

The actual compiled CLI/default-SDK lane passed 12 files / 18 tests in
471.61 s: 271 workflow groups and seven global schema checks, with no skips
(`.cache/sfc-accumulator-width-public-report.json`). It includes the unchanged
pinned Gilyon fifteen-slice and undisbeliever five-profile references, regular
NMI/IRQ/RTI, stack arithmetic, held opcodes, high-stack witnesses, scalar memory
width, flags, bit operations and arithmetic. The default SDK receive limit,
complete CLI/structured/text parity and authenticated retained recovery remain
unchanged. All 4686 runtime/source/test/configuration/control-input files stayed
identical across the cohort
(`.cache/sfc-accumulator-width-public-{inputs,integrity}.json`).

These remain conditional static proofs, with explicit interrupt schedules and
no hardware/emulator execution, automatic timing or whole-game pass claim.

## SFC / SNES scalar memory width verification

`scripts/verify-package-snes-memory-width.mjs` shares twelve workflows across
native capture, actual CLI/default-SDK delivery and the package hook: eight
literal programs and four work-limit cutoffs. Expected bytes and branches
import only the cartridge fixture. Every invocation preserves exact caller
inputs, roots, budgets, source digests and original file bytes.

Every scalar memory instruction with unknown M/X now qualifies its width
before pointer or operand reads and bus effects. `operand-width` replaces the
former DMA-only `dma-width` cause and applies to ordinary WRAM too. The same ISA
classification owns data reads/writes and their M/X dependency. Qualified byte
and word states retain actual spans and definite writes in separate RAM
versions. The old DMA-only preflight and its unused pointer preview are removed.
CMP/CPX/CPY consequently record fixed producer widths, without nullable widths
or live comparison `width_flag` links. This supersedes the joined operand and
comparison width behavior recorded in the earlier verification receipts below.

Two ROM comparisons start with A=$0100 and unknown M. Operand $0100 excludes
the C=false RAM call in both modes; operand $0200 admits it only in word mode,
with the actual high-byte read retained. A store writes $EA or $6BEA over RAM
whose next byte is STP; only the word sibling generates NOP/RTL and returns.
INC of $6AFF similarly preserves ROR/STP in byte mode and produces RTL in word
mode, with exact high-before-low write order. An indirect store reads its own
pointer in each qualified child. A read across $217F/$2180 increments the WRAM
port only in word mode and supplies the generated RTL's actual byte witness.

RAM NMI/IRQ handlers repeat the store case inside an interrupted caller. The
word child returns to RTI, which restores the original unknown M while keeping
handler RAM/register effects; the byte child stops. Frame ancestry and return
edges remain distinct. Another retained-opcode MDMA case in the prefetch matrix
keeps its original RAM opcode through the new checkpoint, even after DMA
replaces that byte; operands use current RAM and each child consumes the held
opcode once. Four memory-width cutoffs leave pending work before unexamined
pointer reads, data accesses and writes. Earlier mode, footprint, port,
arithmetic, comparison, saved-accumulator and stack-read oracles now check their
concrete width siblings instead of asserting a joined optional high access.

Native memory-width checks reject thirteen structurally valid changes to
checkpoint cause/flag/encoding, premature RAM effects, missing or invented
operand reads, definite writes, pointer witnesses, port advancement and saved
RTI width. The prefetch matrix adds two held-opcode ownership forgeries. Four
converted SDK probes cover the retired cause, invalid flag, byte range and
instruction-source capacity; comparison probes additionally reject nullable
producer width and the removed width-link field. Structural SDK validation
and runtime semantic replay remain separate checks. The default SDK receive
limit and full CLI/structured/text Evidence comparison are unchanged, including
authenticated retained recovery where required.

The full source lane passed 63 files / 340 tests in 109.53 s, including the
MDMA, HDMA, software-interrupt and NMI/IRQ cancellation checks
(`.cache/sfc-operand-width-full-source.log`). Typecheck/lint, runtime build,
test-artifact preparation and documentation checks passed; discovery assigned
all 1160 test files exactly once.

Four actual CLI before/after controls retain the same original ROMs and caller
parameters, including the same effective default acquisition budget of
8,389,120 bytes. The equal-comparison ROM, SHA-256
`35cabf454f151b130a22c6fa2b80edb40c88de2ca1de2a5585ac2cc2035d5d93`,
previously generated an impossible RAM RTL return; the qualified analysis
admits neither byte nor word C=false. The $0200 operand control retains its
valid word return and now includes the actual high operand read. Store and INC
controls each recover a previously unavailable word RTL return while preserving
their distinct stopping byte siblings. Exact byte witnesses and high-first
RMW order are checked. The receipt separates caller parameters from effective
defaults (`.cache/sfc-operand-width-behavior-control.json`); original files stay
unchanged and the control run finished with verified lineage and no descendants.

Actual compiled CLI/default-SDK verification covered 758 unique workflow groups
and seven global schema checks. The full 28-file / 34-test cohort completed in
1197.53 s with 27 files passing. Its one failure was an obsolete SDK probe
selector: all 25 operand-mode workflows completed, but no joined optional high
write remained to trigger the invalid-boolean check. The selector now uses a
definite word high write, preserving the rejection assertion and positive
oracle. That file passed its complete 25 workflows and SDK probe in a separate
one-file / one-test run of 66.49 s. No tests were skipped.

Both runs froze and verified all 4682 runtime/source/test/configuration and
control-input files. Between runs only the probe's acceptance test changed;
production runtime, catalog and shared oracle stayed identical
(`.cache/sfc-operand-width-public-{inputs,integrity,report}.json`,
`.cache/sfc-operand-width-sdk-probe-public-{inputs,integrity,report}.json`,
`.cache/sfc-operand-width-runtime-continuity.json`). The pinned Gilyon v1.4
fifteen-slice and undisbeliever HDMA/NMI/IRQ five-profile references also passed
with their original files, source qualification and static scope unchanged.

These are conditional static derivations using explicit interrupt schedules.
They do not establish hardware/emulator execution, automatic event timing,
whole-game compatibility, an isolated installation or the full package gate.

## SFC / SNES joint comparison verification

The receipts below precede scalar memory-width qualification. The section above
records the current access and fixed-comparison-width behavior.

`scripts/verify-package-snes-comparison.mjs` shares twenty-four workflows across
native capture, actual CLI/default-SDK delivery and the package hook: twenty
program/root profiles and four work-limit cutoffs. Its expected bytes and branches
import only the cartridge fixture, with exact inputs, roots, budgets, digests
and original ROM bytes checked on every invocation.

CMP/CPX/CPY C/N/Z share one operand snapshot and producer width in
`condition_compare`. Independent concrete byte/word subtraction truth sets
check both admitted input bits and derived flags, including partial operands,
wrapped sign and borrow. The production solver carries at most eight
carry/zero-prefix/sign states per bit, then follows viable transitions backward
to project input knowledge. Separate value sources have unique flag ownership;
at most eight width combinations participate, and monotone common-bit/flag
qualification reaches a fixed point without enumerating whole input words.
Nonzero comparison operands no longer use the separate value-zero predicate.
Ordinary value N/Z, BIT masks and block-counter tests retain their distinct
coverage, while partial comparison tests use the joint source.

Literal programs generate RAM RTL from comparison C in A/X/Y and a word
accumulator, or execute the same sequence in RAM NMI/IRQ handlers. RTI restores
caller C/N/Z while keeping the handler's acquired X bits; it clears both
current-register relation fields. CLC and REP C retire only comparison C, an
unrelated load preserves C, and immediate BIT can replace Z while retaining
the comparison's subtraction N and C. A partial RAM operand plus C=true/Z=false
establishes the last A bit without rewriting its earlier RAM/read witnesses;
C=false/Z=true excludes the contradictory continuation. Index truncation
retires an incompatible word source. Unknown M can qualify the old comparison
width using its mandatory low read alone; SEP retires the live link without
replaying high. A bounded indexed WRAM write preserves disjoint RAM code, and
a comparison-qualified zero MVN counter performs one byte and returns.

Four cutoffs stop after the compare, branch, RAM store or child call without
claiming unexamined returns. Native checks reject fourteen structurally valid
changes to comparison operand/register/origin/width ownership, old RAM facts,
retired flag links, duplicated Z ownership and RTI restoration. Six converted
SDK probes cover mask/register/origin/width bounds. A separate D-carrier
substitution passes the advertised shape and fails semantic producer
validation; D is a valid copied-value view, not an illegal register enum. The previous BIT forgery
now substitutes a valid ordinary zero test, preserving its semantic producer
check after the comparison representation changed.

The complete source lane passed 62 files / 339 tests in 126.62 s, including
the large MDMA, HDMA, BRK/RTI and NMI/IRQ cancellation workflows
(`.cache/sfc-compare-carry-full-source.log`). Focused compare/value/block tests
and both native forgery matrices passed five files / thirteen tests in 7.91 s
(`.cache/sfc-compare-carry-forgery-controls.log`).

Five unchanged CLI controls retain their original ROM digests and complete
effective parameters (`.cache/sfc-compare-carry-{cmp,cpx,cpy,nmi,irq}-input.json`,
`.cache/sfc-compare-carry-*-{before,after}{,-summary}.json`). Before the change,
each comparison branch leaves the RAM byte unknown and yields no followed
return. Afterward the same bytes establish `$6B`, decode `$7E0600` as RTL and
return through the actual child frame. The NMI control, SHA-256
`2cf59a0f575a14b235656bd0d85752f457c84bb906590ca6ca6000ec3cd2acec`,
and the IRQ control return through frames 2, 1 and 0; resumption restores
caller C=false and clears `condition_compare`, independently of the handler's
acquired X sign bit. The receipt distinguishes original caller fields from
unchanged defaults and verifies actual files
(`.cache/sfc-compare-carry-behavior-control.json`).

Typecheck/lint passed in 14.463 s, runtime/packaged-skill build in 11.517 s,
and artifact preparation in 4.692 s. Discovery assigned all 1,158 test files
exactly once, and all twenty-seven touched files passed formatting
(`.cache/sfc-compare-carry-{static,build,prepare,discovery}.log`).

The full compiled CLI/default-SDK run passed twelve files / eighteen tests in
530.67 s: 319 workflow groups plus seven global schema/catalog checks, with no
skips (`.cache/sfc-compare-carry-public.log`,
`.cache/sfc-compare-carry-public-report.json`). It includes the new comparisons,
prior value/BIT and width/status relations, SP qualification, NMI/IRQ, block
copies, bit operations and five pinned reset-derived hardware-test-ROM profiles.
All 4,670 pinned runtime, source, oracle, test, configuration and catalog files
remained unchanged throughout the run
(`.cache/sfc-compare-carry-public-integrity.json`).

Final fixture review changed the unknown-M operand from `$0100` to `$0200`
against A=`$0100`: the intended C=false word path is now feasible in the actual
ROM. Byte/word controls independently observe `[0]` with C=true and `[0,2]`
with C=false; only the latter reaches the RAM child. The high-byte forgery
matches that actual ROM byte but is still rejected for an unexamined optional
read. The corrected native matrix passed one file / one test in 6.03 s with all
fourteen semantic forgeries (`.cache/sfc-compare-carry-feasible-source-final.log`).
Its actual CLI/default-SDK matrix passed all twenty-four workflows and four
shape probes in 81.06 s, under the unchanged 180-second outer watchdog
(`.cache/sfc-compare-carry-feasible-public.log`,
`.cache/sfc-compare-carry-feasible-public-report.json`). These checks establish
321 distinct current workflow groups across the full and final focused runs.
Only the three fixture/verifier files changed between them; production runtime
and catalog bytes stayed identical, and all 4,670 final pinned files remained
unchanged during the focused run
(`.cache/sfc-compare-carry-runtime-continuity.json`,
`.cache/sfc-compare-carry-feasible-public-integrity.json`). Default SDK receive
limits, complete CLI/structured/text parity and authenticated retained recovery
remain unchanged.

These are conditional static derivations with caller-qualified interrupt
events. Only common acquired bits survive later flag replacement; arbitrary
historical ranges, operand aliases, RAM writeback, ADC/SBC carry/overflow
inversion, hardware scheduling, emulator/hardware execution and whole-game
compatibility are not established.

## SFC / SNES masked BIT and independent N verification

`scripts/verify-package-snes-bit-predicates.mjs` shares nineteen workflows across
native capture, actual CLI/default-SDK delivery and the package hook: sixteen
literal programs and three work-limit cutoffs. Expected bytes, addresses,
branch outcomes and return relationships use no production decoder or solver.
Inputs, ROM digests and original file bytes are checked for every invocation.

Immediate and memory BIT qualify zero and nonzero paths, including multi-bit
masks, partial RAM operands and a fully unknown operand's nonzero path. TSB/TRB bind the original operand while their
already-recorded writes keep their earlier knowledge. A separate unknown X
supplies N while BIT supplies A's Z; both branches then generate independent
RAM RTL instructions. Native NMI and IRQ call these children, return through
RTI and the outer call, and retain handler X bits alongside the caller's restored
N/Z. PLP/RTI clear current-value relations rather than rebinding saved flags.
An older byte N survives a later word BIT, and index truncation retires an
incompatible word N source. Unknown-M BIT can qualify word M using only its
mandatory low read; an explicit SEP retires the link, with no optional read
replay. Cutoffs preserve the examined predicates without unexamined RAM writes
or returns.

Native validation rejects ten structurally valid edits to predicate kind,
source register/width/origin, acquired X bits, operand writer facts, restored
status and RTI relations. Four actual SDK probes check the tagged mask/kind
and independent producer bounds. Domain tests compare masked and equality
constraints against concrete truth sets, including empty and unknown masks,
separate N/Z widths and shared versus retired mode links. The existing
high-stack matrix adds eight BIT workflows for NMI/IRQ qualification,
independent-constant rejection and four interrupted work boundaries.

The unchanged late-NMI CLI control is `.cache/sfc-bit-mask-late.smc`, SHA-256
`742a8736e948d2973d12f4e9afad2a69681c657cfb5133f0bc0440e7914cf3be`.
Before the change, successive BIT masks leave SP unknown, the addressed `$1301`
read has no value and there are no followed returns. With the same cartridge
and caller input, X qualifies the saved low byte and BIT qualifies A.high;
unrelated A.low stays unknown. Current SP becomes `$12FC`, the original saved
byte at stack index 2 supplies `$6B` to `$7E1200`, and child RTL, RTI and outer
RTL follow frames 2, 1 and 0. All seven earlier stack coordinates remain null.
The early-qualification control also returns, while an independent constant
still cannot locate SP (`.cache/sfc-bit-mask-{early,late,constant}-input.json`,
`.cache/sfc-bit-mask-*-{before,after}{,-summary}.json`). The receipt separates
original caller fields from unchanged effective defaults and verifies actual
file digests (`.cache/sfc-bit-mask-behavior-control.json`).

The complete SFC source run passed 60 files / 336 tests in 108.24 s, including
large DMA, HDMA and interrupt-loop cancellation checks
(`.cache/sfc-bit-mask-full-source.log`). The final focused run passed three
files / seven tests in 11.20 s after adding the fully unknown operand workflow
(`.cache/sfc-bit-mask-forgery-controls.log`). Typecheck/lint passed in 15.578 s,
runtime/packaged-skill build in 11.71 s, artifact preparation in 6.114 s, and
test discovery assigned all 1,155 files exactly once. All eighteen touched
files passed formatting (`.cache/sfc-bit-mask-static-final.log`,
`.cache/sfc-bit-mask-build.log`, `.cache/sfc-bit-mask-prepare.log`,
`.cache/sfc-bit-mask-discovery.log`).

The actual CLI/default-SDK run passed ten files / sixteen tests in 454.45 s:
277 workflow groups and seven global schema/catalog checks, with no skips
(`.cache/sfc-bit-mask-public.log`, `.cache/sfc-bit-mask-public-report.json`).
It covers both updated matrices, prior value and live-width relationships,
register/status transports, bit operations, NMI/IRQ, inverse SP copies and
the five pinned reset-derived hardware-test-ROM profiles. The nineteen-workflow
BIT matrix completed in 65.752 s; the expanded twenty-four-workflow high-stack
matrix completed in 103.616 s, both under their unchanged 180-second watchdogs.
Eight converted-output probes passed. Default SDK receive limits and complete
CLI/structured/text parity or authenticated retained recovery remain unchanged.
All 4,661 frozen runtime, source, test, oracle, configuration and catalog files
remained unchanged throughout the run
(`.cache/sfc-bit-mask-public-integrity.json`).

These are conditional static derivations, not emulator/hardware execution,
automatic interrupt scheduling or whole-game compatibility claims.

## SFC / SNES saved accumulator-high restoration verification

`scripts/verify-package-snes-accumulator-copy.mjs` now shares 35 workflows across
native capture, actual CLI/default-SDK delivery and the SFC package hook:
28 programs and seven work-limit cutoffs. It adds eleven programs and four
cutoffs to the preceding matrix below, using only literal bytes and the shared
cartridge fixture in its expected results.

A word PHA can save a surviving high-only SP relation while its low byte has
an unrelated value. A later word PLA restores that high relation through the
actual owned upper byte and the examined push source. TXA can then supply an
independently retained low copy and prove the earlier word relation again.
The same pull owner checks low and high byte positions separately, preserves
partial proofs, and joins compatible post-pull offsets. Independently pushed
halves can therefore restore a word through PLA or PLD/TDC without requiring
one original push pair. No historical register snapshot or new stack-byte
representation is added; saved values cannot restore retired frames.

The literal matrix covers direct saves, native NMI/IRQ/BRK/COP, a nested RAM
call, distinct PHX/word-PHA halves, PLD/TDC, offset mismatch, constant high
values and an external stack store. Every SP and historical stack coordinate
stays null across a multi-page native domain. The store invalidates the next
RAM fetch before PLA; no unexamined RTI is claimed. Four new cutoffs retain the
actual absence of a high proof after LDA, its restoration after PLA, translated
offset after RTI and the joined word after TXA.

Native validation rejects 25 semantic forgeries, adding thirteen saved-high,
origin, offset, source-byte, false join, constant and ownership mutations.
Sixteen converted-SDK shape probes cover both surviving and restored high
leaves. The domain lane adds high-only save/restore, separate-source joins,
mismatch, wrong-role/future/frame bytes, constants and input immutability,
while retaining the independent 65,536-SP join oracle and all 6,561 PLD
emulation bit-product checks.

The unchanged compiled CLI control is `.cache/sfc-saved-high-partial.smc`,
SHA-256 `923bf791607004bcd2ccb0d11bc31ff0070ea5d92be2c3cfbdd903664541accd`.
Its RAM routine retains SP.low in byte X and SP.high in A. An NMI handler saves
word A, overwrites it, pulls the saved word and executes RTI. Before the fix,
PLA drops the saved high relation, later TXA supplies only a byte copy, TCS
retires caller frame 0 and RTL stays unresolved. With the same bytes and
parameters, PLA restores A.high, RTI translates its offset, TXA joins the low
copy, TCS retains frame 0 and RTL returns to `$8080A2`. Physical SP, historical
coordinates and missing physical writers stay unknown. Uninterrupted and
full-copy saves are separate passing controls
(`.cache/sfc-saved-high-{none,partial,full}-{before,after}{,-summary}.json`).

The broad source run covered 58 files / 326 tests in 109.13 s. Fifty-seven files
and 325 tests passed; the earlier width oracle's MDMA count failed because word
PLA now restores the same high relation preserved by byte PLA. The updated
oracle requires one equivalent MDMA successor after SEP and two still-distinct
HDMA width successors, each carrying the actual high proof. It passed with the
accumulator and domain controls (four files / twelve tests in 14.60 s), including
all 25 accumulator and 21 width-stack mutations
(`.cache/sfc-saved-high-full-source.log`,
`.cache/sfc-saved-high-final-controls.log`). Typecheck/lint passed in 16.993 s;
all eleven touched files passed formatting checks.
Runtime/packaged-skill build passed in 13.063 s, artifact preparation in 4.690 s,
and discovery assigned all 1,151 test files exactly once
(`.cache/sfc-saved-high-final-{static,build,prepare}.log`,
`.cache/sfc-saved-high-discovery.log`). The current compiled before/after
receipts also preserve all three ROM digests and exact caller parameters
(`.cache/sfc-saved-high-behavior-control.json`).

The actual CLI/default-SDK lane passed ten files / sixteen tests in 463.57 s:
260 workflow groups plus seven global MCP schema/catalog checks. It includes
all 35 accumulator workflows and sixteen shape probes, saved-copy/width and
hardware/software interrupt regressions, MDMA/HDMA, fifteen pinned Gilyon slices
and five reset-derived hardware-test-ROM scenarios
(`.cache/sfc-saved-high-final-public.log`,
`.cache/sfc-saved-high-final-public-report.json`). The expanded 35-workflow test
took 109.762 s under its unchanged 120-second outer watchdog. Default SDK
receive limits and complete CLI/structured/text equality or authenticated
retained recovery are unchanged. All 4,653 frozen runtime, source, test, oracle,
configuration and catalog files stayed unchanged throughout the public run
(`.cache/sfc-saved-high-public-integrity.json`).

These are conditional static local-cartridge proofs. Automatic interrupt
delivery, hardware timing and real-game/emulator/hardware execution are not
established.

## SFC / SNES accumulator halves across RAM interrupt returns

The preceding `scripts/verify-package-snes-accumulator-copy.mjs` increment shared twenty literal workflows
between native capture, actual CLI/default-SDK delivery and the SFC package
hook: seventeen programs and three after-instruction work-limit cutoffs. Its
oracle imports only the cartridge fixture, without production decode, register,
stack or interrupt planners. Native partial SP spans multiple physical pages;
all current SP values and historical stack-byte coordinates stay null.

The RAM routine copies word SP into A, switches to byte mode, and is interrupted
before restoring SP. NMI/IRQ/BRK/COP handlers save A.low, change that byte, pull
the actual saved low byte and execute RTI. A.high's independent surviving
`a_high` relation joins the restored low copy only when their offsets agree
modulo 256. TCS then preserves the original three-byte JSL frame and RTL follows
its real continuation. Word saves, PHX-to-PLA, nested RAM calls, word identities
and compensated whole-page arithmetic exercise the same ownership boundary.
High-byte/unknown-width writes, independent constant saves, uncompensated page
movement and external stack aliases retain their conservative cutoffs. An
unknown-position external store also invalidates the next RAM fetch; the oracle
does not pretend its later PLA/RTI was examined.

Twelve structurally valid native forgeries test the high offset and origin,
lost or redundant witnesses, narrowed restored word, invented high relations,
constant-low reconstruction, page arithmetic, alias/frame resurrection and a
copy borrowed from another analysis root. Eight actual SDK schema probes cover
the optional high leaf's word width, required offset/origin, numeric bounds,
extra keys and explicit null. Native omission tests separately reject an own
undefined value. An independent domain oracle constructs physical bytes for
all 65,536 SP values of each compatible offset pair; incompatible pairs stop
once two different translations disprove a word relation. It also tests atomic
translation, word/page wrapping, written-half invalidation, input immutability,
convergence and provenance.

The unchanged compiled control is `.cache/sfc-a-high-byte.smc`, SHA-256
`fa8d8fa91ecf043e85d6e22f81fb561f50d2a110e84c80abb08377f0bd3b42cb`.
Before this change, the handler's byte LDA discarded A.high's relation. PLA
restored only a low copy, TCS retired frame 0, and RTL remained unresolved.
With the same ROM and parameters, the retained high witness combines with the
owned low pull; RTI preserves the full relation, TCS keeps frame 0, and RTL
returns to `$808084`. SP, saved-byte coordinates and missing physical writers
remain unknown (`.cache/sfc-a-high-byte-{before,after}{,-summary}.json`).

The broad source run covered 58 files / 324 tests in 107.10 s. Fifty-seven files
and 323 tests passed; the width-stack oracle's old MDMA convergence count failed
because byte PLA now retains A.high while word PLA replaces it. The corrected
oracle explicitly requires both histories and just one surviving high witness.
It passed with the accumulator and domain controls (three files / seven tests,
6.68 s), including the existing 21 width-stack semantic mutations and twelve
new accumulator mutations (`.cache/sfc-a-high-full-source.log`,
`.cache/sfc-a-high-width-controls.log`). Typecheck/lint passed in 13.588 s,
runtime/packaged-skill build in 2.071 s and artifact preparation in 4.682 s.
Discovery assigned all 1,151 test files exactly once
(`.cache/sfc-a-high-final-{static,build,prepare}.log`,
`.cache/sfc-a-high-discovery.log`).

The actual CLI/default-SDK lane passed ten files / sixteen tests in 424.64 s,
covering 245 workflow groups and seven global MCP schema/catalog checks. It
includes all twenty new workflows and eight shape probes, saved-copy and width
regressions, hardware/software interrupts, MDMA/HDMA, fifteen pinned Gilyon
reference slices and five reset-derived hardware-test-ROM scenarios
(`.cache/sfc-a-high-final-public.log`,
`.cache/sfc-a-high-final-public-report.json`). Default SDK limits and complete
CLI/structured/text equality or authenticated retained recovery are unchanged.
All 4,653 frozen runtime, source, test, oracle, configuration and catalog files
remained unchanged throughout that run
(`.cache/sfc-a-high-public-integrity.json`).

These checks establish conditional static analysis of authored local cartridges
and pinned public test ROMs. They do not measure interrupt timing, infer delivery
schedules or demonstrate real-game/emulator/hardware execution. Isolated
installation and a complete package gate were not run.

## SFC / SNES saved SP-copy restoration verification

`scripts/verify-package-snes-stack-copy.mjs` now maintains 73 literal workflows:
53 programs and twenty before/after work-limit cutoffs. It adds 23 programs and
ten cutoffs to the original matrix below. The same independent oracle runs
through native capture/named contracts, actual CLI/default-SDK delivery and the
SFC package hook, without production planner imports in its expected results.

PHA/PHX/PHY/PHD can preserve a dynamic SP relation while a register is changed.
PLA/PLX/PLY/PLD recover it only from their actual owned pull identities and the
earlier examined push's register/copy facts. The low byte must be the original
low byte, and a word relation requires the matching high byte. Cross-register
and cross-width pulls adjust the offset without selecting an unknown SP.
PLD's emulation page projection can add `$0100`; differing mode/page alternatives
retain only their common byte relation. No new historical snapshot or public
stack-byte representation is introduced.

New native/emulation/common-E programs preserve outer RAM calls through saved
registers, nested local saves, cross-bank calls, NMI/IRQ handlers and matched RTI.
Independent constants, high-only pulls, zero-extended native byte-X transfers
and retired bytes keep their boundaries. A physical same-value high-byte
overwrite separately proves the surviving byte relation and a raw return target
while its original caller frame stays retired. Unknown-position aliases retain
their existing conservative ownership cutoff.

Native semantic checks reject 38 structurally valid mutations, including
eighteen new saved-copy, push-origin, low/high-parent, width, offset and return
identity forgeries. Actual converted schemas retain the five copy-shape probes
and add two invalid/missing restored-copy origins. The domain lane compares
PLD offsets against concrete sums for all 6,561 emulation SP bit products and
native/emulation/unknown E, alongside register/count combinations, source/order
guards and input immutability.

The unchanged CLI control is `.cache/sfc-saved-copy-control.smc`, SHA-256
`4caf675f8e71e78ce666a6ecea893ef804e533f6e068ce49607ee9ca7c3c87dd`.
Its RAM routine executes TSC, saves A, changes A, pulls the saved word and uses
TCS. Before this increment, PLA restored only value bits, TCS retired the caller
and RTL stayed unresolved. With the same bytes, digest and parameters, PLA
restores the word SP relation, TCS preserves original frame 0, and RTL returns
to `$80805B`. SP and historical byte coordinates remain unknown, and no physical
stack writer is invented
(`.cache/sfc-saved-copy-{before,after}-{evidence,summary}.json`).

The complete source lane passed 57 files / 340 tests in 107.22 s, including
native capture, interrupt/RTI and HDMA cancellation
(`.cache/sfc-saved-copy-final-source.log`). The current native oracle and
domain checks also passed together in 11.90 s
(`.cache/sfc-saved-copy-final-controls.log`). Typecheck/lint passed in 15.149 s,
runtime/packaged-skill build in 12.837 s and artifact preparation in 5.554 s.
Discovery assigned all 1,146 test files exactly once
(`.cache/sfc-saved-copy-final-static.log`,
`.cache/sfc-saved-copy-final-build.log`,
`.cache/sfc-saved-copy-final-prepare.log`,
`.cache/sfc-saved-copy-discovery.log`).

The actual CLI/default-SDK lane passed sixteen files / twenty-two tests and all
661 workflow groups in 976.09 s (`.cache/sfc-saved-copy-final-public.log`),
including seven global MCP schema/catalog checks and all seven copy-shape/origin
probes. It runs the expanded saved-copy matrix with conditional/located/relative
stack values, arithmetic/unwind, mode, hardware/software interrupt and stack
bus/DMA regressions. All 4,639 frozen runtime, source, test, oracle, configuration
and catalog files remained unchanged
(`.cache/sfc-saved-copy-public-integrity.json`).

The 73-workflow public test completed in 193.379 s under its 240-second outer
watchdog; the original 40-workflow lane took about 103 seconds before expansion.
Default SDK receive
limits and complete CLI/structured/text Evidence equality or authenticated
retained recovery remain unchanged. These are conditional static authored
cartridge checks, without real-game/emulator/hardware, isolated installation,
full-package-gate or host/model-selection claims.

## SFC / SNES dynamic stack-pointer copy verification

The original `scripts/verify-package-snes-stack-copy.mjs` increment shared 40 literal workflows
between native file capture, actual CLI/default-SDK acceptance and the package
hook: 30 programs and ten before/after work-budget cutoffs. The receipt below
predates live stack unwinding: its nonzero-offset scenario now preserves the
intact caller under the newer checks above. Its oracle imports
no production decoder or stack planner. TSC/TCS, TSX/TXS, A/X/Y/D transfers,
balanced PHP/PLP, nested RAM calls, unknown E and XCE exercise dynamic copies
without selecting a physical SP. Native and emulation NMI/IRQ/BRK/COP handlers
call a RAM child, restore status with RTI and retain the outer RAM caller.
MDMA/HDMA create executable RAM children while preserving CPU copy relations.
Their saved-byte aliases still retire original ownership, even when TCS later
proves an unchanged current pointer. Independent equal-mask loads, byte TXS
outside the emulation page and nonzero copy offsets retain boundaries.
Separate controls cover native word copies in page 1F, a byte-X copy with
matching native page-00 high bits, and a native-to-emulation projection that
narrows the copy without reviving its retired frame.

`stack_pointer_copies` owns the distinct register = current SP + offset proof,
modulo a byte or word. Register writes retire affected copies; exact stack
translations change offsets. Emulation movement can retain only the low-byte
relationship, and XCE keeps word copies only when physical word SP is unchanged.
State convergence includes copy geometry separately from its producing witness.
TCS/TXS use only a zero-offset physical-equality proof to preserve existing
ownership and the exact candidate domain. The copy cannot revive retired bytes
or recover historical frame ownership after a local stack pivot.

The native matrix rejects 20 semantic forgeries of copy origins, offsets,
widths, candidate geometry, register clobbers, return identities, interrupt
ancestry, transfer effects and retired caller resurrection. The actual SDK
lane additionally rejects five structural changes after conversion, including
an eight-bit copy offset of 256; byte and word records advertise distinct
limits rather than relying only on native refinements.

The unchanged CLI control copies `TSC; TCS; RTL` into `$7E0900` and calls it
with native partial SP. Before the change, TCS retires its three-byte JSL frame
and RTL remains unresolved (`.cache/sfc-stack-copy-before-evidence.json`,
`.cache/sfc-stack-copy-before-summary.json`). The rebuilt CLI accepts the same
parameters and unchanged digest, preserves frame 0 with all three opaque bytes,
and follows RTL to `$808025`. SP and saved-byte coordinates remain null
(`.cache/sfc-stack-copy-after-evidence.json`,
`.cache/sfc-stack-copy-after-summary.json`). The source lane passed 48 files /
324 tests in 108.36 s, including large interrupt/RTI, MDMA and HDMA cancellation
(`.cache/sfc-stack-copy-full-source.log`). That source run preceded the final
three high-byte/projection scenarios. The strengthened 40-workflow / 20-forgery
matrix passed in 10.22 s (`.cache/sfc-stack-copy-final-controls.log`).

Typecheck/lint passed in 14.775 s, runtime/packaged-skill build in 13.183 s and
artifact preparation in 5.977 s. Discovery assigned all 1,132 test files exactly
once (`.cache/sfc-stack-copy-final-static.log`,
`.cache/sfc-stack-copy-final-build.log`,
`.cache/sfc-stack-copy-final-prepare.log`,
`.cache/sfc-stack-copy-discovery.log`). The compiled public lane passed eleven
files / seventeen tests in 617.06 s, covering 426 workflow groups and seven
global MCP Schema checks (`.cache/sfc-stack-copy-final-public.log`). It includes
the new copy matrix, prior mode/native/relative/pointer/width-stack regressions,
hardware/software interrupts, and physical stack-bus/DMA continuations. The five
new converted-schema probes and existing SP-domain, frame-model and stack-bus
structural controls all passed. Hash comparison confirmed all 4,552 frozen
runtime, source, test, oracle and configuration files were unchanged throughout
the public run (`.cache/sfc-stack-copy-public-integrity.json`).

These are conditional static derivations from authored local cartridges and
caller-qualified events. Emulator/hardware execution, real-game compatibility,
isolated installation and a complete package gate remain unverified.

## SFC / SNES compatible E-mode stack verification

`scripts/verify-package-snes-mode-stack.mjs` shares 36 literal workflows
between native file capture, actual CLI/default-SDK acceptance and the
maintained package hook: 26 programs and ten before/after budget cutoffs.
It imports no production decoder or stack/address planner. The programs
cover native/emulation XCE in both directions, page projection with changed
physical SP, sparse unlocated positions, status saves, nested ordinary and
indexed JSR/JSL, and common movement without selecting E. The shared-frame
case saves/restores P/D/DBR and calls through both direct and RAM-table targets.
A combined unknown-E/M/X A/X/Y prologue retains all four width outcomes.

Known-mode NMI/IRQ/BRK/COP handlers switch E twice, call RAM code and RTI;
a shared unknown-E caller also survives separate native/emulation NMI entries.
MDMA/HDMA create RAM children while preserving disjoint shared callers.
Possible saved-byte aliases still retire original identity, including a
same-value bank write that preserves two PC bytes for a constructed RTS.
An incompatible mode transition over still-unlocated saves can retain one top
status byte while retiring the incomplete interrupt frame and its older caller;
a later fresh child cannot revive them. Located physical or anchored bytes now
retain their source coordinates across page projection, while actual pulls
still determine return ownership. Three/four-byte RTI mismatches, discarded
E/SP correlations and independent equal-mask TCS replacements retain explicit
boundaries. A native saved status can remain
usable after SP projection makes its low-byte position wholly unknown.

For still-unlocated saves, the ownership rule compares compatible saved-slot
positions at XCE and retains only the intact top segment. Native-to-emulation
checks old word positions against page projection; the reverse checks new word
positions. Exact branch-located saves freeze their old coordinates when needed;
physical bytes retain their existing addresses.
Unknown E additionally requires shared SP geometry, so an abstract join cannot
invent an E/SP relationship. The common slot-footprint owner also excludes
disjoint CPU/port/MDMA/HDMA writes. Unlocated ordinary movement and JSR/JSL can
allocate `opaque-common` identities only after every access is WRAM-backed and
both initial/native-final SP domains stay page 01. These bounds prove
pointwise mode agreement and exclude wrapping; null addresses alone do not.
The frame model records its entry proof and remains immutable as E changes.

The native test rejects 24 semantic forgeries of active segment length,
frame identity, SP geometry, physical coordinates, model tags, saved-status
sources, parent frames, partial RTI targets, transfer aliases and retired
caller resurrection. Actual SDK conversion separately probes an invalid and
a missing common-frame model; those structural checks do not substitute for
the native derivation guards.

The original CLI control calls RAM RTL after XCE with every possible stack
byte still in page 01. The earlier implementation clears its three-byte
opaque frame and reports an unknown return
(`.cache/sfc-opaque-mode-before-evidence.json`,
`.cache/sfc-opaque-mode-before-summary.json`). The identical rebuilt request
and SHA-256 preserve that frame through native-to-emulation entry and prove
RTL to `$808025`; physical SP and opaque byte coordinates remain null
(`.cache/sfc-opaque-mode-after-evidence.json`,
`.cache/sfc-opaque-mode-after-summary.json`). The native matrix with indexed
JSR and all 24 forgeries passed in 6.57 s
(`.cache/sfc-opaque-mode-indexed-controls.log`).

The full source lane passed 47 files / 323 tests in 88.00 s, including existing
large interrupt/RTI, MDMA and HDMA cancellation
(`.cache/sfc-opaque-mode-final-source.log`). Its same-count common-call
fixture was then strengthened with indexed JSR in the focused native receipt
above. Runtime/packaged-skill build passed in 11.678 s and artifact preparation
in 4.811 s. Discovery assigned all 1,130 test files exactly once
(`.cache/sfc-opaque-mode-final-build.log`,
`.cache/sfc-opaque-mode-final-prepare.log`,
`.cache/sfc-opaque-mode-discovery.log`).

The compiled public lane passed eight files / fourteen tests in 453.89 s,
covering 314 workflow groups: the new matrix, native/relative/pointer and
width-stack regressions, hardware/software interrupts and seven global MCP
schema checks (`.cache/sfc-opaque-mode-final-public.log`). The actual SDK also
rejected sixteen existing SP-domain structural probes and the two new frame-
model probes. Hash comparison confirmed all 4,546 frozen runtime, source,
test, oracle and configuration files were unchanged throughout the public run
(`.cache/sfc-opaque-mode-public-integrity.json`).

These are conditional static derivations from authored cartridges and caller-
qualified events. Emulator/hardware execution, real-game compatibility,
isolated installation and a complete package gate remain unverified.

## SFC / SNES stack-width condition verification

`scripts/verify-package-snes-stack-width.mjs` shares 39 literal workflows
between native file capture, the actual CLI/default-SDK acceptance and the
maintained package hook: 25 programs and fourteen before/after budget cutoffs.
The oracle imports no production decoder or stack/address planner. It checks
PHA/PLA, PHX/PLX and PHY/PLY under opaque native, physical native and unknown-E
stacks; isolated pulls distinguish a complete old frame from a constructed
return. NMI/IRQ/BRK/COP handlers retain nested RAM calls and original RTI on
both M widths. A mixed A/X/Y prologue covers all four M/X combinations.
MDMA/HDMA supply RAM children after conditional saves. Known widths execute
without a checkpoint; missing SP and device-backed positions remain explicit.

A word PLA can read WMDATA while its byte alternative stops at `$217F`.
Their distinct cursor effects change which later port-copied RAM routine is
discovered. Cutoffs before/after both the width checkpoint and actual word
read retain pending work and exact examined effects. In the prefetched RAM
case, MDMA changes a captured PHA opcode to NOP: both width children still
execute the captured PHA, then restore their original caller. The checkpoint
preserves the prefetch witness until a child actually executes.

The native service test rejects 21 semantic forgeries covering wrong flags,
causes and opcode sources, premature stack effects, false branch admissions,
incorrect SP/count origins, invented physical bytes, missed/false returns,
interrupt identities, index high bytes, transfer-written code, WRAM-port
read/cursor effects and prefetch consumption. Converted schemas are structural
contracts; these native guards supply separate derivation checks.

The original CLI control has a CPU-copied PHA/PLA/RTL routine at `$7E0900`,
native SP `$1F00..1FFF`, and M made unknown by a raw PLP. The earlier joined
movement discarded its complete JSL frame and reported an unresolved return
(`.cache/sfc-stack-width-before-evidence.json`,
`.cache/sfc-stack-width-before-summary.json`). The rebuilt CLI accepts the
identical request and unchanged SHA-256. A fact-preserving M checkpoint gives
one/two-byte saves and matching pulls; both RTL edges prove frame 0 and the
raw continuation `$80802B`. No physical SP or opaque saved-byte address is
selected (`.cache/sfc-stack-width-after-evidence.json`,
`.cache/sfc-stack-width-after-summary.json`).

The former MDMA-only stack-width predicate has been replaced by the instruction
owner's six-opcode M/X qualification, shared by production and proof replay.
Unknown-width decoded stack effects without this checkpoint are rejected.
The 72 pointer and 57 relative-stack inputs retain their malformed, boundary,
interruption, alias and work-limit scenarios. Their updated assertions check
actual byte/word paths rather than the superseded joined-count result. Stable
loops keep fixed widths across iterations; identical restored facts can share
a continuation. Repeated conditional widths no longer invent an independently
varying count on each push. The distinct-domain convergence fixture keeps M/X
qualified while carry selects two different sparse SP domains with equal
common bits. Existing model tests retain uncertain mode/count geometry.

The new 39-workflow/21-mutation control passed in 10.28 s, and the final source
lane passed 46 files / 322 tests in 121.86 s, including large interrupt/RTI,
MDMA and HDMA cancellation (`.cache/sfc-stack-width-complete-controls.log`,
`.cache/sfc-stack-width-final-source.log`). Typecheck/lint passed in 16.163 s,
runtime/packaged-skill build in 15.744 s and artifact preparation in 5.327 s.
Discovery assigned all 1,128 test files exactly once
(`.cache/sfc-stack-width-final-static.log`,
`.cache/sfc-stack-width-final-build.log`,
`.cache/sfc-stack-width-final-prepare.log`,
`.cache/sfc-stack-width-discovery.log`).

The rebuilt public lane passed 9 files / 15 tests and all 348 workflow groups
in 519.92 s (`.cache/sfc-stack-width-final-public.log`): the new matrix,
pointer/relative-stack and write-footprint regressions, stack-triggered MDMA,
prefetched opcodes, hardware/software interrupts and seven global MCP
schema/catalog checks. The 16 existing converted-SP-domain rejection probes
also passed. Named contracts, full CLI/default-SDK structured/text Evidence
parity and retained-capacity recovery remain verified. All 4,542 frozen
runtime, TypeScript source/test, shared JavaScript-oracle and configuration
files stayed unchanged (`.cache/sfc-stack-width-public-integrity.json`).

These are conditional static derivations from authored cartridges and caller-
qualified events. Emulator/hardware execution, real-game compatibility,
isolated installation and a complete package gate remain unverified.

## SFC / SNES native partial-SP return verification

`scripts/verify-package-snes-native-stack.mjs` shares 42 literal workflows
between native file capture, the actual CLI/default-SDK acceptance and the
maintained package hook: 32 programs and ten before/after budget cutoffs.
The oracle imports no production decoder, address mapper or stack planner.
It checks native JSR/RTS and JSL/RTL, nested RAM register saves, raw
PEA/PER/PEI/RTL/RTI targets, NMI/IRQ/BRK/COP handlers and HDMA-produced RAM
callees. CPU, WRAM-port, MDMA and HDMA aliases retire original frames while
preserving any intact top segment. Unknown SP/E, possible I/O, word underflow,
SP replacement, opaque mode changes and aliased late operands retain explicit
boundaries. A single push at `$0000/$0100` can wrap the unknown word SP and
still be recovered by its qualified pull without selecting an address.

The native service test additionally rejects 19 semantic forgeries: false
physical/emulation frame models and coordinates, saved bytes, missing or
misassigned return identity, incomplete native interrupt frames, wrong saved
B metadata, changed transfer-produced code, and retained aliases. Independent
domain checks cover 4,096 translated low-byte pairs and eight high-bit sparse
pairs against literal address sets, with physical page clipping and seventeen-
bit wrap. The pre-existing page-01 exhaustive footprint checks remain present.
Production intersections use at most three footprint constraints over seventeen
bits with bounded subtraction/carry state, never unknown-address enumeration.

The original CLI control has native SP `$1F00..1FFF` before a JSL to a
CPU-copied RTL at `$7E0900`. Every push position is WRAM, but the earlier
implementation discarded the saved frame and reported an unresolved return
(`.cache/sfc-native-relative-before-evidence.json`,
`.cache/sfc-native-relative-before-summary.json`). This extends previously
unqualified coverage. After rebuilding, the identical request and original
SHA-256 produce an `opaque-native` frame and a followed RTL to `$808019`.
All SP and physical saved-byte coordinates remain null
(`.cache/sfc-native-relative-after-evidence.json`,
`.cache/sfc-native-relative-after-summary.json`).

The focused model/native control passed four tests in 6.38 s. The final source
lane passed 45 files / 321 tests in 103.70 s, including existing large
interrupt/RTI, MDMA and HDMA cancellation checks
(`.cache/sfc-native-relative-last-controls.log`,
`.cache/sfc-native-relative-final-source.log`). Typecheck/lint passed in
14.397 s, runtime/packaged-skill build in 11.645 s and artifact preparation in
5.584 s. Discovery assigned all 1,126 test files exactly once
(`.cache/sfc-native-relative-final-static.log`,
`.cache/sfc-native-relative-final-build.log`,
`.cache/sfc-native-relative-final-prepare.log`,
`.cache/sfc-native-relative-discovery.log`).

The rebuilt public lane passed 10 files / 16 tests and all 295 workflow
groups in 474.33 s (`.cache/sfc-native-relative-final-public.log`). It includes
the new native matrix, page-01 and native-style partial stacks, partial-SP
write footprints, interleaved RAM calls, hardware/software interrupts,
MDMA/HDMA and seven global MCP schema/catalog checks. The 16 existing
converted-SP-domain rejection probes also passed. Named contracts, full
CLI/default-SDK structured/text Evidence parity and retained-capacity
recovery remain verified. All 4,538 frozen runtime, TypeScript source/test,
shared JavaScript-oracle and toolchain/configuration files stayed unchanged
(`.cache/sfc-native-relative-public-integrity.json`).

These are conditional static derivations from authored cartridges and caller-
qualified events. Emulator/hardware execution, real-game compatibility,
isolated installation and a complete package gate remain unverified.

## SFC / SNES page-01 stack ring verification

`scripts/verify-package-snes-page-stack.mjs` shares 48 literal workflows
between native file capture, actual CLI/default-SDK delivery in
`tests/acceptance/applications/snesPageStack.test.ts` and the maintained package
hook. Its 38 programs and ten CPU/interrupt cutoffs import no production
decoder, address resolver or stack/footprint planner. The before control loses
the RAM continuation at `$010B` after an opaque emulation JSR with SP low bits
constrained to `x0` (`.cache/sfc-page-stack-before.log`).

Ordinary emulation pushes now preserve their exact eight-bit wrap domain.
Contiguous sets use one/two ranges; sparse wrapping sets use
`page_01_domain: { known_mask, offset, span }`, restricted to physical
`$0100..01FF`. The low-byte mask and offset fit eight bits. These initial cases
use spans bounded by four stack bus bytes; correlated SP count spreads now
also contribute to the span, with the byte-ring limit of 255 described above.
Simple products and nonwrapping domains
keep existing range/mask/domain forms. A clipped persistent-tree traversal
visits retained witnesses and shares excluded branches, rather than enumerating
unknown destinations. Common membership/intersection queries own the same
meaning for memory, protected stack aliases and late call operands. Fully
unknown low bits still cover the entire page; native/possible-I/O fallbacks
and protected-frame admission remain unchanged.

An independent domain check covers all 6,561 eight-bit known/unknown products
and one-to-four push rings. Literal decrement/wrap enumeration supplies the
expected byte sets; production code never enumerates compatible SP values.
It checks exact membership, other-page exclusion, canonical records and at
most two page ranges/domains. The earlier 16-bit/mode/suffix check now requires
exact sets even for emulation wrap. A tree check retains the same low-byte
patterns in other pages/banks and verifies immutable sibling paths.

Programs cover sparse holes, split boundary ranges, nonwrapping forms, fully
unknown SP, RAM pointers and pointer/code aliases, WRAM-port reads, MDMA/HDMA
code copies, fresh native calls and unknown E. NMI/IRQ/BRK/COP handlers use a
RAM JSR/RTS before RTI, restoring their original mask/decimal state and proving
the intact opaque interrupt frame. Possible overwritten operands and targets
remain unresolved. No physical push address or native frame is fabricated.
Cutoffs before/after JSR, before/after interrupt entry and before RTI retain
exact examined coverage, pending work and frame counts without unexecuted
returns. Thirty-five structurally valid native mutations reject wrong domains,
lost wrap pieces, unbounded other-page effects, invented writes, lost SP/port
facts, wrong interrupt identity and stale pointer/transfer witnesses. Eight
actual converted-SDK probes reject out-of-range fields, missing/extra domain
members and ambiguous mixed invalidation shapes.

The opaque-alias extension reproduces a second loss of `$010B`: after a
partial-SP JSR, a callee's disjoint `$0128` store used to retire the entire
opaque segment (`.cache/sfc-opaque-alias-before.log`). Each still-owned opaque
byte now intersects the write footprint with its current-SP-relative possible
page-01 positions. The first possible alias and all older bytes still lose
ownership; a disjoint write preserves the segment without inventing a concrete
SP, physical byte, or new frame. Direct ranges/products terminate immediately;
translated intersections partition only the CPU's 256-byte stack page.

Eighteen added programs cover CPU stores, bounded index ranges, sparse and
translated WRAM-port destinations, MDMA and qualified HDMA writes, and nested
NMI/IRQ/BRK/COP calls before RTI. Possible newest/older byte aliases, same-value
stores and fully unknown low bits retain conservative failure. A handler's
complete child call can return even when an older interrupt byte is retired;
RTI cannot complete that lost frame. Four added cutoffs stop before/after the
store or RTI without claiming unexamined continuations. Added semantic mutations
reject discarded disjoint frames, missing SP bits, invented physical bytes and
revived aliased frames. A separate literal set oracle checks all 6,561 partial
SP products, four relative offsets and ten range/product/translated footprints,
including wrap and other-page exclusion.

The initial ring-fix source lane passed 40 files / 310 tests in 85.64 s
(`.cache/sfc-page-stack-final-source.log`). Typecheck/lint passed in 13.957 s
(`.cache/sfc-page-stack-final-static.log`), and discovery found all 1,118 test
files exactly once (`.cache/sfc-page-stack-test-discovery.log`). Runtime and
packaged-skill build passed in 11.35 s and artifact preparation in 4.712 s
(`.cache/sfc-page-stack-final-build.log`,
`.cache/sfc-page-stack-final-prepare.log`).

That ring-fix rebuilt public lane passed 26 files / 33 tests and 723 workflow groups in
1124.75 s (`.cache/sfc-page-stack-final-public.log`). It includes all 26 new
groups and the preceding complete 697-group scope, with runtime sources,
shared oracles and compiled output unchanged during the run. All eight new
converted-SDK probes passed; seven MCP checks validated canonical advertised
schemas and generated nonrecursive catalogs. Complete CLI/default-SDK output,
named contracts and retained capacity recovery remained verified.

The opaque-alias source lane passed 40 files / 311 tests in 98.88 s
(`.cache/sfc-opaque-alias-final-source.log`). The final native rerun passed
all 48 literal workflows and 35 semantic mutations in 12.47 s
(`.cache/sfc-opaque-alias-native-final.log`). Typecheck/lint passed in
15.776 s, runtime/packaged-skill build in 13.933 s and artifact preparation
in 5.326 s (`.cache/sfc-opaque-alias-final-static.log`,
`.cache/sfc-opaque-alias-final-build.log`,
`.cache/sfc-opaque-alias-final-prepare.log`). Test discovery again assigned
all 1,118 files exactly once (`.cache/sfc-opaque-alias-test-discovery.log`).

The focused rebuilt public lane passed 12 files / 18 tests and 353 workflow
groups in 532.36 s (`.cache/sfc-opaque-alias-final-public.log`). Its scope is
NMI/IRQ and BRK/COP, RAM stacks, constructed returns, partial SP and XCE,
retained stack windows, WRAM-port domains, MDMA, HDMA and all 48 page-stack
workflows. The eight converted-SDK rejection probes and seven global MCP
schema/catalog checks passed. Complete CLI/default-SDK Evidence parity and
retained capacity recovery remain verified. All 3,810 frozen runtime, source
and shared-oracle files were unchanged throughout the run. This focused lane
does not rerun the preceding complete 723-group public scope.

The eight-bit push rule follows the primary ares
[stack memory helpers](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/memory.cpp).
These are static derivations from authored cartridges and qualified events;
they do not establish automatic interrupt timing, emulator/hardware execution,
whole-game compatibility, isolated installation or a complete package gate.

## SFC / SNES interleaved RAM call verification

`scripts/verify-package-snes-call-interleave.mjs` shares 25 literal workflows
between native file capture, actual CLI/default-SDK delivery in
`tests/acceptance/applications/snesCallInterleave.test.ts` and the maintained
package hook. Nineteen authored programs and six phase cutoffs import no
production decoder, address resolver, stack planner or frame owner. The
before control stops JSL before a bank operand changed by its own first push
(`.cache/sfc-call-interleave-before.log`).

Concrete WRAM call-prefix aliases now enter the existing resumable stack-bus
owner. JSL captures its early operands, writes PBR, reads the current bank byte
and then pushes PC. Indexed JSR captures its low operand, pushes PC, reads the
current high operand and then reads its indirect table. Historical early bytes
retain their original writers while late/table reads use the resulting RAM.
Same-value writes retain actual physical events even when the late read reuses
an earlier equal-value witness. No write is duplicated.

A complete qualified WRAM call derives a new protected frame from those exact
ordered physical `unowned-stack` events. Frame `call_state` is the completed
control state; each saved `origin_state` is its earlier push. Pending prefixes
allocate neither saved bytes nor frame. The existing RAM owner can match the
saved byte to that physical event independently of a reused value witness.
Untouched caller ownership survives below pending pushes, including outer
calls and NMI/IRQ frames. Replay reconstructs mandatory frame admission even
if an entire frame/byte pool was omitted. Allocation-prefix counts and resumed
frame membership are computed once in linear passes.

Programs cover low/high CPU mirrors, WRAM PBR, JSL, both indexed-JSR prefix
alias positions, unknown X/tables, nonreturning callees, concurrent roots,
outer calls, NMI/IRQ, and code copied by MDMA or caller-qualified HDMA.
An interrupt's saved status supplies a real RTI opcode after the inner RTL;
the complete outer frame then proves resumption. Emulation native-style pushes
retain the full physical SP until final page-01 adjustment. A constructed RTL
can reach the same numeric continuation without matching the original physical
frame, and that nominal return remains unproven. Unknown E retains its common
final SP bits and unresolved return ownership.

Each cutoff stops after admission, an individual push, the late fetch or
completed control. It checks examined coverage, pending cursors, physical write
counts and absence of unexecuted callee instructions. New saved bytes/frame
appear only after control. Twenty structurally valid native mutations reject
wrong physical positions, push origins, historical/late writers, indirect-table
witnesses, reordered byte chains, callee targets, missing events or frames,
lost interrupt ancestors, fabricated return identity and missing nominal
continuations. Earlier RAM-code and call-prefix programs retain their original
inputs and now check actual staged outcomes rather than obsolete alias stops.

The final source lane passed 39 files / 307 tests in 92.38 s
(`.cache/sfc-call-interleave-final-source.log`). Typecheck/lint passed in
15.649 s (`.cache/sfc-call-interleave-final-static.log`), and discovery found
all 1,116 test files exactly once
(`.cache/sfc-call-interleave-test-discovery.log`). Runtime and packaged-skill
build passed in 12.011 s and artifact preparation in 5.729 s
(`.cache/sfc-call-interleave-final-build.log`,
`.cache/sfc-call-interleave-final-prepare.log`).

The rebuilt public lane passed 25 files / 32 tests and 697 workflow groups in
1099.59 s (`.cache/sfc-call-interleave-final-public.log`). It includes all 25
new groups and the preceding complete 672-group scope, with runtime sources,
shared oracles and compiled output unchanged during the run. Actual CLI/default
SDK preserved complete output, named schemas and retained capacity recovery.
Seven MCP checks validated canonical advertised schemas and generated
nonrecursive catalogs. The new ownership semantics reuse existing fields;
their descriptions identify staged call and physical push producers.

The ordering follows the primary ares
[JSL/indexed-JSR implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-pc.cpp).
These are conditional static derivations from authored cartridges and qualified
events. Possible unlocated aliases and unqualified device effects retain
explicit boundaries. No automatic scheduling, emulator/hardware timing,
whole-game compatibility, isolated installation or full package-gate run is
established.

## SFC / SNES partial-SP stack footprint verification

`scripts/verify-package-snes-stack-footprint.mjs` shares 36 literal workflows
between native capture, actual CLI/default-SDK delivery in
`tests/acceptance/applications/snesStackFootprint.test.ts` and the maintained
package hook. Its 34 authored programs and two work-limit cutoffs import no
production decoder, stack planner, address resolver or footprint helper.
The before control loses known code at `$7E0700` after PHP with SP constrained
to `$1800..18FF` (`.cache/sfc-stack-footprint-before.log`).

Physical write coverage and protected stack ownership now have separate
representations. Partial SP qualifies a bounded footprint only when every
possible push stays in bank-zero WRAM. Contiguous alternatives use ranges;
sparse positions retain mask or translated-domain holes without enumerating
addresses. The memory boundary shares canonical footprint formatting with
block moves and WMDATA. Common concrete prefix writes retain their original
values and bus order before an unlocated suffix. Unknown-width pushes use
their possible one/two-byte counts without choosing a width. Neither operation
allocates an unknown native physical byte or protected frame.

Programs cover PHP, byte/word register pushes, PHB/PHK/PHD, PEA/PER/PEI,
unknown M/X, native underflow, possible I/O, sparse aliases, page-01 emulation,
the top of mirrored WRAM and mixed-E short/native-style pushes. A short JSR
at SP `$0100` preserves its common first write before the possible `$00FF` or
`$01FF` suffix; PEA keeps both concrete writes despite ambiguous final SP.
RAM JSL and indexed JSR in sparse holes retain their late operands but no
unproven frame. Disjoint RAM pointers, WRAM-port positions and channel
configuration feed later RAM calls, MDMA and qualified HDMA copies.

NMI/IRQ handlers pivot to a partial native SP and call through RAM. After a
fresh owned child call, surviving original status/PC/PBR bytes support a raw
RTI back to the checkpoint while the retired interrupt identity stays null.
Partial-SP NMI/IRQ/BRK/COP entry preserves disjoint handler code without
inventing a frame. Possible code aliases and unqualified bus effects remain
explicit boundaries. Sixteen structurally valid mutations reject omitted or
altered footprints, wrong write positions, fabricated writes, lost port/SP
facts, changed RAM call targets and resurrected interrupt identity.

An independent domain test enumerates concrete 16-bit SP values for selected
partial masks, both E modes, one-to-four pushes, unknown widths and suffixes.
It checks coverage against literal decrement/wrap rules, exact sparse sets
outside the documented conservative emulation-wrap case, canonical wire
shapes and the existing per-instruction record bounds. Production arithmetic
examines at most two modes and never enumerates register values.

The final source lane passed 38 files / 306 tests in 102.34 s
(`.cache/sfc-stack-footprint-final-source.log`). Typecheck/lint passed in
15.032 s (`.cache/sfc-stack-footprint-final-static.log`), and discovery found
all 1,114 test files exactly once
(`.cache/sfc-stack-footprint-test-discovery.log`). The runtime and packaged
skill build passed in 13.407 s and artifact preparation in 5.547 s
(`.cache/sfc-stack-footprint-final-build.log`,
`.cache/sfc-stack-footprint-final-prepare.log`).

The rebuilt public lane passed 24 files / 31 tests and 672 workflow groups in
1070.64 s (`.cache/sfc-stack-footprint-final-public.log`). It includes the
preceding complete 482-group scope, all 36 new groups, 72 partial-SP groups,
35 WRAM-port groups, 27 correlated port-domain groups and 20 block-move groups.
Runtime sources, shared oracles and compiled outputs remained unchanged during
the run. Actual CLI/default-SDK delivery preserved complete results and
retained capacity recovery. Seven MCP checks validated canonical advertised
schemas and the generated nonrecursive catalogs; the new footprint plan is
private and reuses existing output fields.

Push arithmetic follows the primary ares
[stack bus helpers](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/memory.cpp)
and [push/interrupt instructions](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).
These are conditional static derivations from authored cartridges and
caller-qualified events. They do not establish automatic interrupt scheduling,
emulator/hardware timing, whole-game compatibility, isolated installation or
a complete package-gate run.

## SFC / SNES RAM call prefix footprint verification

`scripts/verify-package-snes-call-prefix.mjs` shares 38 literal workflows
between native capture, actual CLI/default-SDK delivery in
`tests/acceptance/applications/snesCallPrefix.test.ts` and the maintained package
hook. It imports no production decoder, mapper, address resolver or bus planner.
The before control stops a RAM JSL at its late bank operand even though its
first push only addresses a PPU register (`.cache/sfc-call-prefix-before.log`).

The prior guard treated lack of protected frame backing as an unknown RAM
footprint. The new query asks whether exactly the one JSL or two indexed-JSR
prefix pushes can alter the unread operand. Canonical return values are shared
with complete calls and MDMA admission. Known device-register writes, channel
registers and undefined/aliased slots, zero MDMAEN, zero/qualified HDMAEN and
ignored ROM writes reuse their existing bus semantics. A scratch WRAM port
reuses actual register and mask/translation/spread arithmetic; its physical
callback returns no allocated RAM identity. The query changes no incoming
facts and publishes no write event. Actual call writes still occur once.

The 36 programs include JSL and indexed JSR, concrete/partial/correlated port
domains, address writes followed by WMDATA, true and possible operand aliases,
unknown SP, unmodeled devices and unqualified HDMA. A stack write retargets a
RAM indirect table from `$7E0700` to `$7E0702`; the pointer keeps that new writer
and RTS reads WMDATA at offset `$0606`, checking both event counts and a single
port advance. Another port configuration supplies BRA code for a fresh owned
RAM call. ROM-backed stack pulls use preexisting artifact bytes rather than
echoing ignored pushes. A later-push-only alias leaves the already fetched bank
intact, proves its saved frame, then refetches the changed post-return opcode.

NMI/IRQ handlers pivot SP, execute a RAM call through APU registers and create
a fresh owned RAM child call. Their raw RTI can derive the original numeric
checkpoint without proving the retired interrupt frame. Two cutoff workflows
retain the exact pre-call or completed-call state and pending successor.
Caller roots/budgets, original files, SHA-256 identities and complete retained
graphs remain authenticated. Twenty-four structurally valid native mutations
reject altered prefix writes, missing effects, stale indirect tables, wrong
port domains/read positions, missing nominal continuations, unqualified HDMA,
invented nonzero DMA and resurrected interrupt identity.

The final source lane passed 37 files / 304 tests in 82.68 s
(`.cache/sfc-call-prefix-final-source.log`). Typecheck/lint passed in 15.45 s
(`.cache/sfc-call-prefix-final-static.log`), and discovery found all 1,112 test
files exactly once (`.cache/sfc-call-prefix-test-discovery.log`). The runtime
and packaged-skill build passed in 11.532 s, followed by artifact preparation
in 4.588 s (`.cache/sfc-call-prefix-final-build.log`,
`.cache/sfc-call-prefix-final-prepare.log`).

The rebuilt public lane passed 19 files / 26 tests and 482 workflow groups in
800.65 s (`.cache/sfc-call-prefix-final-public.log`). It includes all 38 new
groups and the preceding complete 444-group scope, with source, shared oracles
and runtime unchanged during execution. Actual CLI/default-SDK delivery
preserved complete results and default-limit retained recovery. Seven MCP
checks validated the advertised and generated nonrecursive catalogs; this
increment reuses existing output fields rather than adding a wire schema.

The ordering follows the primary ares
[JSL and indexed-JSR implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-pc.cpp).
The shared-owner scope establishes conditional static value preservation;
it does not establish general execution of protected calls with true late-byte
aliases, automatic hardware scheduling, emulator/hardware timing, whole-game
compatibility, isolated installation or a complete package-gate run.

## SFC / SNES RAM value and stack identity verification scope

`scripts/verify-package-snes-value-reuse.mjs` shares twenty-six literal cartridge
workflows between native capture, compiled CLI/default-SDK delivery in
`snesValueReuse.test.ts` and the SFC package hook. Source and actual public
before controls exhaust a 96-item budget on stable partial-byte stores and on
PHP/PLP saves around RAM calls in NMI handlers
(`.cache/sfc-value-reuse-source-before.log`,
`.cache/sfc-value-reuse-public-before.log`,
`.cache/sfc-stack-backing-source-before.log`,
`.cache/sfc-stack-backing-public-before.log`). Private-owner counters also
reproduce a new version on the second unchanged partial push
(`.cache/sfc-stack-backing-owner-before.log`).

The RAM owner reuses a value witness for an equal concrete byte or the same
nonempty known-bit mask/value. Every physical event remains recorded, including
each stack push's exact `source.stack_index` and producer state. A private
lookup binds those events to logical byte identities. Partial protected pulls
check the caller's owned byte against its actual push, current bus address and
known bits; they do not infer identity from the reused RAM `write_index`.
Producer replay reconstructs the same lookup. Unknown bits may differ, and a
retained value certificate does not identify the latest event. Fully unknown
writes and changed masks/values still establish fresh value witnesses.

Seventeen ordinary-value cases cover byte/word A, word X/Y, RMW/copy loops,
independent APUIO reads, known-value controls, changed bits/masks, fully unknown
values and code generated by masking a reused RAM value into RTL. Repeated
partial PHA/PLA and an ordinary same-pattern write before a push retain each
actual push identity. An ordinary alias after a push keeps common bits while
retiring interrupt and outer-call ownership.

Nine additional stack cases cover PHP/PLP around RAM calls under NMI, IRQ,
emulation and word M/X, repeated independent partial PHA/PLA, word PHX/PLX and
PHY/PLY, changed saved carry and a same-pattern ordinary alias of PHP. Unchanged
slot patterns converge; changing saved bits keeps distinct versions. Raw
P bits can restore flags after an alias without reviving the retired frame.
Eight native semantic forgeries erase events, change producer bits/versions,
select noncanonical value witnesses, redirect an actual push to an older byte,
erase owned stack facts or revive retired ownership. Actual named SDK output
validation separately rejects an empty known-bit mask.

The BRK/COP verifier also retains a stable BRK/RTI/BRA convergence control with
distinct physical frames and matched returns. Its capacity control and real-file
cancel test instead use a word X counter incremented by the handler, so each
iteration has real new work. Capacity still examines 4,096 states, records
1,024 frames / 4,096 stack writes and retains the pending RTI with X=1,024.
Cancellation still occurs after capture without publishing partial Evidence.

The ordinary-value owner counter performs 128 / 256 / 512 repeated writes while
retaining one version and every producer. A second counter repeats partial
pushes and pulls at the same slot, with ordinary same-pattern aliases on every
other iteration. Each count retains one RAM value version, all fresh logical
bytes and all physical events; only unaliased bytes grant protected reads.
These counters measure allocation/ownership semantics that public timing cannot
reliably establish. Every authored cartridge retains roots, budget, both
SHA-256 digests and unchanged bytes. No public input/output fields changed.
These static checks do not establish hardware/emulator execution, isolated
installation or a full-package verification result.

The source gate passed 35 files / 289 tests in 68.44 s
(`.cache/sfc-stack-backing-source-final.log`), including the 26 value/stack
workflows, eight semantic forgeries, 18 BRK/COP groups, the 22 output-union
guards and all counter/cancellation checks. Typecheck/lint passed
(`.cache/sfc-stack-backing-fast-final.log`), and discovery found all 1,104 test
files exactly once (`.cache/sfc-stack-backing-test-discovery.log`).

The rebuilt CLI/default-SDK run passed 16 files / 22 tests in 537.08 s,
covering all 361 value/stack, BRK/COP, known-bit, status, stack-window,
write-order, hardware-interrupt, RAM-stack, DMA/HDMA, block-move, RAM-pointer
and bit-op workflow groups plus advertised Schema checks
(`.cache/sfc-stack-backing-public-final.log`). The 26 value/stack groups and
18 software-interrupt groups retained complete Evidence, CLI/MCP/text parity
and named SDK validation, including the real counter-capacity output. No
public input/output fields changed.

## SFC / SNES scalar operand mode verification scope

`scripts/verify-package-snes-operand-modes.mjs` shares twenty-five literal
headered-cartridge workflows between native file capture, compiled CLI/default
SDK delivery in `snesOperandModes.test.ts` and the SFC package hook. Native and
actual compiled-CLI before controls both lose the high byte of a word LDX when
M selects byte mode (`.cache/sfc-operand-modes-before.log`,
`.cache/sfc-operand-modes-cli-before.log`). A separate actual CLI control
reproduces a full invalidation for an unknown E/M direct-page optional high
write, losing disjoint RAM RTL code and the original RTI completion
(`.cache/sfc-operand-optional-before.log`).

LDX/LDY direct, absolute and indexed reads now follow X independently of M.
Byte-index/word-M and byte-index/unknown-M controls beside WMDATA do not read
an absent high byte; a genuine word-index high read does advance the port and
retains its partial X high byte. CPX/CPY supply comparison controls. Literal
stack pulls and stores carry the resulting byte into RAM code and matched
caller returns.

Unknown E/M or E/X STA/STZ/STX/STY/RMW direct-page highs qualify native word
addressing only for that possible access. NMI/IRQ controls retain the original
unknown contexts, optional write certainty, disjoint RAM code and complete RTI
frames. Byte-emulation and definite-native-word controls distinguish absent,
optional and definite highs. PEI reads its fixed word independently of M/E;
ordinary indirect pointers retain emulation wrap, while an unknown-E pointer
stops at its common examined prefix. A genuine indexed high envelope touching
unmodeled bus space still invalidates conservatively and keeps its following
bounded low effect without inventing a selected address.

The three existing ordered-write unknown-E profiles now report the optional
native high bus address `$2000`. They still invalidate old RAM before the
fresh low write and do not restore damaged frame identity. Their former
unlocated-high expectation described the earlier conservative model.

Seven structurally valid native report forgeries remove a real high read,
truncate the loaded index, globally narrow the instruction mode, mark a
possible write definite, relocate it to an impossible emulation high address,
invent a full clobber or append an unexamined pointer read. Native refinement
validation rejects each. Actual named SDK output validation separately rejects
a non-boolean write certainty. Every workflow retains caller roots, both SHA-256
digests and unchanged cartridge bytes. These authored static workflows do not
establish hardware/emulator execution, isolated installation or a full-package
verification result.

The full SFC source run passed 34 files / 264 tests in 71.99 s
(`.cache/sfc-operand-modes-source-final.log`), including all twenty-five new
native capture workflows and seven semantic forgeries. Typecheck/lint passed
(`.cache/sfc-operand-modes-fast-final.log`). The six concrete-domain address
checks and twenty-two output-union guards also passed after the test cleanup
(`.cache/sfc-operand-modes-guards-final.log`). Test discovery found all 1,103
files exactly once (`.cache/sfc-operand-modes-test-discovery.log`).

The rebuilt CLI/default-SDK run passed 12 files / 18 tests in 498.64 s,
covering all 366 literal operand-mode, data/write-footprint, D/DBR, E/immediate
width, stack-window, write-order, interrupt, RAM-stack and Evidence workflow
groups plus the advertised Schema checks
(`.cache/sfc-operand-modes-public-final.log`). Complete retained Evidence,
CLI/MCP/text parity and named contracts passed. No public input/output shape
changed.

## SFC / SNES surviving stack alias verification scope

Two additional instrumented tests in `snesStackWindow.test.ts` measure numeric
stack-pool reads for 512, 1,024 and 2,048 older pushed bytes. After a first alias
leaves zero or 64 owned bytes, later physical writes, ranges, sparse patterns
and translated WRAM-port domains query only that surviving segment. Before
the fix a later physical write still reads 514 / 1,026 / 2,050 historical
entries; afterward it reads exactly zero or 64. Two fresh writes after a full
clobber previously read 1,027 / 2,051 / 4,099 entries and now read none
(`.cache/sfc-stack-alias-before.log`, `.cache/sfc-stack-alias-after.log`).
The tests also retain fresh RAM values and immutable original frame/height
facts. These are deterministic ownership-resource counters, separate from
end-to-end timing or observed processor execution.

The RAM transaction supplies the current surviving height to a read-only
head/height/SP query. Frame metadata is not part of that query. Empty segments
skip alias traversal while memory writes and invalidations still execute.
Protected frame eligibility and raw constructed return targets keep their
existing owners and evidence.

Two literal compiled-CLI controls retain complete Evidence before rebuilding:
low-first word stores and high-first word RMW touch an outer return byte and
then an RTI frame byte. They retain a three-byte owned prefix, a constructed
RTI target with null frame identity and fresh RAM calls. Exact before/after
Evidence and unchanged cartridge digests check the optimization's public
behavior. Existing stack-window, ordered-write, ordinary-footprint and
NMI/IRQ public workflows retain distinct ordering, partial-frame and fresh-code
coverage. The module counters establish resource bounds that public wall-clock
tests cannot reliably measure.

The two compiled-CLI controls passed complete Evidence equality and unchanged
input digests (`.cache/sfc-stack-alias-cli-before.log`,
`.cache/sfc-stack-alias-cli-after.log`); their owned temporary fixtures were
removed after comparison. The full SFC source run passed 34 files / 262 tests
in 64.43 s (`.cache/sfc-stack-alias-source-final.log`), including both new
resource tests and the native capture regressions. Typecheck/lint passed
(`.cache/sfc-stack-alias-fast-final.log`).

The rebuilt CLI/default-SDK run passed four files / four tests in 186.56 s,
covering all 142 literal stack-window, write-order, write-footprint and
interrupt workflow groups (`.cache/sfc-stack-alias-public-final.log`). The
named advertised contracts, complete retained delivery and CLI/MCP/text parity
were checked by those workflows. No public input/output shape changed.

This does not establish a whole-tool speedup, hardware/emulator execution,
isolated installation or a full-package verification result.

## SFC / SNES ordered RAM write verification scope

`scripts/verify-package-snes-write-order.mjs` shares twenty-two literal headered
cartridge workflows between native file capture and `snesWriteOrder.test.ts`
through compiled CLI/default-SDK delivery. Both native and actual compiled-CLI
before controls lose a definite RAM RTL written after an earlier unmodeled word
RMW bus write (`.cache/sfc-write-order-before.log`,
`.cache/sfc-write-order-cli-before.log`). The RAM owner now applies each clobber
at its bus position instead of clearing the entire transaction at commit.
`write_position` records its location among the state's physical `ram_writes`,
so an independent consumer can replay version deltas without decoding opcodes.

Absolute, direct, indexed and mirrored-bank RMW cover full and partial late
bytes, unknown-M possible high writes, DEC/ROL/ROR/TRB and byte controls.
Low-first STA/STZ controls still erase an earlier low RAM write when the later
unmodeled high write occurs. NMI/IRQ handlers can call the fresh RAM RTL; damaged
original RTI/caller frames remain unproven. Fresh literal PBR/PC and PHP pushes
can construct an RTI target with null frame identity and resume new RAM calls.
The intact emulation byte control preserves its original RTI and caller return.
MDMA/HDMA read the late RAM byte with its exact writer, while hardware
WRAM-to-WMDATA collisions suppress destination writes instead of inventing a
copy. Each workflow checks literal targets, write/value sources, both cartridge
digests, caller assumptions and unchanged files.

An independent range-delta consumer interleaves invalidations and writes using
their reported positions and checks all retained instruction/data RAM witnesses.
Eight structurally valid native forgeries alter clobber order, remove or
duplicate effects, narrow coverage, replace writer sources/certainty or select
the stale seed writer. Actual advertised SDK output validation also rejects an
out-of-range write position. A distinct RAM-owner unit exercises multiple full
clobbers with intervening writes within one transaction, preserving its
immutable parent and only its final fresh byte. Malformed position tests retain
the four-physical-write instruction bound.

An additional actual-CLI control reproduced an unknown-E direct-page word RMW
whose then-unlocated high byte prematurely ended the writer loop and suppressed its
known low RAM write (`.cache/sfc-write-order-unresolved-before.log`). Continuing
the remaining ordered operands preserves both full and partial late bytes,
including an NMI handler. That stage retained a full high invalidation
without a selected bus address; tests retain the unknown E/M context and sole
qualified low read. Later explicit native/SP setup establishes fresh calls,
without reviving the original interrupt or caller identity.

The same literal after control retained unknown E/M and the full high-byte
invalidation, adds the late low write and fetches the fresh RTL
(`.cache/sfc-write-order-unresolved-after.log`).
The scalar-operand mode refinement above subsequently qualifies this possible
high access as native `$2000`; it retains the full clobber and late low write.

The final full SFC source run passed 34 files / 260 tests in 61.50 s
(`.cache/sfc-write-order-source-final.log`), including all 22 native workflows
and eight semantic forgeries. Typecheck/lint passed
(`.cache/sfc-write-order-fast-final.log`), and test discovery found all 1,102
files exactly once (`.cache/sfc-write-order-test-discovery.log`).

The rebuilt CLI/default-SDK run passed 14 files / 20 tests in 507.65 s,
covering 315 workflow groups plus seven advertised Schema checks
(`.cache/sfc-write-order-public-final.log`). It includes interrupt/caller returns,
ordinary and block footprints, partial port domains, copied RAM code, RAM stack
reads, immutable source evidence, MDMA, HDMA and RMW. Named advertised output
validation rejects an out-of-range position; retained delivery keeps complete
CLI/MCP/text parity with the default receive limit.

These are conditional static derivations, without observed hardware/emulator
execution, automatic interrupt timing, isolated installation or a full-package
verification claim.

## SFC / SNES correlated WRAM port verification scope

`scripts/verify-package-snes-port-domains.mjs` shares 27 literal headered-ROM
workflows between native file capture and `snesPortDomains.test.ts` through
compiled CLI/default-SDK delivery. Native and actual compiled-CLI before
controls both lose an intact RTI frame after two disjoint partial-address port
writes (`.cache/sfc-port-domains-before.log`,
`.cache/sfc-port-domains-cli-before.log`).

NMI/IRQ, native/emulation, sparse columns, page and 17-bit wrap, partial source
bits, definite/possible reads, byte/word RMW, nested handler calls, MDMA and HDMA
all use the same memory owner. Disjoint code and complete return frames survive;
possible PC, code or outer-frame aliases retire only their admissible proofs.
A later known copy creates a fresh physical write witness and executable RTL.
The oracle checks literal PCs, nullable unknown-write identities, original file
bytes and both cartridge digests without importing a production interpreter.
Eight structurally valid report forgeries test discarded/shifted domains,
invented whole-byte certainty, missing/full/narrow invalidations and a fabricated
physical write link. The public test also rejects an out-of-range domain through
the actual advertised named SDK output validator.

Independent concrete-set tests exhaust all five-bit masks, translations and
spreads, including equal-set canonical identities. Full 17-bit sparse and wrap
sets check membership, common bits and range intersection. Repeated possible
and definite streams preserve correlations, including address-register no-op
and partial replacement. Persistent-tree tests preserve immutable sibling roots
and measure disjoint branch pruning. No compatible unknown addresses are
enumerated by production code. Explicit register replacement conservatively
retains common bits; it does not infer historical correlations or value aliases.

The full SFC source run passed 34 files / 257 tests in 72.30 s
(`.cache/sfc-port-domains-source-final.log`), including all 27 native workflows
and eight semantic forgeries. Typecheck/lint passed
(`.cache/sfc-port-domains-fast-final.log`); the output-union guard passed 22
tests (`.cache/sfc-port-domains-output-unions.log`) and test discovery found
all 1,101 files exactly once (`.cache/sfc-port-domains-test-discovery.log`).

The rebuilt CLI/default-SDK run passed 12 files / 18 tests in 441.95 s,
covering 302 workflow groups plus seven advertised Schema checks
(`.cache/sfc-port-domains-public-final.log`). It includes the new 27 groups,
interrupts, ordinary read footprints, block moves, port copies, protected stack
segments, RAM stack returns, Evidence provenance, MDMA, HDMA and RMW. Actual
named output validation rejected the malformed domain and complete retained
delivery preserved CLI/MCP/text parity with the default receive limit.

These are conditional static-analysis checks. No hardware/emulator trace,
automatic interrupt timing, real deep provider or isolated installation claim
is established.

## SFC / SNES partial address register verification scope

`scripts/verify-package-snes-address-registers.mjs` maintains forty literal
workflow groups shared by native file capture and
`tests/acceptance/applications/snesAddressRegisters.test.ts` through compiled
CLI/default SDK delivery. It imports no production register, stack, address or
instruction interpreter. Every group checks exact caller roots/budgets, both
cartridge digests, original ROM/RAM read writers and unchanged input bytes.

TCD/TDC, PHD/PLD and PHB/PLB preserve independently known low/high bytes and
partial masks through NMI/IRQ, emulation and unknown-E entry alternatives.
Fixed-width PLD/PLB zero/sign branches qualify D/DBR without inferring M/X.
Unknown status, full-value promotion, overwritten unknown registers, persistent
handler effects and block-move DBR replacement preserve their distinct owners.
The resulting bits generate actual RAM RTL bytes and prove the RAM, interrupt
and outer caller returns. Unknown replacement negatives retain unavailable RAM
code instead of reusing stale bits. Handlers restore raw PBR by an actual JML
before RTI. Native/emulation direct-page ranges, partial-bank absolute/indirect
writes and possible port reads include carry and bank wrap without selected
addresses. Potential I/O reads retain common cursor bytes and no fabricated read.

The first native and actual compiled-CLI controls both lost the RAM RTL after
restoring a partly known D (`.cache/sfc-address-registers-before.log`,
`.cache/sfc-address-registers-cli-before.log`). The common register-bit owner
now handles the nine A/X/Y/D/DBR bytes; the old index-only setter and scalar-only
accumulator-word transfer helper were removed after checking all consumers.
The block-move producer no longer clears every byte-fact field when it only
replaces A/X/Y and DBR. Full values and partial masks normalize once, while
semantic state keys include D/DBR bits but exclude producer annotations.

Independent domain checks enumerate compatible D/index assignments and all
compatible DBR banks for carry/wrap port queries. Every selected physical write
is covered and a qualified range cannot admit a non-WRAM address. Production
uses interval envelopes and an eight-bit carry transfer, without enumerating
unknown assignments. A separate key/provenance check distinguishes different
partial D/DBR values while retaining convergence for equal values.

Seven native report controls reject erased D bits, a fabricated complete D,
wrong DBR producers/masks, duplicated full-register masks, an RTI-retained
handler relation and a DBR-to-M width association. Six are structurally valid
semantic mutations; the width association is rejected by the register-tagged
format. Public delivery also checks that the actual advertised output Schema
rejects that association after SDK conversion, independently of semantic graph
replay. The package hook is maintained; these are conditional static derivations,
without hardware/emulator execution, isolated installation or a full-package
gate claim.

The complete SFC source lane passed 33 files / 251 tests
(`.cache/sfc-address-registers-source-final.log`), including all 40 new workflows
and seven report controls. The three independent address/key checks and native
groups also passed in isolation (`.cache/sfc-address-registers-controls-final.log`).
Typecheck/lint passed (`.cache/sfc-address-registers-fast-final.log`), the
output-union guard passed 22 tests (`.cache/sfc-address-registers-output-unions.log`)
and discovery found all 1,099 test files exactly once
(`.cache/sfc-address-registers-test-discovery.log`).
The rebuilt delivery/schema lane passed 14 files / 20 tests and 412 shared
workflow groups (`.cache/sfc-address-registers-public-final.log`), including all
40 new groups, hardware interrupts, register/status transport, known-bit ALU,
N/Z-qualified values, E alternatives, ordinary read/write footprints, RAM
returns, data pointers/PEI and cartridge-bound Evidence. Actual named SDK
output validation rejected a forged DBR-to-M association in an otherwise
captured report. Seven MCP checks validate advertised schemas after SDK
conversion and the generated nonrecursive catalog. Shared delivery checks
complete CLI/MCP and text/structured parity with existing retained capacity
and rejection probes.

## SFC / SNES ordinary write footprint verification scope

`scripts/verify-package-snes-write-footprint.mjs` maintains thirty-nine literal
workflow groups shared by native file capture and
`tests/acceptance/applications/snesWriteFootprint.test.ts` through compiled
CLI/default SDK delivery. The oracle imports no production address, stack or
range helper. It checks caller roots/budgets, both original cartridge digests,
ROM/RAM read writers and unchanged input bytes.

NMI/IRQ handlers exercise absolute/long/indexed STA, STX/STY/STZ, direct-page
native and emulation wraps, unknown E, full/partial indices and N/Z-qualified
branches. Word stores, high-first word RMW and unknown M retain every possible
byte's footprint. Bank 7E/7F carry and the 7F-to-80 mirror transition include a
four-record word-store case. Indirect Y, unselected indexed pointer entries,
partial pointer bytes, stack-relative Y and partial SP preserve original read
uncertainty. Missing D/DBR and possible I/O destinations retain full loss.
Disjoint writes preserve port/DMA/HDMA facts, RAM calls and original RTI/RTS
frames. Outer-byte, saved-status and code overlaps distinguish intact RTI,
constructed returns and unavailable code; retired identities cannot revive.
Opaque emulation frames retain their distinct page-01 alias rule. Handlers
restore raw PBR with an actual JML before RTI where emulation requires it.

The first native and actual compiled-CLI controls both reproduced a
`$7E:2800..28FF` indexed store erasing the entire 128 KiB WRAM proof
(`.cache/sfc-write-footprint-before.log`,
`.cache/sfc-write-footprint-cli-before.log`). Domain forward checks enumerate
complete admitted index domains independently of the inverse/range producer,
check every concrete physical address is covered, reject any qualified range
that admits a non-WRAM write, and exercise partial pointer/SP bounds. Production
never enumerates those assignments. Pointer interval arithmetic is shared by
read-port exclusion and write bounds, while the RAM owner shares range and mask
stack-prefix retirement. The four-record schema bound follows two operand bytes
and their two possible physical ranges; no work-item budget was raised.

Seven native report controls reject erased, narrowed or widened ranges,
omitted optional high-byte loss, reversed RMW byte order, a fifth range and
restored retired frame ownership. Semantic mutations retain structural
validity; the fifth range tests the actual format bound. Existing data-pointer
coverage now requires the preserved `$8E00` control target after an unresolved
write whose envelope excludes its table, while retaining that write's unknown
pointer. The WRAM-port control checks its actual unselected write and full RAM
invalidation instead of requiring an alias warning without any protected frame.
The package hook is maintained. These are conditional static derivations;
hardware/emulator execution, isolated installation and a full package gate
require separate verification.

The complete SFC source lane passed 33 files / 247 tests
(`.cache/sfc-write-footprint-source-final.log`), including the 39 new workflow
groups and seven report controls. Independent forward address/SP/pointer
checks and the new native groups also passed in isolation
(`.cache/sfc-write-footprint-controls-final.log`). Typecheck/lint passed
(`.cache/sfc-write-footprint-fast-final.log`), the output-union guard passed
22 tests (`.cache/sfc-write-footprint-output-unions.log`) and discovery found
all 1,098 test files exactly once (`.cache/sfc-write-footprint-test-discovery.log`).
The rebuilt delivery/schema lane passed 14 files / 21 tests and 386 shared
workflow groups (`.cache/sfc-write-footprint-public-final.log`), including all
39 new groups, NMI/IRQ/RTI, rooted discovery, bounded ordinary/block reads and
writes, original and constructed RAM returns, indirect data/PEI, WRAM ports
and cartridge-bound Evidence. Seven MCP checks validate advertised schemas
after SDK conversion and the generated nonrecursive catalog. The four-range
word store passes the default SDK's actual output schema, and shared delivery
checks complete CLI/MCP and text/structured parity with existing retained
capacity and rejection probes.

## SFC / SNES call evidence ownership verification scope

`scripts/verify-package-snes-call-proof.mjs` maintains twenty-eight authored
workflow groups shared by native cartridge capture and
`tests/acceptance/applications/snesCallProof.test.ts` through actual compiled
CLI/default SDK delivery. Literal calls, target addresses and frame identities
import no production stack or pointer interpreter. Caller roots and budgets,
both cartridge digests, original bytes and ROM/RAM read writers are checked.

Direct and indexed JSR, JSL, unknown or non-WRAM SP, opaque and concrete
emulation positions and agreeing or divergent unknown-E stack plans retain
their actual frame admissions. Known callees without frames and unknown
pointer targets with frames preserve independent partial facts. Unknown X
selects no table reads; RAM tables invalidated by an unqualified push and
word-table wraps retain their own pointer witnesses. A constructed return
cannot complete an unframed original call, and a historical outer frame cannot
be assigned to a later unqualified call. Work limits preserve nominal
uncertainty after an examined call while leaving an unexamined opcode without
invented call evidence. NOP, JMP and root RTS controls own no call uncertainty.

Initial compiled probes accepted a missing unframed nominal continuation,
an entirely erased qualified frame and RAM push proof, invented uncertainty
on NOP and a missing unresolved callee outcome even after coherently updating
indices, frontiers and coverage (`.cache/sfc-unframed-call-before.json`,
`.cache/sfc-call-ownership-before.json`, `.cache/sfc-call-outcome-before.json`).
The initial native control failed on the same omission
(`.cache/sfc-call-proof-before.log`). Native report controls now reject nine
classes: missing, duplicate or redirected unframed nominal evidence; missing
unknown callee outcomes; detached pointer witnesses; erased qualified
frame/write proofs; invented noncall continuations or orphan frontiers; and
noncall edges relabeled as calls. Each mutation preserves structural validity
and adjusts associated records and counters where necessary.

Validation derives stack admission from the actual decoded call, using the
same stack plan as production. Existing frame and pointer replayers retain
their own byte/address provenance checks. Linear indices associate states,
saved frames, pointers, edges and frontiers; optional serialized frame records
no longer determine which calls receive completeness checks. The package
hook is maintained. These are conditional static derivations, without
hardware/emulator execution, isolated-installation verification or a full
package-gate claim.

The complete SFC source lane passed 33 files / 244 tests
(`.cache/sfc-call-proof-source-final.log`). After splitting the native test's
mutation responsibilities, all 28 new workflow groups and nine structurally
valid negative controls passed again
(`.cache/sfc-call-proof-controls-final.log`). Typecheck/lint passed
(`.cache/sfc-call-proof-fast-final.log`), the output-union guard passed
22 tests (`.cache/sfc-call-proof-output-unions.log`) and discovery found all
1,097 test files exactly once (`.cache/sfc-call-proof-test-discovery.log`).
The rebuilt public lane passed 12 files / 19 tests and 338 shared workflow
groups (`.cache/sfc-call-proof-public-final.log`), including all 28 new groups,
hardware/software interrupts, E qualification, raw return banks, retained
stack segments, constructed and RAM-backed returns, complete pointer reads
and cartridge-bound Evidence. Its seven MCP checks validate advertised
schemas after SDK conversion and the generated nonrecursive catalog. Shared
delivery compares complete actual CLI/default-SDK results, text and structured
output, preserving existing capacity and rejection probes.

## SFC / SNES raw return-bank verification scope

`scripts/verify-package-snes-return-banks.mjs` maintains thirty-one authored
workflow groups shared by native cartridge capture and
`tests/acceptance/applications/snesReturnBanks.test.ts` through actual compiled
CLI/default SDK delivery. Literal raw CPU targets and frame IDs import no
production return interpreter. The verifier checks original bytes, both file
digests, caller roots/work budgets and ROM/RAM instruction/read witnesses.

JSR/RTS cases cover native and emulation bank changes, a bank restored by JML,
RAM return instructions and different raw ROM addresses sharing one file
offset. JSL/RTL pulls its original bank even from RAM, while a short return
from a long frame cannot prove its nominal continuation merely by reaching
the same address. Mixed paths retain both actual targets and prove the
nominal continuation when an intact frame reaches it on one path. NMI/IRQ,
BRK/COP, RAM handlers and restored handler banks distinguish native PBR pulls
from emulation's current PBR. Nested outer calls retain separate saved-frame
identities and nominal continuation uncertainties. Address zero and word-PC
wrap in executable RAM exercise exact comparisons without bank carry or
truthiness checks. A stopped callee leaves its original continuation unproven.

The first control reproduced a matched RTS frame incorrectly suppressing
the unresolved `$808003` continuation after actually returning to `$008003`
(`.cache/sfc-return-banks-before.log`). Native report controls reject removed
saved-frame call/interrupt continuations even after correcting edge indices, frontier
records and coverage; duplicates, physical-alias normalization, foreign
producers and erased valid frame identities are also rejected. The producer
and validators derive resumed frame IDs from the same return-edge rule; no
second incremental completion set is retained. Call continuation validation
indexes edges, frontiers and pointers instead of rescanning the graph per
frame.

These are conditional static derivations from authored programs and primary
processor source, not hardware/emulator execution or whole-game coverage.
The installed-package hook is maintained; isolated installation and the full
package gate need separate verification.

The complete SFC source lane passed 33 files / 243 tests
(`.cache/sfc-return-banks-source-final.log`). Typecheck/lint passed
(`.cache/sfc-return-banks-fast-final.log`), the output-union guard passed
22 tests (`.cache/sfc-return-banks-output-unions.log`), and discovery found all
1,096 test files once (`.cache/sfc-return-banks-test-discovery.log`).
The final compiled lane passed 11 files / 18 tests and 310 shared workflow
groups, including all 31 new groups, hardware/software interrupts, E-mode
qualification, constructed and RAM-backed returns, retained pointer reads and
cartridge-bound Evidence integrity (`.cache/sfc-return-banks-public-final.log`).
Its seven MCP checks validate advertised schemas after SDK conversion and the
generated nonrecursive catalog; shared delivery retains complete CLI/default
SDK output and existing rejection/capacity probes.

## SFC / SNES owned stack segment verification scope

`scripts/verify-package-snes-stack-window.mjs` maintains thirty-one authored
workflow groups shared by native cartridge capture and
`tests/acceptance/applications/snesStackWindow.test.ts` through actual compiled
CLI/default SDK delivery. Literal saved byte addresses, return PCs, segment
lengths and frame IDs import no production stack interpreter. Both digests,
original source bytes, retained read writers, caller roots and budgets are
checked.

Native NMI/IRQ and emulation entry preserve complete RTI frames above aliases
of every outer-return byte. Aliases of each native RTI byte retain only the
owned prefix and permit constructed targets without completing that frame.
Unknown values, restored byte values and unchanged TSC/TCS pointers cannot
revive an old caller. Ordinary PHP/PLP, partial saved status, handler register
changes, nested NMI, a handler callee and a fresh RAM call exercise ownership
across truncated historical parent chains. Word STA and TRB verify low-first
and high-first write footprints use the shortest surviving segment. Same-value
loops converge without repeated identity allocations. Opaque page-01 aliases
remain conservative while disjoint writes preserve emulation JSR/RTS.

`src/domain/snesStackWindow.test.ts` counts actual pool accesses, without a
wall-clock threshold. Long ordinary pops and repeated callees above an
unchanged deep caller segment must scale with the bytes actually pulled,
while preserving their frame and segment identities. Initial 512-byte pops
required 132,352 pool reads and 32 nested calls above 1,024 bytes required
32,896 (`.cache/sfc-stack-window-capacity-test-before.log`). Unchanged owned
head/count pairs reuse the proven caller segment; changed bounds still use
exact frame-byte membership. Per-state validation uses existing historical
depths and producer replay instead of traversing the chain at every state.
The compiled counter check now records exactly 512, 1,024 and 2,048 pool reads
for those ordinary pop counts while preserving the original frame
(`.cache/sfc-stack-window-capacity-after.json`).

WMDATA, modeled MDMA and qualified HDMA writes use the same stack rule. Sparse
MVN/MVP destinations can retire an outer byte while leaving a complete RTI
above it. Original call continuations remain unresolved even when a
constructed return reaches the same numeric PC. Native validation rejects
expanded or unnecessarily shortened bounds, shifted heads, frames beyond the
owned segment, resurrected parents after RTI and forged caller segment sizes.
The initial control reproduced whole-chain loss for an outer-byte write
(`.cache/sfc-stack-window-before.log`). Existing hardware/software-interrupt
and RAM-stack verifiers now check the surviving frame/byte identities rather
than expecting every stack alias to erase all proof.

Ownership is one contiguous top segment, not a collection of disjoint live
holes. The first possible alias and all older byte proofs retire; source
parent links remain historical evidence. These are static derivations from
authored fixtures, without hardware/emulator execution or automatic interrupt
timing. The installed-package hook is maintained; isolated installation and
the full package gate need separate verification.

The full SFC source lane passed 33 files / 242 tests
(`.cache/sfc-stack-window-source-final.log`); both resource guards also passed
separately
(`.cache/sfc-stack-window-capacity-final.log`). Typecheck/lint passed
(`.cache/sfc-stack-window-fast-final.log`), the output-union guard passed
22 tests (`.cache/sfc-stack-window-output-unions.log`), and test discovery found
all 1,095 files once (`.cache/sfc-stack-window-test-discovery.log`).
The final compiled lane passed 11 files / 17 tests and 267 shared workflow
groups, including all 31 new groups, hardware/software interrupts, constructed
returns, RAM stacks, CPU mode changes, block-move counters/footprints and
MDMA/HDMA (`.cache/sfc-stack-window-public-final.log`). Its seven MCP checks
cover advertised schemas after SDK conversion and the generated nonrecursive
catalog; shared delivery checks complete retained CLI/default-SDK output.

## SFC / SNES block-move footprint verification scope

`scripts/verify-package-snes-block-footprint.mjs` maintains forty-one authored
workflow groups, shared by native cartridge capture and the actual compiled
CLI/default MCP SDK delivery test in
`tests/acceptance/applications/snesBlockFootprint.test.ts`. It uses literal ROM
bytes, physical address patterns and return PCs, without production address or
mask helpers. Evidence parameters, file digests, original bytes and retained
ROM/RAM read witnesses are checked.

Unknown Y covers complete and byte-wide 7E/7F destinations, boundary low-bank
WRAM mirrors, sparse masks excluding code and return-stack bytes, and masks
that can overwrite code, a WMDATA source or a protected return byte. It checks
preserved port/channel facts, matched fresh calls after outer-frame loss, a
whole-bank invalidation preserving the other bank, and native NMI/IRQ handlers
that preserve or retire RTI and outer return ownership. An opaque emulation
JSR/RTS frame remains intact when only page zero can be written. Unknown X
checks excluded and possible port accesses without invented read bytes. Both
transfer directions, updated second-byte Y masks, refetch after an unlocated
self-write, exact pending budgets, sibling RAM roots, conservative unqualified
banks and subsequent modeled
MDMA/HDMA transfers into new executable RAM bytes are included.

`src/domain/snesRamTree.test.ts` compares sparse deletion with independent
physical address membership and verifies immutable parent/sibling roots and
excluded branch sharing. Schema controls reject unknown value bits, empty or
out-of-range footprints, two simultaneous encodings and noncanonical contiguous
patterns. Native graph validation rejects changed masks, widened or omitted
invalidations, invented concrete writes and erasure of disjoint protected
frames. The first native control reproduced the old whole-RAM erasure for a
known 7F destination (`.cache/sfc-block-footprint-before.log`).

The complete SFC source lane passed 32 files / 239 tests
(`.cache/sfc-block-footprint-source-final.log`). The compiled public lane passed
9 files / 15 tests with 208 shared workflow groups, including the 41 new groups
and existing interrupt, RAM code, block-counter, status-copy, data-read and
MDMA/HDMA regressions (`.cache/sfc-block-footprint-public-final.log`). The seven
MCP schema checks validate advertised schemas after SDK conversion and the
generated nonrecursive catalog. The separate output-union guard passed all
22 tests (`.cache/sfc-block-footprint-output-unions.log`). Typecheck/lint passed
(`.cache/sfc-block-footprint-fast-final.log`), and discovery found all 1,093 test
files exactly once (`.cache/sfc-block-footprint-test-discovery.log`).

These are conditional static derivations from authored programs. No hardware,
emulator execution, automatic interrupt timing, SRAM/coprocessor behavior or
whole-game completeness is established. The package verification hook is
maintained; an isolated installed package and the full package gate require
separate verification.

## SFC / SNES block-move counter verification scope

`scripts/verify-package-snes-block-move.mjs` maintains twenty authored workflow
groups shared by native file capture and its named output contract, actual
CLI/default-SDK delivery and the installed-package hook. Literal bytes,
addresses, pointer/counter values, flags, return frames and pending boundaries
import no production CPU or counter interpreter. Original files, digests,
caller roots/work budgets and retained ROM coordinates are checked.

Unknown `{0,1}`, `{0,2}` and `{1,3}` counters qualify repeat and completion
separately. Completed copies establish both A bytes as FF and generate a RAM
RTL instruction with a matched fresh call. Native and emulation byte-index
wraps retain the full hidden A counter. A full-counter nonzero predicate excludes
completion, while an unrelated Z flag cannot replace that predicate. A retained
byte/word LDA relationship qualifies M on a repeat edge. Optional unknown-width
operand high bytes remain unread. Full unknown counters retain partial work at
the exact caller budget instead of claiming complete loop recovery.

RAM self-modification refetches a replaced opcode or bank operand with its new
write witness. NMI/IRQ after completion pass the full counter into handlers,
whose real word PHA/PLA save and restore support nested RAM calls and matched
RTI resumption. MDMA uses a counter-derived mask, and a block write to MDMAEN
preserves distinct counter outcomes before the DMA work. Qualified HDMA after
completion preserves the same CPU facts while supplying another RAM routine.
Pre/post-transfer budgets retain exact pending PCs/counters without fetching
the next instruction.

`src/domain/snesBlockMove.test.ts` independently enumerates compatible 16-bit
counter values, byte/word predicates, flags and live M choices. It rejects
forged counter values/producers despite matching successor copies, fabricated
CPU flags and a completion edge contradicted by a retained nonzero relation.
The initial two controls failed before implementation
(`.cache/sfc-block-count-before.log`); their successful workflows now live in
the shared verifier instead of duplicate module scenarios.

Production partitions nonzero inputs by their first set bit, with at most
sixteen symbolic cases and no unknown-value enumeration. Edge facts retain
actual memory effects and current register/flag witnesses; a counter proof
does not restore a lost call frame. These are conditional static derivations,
without hardware/emulator execution or automatic interrupt/HDMA scheduling.
The package hook is maintained; isolated installation and the full package
gate need separate verification.

The complete SFC source run passed 28 files / 215 tests
(`.cache/sfc-block-count-source-final.log`), including all twenty new native
capture workflows and their named output contract. Typecheck/lint passed
(`.cache/sfc-block-count-fast-final.log`), and test discovery found all 1,084
files exactly once (`.cache/sfc-block-count-test-discovery.log`).

The complete SFC delivery/schema run passed 30 files / 58 tests
(`.cache/sfc-block-count-public-final.log`), including all 682 authored SFC
workflow groups through actual CLI/default-SDK delivery. Complete retained
Evidence, text/structured parity, advertised input/output Schema validity and
output union guards passed on the rebuilt runtime. This is focused SFC delivery
verification, without an isolated package installation or full-package gate.

## SFC / SNES uncertain stack-count verification scope

`scripts/verify-package-snes-stack-pointer.mjs` now maintains fifty-two authored
workflow groups. Sixteen additional groups extend the partial-pointer controls
below through native capture and its named output contract, actual
CLI/default-SDK delivery and the existing package hook. The programs, pointer
masks, return outcomes, roots, work budgets and cartridge offsets remain literal
expectations; the verifier imports no production CPU or stack interpreter.

PHA/PHX/PHY and PLA/PLX/PLY with unknown M/X retain only SP bits common to the
possible counts. Native mode admits one or two bytes; emulation admits one.
TSC/XBA and byte ORA turn a common high byte into an RTL instruction in WRAM,
then a fresh TDC/TCS stack permits its actual call and return. Cross-page
controls cannot prove that byte and leave RAM fetch unresolved. Unknown-E RTI
joins native four-byte and emulation three-byte pointer results, including a
page-crossing case, while retaining empty data/stack reads and no target/frame.

Native NMI and IRQ handlers begin with an unknown-width push over a protected
interrupt frame. The remaining SP bits supply a fresh RAM call without reviving
the interrupted frame. Missing SP, a convergent unknown-width loop and budgets
before/after TSC retain their unknowns, exact producers and pending work. An
earlier partial-SP control also checks that unknown counts cannot recover a
concrete pointer merely by entering emulation.

`src/domain/snesStackPointer.test.ts` independently enumerates all compatible
16-bit SP values and E modes for representative masks, checking every possible
one/two-byte or three/four-byte result. Separate schema controls reject forged
SP values/producers and revived caller ownership even with matching successor
copies. The initial regressions failed three tests before implementation
(`.cache/sfc-stack-count-before.log`). Successful behavioral controls now live
in the shared native/public verifier instead of duplicate module scenarios.

Pointer arithmetic examines at most three mode/count alternatives; it does not
enumerate unknown SP values in production. Unknown counts still retire frame
ownership and select no speculative stack reads. Unknown-width pushes retain
the conservative invalidation of prior RAM proofs. These are conditional
static derivations, without hardware/emulator execution or automatic interrupt
delivery. The package hook is maintained; isolated installation and the full
package gate need separate verification.

The complete SFC source run passed 27 files / 210 tests
(`.cache/sfc-stack-count-source-final.log`), including the extended fifty-two
native-capture workflows and their named output contract. Typecheck/lint passed
(`.cache/sfc-stack-count-fast.log`).

The complete SFC delivery/schema run passed 29 files / 57 tests
(`.cache/sfc-stack-count-public.log`), including all 662 authored SFC workflow
groups through actual CLI/default-SDK delivery. Complete retained Evidence,
text/structured parity, advertised MCP input/output Schema validity and output
union guards passed. This used that batch's rebuilt runtime; it does not
establish isolated-package installation or a full-package gate.

## SFC / SNES partial stack pointer verification scope

`scripts/verify-package-snes-stack-pointer.mjs` initially added thirty-six authored
workflow groups shared by native capture and the named contract, actual
CLI/default-SDK delivery and the package hook. Literal instruction bytes,
positions, return PCs, pointer masks and frame outcomes import no production
CPU, pointer, stack or status interpreter. Exact caller roots, work budgets,
original cartridge digests/bytes and retained ROM coordinates are checked.

TCS establishes a physical emulation stack from A.low with unknown hidden A,
or a common page-01 position at unknown E from TDC. Partial SP survives known
byte/word pushes and pulls; emulation entry recovers its low byte and enables
fresh RAM JSL/RTL. TSC/TSX-derived data supplies a RAM instruction. Numeric SP
unchanged through XCE preserves physical JSR/JSL/indexed-JSR frames in both
directions; same-position TCS preserves compatible frames at native, emulation
and unknown E. XCE page projection retains fixed saved bytes without granting
an original return from the new page. Still-unlocated incompatible geometry and
independent TCS replacements retire identity.

Native/emulation NMI frames survive the pointer-preserving XCE as physical
bytes, but incompatible RTI counts retain null return frame identity. The
emulation-to-native case supplies an extra known PBR byte: its target equals
the original continuation, while only its first three pulls belong to that
frame. This exposed and fixes a producer rule accepting a matched prefix as a
complete return (`.cache/sfc-stack-pointer-source-initial.log`).
Restoring an earlier SP cannot revive a lost frame, and equal partial bounds
cannot prove that an unrelated TCS preserves an opaque caller.
A wrapped emulation frame is overwritten during a temporary native interval;
both same-value and changed-value aliases retire its identity. This exposed
an obsolete native range assumption that missed the saved byte on the other
side of an earlier page wrap
(`.cache/sfc-stack-pointer-wrapped-alias-before.log`). Alias checks now follow
the owned physical byte chain across mode changes.

TXS mode projections, a convergent partial-pointer loop, unknown push widths,
pre/post-TCS budgets and native interrupt pushes at partial SP extend the
controls. A handler can recover its physical stack and call fresh RAM code
without claiming the unqualified interrupted frame.
`src/domain/snesStackPointer.test.ts` independently enumerates concrete
16-bit positions for pointer projection and known-count arithmetic, rejects
forged values/producers despite matching successor copies, and checks
convergence with distinct producer annotations. Initial controls failed six
tests before implementation (`.cache/sfc-stack-pointer-before.log`).

These are conditional static derivations, without hardware/emulator execution
or automatic interrupt delivery. Unknown counts do not select speculative
frame reads; pointer masks are not dynamic value or frame identity. The shared
package hook is maintained; a fresh isolated install and the full package
gate need separate verification.

The complete SFC source run passed 27 files / 208 tests
(`.cache/sfc-stack-pointer-source-final.log`). Focused return controls passed
(`.cache/sfc-stack-pointer-returns.log`), typecheck/lint passed
(`.cache/sfc-stack-pointer-fast-final.log`), and test discovery found all 1,082
files exactly once (`.cache/sfc-stack-pointer-test-discovery.log`).

The complete SFC delivery/schema run passed 29 files / 57 tests
(`.cache/sfc-stack-pointer-public-final.log`), including all 646 authored SFC
workflow groups through actual CLI/default-SDK delivery. Complete retained
Evidence and text/structured parity checks passed, together with advertised
MCP input/output Schema validity and output union guards. This run used that
batch's rebuilt runtime after both return-identity fixes; it is not an isolated
package-install or full-package-gate verification.

## SFC / SNES mode and common stack verification scope

`scripts/verify-package-snes-mode.mjs` maintains thirty-six authored workflow
groups shared by native capture and the named output contract, actual
CLI/default-SDK delivery and the package hook. Literal programs and expected
instruction lengths, vectors, return PCs, stack addresses and mode facts import
no production mode, CPU, stack or status interpreter. Exact roots, work budgets,
original file/digest and retained ROM coordinates are checked.

Either root word width establishes native E on page 01 before RAM calls,
NMI/IRQ and BRK/COP; four-byte frames restore the exact continuation through RTI.
At genuinely unknown E, JSR, JSL and indexed JSR retain complete physical frames
across unrelated stores and nested RAM calls when both modes agree on all
addresses and final SP. A wrapping or missing SP cannot establish that frame.
An aliased return-byte overwrite retains a constructed target with null frame
identity and cannot complete the original caller continuation.
Raw PLP bits qualify only widths common to native and forced emulation results.
PHP retains common concrete/partial P encodings and conditional emulation B.
Unknown E now reaches the E condition lane before RTI or interrupt entry,
where each child selects its own frame length/vector without executing an
ambiguous movement or selecting an optional shared-frame suffix. PHA/PEA page boundaries and a native-style
PEA/PLP/PLA RAM program exercise the distinct wrapping rules. A budget leaves the
post-PLP immediate pending with its qualified byte width.

`src/domain/snesMode.test.ts` also compares closure and status-changing opcodes
with all compatible concrete CPU modes, restores partial P against independent
concrete status sets, and checks saved native/emulation encoding intersections.
Initial controls failed four tests before implementation
(`.cache/sfc-mode-before.log`). These are conditional static derivations and
do not establish hardware/emulator execution or automatic interrupt delivery.
The shared package hook is maintained; a fresh isolated installation and the
full package gate need separate verification.

The complete source run passed 26 files / 193 tests
(`.cache/sfc-mode-source-final.log`). The mode/status concrete oracles passed
(`.cache/sfc-mode-oracle.log`). Typecheck/lint passed
(`.cache/sfc-mode-fast-final.log`), and test discovery found all 1,080 files
exactly once (`.cache/sfc-mode-test-discovery.log`).

Public verification passed all 28 selected files / 56 distinct tests across
the mode/schema lane and existing SFC lane (`.cache/sfc-mode-public.log`). The
updated mode lane also passed after the stack-alias control was added
(`.cache/sfc-mode-public-final.log`). Together these cover all 610 current
authored SFC workflow groups through actual CLI/default SDK with complete
retained Evidence and text/structured parity, plus advertised-schema and
output-contract guards. Targeted formatting and `git diff --check` passed.

## SFC / SNES live width verification scope

`scripts/verify-package-snes-live-width.mjs` maintains thirty-six authored
workflow groups shared by native capture and the named output contract, actual
CLI/default-SDK delivery and the package hook. Literal programs and expected
widths, instruction lengths, table targets, RAM bytes and return relationships
import no production CPU/value/status interpreter. Exact roots, work limits,
file digests, original ROM coordinates and unchanged input files are checked.

N/Z branches distinguish live unknown M or X after A/X/Y producers, then decode
byte/word immediates and complete RAM JSL/RTL or indexed JSR/RTS. Partial
CMP/CPX/CPY operands can exclude a complete byte equality and qualify word mode
without inventing an inverse operand value or reading an optional high byte.
Neutral flag instructions and writes to the other width flag preserve a live
link. Explicit writes to the linked flag, XCE with possible emulation entry,
and fixed-width TDC/TSC/XBA exercise its boundaries. Byte X qualifies both index
high bytes, including a Y that previously admitted a nonzero high byte.

Native NMI and IRQ cases begin with unknown E/M and a page-01 stack. A word
qualification establishes native E, permits the four-byte interrupt frame,
restores word M through RTI after a byte-mode handler writes RAM RTL, and
completes the subsequent RAM call. Separate interrupts before qualification
show that RTI restores P without recreating the former value-to-width link.
Budgets before/after the qualifying branch retain pending code and do not
consume immediate operands.

Source cases additionally cover an established native XCE, explicit mode
replacement without value changes, fixed TCD as well as TDC/TSC/XBA semantics,
and forged width links despite matching successor witnesses. The initial
controls failed before implementation (`.cache/sfc-live-width-before.log`).
These conditional static derivations do not establish execution on hardware
or an emulator. They retain no historical register snapshots and replay no
mode-specific optional bus effects. A retired or ambiguous link stays unknown.
The package hook is maintained; a fresh isolated install and the full package
gate need separate verification.

The complete SFC source run passed 25 files / 182 tests
(`.cache/sfc-live-width-source-final.log`). The expanded fixed-width transfer
control also passed (`.cache/sfc-live-width-fixed-flags.log`).
Typecheck/lint passed (`.cache/sfc-live-width-fast-final.log`), and test discovery
found all 1,078 files exactly once (`.cache/sfc-live-width-test-discovery.log`).

The complete SFC public run passed 27 files / 55 tests
(`.cache/sfc-live-width-public.log`), covering all 574 authored SFC workflow
groups through actual CLI/default SDK with complete retained Evidence and
text/structured parity, plus advertised-schema and output-contract guards.
Targeted formatting and `git diff --check` also passed.

## SFC / SNES register predicate verification scope

`scripts/verify-package-snes-value-predicate.mjs` maintains thirty-six authored
workflow groups shared by native capture and the named contract, actual
CLI/default-SDK delivery and the package hook. Literal code and expected
register/data/control facts import no production CPU, value, status or memory
interpreter. Original file/digest, exact roots, work budgets, retained ROM
coordinates and unchanged inputs are checked.

Byte/word zero branches on loaded A/X/Y qualify ROM indexed JSR tables and
matched RTS. Sign branches derive callable RAM RTL through A and index
transfers while byte operations retain hidden A. Equality branches use literal
CMP/CPX/CPY operands or a partially known RAM operand. Inverse equality resolves
only a single remaining bit against a complete operand; a partial RAM operand
cannot select an inverse value. Independent unknown RAM bytes avoid assuming
input-value identity. Acquired bits survive ordinary push/pull, RAM reload,
WMDATA and REP replacing N. Immediate BIT replaces only the old Z relationship;
memory BIT's N cannot qualify A's sign.

Caller flags and a PLP-restored status cannot establish a fresh A relationship.
NMI and IRQ replace A in their handler and return through matched RTI; restored
caller N cannot qualify the replacement A. A separate handler branches on its
own A, retains its acquired sign through REP and RTI, and resumes two distinct
RAM-code versions: RTL and XBA, with only the former completing the new call.
Discarding a possible nonzero index high byte retires its old word relationship;
widening and an already zero high byte preserve valid predicates. The latter
regression exposed duplicate width application, now owned once by decoded
effects or the actual status pull. Unknown M retains
one shared N/Z producer width and rejects contradictory sign/zero paths. The
live-width lane above extends this to current decode width while its link
remains valid. Budgets stop before or after the branch
without fetching its pending code.

`src/domain/snesValuePredicate.test.ts` compares symbolic results, mode choices
and N/Z with independent concrete byte/word truth sets, including partial
comparison operands, inverse predicates and a shared unknown producer width.
Graph checks cover producer/edge constraints, exact push witnesses, flag
replacement, independent restored/caller flags, index truncation, fixed-point
convergence and forged producers despite matching successors. The initial
loaded-X table and negative-A RAM-code controls failed before implementation
(`.cache/sfc-predicates-before.log`).

These are conditional static derivations. They do not establish observed
register values, hardware/emulator execution, automatic interrupts, dynamic
value identity, register aliases, RAM writeback or C/V back-propagation.
Current CPU-width recovery is covered by the separate live-width lane above.
The shared package hook is maintained; a fresh isolated
installation and the full package gate require their own verification.

The complete SFC source run passed 25 files / 172 tests
(`.cache/sfc-predicates-source-final.log`). Typecheck/lint passed
(`.cache/sfc-predicates-fast.log`), test discovery found all 1,077 files once
(`.cache/sfc-predicates-test-discovery.log`), and targeted formatting plus
`git diff --check` passed. The no-loss width regression failed in the initial
complete source run (`.cache/sfc-predicates-source.log`) and passes after the
single-owner correction (`.cache/sfc-predicates-width-ownership.log`).

The complete SFC public run passed 26 files / 54 tests
(`.cache/sfc-predicates-public.log`), covering all 538 authored SFC workflow
groups through actual CLI/default SDK with complete retained Evidence and
text/structured parity, plus the advertised-schema and output-contract guards.

## SFC / SNES binary flag verification scope

`scripts/verify-package-snes-binary-flags.mjs` maintains thirty-six authored
workflow groups shared by native capture and the named output contract,
actual CLI/default-SDK delivery and the package hook. Literal programs and
expected masks/flags import no production ALU, CPU, status or memory
interpreter. Original file/digest, exact caller roots, work budgets and retained
ROM coordinates are checked, and input cartridges remain unchanged.

Byte and word ADC/SBC, accumulator/memory INC/DEC and all four X/Y steps
derive nonzero results without any stable result-one bit. Binary carry and
zero-prefix facts share at most four states per CPU bit, without whole-byte
enumeration. N/Z/C/V remain qualified independently. INC/DEC and index steps
retain C/V; CMP/CPX/CPY retain V. Word RMW still reads low/high and writes
high/low with the actual RAM read/write witnesses. Unknown C/M/X/D joins retain
only common flags; unknown-width operand reads do not invent high-byte evidence.

NMI, unmasked IRQ and BRK handlers encode the newly proven Z in PHP, derive an
actual RAM RTL, complete matched RTI and resume a matched JSL/RTL. RTI restores
the original I and N/Z/V, including an unmasked caller's I=false. A separate
PHP-derived bank feeds JML through a three-byte RAM pointer and returns through
the original JSL frame. Negative controls admit zero when it remains possible
and do not recover stronger nonzero information from a stored/reloaded result
mask alone. Budgets stop immediately before or after ADC.

`src/domain/snesByteBits.test.ts` checks all 262,144 concrete byte operand/carry
combinations against independent full-width binary arithmetic and exact
C/N/Z/V. Representative partial byte/word masks enumerate every admitted input,
including a full unknown word against a fixed operand. The graph regression
recomputes a proven nonzero result even when forged successor flags agree with
the forgery. The initial graph controls failed before the fix
(`.cache/sfc-binary-flags-before.log`). These are conditional static derivations,
not measured hardware/emulator execution or automatic interrupt scheduling.

The complete SFC source run passed 24 files / 157 tests
(`.cache/sfc-binary-flags-source.log`). Typecheck/lint passed
(`.cache/sfc-binary-flags-fast.log`), test discovery found all 1,075 files once
(`.cache/sfc-binary-flags-test-discovery.log`), and targeted formatting plus
`git diff --check` passed. The shared package hook includes the same thirty-six
groups; this does not claim a fresh isolated package installation or the full
package gate.

The complete SFC public run passed 25 files / 53 tests
(`.cache/sfc-binary-flags-public.log`), covering all 502 authored SFC workflow
groups through actual CLI/default SDK with complete retained Evidence and
text/structured parity, plus the advertised-schema and output-contract guards.

## SFC / SNES decimal bit dataflow verification scope

`scripts/verify-package-snes-decimal-bits.mjs` maintains thirty-six authored
workflow groups shared by native capture, actual CLI/default-SDK delivery and
the package hook. Literal instruction programs, result masks and flags import
no production ALU or status interpreter. Original file/digest, exact caller
roots, work budgets, retained ROM coordinates and unchanged inputs are checked.

Partial byte/word ADC/SBC preserve known result bits, carries/borrows across
bytes, pre-correction V and adjusted N/Z, including input digits A-F. Two initial
low-nibble/word regressions failed before implementation
(`.cache/sfc-decimal-bits-before.log`). The old whole-byte-unknown fallback is
removed. Production uses two/four nibble stages, with at most four states for
carry and zero-prefix facts and sixteen values per operand digit. It does not expand byte or
word products. The zero-prefix state proves nonzero results with no stable one
bit; unknown placeholders cannot be mistaken for an actual zero.

Authored paths exclude impossible zero branches, generate an actual RAM RTL
from an invalid-digit partial result and derive a RAM bank for a
JML through a three-byte RAM pointer. The original JSL/RTL frame remains matched.
RAM, ROM and WRAM-port operands retain their actual byte witnesses; a word port
operand reads WMDATA and the unavailable next CPU register, incrementing the
port once without inventing a second WRAM byte. MVN retains decimal-result bits
through RAM before PLP; copied status uses its actual encoded bits. Decimal
ADC/SBC in byte mode preserve A's hidden high byte.

Unknown M/C/D retain only shared results and flags. A partial operand can retain
known low bits across binary and decimal interpretations without choosing D.
Partial decimal data can establish or clear D through an actual PLP, qualifying
subsequent decimal or binary code. NMI clears D before handler arithmetic; RTI
restores the saved D while keeping handler A effects. A handler using SED can
generate RAM code and return through matched RTI before a resumed matched RAM
call. CLD control coverage rejects borrowing decimal-only bits.

Budgets stop immediately before or after ADC. An authored decimal loop first
refines unknown V to false, then reaches a fixed point after eight examined
states and two ADC contexts. Each producer witness is retained. Unknown-bit and
input/carry correlations beyond the digit state machine remain conservative.
These are static derivations, not observed hardware/emulator execution,
automatic interrupt scheduling or whole-game compatibility.

`src/domain/snesDecimalBits.test.ts` checks all 262,144 concrete byte ADC/SBC
operand/carry combinations against an independent scalar full-width WDC
sequence, including invalid digits. Representative partial masks enumerate
every admitted concrete input and compare exact masks/C/N/Z/V; word cases check
byte-boundary carries and pre-correction overflow, including a full unknown
word against a fixed operand. The scalar oracle does not use production nibble
transfer or flag functions. Primary ares sequences are linked in the SFC guide.

The complete SFC source run passed 24 files / 152 tests
(`.cache/sfc-decimal-bits-source.log`). Typecheck/lint passed
(`.cache/sfc-decimal-bits-fast.log`), test discovery found all 1,074 test files
once (`.cache/sfc-decimal-bits-test-discovery.log`), and targeted formatting plus
`git diff --check` passed.

The complete SFC public run passed 24 files / 52 tests
(`.cache/sfc-decimal-bits-public.log`), covering all 466 authored SFC workflow
groups through actual CLI/default-SDK delivery with complete retained Evidence
and text/structured parity, plus the advertised-schema and contract guards.
The shared package hook includes the same groups; this run does not claim a
fresh isolated package installation, the full package gate or real emulator
execution.

## SFC / SNES known-bit dataflow verification scope

`scripts/verify-package-snes-known-bits.mjs` maintains forty-two authored workflow
groups shared by native capture, actual CLI/default-SDK delivery and the package
hook. Literal opcodes, expected masks, flag bits and targets import no production
CPU, ALU or status interpreter. Every workflow checks original file/digest,
caller roots, work budget, retained source coordinates and unchanged input.

Saved P can have M cleared/set/toggled and C forced independently; closing its
remaining unknown bits produces a concrete byte. Literal operations produce an
actual RAM RTL, a new matched call and exact return. Partially known sign bits
exclude impossible branches. Memory AND/ORA/EOR, BIT immediate/memory, TSB/TRB,
shifts/rotates, INC/DEC and binary ADC/SBC preserve known masks, byte-crossing
bits, carry and N/Z/V at their selected width. Memory RMW retains original
read indices and writes; WMDATA RMW reads one physical byte and writes the next
port position without an extra read. Block copies preserve the source mask.
Unknown carry affects its possible bit rather than erasing the full result.

An NMI handler modifies an extra saved P, derives word-width RAM code and returns
through its intact interrupt frame before the resumed RAM call. Consuming and
modifying the original interrupt P can still derive an RTI target and resumed
word decoding, while the original interrupt continuation remains unresolved.
Exact budgets stop before/after the ALU, push or PLP without speculative work.
Unknown decimal mode joins binary and WDC decimal bit outcomes without choosing
one. The decimal-bit lane above extends partial-byte result and flag coverage.

Unknown X width preserves low index bits and high zero bits common to both
admitted widths. A word-sized A with zero high byte can establish the same X
value in both modes and resolve an actual indexed indirect jump. PLP with
unknown X keeps the low byte of an existing word index for TXA. Both original
width-loss regressions failed before the correction
(`.cache/sfc-known-bits-width-before.log`).

`register_byte_facts`, RAM `byte_facts` and raw partial stack data share the same
known-mask/value and producing-state/byte representation. The prior saved-P-only
register origins and private RAM stack-value ancestry index are removed.
Protected stack matching uses the current direct stack writer; raw copied bits
never reconstitute a saved frame. Concrete values do not duplicate byte facts,
unknown placeholders cannot contain claimed one bits, and source-proof replay
checks every producing instruction, read and write.

State identity uses register bit patterns so an authored AND/BRA loop converges
after four examined states. Every examined producer keeps its own witnesses;
a shared state must select the complete register annotation of an admitted
incoming path. Mutating a loop witness to an unrelated earlier producer is
rejected even when masks and values still match. Future/unavailable producers
and forged copied metadata remain rejected. The initial M-bit/RAM-call and sign
branch regressions failed before implementation
(`.cache/sfc-known-bits-before.log`).

`src/domain/snesByteBits.test.ts` independently enumerates every concrete value
admitted by representative partial-byte masks, plus a word carry case, checking
logical truth sets and binary result masks/carry/signed overflow. Production
arithmetic joins carries per CPU bit, without enumerating byte products. These
are static authored proofs, not observed CPU/emulator execution, automatic
interrupt scheduling, unknown-bit relational reasoning or whole-game coverage.
The primary ares ALU/status/transfer sequences are linked in the SFC guide.

The complete SFC source run passed 23 files / 146 tests
(`.cache/sfc-known-bits-source-verified.log`). Typecheck/lint passed
(`.cache/sfc-known-bits-fast-verified.log`), test discovery found all 1,072 files
once (`.cache/sfc-known-bits-test-discovery.log`), and targeted formatting plus
`git diff --check` passed.

The strengthened loop forgery changes both incoming and outgoing annotations
consistently, leaving masks/values unchanged; the admitted-incoming-witness
guard still rejects it. All 13 focused RAM/stack proof tests passed
(`.cache/sfc-known-bits-proof.log`) and typecheck/lint passed again
(`.cache/sfc-known-bits-fast-proof.log`).

The complete SFC public run passed 23 files / 51 tests
(`.cache/sfc-known-bits-public.log`), covering all 430 authored SFC workflow
groups through actual CLI/default-SDK delivery with complete retained Evidence
and text/structured parity, plus the advertised-schema and contract guards.
The package hook includes the same groups; this run does not claim a fresh
isolated package installation, the full package gate or real emulator execution.

## SFC / SNES register status transport verification scope

`scripts/verify-package-snes-register-status.mjs` maintains thirty-six authored
workflow groups shared by native capture, actual CLI/default-SDK delivery and
the package hook. Literal instruction bytes and expected results import no
production CPU, status, register or stack interpreter. Every workflow checks
the original file/digest, exact caller roots, work budget and retained ROM
coordinates, and leaves the input unchanged.

PHP/PLA values survive STA, PHA, memory LDA/LDX/LDY, A/X/Y transfers and XBA.
Byte index transfers, A's hidden high byte, independent word-pull/load bytes,
PLX/PLY high-byte copies and word stores retain the exact partial status origin.
PEI uses its two original pointer reads without speculative extra accesses.
WMDATA loads/stores preserve the current byte writer and increment once.
Current reports use the generic `register_byte_facts` representation described
above; the initial saved-P-only register origin indices are removed. Re-pushed
partial values have role `data`, raw bit facts and new stack identities, without
reviving any consumed saved frame. Equal known-bit contexts can share a
continuation while retaining admitted incoming derivation witnesses.

An NMI handler transports status through registers, restores word width, writes
actual RAM RTL code and returns through its intact RTI frame; the resumed JSL
and RTL retain their own matched frame. A handler consuming its original status
then copying it back can derive an RTI target from the actual bytes, while its
original interrupt continuation remains unresolved. RTI preserves handler
register origins when restored X permits them, and discards index high origins
when restored X is set. Emulation PHP and NMI retain distinct B values across
native-mode re-entry. Equally null-valued sibling status bytes remain distinct.
Exact work budgets stop before or after PLP without speculative restoration.

Modified arithmetic/logical/shift values and index increments now retain their
new known bits rather than borrowing the unmodified P. Unknown replacement
loads and word overwrites cannot revive earlier bits; index width clobbers
retain their actual zero high byte. Producer proof mutations reject an
unavailable register witness and forged metadata on a copied push. The two
original PLA/store and PLA/push regressions failed before implementation
(`.cache/sfc-register-status-before.log`). This lane initially qualified exact
saved-status transport; the known-bit lane extends operation coverage. Neither
lane establishes observed CPU execution, automatic interrupt scheduling or
whole-game compatibility. Register/stack rules
follow the primary ares sequences linked in the SFC guide.

The full SFC source run passed 22 files / 138 tests
(`.cache/sfc-register-status-source-final.log`). Typecheck/lint passed
(`.cache/sfc-register-status-fast.log`) and test discovery found all 1,070 test
files once (`.cache/sfc-register-status-test-discovery.log`). Targeted formatting
and `git diff --check` passed.

The full SFC public run passed 22 files / 50 tests
(`.cache/sfc-register-status-public.log`), covering all 388 authored SFC workflow
groups through actual CLI/default-SDK delivery with complete retained Evidence
and text/structured parity, plus the advertised-schema and contract guards.
The package hook includes the same groups; this run does not claim a fresh
isolated package installation, the full package gate or real emulator execution.

## SFC / SNES partial status dataflow verification scope

`scripts/verify-package-snes-status-flow.mjs` maintains twenty authored workflow
groups shared by native capture, actual CLI/default-SDK delivery and the package
hook. Literal programs and expected flags import no production CPU, status,
memory, stack or transfer interpreters. Original files/digests, exact caller
roots, work budgets and retained ROM coordinates remain checked.

Native PHP keeps known N/V/I/D and M/X while C/Z remain unknown through a
WRAM-port PLP. A port RTI restores the same partial status while retaining
unavailable PC/PBR bytes and an unresolved target; the port increments once.
Restored word width decodes an actual word load, builds RAM RTL code and admits
a new matched call. Emulation NMI, COP and PHP distinguish saved B after an E
change, preserving partial flags through their current port writer.

Direct MVN, WMDATA source and destination copies, chained MVN/MVP and overlapping
copies preserve status through exact read/write witnesses. Current reports use
generic byte facts rather than the earlier private stack-value ancestry index;
copies grant no protected frame identity. Unknown port addresses, direct overwrites and
overwrites after a copy cannot revive old status. Two branches store different
partial flags in equally null-valued bytes; their copied RAM versions and
restored flags remain distinct. Reverse MDMA and indirect HDMA WRAM collisions
retain the actual blocked zero rather than borrowing source P, without a port
read or increment. Budgets stop immediately before or after PLP without
speculative reads or flag restoration.

Both original producer regressions failed before implementation
(`.cache/sfc-status-flow-before.log`). Proof mutations reject a missing current
port writer and a copied byte relabeled as a register store. The existing bus
replay recomputes copy ancestry from actual read witnesses, including blocked
transfers, and continues validating every source byte and output field.
WMDATA forwarding and block/transfer behavior follow the ares implementations
linked from the SFC guide. These are static derivations, not observed hardware
or emulator execution, automatic interrupt scheduling, a general partial-bit
ALU/register lattice or whole-game compatibility.

The complete SFC source run passed 22 files / 135 tests
(`.cache/sfc-status-flow-source.log`). Typecheck/lint passed
(`.cache/sfc-status-flow-fast.log`), test discovery found all 1,069 test files
once (`.cache/sfc-status-flow-test-discovery.log`), and targeted formatting plus
`git diff --check` passed.

The complete SFC public run passed 21 files / 49 tests
(`.cache/sfc-status-flow-public.log`), covering all 352 authored SFC workflow
groups through actual CLI/default-SDK delivery with retained Evidence parity,
along with the advertised-schema and contract guards. The shared package hook
includes the same groups; this run does not claim a fresh isolated installation
or the full package gate.

## SFC / SNES RAM stack verification scope

`scripts/verify-package-snes-ram-stack.mjs` maintains twenty-two authored workflow
groups shared by native capture, actual CLI/default-SDK delivery and the SFC
package hook. Literal CPU programs and expected stack bytes import no production
CPU, stack, transfer or mapping interpreters. Original files/digests, exact roots,
work budgets and retained ROM coordinates remain checked.

TXS/TCS select stacks written by stores, MVN, MDMA and caller-qualified HDMA.
RTS/RTL/RTI preserve ordered bus reads, actual RAM writers and word/bank/status
rules. Ordinary PLA/PLX/PLY/PLB/PLD/PLP read stored bytes; a pulled RTL opcode
feeds copied RAM code and an actual new JSL/RTL chain. Current ROM stack reads,
WRAM-port auto-increment and DMA-register values retain their original source
and effects. Native SP wrap, emulation page-01 wrap and partial word pulls retain
their exact addressed bytes. Unknown overwrites differ from uninitialized RAM
through their write identities. Sibling paths keep distinct stack versions,
and a bounded return retains its known target pending and unfetched.

Equal-value and redirected return-slot writes retire the original frame while
allowing the actual target to be followed. An NMI handler changes saved PC,
copies RAM code and returns through those current bytes; the original interrupt
continuation remains unproven. Partial emulation NMI/COP status survives through
its RAM writer after changing to native mode. `status_emulation_break` keeps the
saved B bit distinct from the source CPU's forced X, so native restoration uses
the actual stored width bits while retaining other partial flags.

Four original producer regressions failed before implementation
(`.cache/sfc-ram-stack-before.log`). Proof mutations reject missing bus reads,
incorrect writer indices and forged restored widths. Ordinary and return pulls
share one bus interpretation; return targets are calculated once and their
validation reuses the replayed bus proof. The decoded-state read bound is four,
from native RTI's real P/PC/PBR footprint. Writes still require WRAM backing for
protected frames; reading ROM as stack does not establish writable stack storage.

Earlier alias tests now distinguish a known control target from a matched frame,
including actual replacement P=0, return-slot RMW and DMA/HDMA writes. Their
original call/interrupt identity failures remain checked. The DMA alias fixture
stops at its newly reachable literal target; it no longer decodes padding into
a repeated setup loop. Operand ROM-read assertions continue checking every ROM
read while stack reads retain their separate current bus witnesses. These are
static derivations, not observed execution, automatic interrupt delivery or
whole-game compatibility. The later partial-status lane adds direct copy and
port ancestry; general register/ALU paths can still retain unknown bytes.

The complete SFC source run passed 22 files / 132 tests
(`.cache/sfc-ram-stack-source-verified-final.log`). Typecheck/lint passed
(`.cache/sfc-ram-stack-fast.log`), test discovery found all 1,068 test files
once (`.cache/sfc-ram-stack-test-discovery.log`), and targeted formatting plus
`git diff --check` passed.

The complete public SFC regression passed 20 files / 48 tests
(`.cache/sfc-ram-stack-public.log`), including all 332 authored SFC workflow
groups through actual CLI/default-SDK delivery with retained Evidence parity.
The shared package hook retains these cases; this run does not establish a
fresh isolated install or the complete package gate.

## SFC / SNES stack constructed return verification scope

`scripts/verify-package-snes-stack-returns.mjs` maintains thirty-one authored
workflow groups shared by native capture, actual CLI/default-SDK delivery and
the SFC package hook. Literal pushed bytes, destinations and frame identities
import no production decoder, stack or mapping helpers. ROM digests, caller
roots, work budgets, original file bytes and retained CPU/file witnesses remain
checked.

PEA and positive/negative PER construct RTS targets. PHK/PHB, byte/word PHA and
ROM/RAM-backed PEI cover target words, selected banks and source provenance.
Emulation byte pushes exercise page-01 wrapping and opaque stack positions;
native-style PEA with an opaque or crossed-page stack remains unqualified.
Native and emulation constructed RTI distinguish pulled PBR from current PBR,
do not increment PC, restore raw or partial PHP status and apply restored X's
high-byte clearing. A constructed RTI reaches copied WRAM code with an actual
JSL/RTL call chain. RTS/RTL word overflow preserves the chosen bank and reaches
WRAM mirrors.

Known trampolines retain the untouched caller beneath them; a stopped target
does not complete that caller. Ordinary PLA retires a protected frame as soon
as it takes a saved byte. Re-pushing that value can establish a control target
without fabricating the old frame identity. RTS on a JSL frame and RTL on a JSR
frame follow only the bytes actually pulled, retire the consumed frame and
leave its continuation unresolved. NMI/COP handlers trampoline above an intact
interrupt frame, copy RAM code, complete the interrupt through matched RTI and
then call the copied code. Unknown PC/PBR bytes retain examined pulls and the
resulting stack; an equal-value alias overwrite still invalidates the proof.
A two-item budget retains a known target pending and unfetched.

Five original producer regressions failed before implementation
(`.cache/sfc-stack-return-before.log`). Proof cases also reject missing or
excluded alternatives, reversed reads, incorrect PC increments and invented
matched-frame identities. Every return instruction must retain exactly its
one target or unresolved alternative. The earlier mixed-frame fixture now
retains its concrete current-bank RTS target while preserving the unmatched
JSL continuation and all other failure cases.

Stack/PC rules follow the WDC data sheet and ares instructions linked from the
SFC guide. These are static derived paths, not observed execution, automatic
interrupt delivery or whole-game compatibility. The later RAM stack lane adds
current bus reads without reconstructing lost saved-frame identities.

The complete SFC source run passed 21 files / 127 tests
(`.cache/sfc-stack-return-source-verified.log`). Typecheck/lint passed
(`.cache/sfc-stack-return-fast.log`), and test discovery found all 1,066 test
files once (`.cache/sfc-stack-return-test-discovery.log`).

The complete public SFC regression passed 19 files / 47 tests
(`.cache/sfc-stack-return-public.log`), including all 310 authored SFC workflow
groups through actual CLI/default-SDK delivery with retained Evidence parity.
Targeted formatting and `git diff --check` passed. The package hook shares these
cases; this run does not establish a fresh isolated install or the complete
package gate.

## SFC / SNES saved status byte verification scope

`scripts/verify-package-snes-status.mjs` maintains twenty-two authored workflow
groups shared by native file capture, actual CLI/default-SDK delivery and the
SFC package verifier hook. Its literal programs and expected status values
import no production CPU, status or mapping helpers. Original ROM bytes,
SHA-256, caller roots, work budgets and retained CPU/file witnesses are checked.

PHP materializes `$6B` for a copied or directly executed RAM RTL instruction;
the protected stack byte remains available to PLP after the nested call returns.
Native zero/all-one P bytes and all four M/X combinations retain their exact
bits. Ordinary and opaque emulation PHP both produce the B-set value without
claiming a physical stack address for the opaque case. Eight partial roots each
leave a different required flag unknown; PLP preserves that partial status,
and PLA cannot fabricate a complete RAM instruction. Modified copied P is
restored from its actual raw byte. A PHP-derived long pointer retains all three
RAM write witnesses and reaches its literal target.

Native and emulation NMI, IRQ, BRK and COP all save before setting I/clearing D.
Handlers read the saved byte through stack-relative RAM, copy it into code,
restore their original flags through RTI and then call that RAM code. Emulation
hardware B-clear `$6B` differs from software B-set `$7B` while X remains forced
eight-bit. Nested software/hardware entry retains both distinct saved bytes.
An equal-value overwrite of saved P still invalidates the protected return.
One-item PHP and interrupt budgets retain complete examined writes while
leaving PLA or the handler pending and unfetched.

Producer proof tests reject omitted complete values, filled-in partial status,
incorrect B bits and post-entry I/D encodings even when the forged stack values
and physical RAM writes agree with one another. Semantics are checked against
the WDC data sheet and ares entry/stack instructions linked from the SFC guide.
These are authored static derivations, not observed emulator/hardware execution,
automatic interrupt scheduling, a partial-bit ALU or whole-game compatibility.

The complete SFC source run passed 20 files / 121 tests
(`.cache/sfc-status-source-verified.log`). Typecheck/lint passed
(`.cache/sfc-status-fast.log`), and test discovery found all 1,064 test files
once (`.cache/sfc-status-test-discovery.log`).

The complete public SFC regression passed 18 files / 46 tests
(`.cache/sfc-status-public.log`), including all 279 authored SFC workflow groups
through actual CLI/default-SDK delivery with retained Evidence parity. Targeted
formatting and `git diff --check` passed. The shared package hook retains these
cases; this run does not establish a fresh isolated install or the complete
package gate.

## SFC / SNES condition flag verification scope

`scripts/verify-package-snes-conditions.mjs` maintains twenty-six authored
workflows shared by native file capture, actual CLI/default-SDK delivery and the
SFC package verifier hook. Its literal outcomes and paths import no production
flag, ALU, decoder or mapping helpers. Original files, SHA-256, CPU/file byte
witnesses and caller roots remain checked.

All eight conditional branches exercise known exclusion and unknown per-edge
refinement. The state key includes the declared condition values, so two paths
at one PC retain opposite predicates; a repeated test of that predicate excludes
the contradictory alternative. Register cases cover byte/word loads and
transfers, A's hidden byte, full-word TCD/TDC/TSC, XBA's low byte, index wrapping
and the known zero high byte of an unknown 8-bit index. Bit, compare, shift and
memory-modify cases retain their destination-width flags, preserve V when it
is not written, and distinguish BIT immediate from memory BIT and TSB/TRB's
pre-write test.

Binary and BCD ADC/SBC check intermediate overflow independently from adjusted
N/Z, including decimal zero with V set and common V with unknown decimal
result bytes. Register pulls, partial PHP status and raw pushed P retain their
actual flags. Native NMI/IRQ, BRK/COP and emulation NMI preserve flags on entry
and restore saved N/Z/V through RTI while the handler's changed A and RAM code
persist. An overwritten stack leaves unproven status unknown. Caller partial
assumptions, unknown widths and a one-item budget retain unknowns and unfetched
predicate-qualified successors. Four malformed flag objects reach the actual
SDK unchanged after advertised-schema rejection; connection reuse is checked.

The initial native regression followed the impossible BEQ fallthrough after
LDA #0 (`.cache/sfc-conditions-before.log`). Five earlier RAM/pointer/port/DMA
fork fixtures now use explicitly unavailable BIT operands, preserving their
distinct branch-isolation coverage with valid unknown predicates. The RAM
pointer fixture keeps its original join PC; the indirect-data join accounts
for its added BIT instruction. These fixtures continue checking both reachable
branches and their distinct RAM versions.

Producer proof tests forge flags with matching successors, branch admissions,
missing alternatives, child refinements, decimal V, saved/raw P and RTI status.
Malformed mnemonic lookup is also rejected without throwing. Graph validation
requires every decoded branch's exact alternatives and condition-qualified
admissions. Operand/ALU and status semantics are checked against the ares
WDC65816 sources linked from the SFC guide. These are authored static checks,
not observed hardware/emulator execution, a relational solver for unknown data,
automatic PPU/IRQ scheduling or whole-game compatibility.

The complete SFC source run passed 19 files / 116 tests
(`.cache/sfc-conditions-source-verified.log`). Typecheck/lint passed
(`.cache/sfc-conditions-fast-verified.log`), test discovery found all 1,062 test
files once (`.cache/sfc-conditions-test-discovery.log`), and targeted formatting
plus `git diff --check` passed.

The complete public SFC regression passed 17 files / 45 tests
(`.cache/sfc-conditions-public.log`), including all 257 authored SFC workflow
groups through actual CLI/default-SDK delivery with retained Evidence parity.
The package verifier hook shares these cases; this run does not establish a
fresh isolated install or the complete package gate.

## SFC / SNES arithmetic verification scope

`scripts/verify-package-snes-arithmetic.mjs` maintains twenty-seven authored
workflows shared by native file capture, actual CLI/default-SDK delivery and the
SFC package verifier hook. The literal programs and expected bytes, carry,
decimal/status changes and RAM targets import no production ALU, decoder,
mapper or status helpers. Every group preserves its original file, SHA-256 and
caller roots.

Binary and WDC decimal ADC/SBC exercise 8/16-bit carries, incoming borrow,
wraparound, A's hidden high byte and invalid BCD nibbles. Flat and indirect
ROM/RAM operands retain their actual read witnesses, including a data-bank
boundary and WRAM-port side effects. Computed values form RAM instructions and
long pointers followed through JSL/JML/RTL. Unknown C/M/D is never replaced with
a preferred interpretation: common bytes and carry remain useful while
disagreeing results stay unknown. Partial word cases preserve a known high byte
only when lower-byte carry qualifies it; unknown BCD digits cannot assume the
same identity rule as binary addition by zero. A bounded arithmetic operation
retains the next store pending without publishing an unexamined RAM write.

Root scenarios distinguish reset defaults, explicit null, explicit decimal
assumptions and caller-supplied CPU contexts. PHP/PLP and raw pushed P bytes,
CLD/SED and REP/SEP bit 3 qualify decimal mode. Native NMI/IRQ, emulation NMI and
BRK/COP save decimal mode before clearing it; intact RTI restores it and carry
while retaining the handler's changed A and newly executable RAM code. Masked
IRQ preserves decimal mode. Overwritten saved status, unproven PLP/RTI and
unknown entry mode keep their explicit uncertainty and unresolved return
boundaries. Malformed decimal-mode values reach the real default SDK unchanged
after advertised-input rejection; a subsequent ping checks connection reuse.

The native regression previously lost the ADC-derived RAM opcode
(`.cache/sfc-arithmetic-before.log`). Producer proof tests independently forge
arithmetic results and carry with matching successor facts, select a result
from unknown mode/carry, alter saved or raw status provenance and falsify
interrupt clearing or RTI restoration. The named graph schema rejects each
without throwing. Expected arithmetic and decimal status semantics are checked
against ares' WDC65816 ALU, interrupt, status and processor initialization
sources linked in the SFC guide. These are authored static derivations, not
observed emulator/hardware execution, whole-game compatibility or
external-provider 65816 decompilation. N/Z/V have their dedicated condition-flag
verification scope above.

The complete SFC source run passed 18 files / 110 tests
(`.cache/sfc-arithmetic-source-final.log`). Typecheck/lint passed
(`.cache/sfc-arithmetic-fast.log`), and test discovery found all 1,060 files once
(`.cache/sfc-arithmetic-test-discovery.log`). Targeted formatting and
`git diff --check` also passed.

The complete public/schema run passed 16 files / 44 tests
(`.cache/sfc-arithmetic-public.log`): all 231 authored SFC workflow groups,
including the twenty-seven new arithmetic/status groups, through actual
CLI/default SDK delivery and retained Evidence parity. The package verifier hook
is maintained; no fresh isolated installation or full package gate is claimed.

## SFC / SNES bit operation verification scope

`scripts/verify-package-snes-bit-operations.mjs` maintains eighteen authored
workflows through native cartridge capture, the named output contract and actual
CLI/default-SDK delivery. Its byte programs, arithmetic outcomes, source reads,
write order and expected PCs import no production ALU, decoder, mapper or RAM
helpers. The SFC package verifier includes the oracle; this hook alone does not
claim an isolated installation was run.

The cases form executable RAM bytes with shifts and memory AND/ORA/EOR, modify
a three-byte RAM target with word INC, and follow JSL/JML/RTL through that target.
Byte and word ASL/LSR/ROL/ROR/INC/DEC exercise carry, wraparound and A's hidden
high byte. TSB/TRB derive results from the examined memory byte and A. Every
memory word RMW reads low then high and writes high then low with both original
`data_reads` indices. Native and emulation indexed direct-page cases retain
their separate physical destinations. Known masks can establish a byte from
unknown A; missing carry preserves unknown rotated bits while still proving
outgoing carry. Unknown M retains a definite low INC result and only a possible
unknown high write.

CMP/CPX/CPY test unsigned carry with unchanged registers and excluded BCC/BCS
alternatives. Port RMW reads advance before writes; a word operation writes its
unknown high byte to the address register before its low data-port write and
retains the resulting invalidation. An NMI handler modifies RAM code and a long
pointer before RTI resumes the pending call. Disjoint RMW preserves an active
return; modifying its saved byte invalidates the chain. Ignored ROM writes keep
original source bytes and report their derived bus writes. A work limit after
RMW retains the next instruction pending without fetching a call or target.
Every workflow preserves the original file, SHA-256, caller roots and byte
witnesses.

The native regression failed before the change because LSR discarded the
computed RAM opcode (`.cache/sfc-bit-before.log`). Updated RAM-code and WRAM-port
oracles now check the stronger result: INC of a stored STP retains the JML
opcode prefix, and byte INC through WMDATA preserves the original code while
writing its result at the incremented address. Existing malformed, unknown,
cancellation and capacity cases remain in their source/public lanes.

`src/domain/snesBitOperations.test.ts` separately forges operand reads, RMW byte
order, output bytes, writer kind and read indices, and carry with matching
successor contexts. Producer proof replay rejects each without throwing.
Partial-byte tests reject an invented known low byte after an unknown load.
ALU results and byte order are checked against ares' WDC65816 algorithms and
modify instruction implementation, linked from the SFC guide. No actual
emulator execution, measured device timing, whole-game compatibility or external
65816 decompiler is claimed. The arithmetic and condition-flag lanes above
extend these checks.

The complete source run passed 17 SFC files / 105 tests
(`.cache/sfc-bit-source-verified.log`). Typecheck/lint passed
(`.cache/sfc-bit-fast.log`), and test discovery found all 1,058 test files once
(`.cache/sfc-bit-test-discovery.log`). Targeted formatting and
`git diff --check` passed.

The complete public/schema run passed 15 files / 43 tests
(`.cache/sfc-bit-public.log`), including all eighteen new bit-operation groups
and the earlier SFC workflows: 204 authored groups through actual CLI/default
SDK delivery with retained Evidence parity. The full package gate and a fresh
isolated package installation were not run.

## SFC / SNES source evidence verification scope

`scripts/verify-package-snes-evidence.mjs` maintains sixteen literal workflows
across LoROM, copier-prefixed LoROM, HiROM and ExHiROM. Native file capture and
actual CLI/default-SDK delivery share the same authored oracle; its CPU/file
coordinates, code, pointer tables, vectors and copy bytes import no production
mapper or decoder helpers. Each layout checks original paths and SHA-256,
CPU aliases, direct-page and control pointers, software interrupt vectors,
ROM-to-WRAM loads, MDMA/HDMA copies, executable WRAM and six followed returns.
The SFC package verifier includes this oracle without claiming a fresh isolated
installation was run.

Semantic mutations of genuine reports reach each named source output contract.
They change original extent, CPU/file offsets, payload offsets, mirror flags,
alias sets, vector/instruction/pointer/transfer witnesses and one mirrored
instruction value. A separately decoded vector-header byte changes consistently
across its instruction and frontier copies but contradicts the retained raw
header. A forged unavailable-source frontier contradicts mapped captured ROM.
These cross-field checks supplement the advertised JSON Schema; they are not
expressible as ordinary local JSON field constraints.

The native service test reproduces a provider changing its borrowed buffer
after admission while discovery yields. The original file stays unchanged, yet
without the owned snapshot the later opcode changed from NOP to STP
(`.cache/sfc-evidence-borrowed-before.log`). A prior semantic-coordinate probe
also accepted an instruction file offset shifted by one
(`.cache/sfc-evidence-before.log`). Both now reject or preserve the authenticated
source as appropriate. Separate real-provider query tests reject coherent
reports for a different CPU address, file offset or query omission; earlier
whole-snapshot digest mismatch and cancellation tests remain in place.

The complete SFC source run passed 16 files / 101 tests
(`.cache/sfc-evidence-source-final.log`). Typecheck/lint passed
(`.cache/sfc-evidence-fast.log`), and test discovery found all 1,056 files
exactly once (`.cache/sfc-evidence-test-discovery.log`).
The complete public/schema run passed 14 files / 42 tests
(`.cache/sfc-evidence-public.log`), covering all 186 authored SFC workflow
groups through actual CLI/default SDK. It includes the earlier NMI/IRQ/RTI,
BRK/COP, DMA/HDMA, RAM-code, pointer, decoder and cartridge checks alongside
the sixteen new source-evidence workflows. Targeted formatting and
`git diff --check` also passed. No fresh isolated package installation or full
package gate is claimed.

These are authored static source and delivery checks. Retained-byte consistency
does not independently rehash arbitrary unseen ROM contents. No emulator,
measured interrupt timing, whole-game compatibility or external-provider 65816
support is established.

## SFC / SNES software interrupt verification scope

`scripts/verify-package-snes-software-interrupts.mjs` maintains eighteen literal
workflow groups shared by native capture and the named contract, actual
CLI/default-SDK acceptance and the package verifier hook. Its ROMs, signature
bytes, software vectors, stack layouts and resumed PCs import no production
decoder, vector planner, mapper or memory implementation. Every group checks
the original cartridge digest/path, caller-selected roots and ROM/WRAM byte
witnesses without modifying its input file.

Native BRK/COP interrupt an active bank-80 JSR and return past the signature,
including nested JSL/RTL, changed handler accumulator/index values and restored
status/I. I-set, I-clear and unknown-I cases distinguish software entry from
masked external IRQ. Emulation uses its different vectors and three-byte frame,
including physical and opaque page-01 positions, and retains current PBR on RTI.
Software entry never consumes the caller's hardware event sequence. One mixed
case nests BRK, a masked IRQ, COP, NMI and a ROM call, then checks every exact
return address and hardware event position.

Copied RAM programs retain RAM-backed opcode/signature witnesses. A handler
replaces the resumed RAM instruction under a new version. A copied RAM handler
calls ROM and constructs an indirect RAM pointer. Direct writes to the saved
status or parent return bytes invalidate RTI; disjoint writes preserve both
returns. MDMA in a COP handler copies a RAM program that calls ROM; qualified
HDMA supplies executable RAM or overwrites a BRK frame. These share the existing
CPU/RAM/port/stack/transfer owner rather than separate software-interrupt memory.

A bank-wrap case places COP at 80FFFF, its signature in proven mirrored WRAM at
800000, and restores 800001. A stack/code alias case authenticates the original
signature before entry pushes replace its byte and the resumed opcode; that
opcode is fetched from the new stack-write witness. Unknown E now follows both
mode alternatives before entry. Unknown/non-WRAM native stacks and an
unavailable RAM signature retain their actual affected boundaries. One- and two-item budgets retain unfetched handlers or resumed PCs.
A stable BRK/RTI/BRA loop converges while retaining distinct physical frames
and matched returns. A separate handler increments a word X counter on every
entry: its default-budget loop examines exactly 4,096 decoded states,
allocates 1,024 frames and 4,096 stack writes, and leaves RTI at `$009001`
pending with X=1,024 and an unproven continuation. The public delivery helper verifies complete
CLI/MCP and text/structured Evidence parity, recovering retained output through
the default SDK when needed.

`src/domain/snesSoftwareInterrupt.test.ts` retains distinct producer-proof
checks for forged vector/handler/frame/signature/continuation/status evidence,
post-instruction flags, invented data pointers, missing references and byte
order. Partial vectors retain both examined results without inventing a handler.
An unavailable signature performs no software stack/vector effects. The source
service cancels a real-capture BRK/RTI register-counter loop without publishing partial Evidence,
changing caller roots or altering the original file.

Workspace verification passed 16 SFC source files / 96 tests
(`.cache/sfc-software-source-final.log`) and the complete SFC public/schema run,
13 files / 41 tests (`.cache/sfc-software-public.log`). That public run covers
170 maintained CLI/MCP workflow groups, including all seventeen BRK/COP groups,
the updated rooted-discovery BRK continuation, prior hardware interrupts,
RAM/pointer/code, WRAM ports, MDMA/HDMA and cartridge/decoder cases. Actual SDK
schema validity and output-union guards passed in the same run. Typecheck/lint
passed (`.cache/sfc-software-fast.log`), all 1,055 test files were discovered once,
and targeted formatting plus `git diff --check` passed. The package verifier hook
is maintained; a fresh isolated installation and the full package gate were
not run for this change.

These are conditional static paths from authored cartridges. They do not prove
observed gameplay, complete status-register values or host-service conventions,
hardware entry hijacking, cycle timing, a full package installation gate or
external-provider 65816 decompilation support.

## SFC / SNES APU communication write verification scope

`scripts/verify-package-snes-apu-io.mjs` maintains thirteen literal workflows
through native cartridge capture, compiled CLI/default-SDK delivery and the
SFC package verifier hook. Programs, addresses, vector bytes and expected PCs
use no production decoder, mapper, peripheral classifier or memory helper.
The matrix retains the caller's roots, original bytes, SHA-256 and instruction
and data byte witnesses. Delivery checks the complete CLI/MCP Evidence and
text/structured results, including retained-output recovery when needed.

The mirror matrix writes all 64 offsets at 2140-217F in banks 00/3F/80/BF with
known bytes, then unknown bytes read from APUIO. All 512 writes retain their
original addresses, register writers and `apu-register` admission while
preserving RAM, WRAM-port address, caller frame and DMA configuration facts.
APU readback remains unknown after a known CPU write. A RAM-resident sound
communication routine calls ROM and returns with original write witnesses.
NMI and IRQ handlers communicate with the APU, call RAM code and return through
RTI before their suspended caller returns normally.

Forward mode-4 MDMA and qualified direct HDMA retain the four distinct B-bus
accesses at 2140-2143 and their original source bytes, with RAM callers intact.
Reverse MDMA reads unknown APU response bytes and still writes its A-bus
destination: overwriting executable RAM prevents its decode; overwriting a
saved return byte invalidates that frame. Known and unknown 16-bit CPU stores
across 217F/2180 retain the low APU write and the high WMDATA access separately,
including port increment, rewritten code and unresolved unknown-byte fetches.
Physical 7E2140/7F217F remain RAM, while 402140 follows ignored-ROM admission.
Unmodeled save memory and the undefined 2184 register preserve their invalidation
boundaries. The domain proof check also rejects forged CPU/PPU/APU/ROM admissions
at CPU-control, APU and undefined addresses.

The source matrix and compiled delivery run without a disassembler or audio
engine. This classifies direct write effects; it does not establish SPC700
code analysis, handshake completion, sound output, measured interrupt timing,
an emulator comparison or a fresh installed-package gate.

## SFC / SNES interrupt verification scope

`scripts/verify-package-snes-interrupts.mjs` maintains twenty-six literal workflow
groups through native file capture and the named contract, actual CLI/default-SDK
acceptance and the SFC package verifier hook. ROM code, vector bytes, root event
assumptions and expected PCs/stack layouts import no production decoder, mapper,
interrupt planner or memory implementation. Every group preserves its original
file, digest, caller roots and ROM/WRAM byte witnesses.

The cases interrupt an active JSR in bank 80, run nested JSL/RTL inside the
handler, and resume through RTI then RTS. Native entry saves four bytes with PBR;
emulation saves three and retains current PBR on RTI, including opaque page-01
stack proofs. Literal assertions cover vector selection, exact resumed PC
without increment, restored M/X/C/I, index high-byte clearing, and retained
handler A/direct-page/DBR effects. CLI/SEI, REP/SEP and PHP/PLP qualify IRQ masks;
NMI ignores I. Unknown I/E remains an explicit boundary. Omitted event schedules,
explicit empty lists and reset I defaults remain distinguishable.

A suspended-PC dummy read through 2180 advances the WRAM port before the
handler copies its next byte into executable RAM. Handlers modify copied WRAM
instructions and RAM indirect pointers, execute WRAM code, call ROM and use
MDMA to copy new executable RAM bytes. Qualified
HDMA at a shared CPU checkpoint completes before interrupt entry. HDMA inside
a handler overwrites the interrupt's saved status and invalidates RTI. Direct
CPU writes to saved status or the parent call frame also invalidate the chain;
disjoint writes preserve both returns. Nested IRQ/NMI, a masked IRQ in an
active handler, WAI wakes from NMI or masked IRQ, unmatched RTI/RTS, unknown or
non-WRAM native stacks and E-mode changes retain their exact outcomes.

Four CPU-I/O regression groups cover the NMITIMEN/IRQ-timer initialization
sequence from copied RAM, an unknown WRIO byte after an unmodeled RDNMI read,
NMI handler control writes and RTI resumption. All twelve control addresses at
4200-420A/420D are exercised in banks 00/3F/80/BF with known and unknown values.
They preserve RAM, port, active return and DMA-configuration witnesses and retain
`cpu-register` admission. Physical 7E4200/7F420D execute as ordinary RAM, bank
404200 retains ignored-ROM admission, while undefined 420E and SRAM 704200
remain conservative invalidations. A word store crossing 420A/420B starts real
modeled MDMA; a reverse DMA transfer to 4200 stays hardware-blocked. Forged
CPU/PPU/ROM write admissions are rejected by producer proof replay.

A one-item budget retains an unfetched handler. A default-budget run supplies
2,050 sequential NMI checkpoints, examines exactly 2,048 entries and 2,048 RTIs,
then retains the next CPU/event position pending without fetching its stop
instruction. The delivery helper validates full CLI/MCP and text/structured
Evidence parity, recovering the complete retained export when the default SDK
response budget is exceeded. Six malformed event requests reach the real SDK
unchanged after advertised-schema rejection; a subsequent ping verifies the
connection remains usable.

`src/domain/snesInterrupt.test.ts` retains distinct proof-validation cases:
forged event/root identities, missing vectors, saved stack/status, RTI bank/PC,
return byte order, dangling references and coverage are rejected without
throwing. A partial vector retains both examined byte results and an unresolved
continuation. Source service cancellation runs a large NMI/RTI schedule after
real file capture and returns cancellation without publishing partial Evidence,
changing roots or modifying the cartridge.

The CPU-control write-footprint regression failed before the fix: writing
NMITIMEN from copied RAM erased its remaining instruction/return proof
(`.cache/sfc-cpu-io-before.log`). Current verification passed 15 SFC source files /
91 tests (`.cache/sfc-cpu-io-source-final.log`) and 5 public/schema files / 32
tests (`.cache/sfc-cpu-io-public.log`). The public run covers 26 interrupt groups,
9 MDMA groups and 10 HDMA groups through actual CLI/default SDK, with complete
Evidence parity and retained-output recovery. Typecheck/lint passed
(`.cache/sfc-cpu-io-fast.log`), and targeted formatting plus `git diff --check`
passed. Broader cartridge/decoder/discovery/RAM public workflows were verified
in the preceding SFC regression run (`.cache/sfc-interrupt-public.log`); their
source oracles pass in the current source run. The package verifier hook is
maintained here; a fresh isolated installation and the full package gate were
not run for this change.

These are conditional static derivations from authored cartridges and explicit
CPU-input checkpoints. They do not establish measured interrupt timing,
NMITIMEN/timer generation, persistent IRQ levels, priority arbitration,
interrupts inside MDMA/HDMA, complete status-register values,
whole-game compatibility or external-provider 65816 support.

## SFC / SNES HDMA verification scope

`scripts/verify-package-snes-hdma.mjs` maintains ten independent literal workflow
groups shared by native file capture and the named output contract, actual
CLI/default-SDK acceptance and the SFC package verifier hook. Its ROMs, tables,
checkpoint assumptions and expected CPU/file/WRAM values import no production
HDMA planner, decoder, mapper or memory implementation.

The cases copy ROM code through direct and indirect HDMA, use WRAM-backed tables,
call ROM from copied RAM and return through intact frames. A checkpoint before a
RAM instruction replaces that instruction under a new version. HDMA writes to
saved return bytes invalidate their frame, while disjoint transfers preserve it.
Another table supplies an indexed indirect call target through a WRAM mirror.

Literal cases cover all eight B-bus patterns and address wrap, transfer lengths,
A2A/DAS bank-local increment despite MDMA fixed/decrement bits, 17-bit WMDATA
wrap, held and repeating rows, raw `$80` line-counter behavior, multiple
blocks, ignored dummy reads, direct termination and indirect termination with
or without a later active channel. Partially latched indirect low bytes stay
unknown when a terminating last channel omits the second read; a subsequent CPU
load cannot acquire a fabricated zero. A WRAM table overwritten by another
channel proves that all channel transfers precede the advance/reload phase.

Forward/reverse bus restrictions share the MDMA owner: invalid A-bus descriptors
retain explicit blocked-zero reads, WRAM/WMDATA collisions suppress or zero the
proper access, ROM destinations preserve ignored-write admission and unmodeled
SRAM destinations invalidate prior RAM proof. Common PPU-register HDMA retains
`ppu-register` admission and preserves WRAM/port/return proofs: a ROM callee
returns through that scanline, then both ordinary RAM code and physical
`$7E2100` code return successfully. Graphics register contents remain unmodeled.
A mixed HDMA/MDMA program checks
both operations' use of the shared DAS registers, under a caller schedule that
excludes events inside MDMA.

Unknown masks, missing registers, uninitialized frame progress, unknown
descriptors and mid-frame enabling of a channel without setup retain qualified
frontiers and clear prior RAM/stack/port/configuration proof. Omitted event
assumptions differ from an explicit empty list. Producer corruption tests reject
forged schedules, flags, cursors, table reads, transfer plans, writer links and
CPU/graph transitions without throwing. The actual advertised input schema and
handler also reject malformed event kinds, missing/out-of-range addresses,
unknown event properties and null lists.

The capacity program has twenty CPU setup instructions, then sixteen assumed
frames with 127 scanlines each at one checkpoint. The default 4,096-item budget
examines 4,076 HDMA operations, records 1,013 data writes, and retains the next
unexamined event at position 1,021. The CPU stop instruction remains unfetched.
A twenty-item run stops before any HDMA work; a twenty-four-item run stops before
the first data transfer, retaining only the initial descriptor read. Dummy reads
are counted as examined hardware-model accesses even if they happen to read a
future payload location. The public lane keeps the default SDK receive cap and
requires complete retained recovery and CLI/MCP Evidence parity. A separate
native-file case cancels a large event sequence without changing the file,
mutating the caller's roots or publishing partial Evidence.

```bash
npm run test:local -- src/domain/snesHdma.test.ts src/application/binaryDiagnostics/SnesCodeDiscoveryService.test.ts
npm run test:focused -- tests/acceptance/applications/snesHdma.test.ts
```

The 2026-10-18 final source run passed fourteen files / 85 tests in 23.03 s
(`.cache/sfc-hdma-source-final.log`), including the PPU write-footprint fix and
large-schedule cancellation. The final compiled run passed eleven files /
thirty-nine tests in 349.53 s (`.cache/sfc-hdma-public-final.log`): all nine SFC
acceptance files / ten tests covered 127 public workflow groups, including the
ten HDMA groups and malformed-event rejection; actual SDK schema validity and
schema-union guards passed the remaining twenty-nine tests. Default-limit
retained recovery and complete CLI/MCP Evidence parity were preserved.
`check:fast` passed in 14.996 s, and test discovery found all 1,051 files exactly
once.

These are conditional static effects under explicit event checkpoints, not a
PPU scheduler, measured timing, interrupt delivery, HDMA preemption inside MDMA,
whole-game verification or an external-engine capability claim. Consecutive
checkpoints at one address assume no additional intervening CPU effects; they
do not establish that a real cartridge follows that schedule. A fresh isolated
package installation and the full package gate were not run for this increment;
the installed verifier hook is maintained for those lanes.

## SFC / SNES MDMA verification scope

The dated receipts below describe the original MDMA baseline. The retained-byte
and ordinary trailing-write increments above supersede its original next-opcode,
deferred-write and capacity expectations; the shared nine-group oracle now uses
the following corrected behavior.

`scripts/verify-package-snes-dma.mjs` maintains nine independent literal workflow
groups shared by native file capture and the named output contract, actual
CLI/default-SDK acceptance, and the SFC package verifier hook. It imports no
production decoder, mapper, DMA planner or memory implementation.

The programs copy executable code from ROM through WMDATA, enter WRAM, call ROM
and return. A RAM routine starts a second DMA that replaces its next opcode;
the already read STP remains the executed instruction and gains no invented
call. Fresh post-transfer execution belongs to the later-write workflows above. Sibling branches
keep separate channel configurations and copied byte witnesses. Disjoint DMA
writes preserve active return frames, while a WRAM alias of saved return bytes
invalidates them.

Literal expectations cover all eight B-bus patterns and address wrap, channel
0/2/7 ordering, increment/decrement/fixed addressing (including fixed with the
decrement bit also set), source-bank wrapping, WRAM-port 17-bit wrap, and
source/count register readback. Reverse transfers preserve WMDATA read effects
while distinguishing ignored ROM destinations from unmodeled SRAM. Unknown
source data overwrites old code with an unknown byte witness. Invalid A-bus
register accesses and forward/reverse WRAM bus collisions retain their zero or
suppressed effects without an extra port increment. Register F aliases B;
undefined C/D/E and physical `$7E4300` do not become DMA register storage.

Unknown masks, missing source-bank configuration and unknown/enabled HDMA
retain explicit boundaries. An unresolved span resumes
only after invalidating prior RAM/stack/port proof and possible source/count
facts; unknown HDMA also invalidates channel progress/configuration. Readback of
a previously known HDMA progress byte checks that distinction. The word-enable
program completes its high HDMAEN=1 write before transfer planning; unqualified
HDMA retains uncertainty, and the subsequent known ROM stop remains analyzable.
Producer-boundary corruption tests reject forged configurations, versions,
cursors, transfer plans, blocked reads, RAM witnesses, CPU facts and DMA edges
without throwing.

The zero-count capacity program executes 24 setup/enable instructions, one
boundary read and 4,071 of the 65,536 declared bytes under the default 4,096-work-item budget. It
retains one pending DMA cursor and never decodes the suspended stop instruction
or copies the next byte. A separate 24-item run stops immediately after the
enable write, with no source read or RAM write. Public delivery keeps the
default SDK receive limit and requires complete CLI/MCP Evidence parity, using
authenticated retained recovery when needed. The native-file service also
checks cancellation during a large DMA, without publishing partial Evidence or
changing the input.

```bash
npm run test:local -- src/domain/snesDma.test.ts src/application/binaryDiagnostics/SnesCodeDiscoveryService.test.ts
npm run test:focused -- tests/acceptance/applications/snesDma.test.ts
```

The 2026-10-18 final source run passed thirteen files / 81 tests in 23.14 s
(`.cache/sfc-dma-source-final.log`), including actual native capture, named
contracts, malformed-proof rejection and DMA cancellation. The final compiled
CLI/default-SDK regression passed eight files / nine tests in 299.36 s
(`.cache/sfc-dma-public-final.log`), covering all 117 maintained SFC workflow
groups, including the nine MDMA groups. Complete retained delivery preserved the
default receive budget. Actual SDK schema validity and union guards passed
three files / thirty tests in the preceding focused run
(`.cache/sfc-dma-public.log`); the later HDMA progress fix did not change those
schemas. `check:fast` passed in 14.605 s, and test discovery found all 1,049
files exactly once.

These checks establish conditional static MDMA derivations from authored ROMs.
They do not establish observed hardware execution, HDMA execution, cycle timing,
whole-game recovery or Ghidra/IDA/Hopper support. A fresh isolated package
installation and the full package gate were not run for this focused increment;
the package verifier hook is maintained for those lanes.

## SFC / SNES WRAM port verification scope

`scripts/verify-package-snes-wram-port.mjs` maintains nine independent literal
workflow groups shared by the source/native-file contract lane, actual CLI/default
SDK acceptance, and the SFC package verifier hook. Its programs and CPU/file/RAM
expectations import no production decoder, mapper or port implementation.

The cases copy ROM code through mirrored WMDATA writes, enter RAM, call ROM and
return through intact frames. They check read-then-write auto-increment, 17-bit
wrap and high-bit masking, partial address qualification, unknown-width possible
reads/writes, and a word write whose second bus access requalifies WMADDL after
an unknown destination. CPX's operand width is selected by X even with M=0;
its port read and subsequent store retain their separate effects. Different
branches select different physical RAM destinations at the same CPU store.

Disjoint callee port writes preserve return frames, while writes aliasing saved
return bytes invalidate them. Indirect control-pointer reads preserve port
effects after resolution, including possible unexamined reads following an
unknown table byte. Unknown native stack pulls retain a possible increment
without selecting an address. Unlocated port writes invalidate their compatible
RAM domain; fully unknown cursors do not retain stale RAM code.
physical `$7E2180` stays ordinary RAM. Producer-boundary corruption checks reject
forged address facts, read writers, original bus addresses, omitted I/O events,
RAM-write links and out-of-range values without throwing.

The default 4,096-state capacity case contains seven setup instructions and
4,089 data-port stores, preserving every physical write plus its pending
successor's `$04FF9` port address. Acceptance uses complete CLI/structured/text
Evidence parity or authenticated retained recovery with the default SDK receive
limit. The source run passed twelve files / 77 tests in 15.85 s
(`.cache/sfc-wram-port-source-final.log`). This is a conditional static derivation
from synthetic ROMs; DMA/HDMA, timing, hardware execution and whole-game
compatibility were outside this port increment.

The final compiled port/advertised-schema lane passed three files / 30 tests
in 49.73 s (`.cache/sfc-wram-port-schema-public.log`), including the expanded
operand-read and unqualified-stack scenarios, all nine public port workflows,
actual SDK schema validity and schema-union guards. Complete retained delivery
kept its default receive budget. A fresh package installation was not run for
this focused increment.

## SFC / SNES WRAM code discovery verification scope

`scripts/verify-package-snes-ram-code.mjs` maintains fifteen public workflows
with authored literal programs and expected CPU/file/physical-RAM coordinates.
Its oracle imports no production decoder, address mapper or RAM implementation.
The oracle is shared by native file capture and the named output contract,
actual CLI/default-SDK delivery, and the SFC package verifier.

Cases copy ROM bytes with LDA/STA and forward/reverse MVN/MVP, then follow RAM
routines calling ROM and RAM, indexed indirect calls through WRAM mirrors, and
matched returns propagating changed M flags. Each instruction byte keeps either
its authenticated original-file offset or a current-path RAM write witness;
no RAM byte acquires a fabricated ROM coordinate. A branch join retains two
programs at one CPU address, and a ROM callee rewriting a RAM caller produces
two different decodings at the same PC.

Other cases check overlapping copies, eight-bit X/Y wrapping with A's hidden
counter high byte, and a transfer overwriting its own bank operand before its
next iteration. Mixed ROM/RAM instruction bytes and WRAM-only PC wraps retain
the program bank; the end of a low WRAM mirror cannot fetch through I/O into
physical RAM. Uninitialized/partially copied instructions, unknown overwrites,
read-modify-write uncertainty, DMA/device invalidations, missing X/Y, and unknown
transfer counts retain their qualified boundaries or alternative edges.
Interleaved JSL/indexed-JSR stack writes that may change a late RAM operand stop
before that fetch, without creating a call target or return frame from stale
bytes.

The 4,096-work-item case examines exactly 4,093 byte transfers after its three
setup instructions, retaining every read/write/delta and its pending repeat.
It does not read the next transfer's source or claim the copy completed. The
public delivery lane uses the unchanged default SDK cap and validates complete
inline Evidence or authenticated retained recovery with every-field CLI parity.
Producer-boundary checks reject forged instruction origins, stale versions,
frontier prefixes, transfer read indices/counter effects and repeat edges;
they also verify that pending transfers and interleaved late operands are not read.

Run the source checks and compiled public workflows with:

```bash
npm run test:local -- src/domain/snesRamCode.test.ts src/application/binaryDiagnostics/SnesCodeDiscoveryService.test.ts
npm run test:focused -- tests/acceptance/applications/snesRamCode.test.ts
```

The 2026-10-18 source run passed eleven files / 75 tests in 17.27 s
(`.cache/sfc-ram-code-source-final.log`). Six compiled acceptance files / seven
tests passed in 231.80 s (`.cache/sfc-ram-code-public.log`), covering all 99 SFC
CLI/default-SDK workflows, including the fifteen new RAM-code workflows and the
existing cartridge, sequential-decoder, discovery, return, RAM-pointer and data
indirection cases. Complete Evidence parity and retained delivery used the
unchanged default SDK limits.

The final compiled pass repeated all fifteen new workflows and checked the
actual SDK-converted schemas plus schema-union guards: three files / 30 tests
passed in 56.72 s (`.cache/sfc-ram-code-schema-public.log`). Additional malformed
opcode/prefix checks passed without throwing (`.cache/sfc-ram-code-malformed.log`).
`check:fast` passed, and test discovery found all 1,045 files exactly once.
This increment was verified from the built checkout; a fresh package installation
and the complete project test gate were not rerun.

These are conditional static derivations from synthetic ROMs, not observed
hardware execution, whole-game compatibility, interrupt scheduling, SRAM support,
or external-engine verification. Existing older verification receipts below
describe their original scope before RAM instruction fetch was added.

## SFC / SNES WRAM pointer dataflow verification scope

The maintained `scripts/verify-package-snes-ram.mjs` oracle has fifteen authored
workflows. Its opcode bytes and CPU/file/physical-RAM expectations do not import
the production decoder, mapper, address resolver or RAM implementation. Cases
cover reset D/DBR defaults, explicit null overrides, byte and word STA, STX/STY/STZ,
three-byte JML pointers, original ROM table loads, RAM copies, A's hidden high byte,
PHP/PLP and PHX/PLX interactions, D via TCD and DBR via PHK/PHA/PLB. Original ROM
bytes, SHA-256, caller parameters and each available byte source are checked.

Its stack-restoration group follows PHD/PLD, PHA/PLA, PHY/PLY and PHB/PLB through
actual RAM-pointer construction. It checks 16-bit words, A's hidden high byte,
unknown low bytes, overwritten stack storage, ordinary emulation page wrapping
and native-style emulation boundary failures. Unknown pulls retain uncertainty
and cannot select a target from stale register values. Producer-boundary cases
also reject forged restored registers even when successor facts agree, forged
push bytes with matching RAM writers, and incomplete push operands without
throwing. Generation and proof validation share the stack instruction semantics.

WRAM aliases share physical byte identities across banks 7E/7F and low-bank
mirrors. Direct-indexed accesses distinguish emulation page wrap, native carry
and unknown E. Absolute indexed/word transfers carry into the next data bank;
`7FFFFF + 1` reaches the WRAM mirror at `800000`. A branch join retains two RAM
versions and two indirect targets while its CPU address, decode flags and A value
are identical. Callees can construct non-overlapping RAM pointers and return
with their actual M/X context; indexed calls then consume those pointers. A
separate indexed-JSR table overlaps its own pushed return bytes and resolves
from the post-push version in PBR.

Uninitialized RAM, unknown overwrites, unknown data addresses, unknown-width
possible high-byte writes, partial long pointers and unmodeled DMA/device writes
cannot reuse stale values or invent a bank byte. Opaque emulation calls preserve
disjoint pointer bytes while invalidating possible page-01 aliases. A constant
store loop terminates with a reused RAM version and both examined write events
retained. Known same-value stores reaffirm the prior value witness; unknown
values are never treated as equal constants. Producer-boundary checks reject
forged writes, parent versions, physical offsets, byte origins and pointer
witnesses, including missing operands and dangling references.

The default 4,096-item capacity case retains every STZ, byte write and RAM delta
plus a pending indirect jump; it does not read or resolve that pending instruction.
RAM versions name their producing state's small write/invalidation delta rather
than serializing a 128 KiB snapshot per state. The public lane uses the unchanged
default SDK cap and requires complete inline Evidence or canonical retained
recovery with authenticated bundle parsing and every-field CLI equality.

The stack-restoration increment passed nine source files / 68 tests in 10.49 s
(`.cache/sfc-stack-proof-source-final.log`), including all forty discovery workflows,
cartridge/decoder semantics, source identity checks, graph corruption checks and
both cancellation boundaries. `check:fast` passed in 13.898 s. These are conditional
static proofs; hardware timing, SRAM, RAM instruction execution and external
providers remain outside this lane.

Three compiled acceptance files / four tests passed in 119.03 s
(`.cache/sfc-stack-proof-compiled.log`), covering forty discovery and fifteen
sequential-decoder workflows through actual CLI/default-SDK delivery. Converted
schemas admitted explicit null assumptions and rejected six malformed D/DBR values.
The stack-restoration group exercises five known indirect targets and three
unresolved targets without changing the transport cap or output shape.

Fresh isolated package installation passed forty-two workflows and fifteen
invalid-input checks (`.cache/sfc-stack-proof-installed.log`, run
`aa6ec658-33d7-49b0-8cc2-b8010727bcc8`). It used installed named report/bundle
parsers, advertised JSON Schemas and the default SDK receive cap, preserving
complete CLI/structured/text parity or authenticated retained recovery. The
4,096-write RAM graph's compact Evidence was 5,925,754 bytes; all 4,096 writes,
4,096 version deltas and the pending instruction were retained. Its complete
31,805,166-byte exported bundle included earlier records and matched every field
of the RAM graph's CLI Evidence. Both dense-call graphs also passed retained
recovery; the qualified graph's compact Evidence was 11,783,140 bytes.
Installed catalog identity remained 136 CLI commands, 179 tools and six prompts,
with combined digest
`418067d5d3a831ea6a283bec7623dae7994ff522af2f399a0b9b6fb8afa51251`.
Original files stayed unchanged. Cleanup completed with verified process lineage
and no remaining descendants. This focused run retains `full_package_gate: false`
and establishes no observed CPU execution, device timing or external-engine claim.

## SFC / SNES indirect data access verification scope

`scripts/verify-package-snes-data.mjs` maintains seven authored public workflows
whose opcode programs, pointer locations, CPU/physical-RAM/file coordinates and
expected values do not import production CPU, mapper or address helpers. The same
oracle runs through native file capture and the named contract, actual CLI/default
SDK delivery, and the isolated installed-package lane.

Cases cover all six indirect LDA/STA modes, two-byte DBR and three-byte bank
selection, X pre-indexing, Y post-indexing, cross-bank and 24-bit carry, ordinary
direct-page and stack-relative 16-bit wrapping. Emulation and native roots distinguish
page-aligned direct pointer wrap, non-aligned `(dp,X)` high-byte wrap, and long/PEI
native-style pointer reads. PEI's source overlaps its own push destination in one
case; a partial pointer's known low byte remains useful after an 8-bit PLA.

Each state's `data_pointer` is read before writes/pushes using the incoming RAM
version, separately from actual operand `data_reads`. A self-overwriting word store
retains both original destination bytes. Two paths join at the same indirect store
with different RAM pointer states and retain separate control targets. Indirect
stack aliases invalidate a return frame while disjoint callee writes preserve it.
Missing D, SP, X, Y, DBR, a pointer high/bank byte, unknown E-dependent wrapping and
unknown store width cannot manufacture a target or retain a stale one.

The default 4,096-item case examines long-indirect word loads from three ROM pointer
bytes and two uninitialized WRAM operand bytes per instruction, retaining every
source plus the pending successor. The public delivery lane keeps the default
receive cap and requires complete inline or authenticated retained Evidence with
every-field CLI equality. Producer-boundary cases reject forged pointer addresses,
values, omitted/extra bytes, RAM origins, future/post-write witnesses and absent
pointer evidence without throwing. No hardware execution, device timing, RAM code
or SRAM behavior is established.

The source/named-contract lane passed eleven files / 93 tests in 13.86 s
(`.cache/sfc-data-indirect-source-final.log`): 47 discovery workflows, the retained
cartridge/decoder/cancellation cases, two data-pointer corruption tests and 22
schema-union checks. `check:fast` passed in 14.469 s; test discovery found all
1,039 files exactly once. Six compiled acceptance/MCP-boundary files / thirteen
tests passed in 148.37 s (`.cache/sfc-data-indirect-compiled.log`), including all
62 SFC CLI/default-SDK workflows and actual converted-schema validity/semantic
constraints. The new data-indirection acceptance file alone passed its seven
workflows in 37.379 s.

Fresh isolated installation passed all 49 workflows and fifteen invalid-input
checks (`.cache/sfc-data-indirect-installed.log`, run
`5450d6e5-824a-40bd-bbfb-127fda194066`). Installed report and bundle parsers,
advertised schemas and the default SDK cap verified complete CLI/structured/text
parity or authenticated retained delivery. The new 4,096-load graph retained
6,970,297 compact Evidence bytes and all 20,480 pointer/operand source-byte records
plus the pending instruction. Its 39,652,008-byte exported bundle included earlier
records; every field of the graph matched CLI Evidence. Three earlier dense graphs
also passed retained recovery. The installed catalog reported 136 CLI commands,
179 tools and six prompts, with combined digest
`fbc990d778f9d78f97fdc45bde653e51c0ed66b7668ecdaf1481f36aaf616fee`.
Original files stayed unchanged; process lineage verified no descendants and
cleanup completed. This focused lane retains `full_package_gate: false` and makes
no observed-execution or external-provider claim.

## SFC / SNES cartridge verification scope

The maintained SFC/SNES checks use authored literal ROMs without importing the
production header detector, mapper or opcode table into their expected-value
oracle. The final source service/native-file/named-contract lane and actual SDK
schema conversion passed three tests covering 37 successful workflows in 5.70 s
(`.cache/snes-root-public-source-final.log`), including the final metadata and
snapshot-digest guards:

- 22 cartridge workflows check LoROM, a 512-byte copier prefix, HiROM and a
  physical 4 MiB + 1 MiB ExHiROM image. Expected header locations, raw 64-byte
  candidates, all ten interrupt vectors, exact admitted CPU alias sets and
  original-file offsets are checked against independent literal expectations.
  The ExHiROM checksum and mirrors repeat the physical tail rather than using
  file-size modulo. WRAM, I/O, SRAM and uncertain small-LoROM save overlays do
  not become ROM. Damaged checksums, dual plausible headers, declared-capacity
  mismatches and an unmodeled SA-1 cartridge preserve their separate facts.
- 15 code workflows check reset-mode defaults, CLC/XCE and REP/SEP width changes,
  8-bit and 16-bit immediates, caller assumptions and unknown M/X frontiers.
  JSR, JSL, BNE and indirect JMP retain exact targets or explicit unknowns and
  stop at the control-flow boundary. PLP invalidates restored status facts;
  WRAM/I/O fetches and a PC-wrapped operand remain unavailable. Every decoded
  source byte retains its literal original-file offset, including copier bytes.
  An instruction limit preserves the complete admitted prefix.

The source SDK check validates the two actual converted input/output schemas
and rejects E=true with M=false or X=false through the advertised schema.
Runtime cross-field, instruction and raw-header guards remain separate from
the structural JSON Schema; the advertised schema is not a mathematical proof
of those relationships. Separate source checks passed five files / 37 tests in
1.29 s and affected regression checks passed six files / 56 tests in 26.33 s.
One application test overlaps those runs, so their counts are not combined.

The maintained actual compiled CLI/default-SDK acceptance is:

```bash
npm run test:focused -- tests/acceptance/applications/snesCartridge.test.ts tests/acceptance/applications/snesCode.test.ts
```

Those tests validate the SDK-advertised JSON Schemas and full CLI/structured/text
Evidence parity with the default SDK receive limit. They additionally reject
unidentified and truncated files, a caller-selected acquisition budget, invalid
addresses/counts and contradictory emulation-mode assumptions. The installed CLI
oracle is `scripts/verify-package-snes.mjs`, with 37 successful workflows and
three malformed/capacity rejections.

Actual compiled CLI/default-SDK verification passed five files / 15 tests in
179.00 s (`.cache/snes-root-compiled.log`): the two SFC tests, the existing NES
MMC bank-window test, five server-identity tests and seven schema tests.
Fresh isolated installed verification passed all 37 successful workflows,
three canonical CLI/MCP format/capacity errors and two contradictory-context
rejections (`.cache/snes-root-installed.log`). CLI, structured MCP and text MCP
Evidence matched in full, with the default SDK receive budget unchanged and
original inputs preserved.

Installed catalog identity passed with 135 CLI commands, 178 tools and six
prompts, combined digest
`a8fe780e561a58cd4f1b3e3a6bab76e14ec32fd32f8af8ca67a7e5301e6356ab`.
Run `9b2f72af-d82f-4e5a-be07-9efcf7305893` completed cleanup with verified process
lineage and no remaining descendants. Final preparation, cached build,
documentation and fast checks passed; test discovery assigned all 1028 files
once. The focused installed run retains `full_package_gate: false`.

These are static source interpretations, not emulation, a complete CFG,
decompilation, hardware timing, SPC700/PPU behavior, whole-game compatibility or
a Ghidra/IDA/Hopper 65816 capability claim. Real SFC games and host/model tool
selection quality were not evaluated. See the [SFC/SNES guide](snes.md).

## SFC / SNES register width verification

`scripts/verify-package-snes-register-width.mjs` shares 21 workflows between
native capture, actual compiled CLI/default-SDK delivery and the package hook:
17 programs and four work-limit cutoffs. Literal programs cover TXA/TYA,
TAX/TAY/TXY/TYX/TSX, INX/DEX/INY/DEY and MVN/MVP, plus two known-width controls
and copied RAM NMI/IRQ handlers. Expected values and addresses import only the
cartridge fixture; every run checks original bytes, digests, roots and budgets.

Unknown destination/index width now uses `register-width` before execution.
Pure register operations retain one authenticated opcode. Block moves retain
all three bytes and select X before the first copy read/write. Their byte/word
paths preserve different high bytes, flags, SP copies, index wrap addresses and
RAM opcode writers. A remains a word counter for MVN/MVP. Both explicit event
handlers follow generated child RTL, RTI and the interrupted caller's original
return frame, while RTI restores saved unknown M/X independently of current
handler data. Four cutoffs retain pending work before unexamined spill/code
writes.

Every N/Z producer now selects its width before effects. The obsolete nullable
`condition_value.width`, `width_flag` link, late mode inference and symbolic
width-product joins are removed. Independent N and Z sources retain their own
fixed producer widths and current-value constraints. Concrete truth-set tests
cover byte/word N/Z, masked BIT and mixed-width flag owners; block-counter
truth sets separately retain producer-width flags across current unknown M.
Existing value, comparison, SP-copy, stack and interrupt scenarios remain.

Native validation rejects 18 structurally valid forgeries, including wrong
cause/flag/encoding, premature register effects, unqualified execution, borrowed
high bytes, C/N, a missing/wrong block bank, word-copy index wrap, saved RTI M/Z
and a false RAM opcode writer. Six converted SDK probes cover invalid cause,
flag, byte/capacity, nullable value width and the retired live-link field.
The MDMA prefetch matrix adds a held TXA overwritten in RAM: its checkpoint
preserves the authenticated opcode and each child consumes it once. Its 32
workflows retain 32 semantic ownership forgeries. The older accumulator shape
probe uses a still-invalid cause after `register-width` becomes a valid cause.

The three source regressions exposed older joined-result expectations. DMA
width cases now assert TXA's exact register checkpoint before the already
qualified issuing store; unknown-X INX asserts both its byte N=false and word
unknown sign; word TXA into the WRAM port asserts the now-proven zero high
byte. All original fixture programs and workflow counts remain unchanged.

The full source lane passed 65 files / 342 tests in 110.62 s, including all
five existing capture/MDMA/BRK-RTI/NMI-IRQ/HDMA cancellation cases
(`.cache/sfc-register-width-final-source.log`). Typecheck/lint passed in
13.712 s; build took 11.791 s, preparation 4.724 s and the initial documentation
check 8.361 s. All 1164 test files were discovered exactly once, and all 36
touched files passed formatting.

Six actual CLI before/after controls preserve their exact original ROMs,
caller choices and effective parameters. Before the change, TXA/TYA lose a
high accumulator bit and INX/DEX lose their word index result; no control has
a followed return. The unchanged TXA control has SHA-256
`61a232f17c386d361fe19d39c724e344a71fe138049f4eb7dde383c478c77201`.
After the change, all four ordinary controls follow a generated RAM RTL;
NMI and IRQ each follow child frame 3, RTI frame 1 and original caller frame 0.
RTI restores M=null and saved Z=false while acquired A.low=$6B survives.
Both actual verifier processes completed with verified lineage and no
descendants (`.cache/sfc-register-width-behavior-control.json`,
`.cache/sfc-register-width-{before,after}.log`). Explicit caller parameters
remain distinct from the observed default file-acquisition budget.

Static workflows do not establish automatic interrupt timing,
hardware/emulator execution, whole-game compatibility, optional provider
engines or a full package gate.

The actual compiled CLI/default-SDK lane passed 25 files / 25 tests and all
714 workflow groups in 1096.56 s (`.cache/sfc-register-width-public.log`,
`.cache/sfc-register-width-public-report.json`). The new register matrix took
61.023 s, retained its 180-second watchdog and passed all six converted SDK
shape probes. Existing default receive limits, complete CLI/structured/text
parity and authenticated retained-result recovery were unchanged. This lane
also passed fifteen pinned Gilyon slices and five reset-derived hardware-test
ROM profiles; these are static derivations from public test artifacts.

The selected global schema file belongs to `mcp-boundary`, excluded from the
initial `acceptance`/`boundary` project selection. Its exact seven tests were
then run under that project and passed in 28.16 s, covering advertised dialects,
root contracts, SDK conversion and generated catalog recursion
(`.cache/sfc-register-width-schema.log`,
`.cache/sfc-register-width-schema-report.json`). The combined receipt checks
that the union of both runs equals every one of the 26 selected files, with
32 tests passed and none skipped (`.cache/sfc-register-width-public-complete.json`).
All 4696 frozen runtime/source/test/oracle/configuration/catalog and selected
control files remained unchanged through both terminal tool sessions
(`.cache/sfc-register-width-public-integrity.json`).

## SFC / SNES indexed address width verification

`scripts/verify-package-snes-index-width.mjs` shares thirty workflows between
native capture, actual compiled CLI/default SDK and the package hook: 26
programs and four work-limit cutoffs. Literal bytes cover all ten indexed
addressing modes, both JMP and JSR, RAM loads/stores/RMW, WRAM-port reads,
data-bank carry, control-table bank wrap, a late stack alias, copied RAM
NMI/IRQ handlers, missing operands and known-width/value controls. It imports
only the cartridge fixture, preserving original bytes, digests, roots and
caller budgets on every run.

Discovery qualifies `index-width` from exactly one authenticated opcode when
X is unknown and an unproven physical X/Y index still has unproven high bits.
The byte alternative supplies zero high bits, resolving a known low index or
bounding an unknown-low store; the word alternative retains its uncertainty.
Known complete indices, already-zero high bytes and unindexed operations skip
this check while retaining current X uncertainty. This prevents redundant
mode products and preserves the existing write-footprint and correlated-stack
read workflows. An initial full source run exposed these unnecessary products;
the owning qualification rule was tightened without changing those old inputs
or weakening their expected widths and checkpoints.

The check precedes operands, pointers, port changes, calls and indexed-JSR
prefix pushes. An indexed JSR whose pushes alter its late operand follows the
ordered bus: the literal pointer at $7E0B00 contains $FC,$02 after the pushes,
so the actual target is $7E02FC rather than the pre-push $7E0700 target. A long
data base $7EFFFF plus byte index $FF instead reads $7F00FE; JSR operand $FF01
plus that index wraps its table to $7E0000. Native callback coverage separately
proves a single opcode read before operands or possible MDMA-enabling pushes,
and exact once-only opcode reuse when the full index is already known.

Native validation rejects nineteen structurally valid forgeries of cause,
flag, source prefix, premature facts, unqualified execution, borrowed word
reads, indirect targets, post-push table bytes, saved RTI X/frame identity,
WRAM-port effects and bounded invalidation. Four converted SDK shape probes
cover invalid cause/flag, byte bounds and encoding capacity. The existing
MDMA prefetch matrix adds a genuine unknown-high-X indexed load whose held
opcode is overwritten in RAM, retaining 33 workflows and 34 semantic ownership
forgeries. Its root explicitly starts word X so the high byte is genuinely
unknown before PLP; a known zero high byte needs no new width checkpoint.

Six original CLI controls under `.cache/sfc-index-width-*-input.json` capture
the before behavior without changing the compiled runtime: ROM indexed read,
RAM indexed write, WRAM-port read, RAM indexed JSR, NMI and IRQ all retain
unknown index addresses and no followed return. The original read fixture
SHA-256 is `4c8738c4fc15073e2bba2b6f41a8a391ebffd9f64e51c0aad6f30ac0aed4f32a`.
The verifier completed with verified process lineage and no descendants.
The unchanged after run now follows one return each for indexed read/write
and port, two returns for RAM indexed JSR, and three each for NMI/IRQ. The
byte index is proven zero; the word index remains unknown. Actual port reads
retain their $2180/$1200 source and advance the cursor once. Native indexed
JSR reads the RAM table at $7E1000; hardware handlers return from the child
through RTI to the original frame 0, restoring X=null rather than retaining
the handler's selected byte width. Caller and effective parameters, original
ROM bytes and digests match both runs exactly. Both verifier processes are
terminal with verified lineage and no descendants
(`.cache/sfc-index-width-behavior-control.json`,
`.cache/sfc-index-width-{before,after}.log`).

The full source lane passed 66 files / 344 tests in 115.11 s, preserving
capture, MDMA, BRK/RTI, NMI/IRQ and HDMA cancellation without partial Evidence
(`.cache/sfc-index-width-full-source.log`). The new matrix includes all thirty
workflows and nineteen semantic forgeries. Focused raw-fetch and stack-read
checks passed three files / six tests in 8.44 s before the final zero-high
control was added; the final full run includes that control. The held-opcode
matrix passed its selected source test in 21.52 s and is also included in the
full run. Typecheck/lint took 19.36 s, build 11.672 s, preparation 4.839 s and
the initial documentation check 8.489 s. All 1166 test files were discovered
exactly once; formatting and diff checks passed for twenty touched files.

These remain conditional static derivations with explicit events, without
hardware/emulator execution, automatic interrupt delivery or timing,
whole-game compatibility, optional engine-provider or full package claims.

The actual compiled CLI/default-SDK lane passed eighteen files / twenty-four
tests in 747.79 s: all 521 workflow groups plus seven global MCP schema checks,
without skipped tests (`.cache/sfc-index-width-public.log`,
`.cache/sfc-index-width-public-report.json`). The actual file set exactly matches
the selected eighteen paths. The new thirty-workflow matrix took 84.826 s under
its unchanged 180-second watchdog and passed all four converted SDK shape
probes. Coverage includes indexed operand modes, seven indirect-data workflows,
ordered call prefixes and interleaving, stack MDMA, correlated stack reads,
write footprints, port domains, NMI/IRQ, fifteen pinned Gilyon slices and five
reset-derived hardware-test-ROM profiles. Default SDK receive limits,
complete CLI/structured/text Evidence parity and authenticated retained-result
recovery are unchanged. All 4700 frozen runtime/source/test/oracle/configuration,
catalog and selected control files remained unchanged through the terminal
session (`.cache/sfc-index-width-public-integrity.json`,
`.cache/sfc-index-width-public-complete.json`).

## SFC / SNES direct-page mode verification

`scripts/verify-package-snes-direct-page.mjs` shares 31 workflows between
source capture, actual compiled CLI/default SDK and the package hook: 27
literal programs and four exact work-limit cutoffs. The oracle imports no
production decoder, address helper, register interpreter or DMA planner.
Every workflow preserves caller roots and budgets, original cartridge bytes,
digests and examined ROM coordinates. Native/emulation alternatives use
literal expected data and short-pointer addresses. Common direct/indexed
addresses, non-aligned D, long pointers, PEI and known E retain their existing
behavior without redundant checkpoints.

Unknown E qualifies `direct-page` from the complete two-byte instruction
after address-index and operand width but before pointer or bus effects.
Aligned D and `(dp,X)` high-pointer wrap have separate literal cases, including
a non-aligned D. Independent masked D/index products are checked against
concrete address sets in the domain lane; the production query uses bounded
eight-bit carries. Partial D and unknown index writes retain conservative
physical ranges, without selecting an address or inventing a write witness.
Partial D bits that exclude every alignment difference skip qualification.

WMDATA reads/writes keep their actual RAM writer and advance the cursor once.
The selected mode can reach MDMAEN/HDMAEN or a different DMA-register address;
only the enable path transfers literal operand bytes into copied RAM code,
calls a child RTL and returns through the existing caller frame. Native and
emulation NMI/IRQ handlers each create RAM RTL, return from the child, use
RTI's current-E three/four-byte layout and restore saved status before the
original caller returns. Emulation handlers transfer to the original PBR
before RTI, because that return does not pull a bank byte.

Source validation rejects nineteen structurally valid forgeries of mode
cause/flag, encoding and coordinates, premature facts, unqualified reads,
pointer bytes/targets, bounded write ranges, port cursor and RTI/caller frame
identity. Four converted SDK probes cover unknown cause/flag, byte bounds and
encoding capacity. The MDMA prefetch matrix adds a genuinely unknown-E
direct-page read whose held opcode is overwritten in RAM: both alternatives
retain its original writer, fresh operands and literal data addresses. This
matrix has 34 workflows and 36 semantic ownership forgeries.

Six unchanged-artifact CLI controls capture the old unknown-E direct/indexed
read, write, short pointer, non-aligned indexed pointer, NMI and IRQ behavior
with no followed returns. Their saved inputs and before Evidence live under
`.cache/sfc-direct-page-*`; the original read SHA-256 is
`6f05e0473fef9f8efce5f2f42b6c05b50dfb5003bd5bcbe6f52630d447b1db64`.
The before verifier completed with verified process lineage and no descendants.

The actual after run reuses those six exact saved inputs and ROMs. Read,
write, short pointer and non-aligned indexed pointer each follow one new RAM
RTL return. NMI and IRQ each follow RAM child frame 2, RTI frame 1 and original
caller frame 0. The native direct load reads $1300=$6B while its emulation
sibling reads $1200=$DB; pointers read $12FF plus $1300/$1200 and retain their
distinct $0700/$0800 operand addresses. Native RTI uses its four saved bytes
and resumes M/X byte with C=false. Both control verifiers are terminal with
verified lineage and no descendants at final observation. Original digests,
caller roots and effective parameters agree exactly, including the omitted
file limit's effective default (`.cache/sfc-direct-page-behavior-control.json`,
`.cache/sfc-direct-page-{before,after}.log`).

The first full source run exposed four preexisting expectations of unresolved
or merged unknown-E accesses. Their inputs and bytes remain unchanged. The
updated oracles check the new distinct outcomes: a native direct store supplies
a RAM control pointer while its emulation sibling leaves that table unreadable;
short-pointer stores write $7E8DA0 or $7E8CA0 with separate authenticated pointer
bytes; a byte emulation pointer load recovers RAM code while native byte/word
loads stay unknown. An unknown-index direct store invalidates $00FF-$01FE in
native mode and $0000-$00FF in emulation. Only the latter preserves the saved
outer frame and follows its original return. The native loss remains unresolved,
and the real emulation return prevents a fabricated fallback continuation.

The final full SFC source run passed 68 files / 346 tests in 134.26 s,
including acquisition, Evidence-construction, MDMA, BRK/RTI, NMI/IRQ and HDMA
cancellation (`.cache/sfc-direct-page-full-source-final.log`). The new matrix
includes all 31 workflows and nineteen semantic forgeries; the prefetch
matrix retains 34 workflows and 36 semantic ownership forgeries. The initial
four-case adaptation run passed operand modes, RAM pointers and data
indirection; the final full run also includes the strengthened footprint
case and its real emulation return. Typecheck/lint passed in 16.116 s.
The uncached runtime/skill build passed in 11.703 s and the final cached build
in 0.071 s; test preparation took 5.39 s and the initial documentation check
12.363 s. All 1169 test files were discovered exactly once. Formatting and
diff checks cover all 22 touched files.

The actual compiled CLI/default-SDK run passed exactly the twenty selected
files / twenty-six tests in 845.89 s: all 568 workflow groups and seven global
MCP Schema checks, with none skipped (`.cache/sfc-direct-page-public.log`,
`.cache/sfc-direct-page-public-report.json`). The new 31-workflow matrix took
83.919 s under its unchanged 180-second watchdog and passed all four converted
SDK shape probes. Existing default receive limits, full CLI/structured/text
Evidence parity and authenticated retained-result recovery remain unchanged.
The strengthened operand, RAM-pointer, data-indirection and write-footprint
oracles passed through both actual public adapters. The run also includes
fifteen pinned Gilyon slices and five reset-derived hardware-test-ROM profiles;
these are static test-artifact derivations.

All 4722 fixed runtime/source/test/oracle/configuration/catalog and selected
control files matched their pre-run hashes after the actual terminal session,
with no additions or deletions (`.cache/sfc-direct-page-public-integrity.json`).
The final receipt verifies that the actual file set equals every selected path
and every assertion passed (`.cache/sfc-direct-page-public-complete.json`).

These are conditional static derivations with explicit interrupt/HDMA events.
They establish no measured hardware/emulator execution, interrupt timing,
whole-game compatibility, optional engine-provider or full package coverage.

## SFC / SNES decimal-mode qualification verification

`scripts/verify-package-snes-decimal-mode.mjs` shares 42 workflows between
native source capture, actual compiled CLI/default SDK and the package hook:
38 literal programs and four exact work-limit cutoffs. It imports no production
ALU, decoder, addressing helper or interrupt/stack interpreter. Each run preserves
original bytes and digests, roots, budgets and examined ROM coordinates.

ADC/SBC with unknown P.D qualify their complete instruction at a `decimal-mode`
checkpoint after width/address qualification. Binary/decimal alternatives keep
their own arithmetic results, carry/N/Z/V, RAM versions and current D. Repeated
arithmetic keeps one stable choice; known root D, CLD/SED and REP/SEP bit 3 skip
the check. CMP retains unknown D without a new checkpoint. Partial or missing
operands remain unknown. Byte operations preserve hidden A.high; word ADC
crosses a BCD digit boundary. Invalid BCD input and final decimal carry use
literal WDC results rather than host decimal conversion.

Direct, absolute, long, indexed, short-pointer and WMDATA operands retain exact
data witnesses. Port reads increment once per qualified path. Computed values
can create RAM RTL, a long RAM control pointer or an indexed RAM JSR target,
retaining actual RTS/RTL caller frames. Eight NMI/IRQ profiles cover native and
emulation entry and both handler arithmetic modes. The original D is deliberately
opposite the handler's choice; RTI restores it independently, along with saved
word M/X where applicable. Native frames use four bytes, emulation three, and
emulation handlers transfer back to PBR before RTI. The handler explicitly sets
byte width before its one-byte unknown-status PHA/PLP, keeping that temporary
save balanced even when entry saved word M/X.

Source replay rejects nineteen structurally valid forgeries of cause/flag,
encoding/coordinates, premature facts, unqualified D, borrowed arithmetic,
mode edges, port effects, pointer bytes/targets and original RTI/frame status.
The raw-fetch callback lane proves exact complete encoding reads before D
qualification, no operand-data read before pending children, and M qualification
first for an unknown-width immediate. Four converted SDK probes cover invalid
cause/flag, byte bounds and encoding capacity. The held-MDMA-opcode matrix adds
an unknown-D ADC whose opcode becomes STP in RAM and whose immediate changes
from $00 to $01. Both paths use the original ADC writer and fresh operand,
producing $0A/$10 from A=$09. It retains 35 workflows and 38 semantic ownership
forgeries.

Six original actual-CLI controls capture no followed returns for binary,
decimal, word, RAM pointer, NMI and IRQ cases. Inputs and before Evidence live
under `.cache/sfc-decimal-mode-*`; the binary fixture SHA-256 is
`b4f4b2f7b26622a5509db3866aed496150fb3882359ecf2c2a8e7b713fe67ecb`.
The verifier completed with verified process lineage and no descendants at
final observation. These are conditional static paths with explicit events,
not measured hardware/emulator execution or automatic interrupt timing.

The first full source run exposed five old expectations of merged unknown-D
facts. Their original ROM bytes, roots and budgets are unchanged. Arithmetic
oracles now retain $0A/$10 results and separate partial masks; unknown carry
still keeps both admitted carry inputs within each selected D. A $50+$50
profile retains binary $A0 with N=true/Z=false and decimal $00 with
N=false/Z=true, with V=true on both. Unknown-D stack arithmetic preserves its
binary SP-copy return while the unproved decimal translation stays unresolved.
A shared valid-digit offset remains proven on both modes with each arithmetic
producer's own origin. An earlier PHP's saved D remains null. Native proof
mutations still reject borrowing a binary copy into the decimal path or a
different D result into the current path. The default-input lane preserves
all five original root assumptions while its derived ADC results are now
mode-specific.

The unchanged after-CLI controls follow one return each for binary, decimal,
word and pointer cases and three each for NMI/IRQ. Both arithmetic modes retain
their actual $0A/$10 accumulator bytes; the selected XOR produces RAM RTL only
on its intended mode. The pointer case keeps separate $7E060A/$7E0610 targets
and exact low/high/bank sources. Hardware handlers return through child frame 2,
RTI frame 1 and original frame 0, restoring D=true after the handler used binary
D=false. Digests, caller inputs and effective parameters match both runs,
including the default file limit. Both verifier processes are terminal with
verified lineage and no descendants at final observation
(`.cache/sfc-decimal-mode-behavior-control.json`,
`.cache/sfc-decimal-mode-{before,after}.log`).

The final full SFC source run passed 70 files / 348 tests in 131.50 s, including
capture, Evidence-construction, MDMA, BRK/RTI, NMI/IRQ and HDMA cancellation
(`.cache/sfc-decimal-mode-full-source-final.log`). The new matrix includes all
42 workflows and nineteen semantic forgeries; raw-fetch coverage proves width
and D qualification order. The held-opcode matrix retains 35 workflows and
38 semantic ownership forgeries. The adapted arithmetic/flags/decimal cases
passed three selected tests, while stack arithmetic and its domain proofs
passed ten tests; all are included in the final full run. Typecheck/lint passed
in 15.877 s, the runtime/skill build in 13.536 s and test preparation in 5.571 s.
All 1172 test files were discovered exactly once. Formatting and diff checks
cover the 27 touched files.

The initial compiled lane completed all twenty selected files in 778.68 s:
530 workflow groups and all seven global Schema tests passed. Its sole failure
was a stale direct-page SDK shape probe using `flag: "d"` as an invalid enum
value. P.D qualification intentionally makes that value legal in the advertised
enum. The probe now uses unsupported `y`; cause/flag semantic mismatches remain
rejected by the existing native replay proofs. All 4727 fixed files matched
their pre-run hashes after the actual terminal session, before that test-only
change (`.cache/sfc-decimal-mode-initial-public-{inputs,integrity}.json`).
The runtime, contracts, oracles, catalogs and caller controls are unchanged
for the focused direct-page retry.

The focused retry passed its complete 31-workflow matrix and all four SDK shape
probes in 78.36 s (`.cache/sfc-decimal-mode-direct-page-retry.log`,
`.cache/sfc-decimal-mode-direct-page-retry-report.json`). Its final hash check
again matched all 4727 fixed files. Comparison of the two input manifests proves
the only fixed-file change between runs is that acceptance test. The runtime,
catalogs, oracles and original CLI controls remain byte-for-byte identical.
The probe correction brings the final touched set to 28 files; its typecheck
and lint passed in 14.511 s.

The combined receipt verifies every selected path and every final assertion:
twenty files / twenty-six tests, all 561 workflow groups and seven global
Schema tests, none skipped, across 857.04 s of actual runs
(`.cache/sfc-decimal-mode-public-complete.json`). The new 42-workflow matrix
took 112.814 s under its unchanged 180-second watchdog and passed four converted
SDK shape probes. Default receive limits, complete CLI/structured/text Evidence
parity and authenticated retained-result recovery remain unchanged. Coverage
includes arithmetic/decimal/known bits, saved status and SP-copy transport,
direct/indexed/indirect addressing, NMI/IRQ/RTI, MDMA-held opcodes, fifteen pinned
Gilyon slices and five reset-derived hardware-test-ROM profiles. These retain
the static and explicit-event scope described above.

## SFC / SNES incoming carry verification

The incoming-C matrix adds 45 workflows: 41 literal programs and four work-limit
cuts. `verify-package-snes-carry-input.mjs` imports no production decoder, ALU,
stack or transfer planner. Its byte/word ADC/SBC and accumulator/memory ROL/ROR
outcomes distinguish input C from the produced flag. Coverage includes hidden
A.high, partial or missing operands, a prior CMP constraint, repeated arithmetic,
WMDATA reads/RMW writes, RAM opcodes, long indirect pointers and indexed JSR.
Known C, CLC/SEC and non-carry comparisons skip the new checkpoint. Joint D/C
qualification retains four actual arithmetic outcomes without changing saved P.

Eight copied RAM handler profiles cover NMI/IRQ, native/emulation entry and
both C choices. They follow the generated RAM child, RTI and original caller,
restoring the entry's opposite C and original D/M/X from three/four saved bytes.
Separate enable-value cases track the derived C path through MDMA/HDMA changes
to later RAM call bytes. An additional held-opcode profile keeps the old ADC
writer while its immediate operand comes from the new DMA RAM version. That
matrix now has 36 workflows and forty semantic ownership forgeries.

The native carry harness rejects 23 structurally valid semantic forgeries of
checkpoint flags/causes/encoding, premature effects, input/output C, comparison
constraints, RMW order, WMDATA cursor, pointers, saved interrupt P and resumed
frame identity. A raw-fetch test proves width and D checks precede C and that
full instruction authentication performs no operand bus read at the one-item
budget. CLI/default-SDK acceptance applies the same literal oracle, with four
converted-Schema shape probes and complete Evidence delivery checks.

Eight unchanged-ROM CLI controls were captured before the implementation under
`.cache/sfc-carry-input-*`: ADC, SBC, ROL, ROR, word ADC, RAM pointer, NMI and IRQ.
All initially lost the intended return with C and the result unknown. Inputs,
budgets and artifact digests are retained for an exact after comparison. These
are conditional static derivations with caller-qualified interrupt/HDMA events;
they do not establish measured execution, automatic interrupt timing or whole
game compatibility.

The after-CLI controls recover one followed return each for ADC, SBC, ROL, ROR,
word ADC and the RAM pointer, and three each for NMI/IRQ. Both incoming C values
remain retained with their actual $6A/$6B (ROR: $6B/$EB; pointer: $0A/$0B) results.
ADC/ROR produce C=false on both paths; SBC/ROL produce C=true on both. The
hardware selected child returns through frame 3, RTI frame 1 and original frame
0; sibling frame 2 receives no followed return. RTI restores saved C=false and
D=true after the handler's C=true and unknown D. Caller/effective inputs,
default file limit and original bytes/digests match both runs. Both actual CLI
verifiers completed with verified process lineage and no descendants at final
observation (`.cache/sfc-carry-input-behavior-control.json`,
`.cache/sfc-carry-input-{before,after}.log`).

The existing arithmetic, binary/decimal flag, known-bit, rotate and SP-copy
oracles now assert each qualified C outcome using their unchanged ROM bytes,
roots and budgets. Joint unknown M/D/C keeps eight concrete memory arithmetic
paths. A CMP constraint proves A=0 on its C-clear child without inventing the
other child's unknown value. In the SP-copy case, C=0 preserves the caller
while C=1 consumes an additional saved byte and loses that original frame.
The mutation uses the actual ADC origin, rather than its produced carry, to
reject borrowing the sibling's offset. Standalone unknown-C ALU truth-set tests
remain meaningful and retained.

The full final SFC source run passed 72 files / 350 tests in 147.86 s, including
capture/Evidence-construction and DMA, HDMA, BRK/RTI and NMI/IRQ cancellation
(`.cache/sfc-carry-input-full-source-final.log`). The new matrix passed all 45
workflows and 23 semantic forgeries. Typecheck/lint passed in 15.288 s, the
runtime/skill build in 12.048 s and test preparation in 5.322 s. Initial docs
validation overlapped the artifact preparation lock and was rejected without
running checks; its sequential retry passed in 9.472 s. All 1175 test files
were discovered exactly once. Formatting covers the 26 touched files.

The compiled lane passed all 23 selected files / 29 tests in 974.70 s: 661 paired
CLI/default-SDK workflow groups and all seven global JSON Schema tests, none
skipped (`.cache/sfc-carry-input-public-complete.json`). The new matrix passed
four converted-SDK shape probes in 116.388 s under its unchanged 180-second
watchdog. Default receive limits and complete CLI/structured/text Evidence
parity remain retained. The lane includes fifteen pinned Gilyon slices and five
reset-derived hardware-test-ROM profiles; it does not run an emulator or real
hardware. All 4740 fixed runtime/source/test/oracle/configuration/catalog and
control files match the snapshot taken before the first test suite; the check
ran after the actual terminal process completed. The integrity receipt reports
no changed, added or deleted fixed files. No runtime or oracle was modified
during the compiled lane.

## SFC / SNES XCE mode-exchange verification

`verify-package-snes-exchange.mjs` supplies 27 workflows: 23 independent literal
programs and four work-limit cuts. It imports no production decoder or stack
planner. The oracle retains each original E/C combination, their actual swap,
forced widths, SP projection and X/Y-high clearing, while checking unchanged
A.high, N/Z/V, D/I and RAM. Coverage includes native/emulation mode round trips,
known/forced inputs, unknown E, both unknown inputs, word mode, indexed JSR via
X or Y, ROM/RAM opcodes, hidden A.high and SP-copy returns.

Six copied RAM NMI/IRQ handlers cover native, native saved-word widths and
emulation entry. Each follows a child, RTI and original caller, restoring the
entry's saved C/D/M/X independently of handler exchange and SEC effects. The
native harness rejects 21 structurally valid semantic forgeries of source,
checkpoint order, premature SP/frame changes, exchanged inputs, high-byte
results, pointers and saved/resumed interrupt identity. A separate raw-fetch
test proves original E precedes C and no pending child executes at one item.
The held-opcode matrix now includes an MDMA-latched XCE overwritten in current
RAM; its mode checkpoint keeps the earlier writer and consumes that byte once.
That matrix retains 37 workflows and 42 semantic ownership forgeries.

Seven exact before-CLI controls are retained under `.cache/sfc-xce-*`: native,
word, indexed call, unknown E, both unknown inputs, NMI and IRQ. Native/word/index
initially lost their original returns; hardware cases returned only from the
child, losing RTI and the original caller. Unknown-E/both cases initially
joined their resulting contexts. Original inputs, budgets and ROM hashes remain
retained for comparison. These are conditional static paths with explicit
interrupt/HDMA events, not measured execution or automatic interrupt timing.

The same-input after-CLI controls recover one original return each for native,
word, indexed call, NMI and IRQ. Unknown-E cases retain two original-return
contexts, and both-unknown cases retain four, instead of one joined context.
The indexed case also follows its nested RTS, keeping exact $7E0600/$7E0700
pointer bytes. Hardware controls recover the compatible child frame 2, RTI
frame 1 and original frame 0. The sibling frame 3 still proves its own child
return with no parent; its lost interrupt frame is not revived. Both verifiers
completed with verified process lineage and no descendants at final observation.
All seven ROM digests, caller inputs, effective parameters and budgets match
(`.cache/sfc-xce-behavior-control.json`, `.cache/sfc-xce-{before,after}.log`).

The existing source oracles keep their original ROMs, inputs and budgets.
Their updated assertions follow actual call locations, parent frames, return
PCs and selected native/emulation models. They retain each width-dependent
read/write span, saved status and lost-frame result. Qualified branches may
recover native stack prefixes previously lost by joining E/SP, while aliases,
incompatible mode transitions and borrowed sibling identities remain rejected.
Historical N/Z/V still follow their original producer width after XCE changes
current width. The final full SFC source run passed 74 files / 352 tests in
129.02 s, including cancellation through file capture, Evidence construction,
DMA/HDMA and software/hardware interrupt paths
(`.cache/sfc-xce-full-source-final.log`). Subsequent test-helper extraction and
explicit union narrowing were reverified by their original focused tests in
9.57 s and 1.55 s. Final typecheck/lint passed in 14.132 s; runtime/skill build,
test preparation and initial documentation validation passed in 12.328 s,
5.329 s and 8.988 s. All 1178 test files were discovered exactly once.

The frozen compiled lane passed all 17 selected files / 23 tests in 806.69 s:
595 paired CLI/default-SDK workflow groups and seven global JSON Schema tests,
none skipped (`.cache/sfc-xce-public-complete.json`). The new 27-workflow matrix
passed its four converted-SDK shape probes in 70.218 s under the unchanged
180-second watchdog. Coverage includes the changed mode, SP-copy/arithmetic,
unwind, operand/address-register, live-width and direct-page consumers, plus
NMI/IRQ, fifteen pinned Gilyon slices and five reset-derived test-ROM profiles.
Default SDK receive limits and complete CLI/structured/text Evidence parity
remain retained. All 4741 fixed runtime/source/test/oracle/configuration/catalog
and control files match the snapshot taken before the run and first suite.
The integrity check ran after the actual terminal process completed and reports
no changed, added or deleted fixed files. No emulator, real hardware,
automatic interrupt timing, external disassembler provider or complete package
gate is claimed by these conditional static checks.

### SFC status and pointer mode qualification

The literal status/pointer matrix uses 26 small ROM programs and four work-limit
cuts through source capture and paired public CLI/default-SDK delivery. It covers
PHP/PLP raw and partial P, correlated native/emulation widths, RAM-generated TDC
and RTL, TCS/TXS word/page destinations, byte-only versus full dynamic SP copies,
independent unknown source/SP masks, exact unchanged pointers, and a native PLP
read through WMDATA. NMI/IRQ profiles follow RAM handler writes, child calls,
RTI and the compatible original caller; incompatible original frames stay lost.
A raw-fetch test stops at each authenticated opcode before bus or status effects.
The held-opcode matrix adds a TXS whose current RAM byte is overwritten by MDMA,
retaining the earlier writer across its E checkpoint and consuming it once.

Seven unchanged before/after CLI controls under `.cache/sfc-stack-mode-*` retain
the original ROMs, root assumptions and 512-item budgets: TXS, TCS, unchanged SP,
raw PLP, PHP-generated RAM code, NMI and IRQ. These compare original caller
ownership as well as numeric targets. Interrupt schedules remain explicit
caller assumptions; the checks establish static derivations, not emulator or
hardware execution or automatic interrupt timing.

The full source lane passed 76 files / 354 tests in 111.98 s, including source
capture, Evidence-construction and DMA/HDMA/software/hardware-interrupt
cancellation (`.cache/sfc-stack-mode-full-source-final.log`). The new matrix
rejects 22 structurally valid semantic forgeries. The MDMA-held matrix now
retains 38 workflows and 44 ownership forgeries. Existing literal ROM builders,
root assumptions and budgets remain unchanged; updated assertions retain each
actual mode, physical/opaque stack model, parent frame and lost-frame result.

All seven same-input CLI controls passed. TXS/TCS each recover one original
return, and the proved unchanged-SP control keeps its single common return.
Raw PLP now yields two valid M/X combinations instead of four independent
width products. The PHP control discovers its emulation TDC-generated RAM code
and both nested/outer returns. NMI/IRQ retain the same total five/three followed
returns while replacing the outer constructed return's null ownership with
original frame 0. The native sibling still loses its original frame. Every
ROM digest, caller input, effective parameter and budget matches the before
run (`.cache/sfc-stack-mode-behavior-control.json`). Both control verifiers
reported verified process lineage and no descendants at final observation.

The compiled lane passed all 18 selected files / 24 tests in 862.85 s: 607
paired CLI/default-SDK workflow groups and seven global Schema tests, none
skipped (`.cache/sfc-stack-mode-public-complete.json`). The new 30-workflow
matrix passed in 83.506 s under its unchanged 180-second watchdog, including
four converted-SDK shape probes. Complete CLI/structured/text Evidence parity
and default SDK receive limits remain retained. The scope includes all changed
literal consumers, NMI/IRQ, HDMA, fifteen pinned Gilyon slices and five
reset-derived test-ROM profiles.

The fixed-input snapshot completed 0.568 s after runner launch and before the
first suite. After the actual runner process terminated, all 4746 fixed runtime,
source, test, oracle, configuration, catalog and control files still matched;
no files were added, deleted or changed
(`.cache/sfc-stack-mode-public-integrity.json`). Runtime/skill build and test
preparation passed in 11.643 s and 4.829 s. Initial documentation validation
passed in 10.781 s; the final typecheck/lint reused both valid cached tasks.
Formatting covers 28 changed files, and all 1181 test files were discovered
exactly once. These are conditional local static derivations with explicit
interrupt/HDMA schedules. No emulator, hardware execution, automatic interrupt
timing, whole-game compatibility, external disassembler provider, isolated
package installation or complete package gate is established by this lane.

### SFC divergent stack-bus mode qualification

The literal stack-access matrix covers ordinary byte saves/pulls, PHD/PLD/PLB,
PEA/PEI/PER, JSR/JSL/indexed JSR and RTS/RTL at page-01 boundaries. Native and
emulation paths retain their actual bus addresses and final SP. Proven common
movements keep one physical or opaque-common proof; unknown M/X is qualified
before its known-count child decides whether E also needs qualification.
The matrix also covers unknown SP without invented byte addresses, constructed
returns that equal an original continuation without owning its frame, and
RAM NMI/IRQ handlers whose child/RTI/original-call chain survives a preceding
cross-page PHA/PLA.

JSL's E checkpoint retains three early bytes and indexed JSR retains two.
Their late operand is unread until actual qualified pushes. Same-valued early
RAM bytes retain their original writers after an overwrite; current bank/table
operands retain their actual later writers. Six work-limit cuts cover complete
JSR admission, a partial JSL E checkpoint and its first physical push. A raw-fetch
source test verifies E checkpoints before data/pointer reads and late operands,
with width selection first and the existing common JSL path retained.

The held-MDMA matrix includes a latched PHA whose current RAM opcode becomes
STP. Its E checkpoint preserves the original opcode writer, both children
consume it once, and balanced PHA/PLA keeps the original shared caller frame.
Eleven exact before/after CLI controls under `.cache/sfc-stack-access-*` retain
JSR, JSL, byte push/pull, NMI, IRQ, late RAM alias, raw RTS/RTL, opaque SP and
common-movement ROMs with their original root assumptions and 512-item budgets.

The full source lane passed 78 files / 356 tests in 110.42 s, including actual
source capture and Evidence, DMA/HDMA and software/hardware-interrupt
cancellation (`.cache/sfc-stack-access-full-source-final.log`). The new matrix
retains 34 programs / 40 workflows / six work-limit cuts and rejects 25
structurally valid semantic forgeries. Its raw-fetch test authenticates the
complete ordinary encoding or exact early call prefix without fetching a late
operand or performing an unexamined bus effect. The held-opcode matrix now
retains 39 workflows and 46 semantic ownership forgeries.

All eleven unchanged-input CLI controls passed
(`.cache/sfc-stack-access-behavior-control.json`). Cross-page JSR and balanced
PHA/PLA each recover two original returns; the byte-pull and omitted-SP save
controls recover the compatible emulation return. NMI and IRQ each recover
both original frame-0 returns, increasing followed returns from five to six
through child / RTI / original caller. JSL and the late RAM call recover their
native frame while retaining an emulation constructed target with null frame
identity and an unresolved original continuation. Raw RTS retains its two real
native/emulation PC values; raw RTL keeps both final SPs even when the numeric
PC matches. The common-movement control keeps its single unknown-E frame and
return without an extra mode checkpoint. Every ROM hash, caller input,
effective parameter and 512-item budget matches its before run. Both control
verifiers reported verified process lineage with no descendants at final
observation.

The frozen compiled lane passed all 17 selected files / 23 tests in 762.10 s:
530 paired CLI/default-SDK workflow groups and seven global JSON Schema tests,
none skipped (`.cache/sfc-stack-access-public-complete.json`). The new matrix
passed in 113.706 s under its original 180-second watchdog, including four
converted-SDK shape probes. Full CLI / MCP structured / MCP text Evidence
parity and the default SDK receive limits remain unchanged. Coverage includes
all changed literal consumers, shared opaque/physical mode proofs, width and
partial-stack footprints, NMI/IRQ, HDMA, fifteen pinned Gilyon slices and five
reset-derived test-ROM profiles.

All 4769 fixed runtime, source, test, oracle, configuration, catalog and control
files match the snapshot completed before runner launch and its first suite.
Integrity was checked after the actual runner process terminated: no fixed
files changed, disappeared or were added
(`.cache/sfc-stack-access-public-integrity.json`). Typecheck/lint passed in
14.55 s, runtime/skill build in 12.012 s, test preparation in 4.956 s and initial
documentation checks in 15.742 s. Formatting covers 25 changed files; all 1184
test files were discovered exactly once. These conditional static derivations
retain explicit interrupt/HDMA schedules and unresolved native backing. They
establish neither emulator/hardware execution, automatic interrupt timing,
whole-game compatibility, external disassembler-provider behavior, isolated
package installation nor the complete package gate.

### SFC REP status-mask mode qualification

The literal status-mask matrix covers REP clearing both M/X or either selected
width, REP clearing all status flags, zero and non-width masks, SEP, repeated
REP and byte/word round trips. Known native/emulation roots and a native-only
out-of-page SP keep their original assumptions; omitted SP supplies no physical
stack bytes. ROM and copied-RAM code retain their actual sources. Before REP
clears a width with unknown E, the complete two-byte encoding is authenticated
and E is qualified without status, register, stack, RAM or event effects.
REP #$30 retains native word/word and emulation byte/byte paths instead of
independently selecting impossible mixed widths. One-bit masks keep their real
unequal native widths and any resulting unresolved original return.

NMI and IRQ are tested both before REP and after its status change. Copied RAM
handlers switch to byte mode, produce a RAM child opcode, call it and RTI;
saved correlated P remains independent of the handler's REP/SEP effects. The
nested NMI/IRQ case retains child, inner RTI, outer RTI and original-caller
ownership. Six work-limit cuts stop before/after qualification, the first actual
REP and the first RTI; pending alternatives apply no unexamined effects. A raw
fetch test checks the complete mask before qualification, missing operands,
known E and masks that do not require a checkpoint.

The held-MDMA matrix also latches an old REP opcode while transfer replaces it
with STP and changes its mask from $10 to $30. The checkpoint and both actual
children keep the old opcode writer and the new mask writer. Their balanced
PHX/PLA saves preserve the original shared caller; no independent stack-width
choice replaces the actual correlated status. This matrix now has 40 workflows
and 48 semantic ownership forgeries. The new status-mask matrix retains
21 programs / 27 workflows / six work-limit cuts and rejects 24 structurally
valid semantic forgeries. Its literal oracle imports no production decoder,
status implementation or movement planner.

The complete SFC source run passed 80 files / 358 tests in 102.39 s
(`.cache/sfc-rep-mode-full-source.log`), including source capture, Evidence,
software/hardware interrupt, DMA and HDMA cancellation. Eight unchanged-input
CLI controls passed (`.cache/sfc-rep-mode-behavior-control.json`). Both-width
PLA paths fall from four to two and followed returns from seven to four;
NMI/IRQ each fall from five PLA paths to two and thirteen returns to eight.
The impossible constructed return disappears and each actual mode keeps its
original caller. Known native/emulation and non-width-mask graphs remain equal
apart from the updated limitations text. One-width masks retain their actual
intentional asymmetry and unresolved native caller where applicable. Every ROM
hash, original caller object, effective parameter and 512-item budget is retained.
Both control verifiers reported verified process lineage and no descendants at
final observation; all 1399 post-build runtime files match their pre-control
hashes.

The frozen compiled lane passed all 20 selected files / 26 tests in 884.69 s:
615 paired CLI/default-SDK workflow groups and seven global JSON Schema tests,
none skipped (`.cache/sfc-rep-mode-public-complete.json`). The new matrix passed
in 66.452 s under its original 180-second watchdog, including four converted-SDK
shape probes. CLI / MCP structured / MCP text Evidence parity and default SDK
receive limits remain unchanged. Coverage includes status/SP and XCE, common
and divergent stack buses, partial-SP footprints, late call operands, call
proofs, NMI/IRQ and HDMA, fifteen pinned Gilyon slices and five reset-derived
hardware-reference profiles.

All 4765 fixed runtime, source, test, oracle, configuration, catalog and control
files match the snapshot completed before runner launch and its first suite.
Integrity was checked after the actual runner process terminated: no fixed
files changed, disappeared or were added
(`.cache/sfc-rep-mode-public-integrity.json`). A separate pure compiled-context
audit enumerates all 256 REP/SEP masks over 66 admitted caller context
descriptions. All 33792 results match the independent concrete CPU-state sets,
including 2304 E qualifications and preservation of unselected unknown widths
(`.cache/sfc-rep-mode-context-audit.json`); this is distinct from workflow or
hardware coverage.

Final typecheck/lint passed in 15.149 s, runtime/skill build in 14.256 s,
test preparation in 5.491 s and initial documentation checks in 9.208 s.
Formatting covers sixteen changed files; all 1187 test files were discovered
exactly once. These conditional static derivations retain explicit interrupt
and HDMA schedules. They establish neither measured emulator/hardware execution,
automatic interrupt timing, whole-game compatibility, external-disassembler
provider behavior, isolated package installation nor the complete package gate.

### SFC actual stack-collision ownership

The stack-collision matrix separates writable stack movement from retained
caller ownership. Physical writes retire their first overlapping old byte and
older tail before new saves receive identities. Opaque ordinary saves retain
the shared SP correlation through the stack ring. A fresh call or NMI/IRQ can
therefore own its complete frame after damaging an older caller; same-value
writes cannot recreate the retired older frame. Parent/caller metadata belongs
to the actual retained prefix. Emulation SP stays in page 01, while native-style
writes or a mode transition can leave proven physical saves outside that page.
A blanket 256-byte failure cannot replace those actual source positions.

The literal matrix retains 18 programs / 24 workflows / six work-limit cuts.
It covers PHD/PEA preserving 257 actual saves, known native and unknown-E roots,
real same/different-value overwrites, and NMI/IRQ before or after SP restoration.
RAM handlers retain fresh child/RTI frames even when their outer caller was
actually overwritten. Physical and opaque ring-boundary calls and interrupts
keep their complete new frames and unresolved original callers. A staged RAM
JSL retains its three actual push events, permits an explicit SP pivot to
abandon it and preserves the compatible original caller. Native-to-emulation
handoff also retains old page-02 saves and admits a new frame at height 259.

The producer-independent literal oracle imports no decoder, ownership helper,
stack movement planner or interpreter. The source lane rejects 26 structurally
valid semantic forgeries, including fabricated parent frames, wrong caller
prefixes, lost/gained saved-slot identity, incorrect cross-page addresses and
false original RTI returns. Primitive physical and opaque coordinate checks
exercise actual collisions and correlated unknown SP without enumerating it.
Six cutoffs stop before/after a distinct 257th save, a wrapping fresh JSR and a
wrapping NMI entry. Pending work allocates no unexamined save or frame.

Two original literal consumers were updated without changing their programs,
caller assumptions or work budgets. Opaque recursion now keeps recent intact
frames until the existing 1000-item limit, instead of cycling to an empty stack.
The oldest-relative-byte case keeps 256 ring saves after the oldest is replaced:
`d,S=0` reads the new oldest byte $22/index 1, while overwritten $11/index 0
remains unavailable. Its 384-item budget and 26 workflows remain unchanged.

The current full source run passed 82 files / 360 tests in 133.39 s
(`.cache/sfc-stack-collision-full-source-verified.log`), including capture,
Evidence, DMA/HDMA and software/hardware-interrupt cancellation. Multi-byte
pushes share one collision scan; unchanged callers reuse their existing facts.
Final typecheck/lint passed in 13.696 s, runtime/skill build in 12.319 s and test
preparation in 6.099 s. All 1190 test files were discovered exactly once.

Eight identical-input CLI controls passed
(`.cache/sfc-stack-collision-behavior-control.json`). PHD, PEA, NMI, IRQ and
staged-RAM-call controls each recover their original frame-0 return, replacing
one constructed return. Unknown E recovers both compatible returns instead
of only native mode. The known-native graph remains equal apart from updated
limitations. The real same-value overwrite still returns with null frame
identity and an unresolved original caller. The staged call gains its actual
new frame, keeps its abandoned continuation unresolved and preserves frame 0.
ROM hashes, original caller objects, effective parameters and 512-item budgets
match the before runs. All four control verifiers reported verified process
lineage and no descendants at final observation; all 1399 post-build runtime
files match the pre-control hashes.

The frozen public lane passed all 22 selected files / 28 tests in 1006.15 s:
665 paired CLI/default-SDK workflow groups and seven global JSON Schema tests,
none skipped (`.cache/sfc-stack-collision-public-complete.json`). The new matrix
passed in 82.681 s under its original 180-second watchdog, including four
converted-SDK shape probes. CLI / MCP structured / MCP text Evidence parity
and default SDK receive limits remain unchanged. Coverage includes the changed
relative-value oracle, physical/opaque stack modes, partial-SP footprints,
late call operands, call proofs, NMI/IRQ, HDMA, fifteen pinned Gilyon slices
and five independent reset-derived hardware-reference profiles.

All 4774 fixed runtime, source, test, oracle, configuration, catalog and control
files match the snapshot completed before runner launch and its first suite.
Integrity was checked after the actual runner process terminated: no fixed files
changed, disappeared or were added
(`.cache/sfc-stack-collision-public-integrity.json`). Formatting covers eighteen
changed files; initial documentation checks passed in 16.287 s. These are
conditional static derivations with explicit interrupt and HDMA schedules.
No measured emulator/hardware execution, automatic interrupt timing, whole-game
compatibility, external-disassembler provider behavior, isolated installation
or complete package gate is established by this lane.

### SFC ignored stack writes and older caller ownership

The stack-backing matrix uses literal ROM programs to separate admission of a
new save from protection of an older frame. A native JSR at SP=$0001 leaves a
valid two-byte caller at $0000/$0001. A nested JSR/PHD, or NMI/IRQ entry, can
write ignored ROM after word wrap without damaging that caller. Restoring SP
must discard the number of live saved identities, rather than the intervening
CPU movement. Filled-stack cases also retain a RAM handler's fresh child call.
An older native interrupt frame survives an ignored JSL in RAM and completes
RTI with its actual I/D status. Unqualified newer calls/interrupts receive no
new frame or false completion credit.

Seventeen programs / 23 workflows include six cuts immediately before/after
unqualified JSR, opaque NMI and a RAM-handler JSL. Concrete and earlier opaque
callers retain their original source identity. The nullable source-state
anchor records only the concrete old SP, E, head and live bound; it supplies no
physical writer. A same-value store still retires the old identity. Where its
opaque sibling then has no current value witness, the return stays unresolved.
Different-value and unknown-value stores, and a missing SP restoration, also
retain their actual constructed or unresolved outcomes. Inputs keep their
512-item work budget; cutoffs retain pending successors without unexamined
saves. The literal oracle imports no production planner, decoder or stack
interpreter.

The source consumer rejects 25 structurally valid semantic forgeries of caller
ownership, anchors, parent metadata, physical writers and RTI targets/status.
The actual CLI/default-SDK consumer additionally checks converted output shapes,
full Evidence and text/structured parity, unchanged source ROM bytes and caller
parameters. These are conditional static derivations with explicit schedules;
they do not establish measured hardware execution or automatic interrupt timing.

### SFC located opaque saves across XCE

The located-mode matrix keeps the old source identity after a later branch
proves exact SP. XCE preserves physical or already anchored coordinates and
freezes newly located opaque coordinates when the destination mode would
change them; it creates no new RAM write or stack byte. Thirteen literal
programs / 19 workflows include six cuts immediately
before/after exchanges. Native/emulation RTS paths retain their original
opaque frame. NMI/IRQ handlers in RAM preserve both mixed physical/opaque
ancestors and original opaque interrupt frames through child calls, two mode
exchanges and RTI. Saved I/D/C follows the original interrupt byte. Straddling
word and page-ring cases preserve both saved bytes at their source coordinates,
while only one actual pull matches; they cannot prove the original return.
Out-of-page saves likewise retain their old coordinates but cannot return from
the projected SP. A same-value overwrite still retires saved identity.
An anchored case removes 503 local saves and preserves only its two still-live
older identities; its historical parent tail grants no ownership.

The oracle imports no decoder, planner, interpreter or production coordinate
helper. Source validation rejects 25 structurally valid semantic forgeries,
including discarded or revived frames, false physical writers, stale parent
bounds, lost anchors and incorrect RTI target/status. The public CLI/default-SDK
consumer checks complete Evidence parity and four converted-schema shape
probes with unchanged SDK receive limits. Literal inputs retain 512-item
budgets and cuts retain pending successors without executing XCE early.
These are conditional static proofs with explicit interrupt/HDMA schedules;
measured hardware execution and automatic interrupt timing remain unverified.

### SFC word arithmetic on independent high slices

The high-arithmetic matrix contains 27 literal programs / 33 workflows with six
before/after cuts at arithmetic and RTI. Word INC/DEC, index increments and
decrements, and binary ADC/SBC retain the examined high slice when actual input
low bits prove one carry. Nonwrapping, carry, borrow and partial-mask cases keep
the correct whole-page high offset without inventing a low-SP relation. Later
TSC branch qualification resolves the RAM pointer, copied RAM code, original
NMI/IRQ RTI and outer caller. MVN/MVP exercise word X/Y steps and retain the
counter's real values without creating an SP witness from a constant count.

Ambiguous low carries and unproved decimal word differences stay unresolved.
Byte A writes keep their unwritten high source instead of applying a word
borrow. Source validation rejects 36 structurally valid semantic forgeries.
An independent numeric oracle covers all 6561 low-byte bit products against
21 word differences and three concrete high-byte boundary representatives,
totalling 137781 cases. The public CLI/default-SDK consumer retains complete
Evidence parity, actual ROM/digest/caller inputs and 512-item budgets without
changing SDK receive limits. Existing high-slice and global schema gates cover
the unchanged report shape. The oracle imports no production decoder, planner
or coordinate helper. These are conditional static derivations, with measured
hardware execution, automatic interrupt timing and whole-game coverage unverified.

### SFC cross-register high slices

The register-high matrix contains 21 literal programs / 27 workflows with six
before/after cuts at word pulls and RTI. PLD/PLX/PLY recover an independently
saved high slice after a raw low read, then TDC/TXA/TYA resolve copied RAM code
and original outer calls. Both NMI and IRQ handlers retain their original RTI
frames. High-only source saves, PHX/PHY/PHD resaves, and word transfers keep the
examined origin without inventing a low-SP relation. Three fully opaque stack
paths retain the high slice while SP remains unknown; a later TSC comparison
qualifies the register, RAM pointer and original interrupt/caller returns.

Byte index truncation and actual whole-register replacements retire the
affected high slice. Known numerical values remain ordinary data, and a
replacement can redirect execution without proving the original continuation.
Source validation rejects 30 structurally valid semantic forgeries. The public
CLI/default-SDK test checks full Evidence parity and nine converted-schema
shape probes with unchanged receive limits. Each caller/ROM/digest retains its
512-item budget; the oracle imports no production decoder, planner or coordinate
helper. Source domain checks compare joint carry-state intersections with 1024
independent seven-domain finite sets, including pairwise-overlapping clips with
no shared address. Tests do not establish measured hardware execution, automatic
interrupt delivery, whole-game coverage or external disassembler behavior.

### SFC saved high bytes after raw low reads

The pull-high matrix uses nine literal programs / 13 workflows, including four
cuts immediately before/after PLA and RTI. A raw low byte from an unqualified
JSR save combines with an independently owned high byte from an earlier
PHA/PHD. The high byte's examined word-save source restores only its high-SP
relation, even when the source register retained just A.high. The low byte
retains its actual RAM value and gains no SP relation. Later qualification
resolves a RAM pointer, discovers copied code and completes the original
opaque caller. RAM NMI/IRQ handlers also complete their original RTI before
the caller returns. Saved I/D follows the interrupt status byte.

Unrelated source values grant no relation. A concrete overwrite can resolve
the numeric RAM target but cannot revive retired caller or interrupt identity.
Source validation rejects 13 structurally valid semantic forgeries. Public
CLI/default-SDK delivery checks full Evidence parity and three converted-schema
shape probes without changing receive limits. The matrix imports no production
decoder, planner or coordinate helper, retains each ROM/digest/caller input and
uses 512-item budgets. This is conditional static analysis; hardware execution,
automatic interrupt timing and whole-game compatibility remain unverified.

### SFC unowned pull gaps and exact consumed identities

The unowned-pull matrix retains old call/interrupt ownership only when each
unmatched concrete bus position is disjoint from the current live saved-byte
bound. Those reads consume no owned identity. A later matched byte does consume
its original record and immediately retires any affected frame. Complete raw
RTS/RTL targets remain frameless, even when they equal an unqualified call's
nominal continuation. Full original-frame consumption is still required.

Sixteen literal programs / 22 workflows include six before/after cuts. They
cover ROM gaps, mixed ROM/unowned-WRAM reads, ordinary PLD/PLP, a raw PLA byte
used as copied RAM code, earlier opaque callers, native-style emulation word
reads outside page 01 and NMI/IRQ handlers in RAM. Unknown raw RTL bytes keep
the untouched old frame but retain an unresolved target. Partial caller pops,
same-value overwrites and a raw RTI with one unowned status byte never receive
original-frame credit. Raw PLP/RTI restore their actual ROM status bits, while
a later fully matched RTI restores its original saved I/D. Each literal keeps
its 512-item work budget and source digest; cutoffs retain pending successors.

The pull owner now retains one nullable identity slot per actual bus byte.
Only the public return boundary compacts those slots into `stack_reads`.
Register-copy restoration receives the original slots, so a raw low byte and
owned high-position byte cannot become a false low SP copy. A word PLA case
retains actual A=$016B, consumes only one older data save, preserves the caller
and reaches its original RTS. The retained high/low source halves remain at
their actual positions; equal values grant no new identity.

The literal oracle imports no production decoder, planner or interpreter.
The source consumer rejects 27 structurally valid semantic forgeries of frame
credit, anchors, actual consumption, byte values, status and copied SP halves.
The real CLI/default-SDK consumer checks full Evidence parity and four converted
output shape probes without increasing receive limits or changing caller input.
These are conditional static derivations; automatic interrupt timing, measured
emulator/hardware execution and whole-game coverage remain unverified.

### SFC partial original value tests across interrupts

`scripts/verify-package-snes-partial-value.mjs` shares 18 fixed byte programs
and ten before/after RTI/PLP cuts through native capture, actual CLI/default SDK
and the package hook. Ordinary word Z and BIT Z retain the original width and
tested operand while only the original low or high byte survives. Native
NMI/IRQ, emulation NMI, PHP/PLP and nested PHP saves cover copied RAM code,
indirect calls and original interrupt/caller returns. A memory BIT operand
with known high bits and unknown low bits exercises both known and possible
operand ones without selecting missing values.

Z=true qualifies only surviving original tested bytes. Z=false remains
unresolved when a missing tested byte can supply nonzero; queries of replaced
bytes, loss of both bytes and overwritten P remain unproven. N-only and independent N require the
real original sign byte; ordinary jointly produced N/Z can retain logical N
while its original Z carrier survives. The
literal programs retain their ROM bytes, digests, roots and ordinary 512-item
budgets. Earlier bus reads and writes remain evidence of their actual step;
new branch knowledge does not rewrite them. Cutoffs retain pending work without
borrowing a later RAM target or original outer return.

The native consumer rejects forged retained carriers, producers, operand masks
and condition owners. Literal assertions check original widths and matched
interrupt/caller frame returns. Domain cases independently check
partial-value constraints, missing-byte alternatives, unknown BIT operands,
retired final carriers and empty-mask relations. Public delivery checks full
Evidence parity and converted output schemas without changing SDK limits.
This is conditional static analysis; measured emulator/hardware execution,
automatic interrupt timing and whole-game coverage remain unverified.

```bash
npm run test:focused -- tests/acceptance/applications/snesPartialValue.test.ts
```

### SFC immutable original N/Z value bounds

`scripts/verify-package-snes-value-snapshot.mjs` shares 20 fixed byte programs
and ten RTI/PLP budget cuts through native capture, actual CLI/default SDK and
the package hook. Twelve positive programs use known bounds of an original
byte that is later lost to qualify the surviving byte under restored Z=false.
Ordinary Z, immediate and partially unknown memory BIT, NMI/IRQ, PHP/PLP and
nested saves resolve copied RAM code and original interrupt/caller returns.
A scalar N view keeps its actual high byte while the current low is replaced;
another program gives the replacement DBR a conflicting nonzero value. Neither
replacement may inherit the original snapshot's constraints.

Eight strict controls retain unknown opposite bits, already nonzero opposite
bytes, unknown operand alternatives, replaced queried bytes, loss of all
carriers or overwritten P. Previously retired owners do not return merely
because a snapshot exists. Actual producer width, origin, original operand,
value snapshot, current byte identity and caller frames remain distinct.
Each ROM/root/metadata/budget configuration is frozen before implementation;
the maintained literals retain their original bytes and ordinary 512-item limit.
Earlier instruction and bus-read/write witnesses are checked separately from
later derived values. Cuts retain pending work without borrowing a RAM call or
original outer return.

Native validation rejects 37 semantic edits to historical bounds, owner
snapshots and current byte identities or replacement values. Literal assertions
separately check original interrupt/caller return proofs. The SDK consumer
checks full Evidence parity and 18 malformed primary/independent-N snapshot
structures without changing receive limits. Two additional full-report checks
reject nonzero unknown-bit placeholders with semantic errors; this bitwise
relationship is not a structural JSON Schema constraint. Independent domain cases check
concrete value sets, missing-bit alternatives, owner-specific projection,
normalization, semantic/provenance keys and actual producer/pull widths.
The snapshot captures ordinary results, tested A for BIT/TSB/TRB, and actual
pulled output. It is immutable across restoration and grants no current value
or frame identity. These are conditional static derivations; automatic delivery,
measured emulator/hardware execution and whole-game coverage remain unverified.

```bash
npm run test:focused -- tests/acceptance/applications/snesValueSnapshot.test.ts
```

### SFC joint original N/Z after sign-byte loss

`scripts/verify-package-snes-joint-flags.mjs` shares 20 fixed programs and ten
RTI/PLP cuts through native capture, actual CLI/default SDK and the package hook.
Eight positive cases combine BPL and BNE with original `AND #$8080` bounds to
resolve surviving low bytes, copied RAM code and original returns. NMI/IRQ,
PHP/PLP, nested saves, emulation, DBR, exchanged physical bytes and an earlier
PLP preserve the same jointly produced ordinary N/Z owner. Two contradictory
paths, BEQ then BMI and BMI then BEQ, exclude their second branch and gain no
RAM call or original outer return. Ten strict controls retain missing high-bit
alternatives, overwritten flags/P, independent BIT values, replaced queried
bytes, lost carriers and single-flag qualification.

The representation preserves the original joint owner at its Z carrier before
any byte is lost. Independent owners never join by matching origin or bounds.
A missing logical sign remains distinct from surviving and replacement bytes;
retiring Z or the final tested carrier retires its missing-sign N. Earlier bus
reads and writers remain unchanged. All ROM/root/metadata configurations and
512-item budgets are frozen before implementation and compared to maintained
literals; cuts retain pending work without borrowing later calls or returns.

The native consumer rejects 31 semantic report forgeries. Seven domain tests
include 972 independently enumerated concrete word truth sets, owner retirement,
BIT replacement, resaving and schema boundaries. SDK delivery checks full
Evidence parity and 14 structural output probes. Six additional rich-schema
checks reject missing-sign N-only, BIT and independent-N ownership with custom
semantic errors; these refinements are not advertised as structural JSON Schema
constraints. These are conditional static derivations; automatic interrupt
delivery, measured emulator/hardware execution and whole-game coverage remain
unverified.

```bash
npm run test:focused -- tests/acceptance/applications/snesJointFlags.test.ts
```

### SFC N/Z compatibility after complete value-carrier loss

`scripts/verify-package-snes-nz-status.mjs` shares 22 fixed byte programs and
saved-status budget cuts through native capture, actual CLI/default SDK and the
package hook. Fourteen incompatible paths cover NMI/IRQ, emulation, owned and
nested PHP/PLP, another save after all original values are gone, sign-only
original bounds, wrapped comparison results, decimal ADC and memory INC. Their
constant table index keeps the RAM call independently resolvable, so an excluded
call demonstrates flag compatibility rather than an unknown query value.

Eight controls retain compatible original branches, independent N/Z writes,
independent BIT values, overwritten interrupt P and known/unknown raw status
pulls. Physical continuation is checked separately from original frame return
credit. The literals, roots, metadata and 512-item budgets are frozen before
implementation. Earlier instruction, data-read, RAM-write and stack witnesses
retain their original evidence. Before/after cuts retain pending work without
borrowing later calls or returns.

The production `condition_support` fact is separate from current value
relations. These N/Z checks now use its joint C/Z/N/V rows while preserving
their original programs and expected N/Z combinations. The last producing or
transforming instruction witnesses the support without granting byte or frame
identity. Common closure propagates flags and removes redundant support;
independent writes project replaced flags and retain untouched relationships.
Saved compatibility uses the original owned P/frame gate without requiring
register continuity. Raw and constructed P cannot borrow it.

The preserved N/Z domain checks enumerate all 6,561 byte products and 59,049
nullable N/Z choices, plus 67 representative word products and 603 choices.
They cover stronger sign-only support, actual producer widths, overwrite images,
ownership, semantic/provenance keys and strict schema boundaries.
The separate two-case `snesRmwCarry.test.ts` regression uses actual instructions
to check INC/DEC carry preservation and ASL/LSR/ROL/ROR carry replacement,
including flag-qualified input bits acquired before the write. Native report
validation rejects 35 semantic edits to supports, origins, retirement, restores,
branches and frame credit. SDK delivery checks complete CLI/MCP Evidence parity
and 24 converted structural output probes. Four additional rich-schema probes
reject structurally legal support/origin edits with custom semantic errors.
These are conditional static derivations; automatic delivery, observed
emulator/hardware execution, cycle timing and whole-game coverage remain
unverified.

```bash
npm run test:focused -- tests/acceptance/applications/snesNzStatus.test.ts
```

### SFC joint arithmetic flags after interrupt restoration

`scripts/verify-package-snes-arithmetic-flags.mjs` adds 55 fixed programs and
14 producer/restore budget cuts through native capture, actual CLI/default SDK and
the package hook. Twenty original incompatible paths exercise byte/word CMP, binary
ADC/SBC, NMI/IRQ, emulation, owned/nested PHP/PLP, a resave after every value
carrier is gone, CLV preserving C/N and memory INC preserving C/V. Index INX/DEY
retain DP result support after register loss. Two additional NMI/IRQ cases
preserve a real comparison carrier through the handler and check that RTI
passes its final derived carry into the resumed context. A constant
`LDX #$20; JSR ($1200,X)` keeps the RAM callee independently resolvable.

Twelve original controls retain compatible branches, individually replaced C/N/V,
independent index N/Z, overwritten interrupt P, plain status pulls, unknown input
carry, an unknown operand and decimal arithmetic. Decimal ADC has a valid BCD
counterexample to the binary C/V rule. Every frozen program keeps its root,
ROM digest, 512-item limit and metadata. Return proofs check each graph's own
frame, call site, return address and parent, because distinct retained input
carry paths can now have separate interrupt frames instead of merging by N/Z.
Earlier instruction, bus and stack evidence retain their original sources.

Twenty-three further programs freeze same-value flag rewrites before interrupt
restoration. Seventeen incompatible paths cover byte TAX/TAY, round trips
through TXA/TYA, word TCD/TDC, XBA preserving only N, full-mask BIT/TSB/TRB
preserving Z, identity AND/ORA, original PHA-to-PLA/PLX/PLB pulls and emulation
NMI. The handler replaces every original result carrier before RTI, or before
an owned PLP in PHP cases. Six legal controls retain changed byte/word tests,
a different BIT mask, independent index flags, overwritten interrupt P and an
XBA whose original nonzero word becomes a zero low-byte test. Together the lane
covers 37 incompatible paths and 18 legal controls. The original 32 programs
retain their exact ROM bytes, roots, metadata and work limits.

The sole current-P `condition_support` record covers sixteen C/Z/N/V rows.
The stack-return record exposes the finalized post-effect context to flow and
replay; it cannot shadow that context with the raw pulled P. Index arithmetic
projects its synthetic DP carry/overflow away and preserves architectural C/V.
Binary and decimal ALU bit/nibble transitions collect joint outcomes rather
than multiplying independent scalar flags. Independent writes existentially
replace only the affected flags; unknown cross-producer dependencies remain
unknown. PLP and RTI restore the record from their actual first original owned
P without requiring a current register carrier or complete PC/PBR frame. Its last producer/transform witness
creates no byte, current mode or frame identity. The superseded N/Z-only module
and output field are removed, and the original 22 N/Z programs remain intact.

The domain checks preserve their original N/Z semantics and enumerate all
65,535 nonempty row sets against 81 nullable C/Z/N/V choices: 5,308,335 closure
cases. A separate 4,096-case image oracle and joint projections check partial
writes, including legal N=Z=1. Independent integer truth sets check binary and
decimal byte/word arithmetic, including invalid BCD digits; existing exhaustive
byte arithmetic tests also compare the complete joint support. Same-operand
BIT checks preserve its actual sign, overflow and masked-zero combinations. Three further flow tests
cover nine byte/word index programs and the RTI carry-shadow case, with
architectural C/V unchanged by index arithmetic and strict graph replay intact.

A further 20,736-case oracle joins old and fresh singleton rows for every write
set and equality subset, including incompatible joins and separate N-only and
Z-only goldens. Actual value/BIT binders are checked against independent concrete
Boolean truth vectors across byte aliases, widths, swaps, split carriers,
historical lost bytes and operand masks. Original N and Z owners remain
independent; each fresh test must prove its own identity. The fresh producer's
joint outcomes remain linked to equal old flags, rather than treating a shared
flag as an unwritten independent scalar.

Native validation rejects 87 semantic edits to support, origins, status
restoration, branches, successor contexts and frame credit. SDK delivery checks full CLI/MCP
Evidence parity and 24 structurally invalid output records. Twenty-two additional
rich-schema probes reject structurally legal semantic edits. The earlier N/Z
lane retains its 35 native edits, 24 structural probes and four rich-schema
probes with the generalized field. These are conditional static derivations;
automatic delivery, observed emulator/hardware execution, cycle timing and
whole-game coverage remain unverified.

```bash
npm run test:local -- src/domain/snesConditionSupport.test.ts
npm run test:focused -- tests/acceptance/applications/snesArithmeticFlags.test.ts
```

### SFC owned status independently of RTI return frames

The arithmetic-flags lane additionally preserves 22 fixed programs for the
actual first P pull, independently of later PC/PBR frame ownership. Fifteen
previously admitted incompatible RAM calls cover byte/word CMP and ADC, native
NMI/IRQ, emulation entry, PC and PBR redirection, a real PHP resave, and both
native-to-emulation and emulation-to-native handler changes. Five legal controls
retain actual changed P, an ordinary data push and an independently changed PHP
source. One intact original frame control retains its own matched return; one
real owned PHP with unknown later PC/PBR restores supported status while its
return target remains unresolved. The ordinary budget stays at the frozen
256 items. The earlier 55 programs and 14 cuts retain their exact bytes, roots,
metadata and limits.

Ten further cuts bracket the actual RTI in native PC/PBR, PHP resave,
native-to-emulation and unknown-PC programs. The complete lane has 77 programs
and 24 cuts, giving 101 native and paired CLI/default SDK workflows. Pending RTI
states receive no pull effect, while an executed P pull can retain its facts
even when its selected target is pending or unknown. Each report checks actual
P slots separately from reusable RAM value witnesses: equal stored values may
reuse an earlier read witness, but only the actual matching physical push owns
the current saved byte. Changed PC/PBR does not recreate the retired interrupt
frame or its nominal continuation. Fresh RAM callees retain their own frames.

PLP and RTI share the original P producer selection. Saved comparison and N/Z
relations still require continuous current original carriers; joint flag
support needs no carrier. Original PHP P can therefore supply a constructed RTI
without supplying a complete original frame. Unowned data P, changed status,
wrong slots and handler-only relations cannot borrow an earlier source. Thirty-four new native semantic edits and ten new rich-report probes reject
missing or substituted support, wrong P sources, changed status witnesses,
borrowed low-byte carriers and invented original return credit. The full lane
retains 121 native edits, 32 rich-report probes and the original 24 converted-SDK
structural probes.

Status restoration precedes width effects. Index-width qualification uses the
old register layout with the newly restored carry, then applies the selected
new width. It cannot use the handler's old carry to filter restored P. The
independent domain checks use literal P-byte sets and preserve a legal C=0,
N=1 RAM branch through both PLP and a complete original RTI while checking real
index-high clearing. They also separate owned PHP from same-value data,
select the actual first status slot, retain proved P with unknown later return
bytes, and keep pending budget prefixes uncredited. These are static source and
CLI/MCP proofs, not observed emulator/hardware execution or device timing.

```bash
npm run test:local -- src/domain/snesRtiStatusOwnership.test.ts
npm run test:focused -- tests/acceptance/applications/snesArithmeticFlags.test.ts
```

### SFC flag transitions across owned status restoration

The arithmetic-flags lane adds 36 fixed programs with complete ROM bytes,
roots, metadata and the original 256-item budget. Independent integer
enumeration covers 1,118,720 assignments: 26 programs have an impossible RAM
call, while ten legal controls each retain a concrete witness. They cover byte
and word EOR/ASL, native NMI/IRQ, emulation RTI, genuine PHP/PLP, constructed
RTI targets, partial operands, width changes and independent value owners.
Handlers replace the original result carriers before restoring P. Frame and
nominal return proofs remain separate from restored flag support.

The internal producer relation has sixteen old-P rows, each containing a
fresh-P row set. It replaces the previous equality-only support join while
keeping the public current-P field unchanged. Logical/shift bit propagation
retains actual sign inversion, sign-to-carry and joint zero conditions, using
the pre-effect scalar flags and support together. In particular, after binary
ADC `#$FF`/`#$FFFF` with C=0 followed by ASL, BEQ then BVS cannot reach a RAM
call. Pairwise flag links cannot express the complete ASL transition. The
qualified abstraction can still admit more rows than the complete concrete
arithmetic history; these tests distinguish sound represented transitions from
an unsupported claim of complete value-history precision.

Historical test widths, copied-byte layouts, missing contributions and unknown
BIT masks remain explicit. A word test with a lost high byte is not the same
test as a fresh byte result. Independent registers, untested snapshot bytes and
memory operands without a register identity cannot borrow another source's
test. Existing same-test, alias, owned-pull, partial-write and scalar-closure
oracles remain in the lane. These are conditional static derivations, without
observed emulator/hardware execution or cycle/device timing claims.

Twenty additional cuts bracket the transition and actual RTI/PLP in EOR, ASL,
compound, constructed-RTI and owned-PHP programs. The complete lane has 113
programs and 44 cuts, giving 157 native and paired CLI/default-SDK workflows.
It retains the earlier 77 programs, 24 cuts and every original semantic probe.
The full lane checks 164 native semantic edits, 44 rich-report semantic probes
and the original 24 converted-SDK structural probes. Only the outer acceptance
deadline changes, to 450 seconds: the measured 101-workflow run took 250,265 ms,
projecting about 389 seconds for 157 workflows before the margin. Per-operation
limits and ROM work budgets remain unchanged.

```bash
npm run test:local -- src/domain/snesFlagTransition.test.ts src/domain/snesFlagTestIdentity.test.ts src/domain/snesConditionSupport.test.ts
npm run test:focused -- tests/acceptance/applications/snesArithmeticFlags.test.ts
```

### SFC current word-byte identity across interrupt restoration

Twenty-five additional fixed ROM programs preserve a genuine current A.low /
A.high identity created by byte PHA, XBA and PLA before switching to word mode.
An independent X load owns the old N/Z flags. Integer enumeration covers
398,080 inputs: fourteen RAM calls are impossible and eleven controls retain
legal calls. NMI/IRQ handlers overwrite the result carriers before RTI; owned
PHP/PLP and constructed RTI cases exercise the same status boundary. Word ASL
and zero-carry rotates cannot produce C=1/Z=1 for a repeated input byte;
EOR `#$0080` cannot produce zero, and AND `#$8080` cannot produce N=0/Z=0.
Independent word bytes, a replaced low byte, carry-one rotates and EOR
`#$8080` retain their concrete legal witnesses.

The producer groups corresponding word bits only when the actual current
physical register fields prove the same byte identity. This input proof is
independent of historical N/Z ownership. Each group shares A's bit while
keeping operand B's low and high bits independent. The original bound of
65,536 local state transitions remains unchanged, without enumerating complete
byte or word products. Matching masks, old snapshots and memory operands do
not supply current register identity; byte operations ignore the hidden high
byte. Eighty-eight independent domain models check 2,014,272 old/fresh flag
tuples, including partial operands, lost historical bytes, conflicting bounds,
memory shifts and byte-width controls. The original seven transition tests and
42 identity specimens remain intact.

Eighteen additional cuts bracket the word operation and actual RTI/PLP. The
complete arithmetic-flags lane now has 138 programs and 62 cuts, giving 200
native and paired CLI/default-SDK workflows, 200 native semantic edits, 56
rich-report semantic probes and the original 24 converted-SDK structural
probes. The outer acceptance deadline is 660 seconds: the preceding actual
157-workflow run took 441,529 ms, projecting about 562 seconds for 200 before
the margin. Per-operation limits and the 256-item complete-ROM budgets remain
unchanged. These checks establish conditional static analysis, without
observed emulator/hardware execution or interrupt timing coverage.

### SFC arithmetic input identity across status restoration

The independent arithmetic-identity lane preserves 33 complete ROM programs,
roots and metadata with a fixed 256-item budget. Independent whole-value
binary and full-width WDC decimal execution checks 336,896 input assignments.
Sixteen RAM calls are impossible; seventeen controls have literal legal
witnesses. All original compiled programs reach the RAM call before this
producer repair. The programs cover actual repeated A bytes, binary/decimal
and unknown D, both and unknown input carries, NMI/IRQ, owned PHP/PLP and
constructed RTI destinations. Handlers replace A, X, Y, D and DBR before
restoring the original P. Word CMP/CPX and DEX/DEY use their actual left
register identity; an independently sourced memory DEC must retain its legal
0001-to-zero path despite A's live byte alias.

The common digit/carry engine preserves result known bits and all C/N/Z/V row
combinations. An aliased word pairs corresponding low/high bits or nibbles,
guesses the high-byte input carry and requires it to equal the final low-byte
carry. Two carry lanes and one zero-prefix flag have eight states. The largest
local bounds are 1,024 binary and 131,072 decimal transitions; ordinary inputs
retain the serial bounds. No complete operand-value product is expanded.
The right operand's digits stay independent. Decimal mode includes invalid
BCD digits, V before final correction, and N/Z after adjustment; unknown D
joins binary and decimal outcomes instead of selecting one mode.

ADC #$0080/C0 excludes zero in both modes, but decimal mode retains legal
signed overflow. SBC #$0080/C1 excludes zero and overflow; SBC #$8080/C1
retains a decimal-only BPL/BVS path (A `$0101` becomes `$2021`, versus binary
`$8081`).
The partial-B SBC control distinguishes independent operand bytes. The
partial-B ADC control retains its legal witness but alone does not distinguish
an incorrect B-byte equality: invalid-BCD A=`$7A7A` with B=0 also satisfies its
branch query. An independent domain oracle therefore checks bounded A in
{`$0000`, `$8080`} and B in {`$0000`, `$0080`}, where wrong B equality changes
both the exact support and known result bits. Matching masks, old snapshots, replaced low
bytes, memory operands and out-of-width high bytes supply no current class.
Six maintained domain tests check 622 loop-driven models and literal goldens:
480 shared-input primitive models examine 177,408 assignments (including 60
empty conflicting models), and 74 actual ADC/SBC models examine 2,121,740
assignments. Independent/byte-width guards and actual A/X/Y/memory owner
cases cover the remaining models. The original 262,144-case binary and
262,144-case decimal byte oracles retain their original 30-second limits.

The separate public lane contains 33 complete programs and 24 before/after
cuts, giving 57 native and paired CLI/default-SDK workflows. Cuts qualify the
actual C/D mode: RTI uses the restored D, since interrupt entry clears handler
D. Ninety-four native semantic edits cover every full program; sixteen
rich-report probes require semantic rejection, while eight converted-SDK
probes check structural validation. Thirty full programs check the actual result
register known bits in every qualified mode; memory DEC separately checks both
physical result writes and their writer sources. The preceding arithmetic-flags lane's
138 programs, 200 workflows, 62 cuts, all probes and 660-second deadline are
unchanged. The new lane's outer deadline is 210 seconds: its actual 33-program
compiled baseline took 100,058 ms, projecting 172,827 ms for 57 workflows
before the margin. Per-operation limits and complete-program budgets remain
unchanged.

These are conditional static derivations without observed emulator/hardware
execution or interrupt/device timing coverage.

```bash
npm run test:local -- src/domain/snesArithmeticIdentity.test.ts src/application/binaryDiagnostics/SnesArithmeticIdentity.test.ts
npm run test:focused -- tests/acceptance/applications/snesArithmeticIdentity.test.ts
```

### SFC indexed control-value qualification

The independent index-dispatch lane keeps 15 complete ROM programs and their
original 256-item budgets. Five constant-selector controls retain their actual
child/RTI/outer returns. Nine bounded unknown-selector programs recover RAM
JMP/JSR targets after NMI/IRQ, including byte and word selectors, an unknown
pointer sibling, PBR-local table wrap, an indexed-JSR late operand changed by
its own push, and an earlier MDMA-held opcode. The fully unknown word-selector
control instead retains a work limit and pending hypotheses; it does not claim
that every table entry was examined.

The before inventory and all ROM/root/full metadata bytes are frozen before
production changes. Source and actual compiled CLI graphs are compared using
those same inputs. Each value checkpoint retains one original opcode, exact
incoming facts, and no CPU/device effects. Numeric-X children refine existing
knowledge without assignment, preserving aliases, owned saved-value continuity,
SP-copy constraints, interrupt progress, RAM versions and held-opcode witnesses.
Their concrete table reads, call frames, actual stack-slot writers and RTI
resumption are checked separately on each path. Unknown pointer bytes retain
their unresolved sibling. The held-opcode program changes FC to DB while leaving
operand values unchanged: it proves opcode retention and real DMA writes, but
is not an independent discriminator for operand freshness or same-value RAM
writer replacement. The staged-call program separately checks its actual late
operand writer.

The maintained lane runs 15 full programs and 16 cutoff workflows. Cutoffs span
numeric qualification, staged calls, held opcodes and returns without applying
pending effects. Native/full-report custom semantic probes and converted SDK
structural probes are counted separately. The new 180-second outer deadline
uses the observed 15-CLI batch interval of 36.2338 seconds: projecting 31 CLI
workflows and allowing an equal interval for SDK processing plus connection and
execution margin. Existing lane budgets and deadlines are unchanged.

`src/domain/snesIndexDispatch.test.ts` checks all 6,561 byte cubes against an
independent concrete partition, plus high-bit/odd word selectors, independent
and related P, aliases, original continuity, TSX/SP-copy qualification, shared
callees with distinct frames, and pending opcode-only boundaries. The separate
read-only design audit checks 59,049 cube/N/Z models; that larger mathematical
audit is not represented as maintained production-test coverage.

Existing helpers retain their workflow counts and source choices while
migrating unknown-X expectations from immediate unresolved calls/reads to
actual index checkpoints and pending work. Known-X unknown-table cases retain
their actual reads and unresolved targets. In particular, a default-4096 mixed
root program now examines all 256 byte selectors, their 255 checkpoints and
individual call-table reads, retaining 256 unproven call continuations and
pending target decoding. Pure control decoding separately keeps the original
late-call-prefix proof under an explicit known-X companion, with the original
unknown-X case stopping first at opcode-only value qualification.

Lost register-byte or saved-status identity does not prevent explicit numeric
selector alternatives from reaching a real RAM target. These cases separately
check the surviving historical constraints and each concrete selector's own
reads and call frames. A physically reached RTI/outer address cannot recover an
overwritten interrupt frame or borrow its nominal return identity. Word-index
cases that cannot finish within their original budgets retain pending work
instead of claiming complete table coverage.

### SFC arithmetic input tests across interrupt restoration

The input-predicate lane freezes 24 complete ROM programs, their roots, full
metadata and original 256-item budgets before changing production. Independent
actual-ROM prefix interpretation and integer arithmetic distinguish eleven
previously admitted impossible RAM calls from thirteen legal controls. Actual
compiled CLI before reports reproduce all 24 source observations. The two
original byte ADC cases retain their complete ROM, roots and metadata.

The cases cover byte/word ADC/SBC, CMP/CPX, accumulator DEC and actual Y stepping,
NMI/IRQ and owned PHP/PLP. Controls retain unknown C/D, invalid BCD digits,
independently replaced A, lost or hidden historical high bytes, optional RAM BIT
operands, independent BIT N, overwritten Z, independent memory DEC and unchanged
C/V through INC. A separate word snapshot case keeps old high zero while the
current high is independently replaced by $40. The old high cannot supply a
new tested-zero contribution, and the new high cannot replace that old snapshot.

The primitive oracle checks the projected input contract separately from actual
physical byte expressions. Eight tests cover 141 models and 371,657 accepted
integer assignments, including twelve physical-expression models; two literal
MVN/MVP boundary fixtures are counted separately. The separate read-only prefix
audit is distinct from maintained test coverage. Only admitted old rows and
accepted input histories
contribute result common bits and fresh flag rows. In particular, a constrained
input set can retain stronger result bits as well as exclude a false Z. ADC/SBC
consume actual old C; comparison and step carry are internal arithmetic inputs.
The existing producer applies its complete architectural write set once.
Historical input zero and arithmetic result zero remain separate in both binary
and decimal transfers. MVN/MVP internal updates and general address/SP arithmetic
retain their existing unqualified behavior.

Reports check the incoming test owner, qualified C/D path, actual operand reads,
produced flags and registers, original first P pull and the original RTI return.
Legal RAM callees must retain their own RTS and outer RTL frames and physical
stack-slot sources. Excluding a RAM call does not retire the earlier interrupt
return. Budget cuts and forged-report checks use the same public contracts;
native semantic validation and converted SDK structural validation have distinct
claims. Existing program inputs, budgets and watchdogs remain unchanged.

The maintained lane runs 24 full programs and ten before/after cuts, for 34
native and paired CLI/default-SDK workflows. Seventy-two native semantic edits,
twelve separate rich-report semantic probes and eight converted-SDK structural
probes retain their distinct validation boundaries. Its 240-second public outer
deadline derives from the observed 61.153-second compiled baseline batch:
`61.153 / 24 * 34 * 2` projects 173.267 seconds before SDK startup, probe and
execution margin. The previous arithmetic-flags, arithmetic-identity and indexed
dispatch lanes retain their complete inputs and original deadlines.

These are conditional static derivations. Automatic interrupt delivery,
emulator/hardware execution, device timing and whole-game coverage remain
unverified.

```bash
npm run test:local -- src/domain/snesArithmeticInput.test.ts src/application/binaryDiagnostics/SnesInputPredicate.test.ts
npm run test:focused -- tests/acceptance/applications/snesInputPredicate.test.ts
```

### Current SFC register/RAM arithmetic operands

`SnesRamOperands.test.ts` and the paired `snesRamOperands.test.ts` acceptance
lane keep 24 complete ROM inputs, explicit roots, full interrupt metadata and a
256-work-item budget. Twelve programs exclude a RAM callee and its outer return;
twelve retain a concrete legal path. The original RTI remains independently
matched. The family covers binary/decimal SBC, unknown C/D, actual X/Y compares,
ADC carry parity, physical WRAM mirrors and port selection, partial overwrites,
XBA, independent same-mask stores, owned PHP/PLP and RAM-only copies reloaded
after all register carriers disappear. The helper checks exact joint flags and
common result bits against independent integer goldens. Work-limit cases retain
pending work at their actual producer, read/reconnect and status-return boundary.

The rich replay checks current register/RAM bridges separately from SDK schema
shape checks. Forged byte positions, old/sibling relations and borrowed P/frame
metadata must not establish current equality. Historical RAM values and writer
witnesses remain unchanged even when an actual independent physical overwrite
reuses their known-bit representation.

`src/domain/snesOperandArithmetic.test.ts` checks all 15 ordered byte partitions
against finite whole-integer truth sets, including invalid BCD digits, old-P
input constraints, accepted terminal payloads and all sixteen transition rows.
`src/domain/snesRamValueAliases.test.ts` covers the producing owner: first stores,
RAM-only lifetime, identity-only RAM deltas, immediate join normalization,
selected reads surviving source overwrite, port access order, canonical class
reuse and a native two-byte push crossing from RAM to ignored ROM. Sparse
persistent cycle roots retain current RAM classes; transient walks are bounded
by the 131,072 physical WRAM bytes rather than unknown-value products. Saved
register continuity retains its existing owned-save lifetime.

Private persistent member and group indexes update the affected paths for an
individual store, without rebuilding its growing copy class. Handle allocation
and reuse remain private; only canonical current membership affects semantic
keys. The existing 4,096-write WRAM-port workflow retains every copied byte and
its original work budget and deadline. Independent small-partition sequences
check index/cycle agreement, minimum replacement and captured reads across
handle reuse; real merges and footprint invalidations still visit actual
affected members.

These workflows derive conditional static paths from explicit interrupt events;
they do not establish automatic interrupt delivery or hardware/emulator coverage.

```bash
npm run test:local -- src/domain/snesOperandArithmetic.test.ts src/domain/snesRamValueAliases.test.ts src/application/binaryDiagnostics/SnesRamOperands.test.ts
npm run test:focused -- tests/acceptance/applications/snesRamOperands.test.ts
```

### SFC selected-read knowledge and PEI copies

`SnesReadKnowledge.test.ts` and the paired `snesReadKnowledge.test.ts` acceptance
lane retain fourteen fixed ROMs, complete roots and interrupt metadata, and a
256-work-item budget. Six programs exclude impossible RAM calls, five preserve
concrete legal paths, two discover pointers qualified by an actual branch, and
one retains an explicit unknown-SP boundary without original RTI/frame credit.
The two original reproducers preserve their bytes and complete inputs. Whole
integer inputs establish the original branch-qualified reload and PEI/PLA
self-subtraction expectations; overwrite, partial-mask, advanced-port, ROM and
missing-pointer controls retain independent values. Overlapping pointer and
stack addresses check that both PEI source reads precede its high-first pushes.

The owner distinguishes immutable numeric knowledge of an actual read from its
physical writer and protected stack witness. At most nine incoming register
endpoints contribute current-value bits; no growing RAM class is enumerated per
read or store. Latched numeric observations can survive staged I/O writes, while
transaction-local copy references never cross into another transaction or enter
the persistent stack-byte pool. Tests keep original P/frame matching, ignored
ROM writes, source overwrite, missing reads and branch isolation independent.
There is no new persistent RAM-only bit-bound or opcode-fetch authority.

Rich native and default-SDK validation rejects root register equalities and
changed current-value/read/return proofs; advertised schema shape checks remain
a separate boundary. Public workflows preserve complete output and original
ROM digests through CLI/default-SDK delivery. Existing WRAM-port work and time
limits remain unchanged.

### SFC current-value logical operands

`SnesLogicalOperands.test.ts` and its `snesLogicalOperands.test.ts` acceptance
lane retain the original eleven literal cartridges with complete roots, qualified NMI/IRQ
events and a 256-work-item budget. Ten programs exclude impossible RAM calls
and outer returns; an independent overwrite control preserves a legal call.
They distinguish same-value EOR, AND/ORA copies, BIT/TSB/TRB's original masked
test and TRB's zero writeback. Three additional programs follow the same-value
zero branch into a fresh comparison: the branch must qualify A as zero before
CMP and interrupt entry. The original owned RTI remains distinct from
child RTS and outer RTL completion. Selected raw RAM reads, original writers,
saved P and handler register changes retain their separate evidence.

Seven further programs check logical results copied from their actual RAM
operand: byte AND/EOR, word ORA, a WRAM-port read and an equivalent N/Z retest
that preserves saved C/N compatibility. Independent overwrites and a partial
word copy retain legal calls. These add seven full workflows, keeping the
original eight cuts: eighteen cartridges and twenty-six workflows in total.
The original selected reads and writers remain distinct from the current-value
bridge, original saved P and return-frame ownership.

The domain integer oracle covers all fifteen partitions of the four actual
operand bytes, byte/word widths, partial known bits and historical N/Z tests.
It compares result bits, joint old/fresh flag outcomes and guaranteed byte
copies against concrete integer operations. Work crosses finite bit-variable
groups and flag/zero-prefix states rather than expanding unknown word products.
Public budget cuts retain actual producer and interrupt checkpoints. Rich
report mutations check semantic replay separately from SDK structural validation;
CLI/default-SDK workflows retain complete Evidence parity and cartridge digests.

```bash
npm run test:local -- src/domain/snesLogicalOperands.test.ts src/application/binaryDiagnostics/SnesLogicalOperands.test.ts
npm run test:focused -- tests/acceptance/applications/snesLogicalOperands.test.ts
```

### SFC retained comparison operand expressions

`SnesComparisonOperands.test.ts` and the paired
`snesComparisonOperands.test.ts` acceptance lane preserve the original
cross-byte CMP cartridge and its complete input. Additional literal cartridges
exercise CPX/CPY across owned NMI/IRQ register saves and RTI, low-byte self
comparison, swapped repeated-byte words, independent same-mask inputs,
historical operand overwrites and a truly lost original byte. Legal controls
keep their RAM calls and child/outer returns; contradictory branches exclude
them while preserving the original interrupt return. Resource cuts retain
actual comparison and interrupt boundaries.

The independent integer oracle checks all fifteen original four-endpoint
partitions, nullable C/N/Z constraints and active flag subsets, with complete
strong domains and partial known-bit conflicts. It checks original-input
projection, cross-lane carry closure, byte-width pruning, canonical omission,
keys, rebinding and retirement. The retained expression supplies no current
RAM, replacement-byte, saved-P or frame ownership. Rich semantic replay and
converted SDK schema probes remain distinct; CLI/default-SDK delivery compares
complete Evidence and preserves original cartridge digests and caller roots.
These are conditional static proofs; hardware interrupt timing and whole-game
coverage are outside this lane.

```bash
npm run test:local -- src/domain/snesCompareOperands.test.ts src/application/binaryDiagnostics/SnesComparisonOperands.test.ts
npm run test:focused -- tests/acceptance/applications/snesComparisonOperands.test.ts
```

### SFC retained BIT expressions across interrupt returns

`SnesBitExpressions.test.ts` and its paired acceptance lane preserve fourteen
literal cartridge inputs covering cross-byte BIT/TSB/TRB, NMI/IRQ, owned
register saves and RTI. Contradictory zero/sign/overflow paths must exclude
their RAM calls while keeping the original interrupt return. Independent
inputs, partial or replaced original bytes, exchanged bytes and hidden A.high
retain their legal calls and child/outer returns. Original operand reads,
high-first TSB/TRB writes and saved-P/frame provenance are checked separately
from the retained zero expression. Resource cuts check actual producer,
restoration and consumer boundaries without applying unexamined effects.

The domain integer oracle checks finite bit-pair tables, nullable Z/N/V,
original bounds, lost-byte projection and guard retirement. It distinguishes
an existential zero contribution from an unconstrained current input and
checks that a retained expression is omitted only when every remaining raw
input/flag combination admits the current flags. Binary and decimal ADC/SBC
consumer checks use complete word truth sets, including invalid BCD digits,
and original/current byte partitions. Converted SDK tuple lengths
are checked independently of rich semantic replay. CLI/default-SDK workflows
compare complete Evidence and preserve caller inputs and cartridge digests.
These checks establish conditional static analysis; hardware interrupt timing
and whole-game coverage remain unverified.

```bash
npm run test:local -- src/domain/snesZeroPredicate.test.ts src/domain/snesJointZeroInput.test.ts src/application/binaryDiagnostics/SnesBitExpressions.test.ts
npm run test:focused -- tests/acceptance/applications/snesBitExpressions.test.ts
```

### SFC current value domains independent of status flags

`SnesValueDomains.test.ts` and the paired `snesValueDomains.test.ts` lane keep
nine fixed cartridge inputs and nineteen workflows, including ten resource
cuts. A masked nonzero value survives a later comparison, an unrelated LDX,
a real A→X→A copy and authenticated byte PHA/PLA. Six impossible RAM calls
must disappear; genuine A replacement, a lost word byte and comparison to
one retain their three legal child RTS and outer RTL paths. Current value
sets and immutable comparison input domains are checked against independent
integer membership, separately from raw APU reads and saved status facts.

Owned data restores its value knowledge even when a separate P byte was
rewritten. The raw RTI case retains its physical destination without claiming
the original interrupt frame, and a raw PLP cannot restore the old outer
frame. Twenty-four native and twelve acceptance rich semantic edits challenge
value sets, current carriers, historical inputs, read writers and frame
credit. Twelve advertised output-schema probes independently check structural
bounds, tuple lengths, required fields and strict objects after SDK conversion.
The public lane compares full CLI/default-SDK Evidence at the original
256-state full-program budgets. It does not establish arbitrary ALU result
domain propagation, RAM-only domain retention or hardware interrupt timing.

```bash
npm run test:local -- src/application/binaryDiagnostics/SnesValueDomains.test.ts
npm run test:focused -- tests/acceptance/applications/snesValueDomains.test.ts
```

### SFC finite register unary result images

`SnesValueImages.test.ts` and `snesValueImages.test.ts` preserve nine fixed
cartridge inputs in eighteen workflows, with nine cuts around actual unary
producers and interrupt restoration. Independent scalar images cover
accumulator INC/DEC, copied INX/INY, word wrap and a byte increment that leaves
hidden A.high intact. Current input and result sets, producer C/N/Z/V and the
next comparison are checked independently. Five previously followed impossible
RAM calls must disappear; one already excluded word case remains excluded,
and three legal controls keep their child RTS and outer RTL.

A full-cube A input copied to X before INC must retain the A/X relation.
Selecting X=0 establishes A=1 before CMP and the interrupt, even though both
unary marginals were unknown immediately after INC. The final BNE must stay
excluded after RTI restores the actual comparison status.

The NMI/IRQ cases authenticate actual data pushes and pulls and the original
saved P separately. The index cases perform CPX/CPY before the interrupt and
use their restored comparison flags after RTI; they do not claim the handler
restores X/Y data. Eighteen native semantic edits reject borrowed
pre-operation domains and altered physical status reads. Nine acceptance
rich semantic edits independently reject borrowed pre-operation domains.
Four converted output-schema probes check structural domain errors. The
paired public lane compares complete CLI/default-SDK Evidence, with every
full input retaining its 256-work budget. These checks cover finite register
unary images; they do not establish general logical or shift result-domain
propagation or hardware interrupt timing.

```bash
npm run test:local -- src/application/binaryDiagnostics/SnesValueImages.test.ts
npm run test:focused -- tests/acceptance/applications/snesValueImages.test.ts
```

### SFC accumulator shift and rotate result images

`SnesShiftImages.test.ts` and `snesShiftImages.test.ts` preserve six fixed
cartridge inputs in twelve workflows, with six capacity cuts. Independent
integer images cover ASL, LSR, ROL and ROR, byte and word widths, explicit
rotate carry selection and an actual old X copy. Four impossible RAM calls
must disappear; the word ROR and hidden A.high controls keep their legal child
RTS and outer RTL paths. The ASL copy case checks the complete A/X relation,
separately from the unary image and actual register bits.

Producer C/N/Z/V and the later CMP are checked against integer truth sets.
The hidden-high control distinguishes M8 LSR's zero result and nonnegative N
from the full word whose high byte still has its sign bit set. NMI/IRQ tests
authenticate physical P and byte/word PHA/PLA writers independently of value
knowledge. Twelve native semantic edits reject borrowed input domains and
altered status reads; six acceptance rich edits reject borrowed domains.
Four converted output-schema probes check structural domain errors. The
paired CLI/default-SDK lane compares complete Evidence at the original
256-work full-program budgets. These public cases select the incoming rotate
carry explicitly; they do not establish hardware interrupt timing or general
logical result-domain propagation.

```bash
npm run test:local -- src/application/binaryDiagnostics/SnesShiftImages.test.ts
npm run test:focused -- tests/acceptance/applications/snesShiftImages.test.ts
```

### SFC logical result images from RAM operands

`SnesLogicalImages.test.ts` and `snesLogicalImages.test.ts` preserve six fixed
cartridge inputs in twelve workflows, including six capacity cuts. Independent
integer images cover AND, ORA and EOR with partial RAM operands, word EOR with
swapped physical RAM aliases, an actual old X copy and a hidden A.high control.
Five impossible RAM calls disappear; the hidden-high case keeps its legal child
RTS and outer RTL. All cases retain the original NMI/IRQ RTI proof and actual
byte/word PHA/PLA data writers independently of register value knowledge.

The verifier checks complete current input and result sets, raw RAM reads and
selected writer facts, producer C/N/Z/V, comparison provenance and actual return
frames. CMP producers retain the independent integer support directly, including
when the original comparison value is later lost. The verifier also audits the
original comparison predicate's serialized input domain and snapshot, real
carrier, width, operand, origin and active flags. The mathematical expected
support remains `0x12` for the first three cases; it no longer needs a separate
bit-cube support upper bound.
Twelve native semantic edits reject borrowed
result domains and changed RTI status reads. Six acceptance rich edits reject
borrowed domains; four converted output-schema probes cover structural domain
errors. CLI/default SDK compare complete Evidence at the original 256-work full
budgets and a 120-second acceptance watchdog. These synthetic ROMs establish
static value and return analysis, rather than hardware interrupt timing.

```bash
npm run test:local -- src/application/binaryDiagnostics/SnesLogicalImages.test.ts
npm run test:focused -- tests/acceptance/applications/snesLogicalImages.test.ts
```

### SFC finite comparison flags after losing value carriers

`SnesCompareImages.test.ts` and `snesCompareImages.test.ts` preserve six fixed
cartridge inputs in twelve workflows, including six capacity cuts. Byte CMP,
CPX and CPY compare the actual logical image `{1..14, 0x81..0x8e}` with `0x0f`;
word CMP compares `{1..0x7ffe, 0x8001..0xfffe}` with `0x7fff`. Independent integer
subtraction proves exact C/N/Z support `0x12`, with `0x1200` in the original-V-true
case. The interrupt handler replaces every compared register carrier, D and
DBR, without saving the original values. Original P alone must retain the
C/N relation through NMI/IRQ and RTI: C set followed by N set excludes five
false RAM calls, while the carry-set/nonnegative control keeps its real child
RTS and outer RTL.

The verifier checks every admitted current comparison input, actual partial RAM
reads and writer facts, comparison flag support and unchanged V, physical saved
P and matched return frames. Capacity cuts surround the comparison, interrupt
entry and RTI. Twelve native semantic edits reject an invented C-set/N-set row
or an altered status read. Six acceptance rich edits reject the invented row;
four SDK-converted output-schema probes check support bounds, required origin
and unknown physical fields. CLI/default SDK compare complete Evidence using
the original 256-work full-program budgets and a 120-second acceptance watchdog.
These ROMs establish static flag and return analysis, rather than hardware
interrupt timing.

```bash
npm run test:local -- src/application/binaryDiagnostics/SnesCompareImages.test.ts
npm run test:focused -- tests/acceptance/applications/snesCompareImages.test.ts
```

### SFC arithmetic flags from finite current inputs

`SnesArithmeticDomains.test.ts` and `snesArithmeticDomains.test.ts` preserve eight
fixed cartridge inputs in sixteen workflows, including eight capacity cuts.
The matrix covers ADC and SBC, binary and decimal modes, byte and word widths,
immediate operands and independent partial RAM operands. An unrelated LDX
replaces the old N/Z owner before an explicit CLC or SEC selects arithmetic
carry. The verifier checks the surviving finite A domain and real RAM read
writers, rather than reusing old flag predicates as an input bound.

Independent full-width scalar arithmetic checks all 262,352 admitted input/RHS
tuples, including invalid BCD digits. Exact producer C/N/Z/V and common active
result bits must match that arithmetic. Byte operations preserve hidden A.high
facts separately. Persistent nonproduct arithmetic output domains are not part
of these cases. The handler overwrites every arithmetic result carrier, D and
DBR; authentic original P alone must retain the flag relation through NMI/IRQ
and RTI. Seven impossible RAM calls are excluded. The decimal word SBC control
keeps its legal `0x8001 - 0x8001 = 0` child RTS and outer RTL.

Sixteen native semantic edits reject impossible fresh flag rows or altered
status reads. Eight acceptance rich edits reject impossible rows, including
cases where scalar flags canonically replace a product support table. Four
SDK-converted structural probes check support bounds, required origins and
unknown physical fields. Capacity cuts surround arithmetic producers,
interrupt entry and RTI. CLI/default SDK compare complete Evidence at the
original 256-work full-program budgets. The new acceptance watchdog is 160
seconds, chosen before execution by scaling the six-program 120-second lane
to eight programs; no existing deadline changes. These synthetic ROMs establish
static arithmetic and return analysis, rather than hardware interrupt timing.

```bash
npm run test:local -- src/application/binaryDiagnostics/SnesArithmeticDomains.test.ts
npm run test:focused -- tests/acceptance/applications/snesArithmeticDomains.test.ts
```
