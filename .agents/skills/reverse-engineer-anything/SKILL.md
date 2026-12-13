---
name: reverse-engineer-anything
description: Reverse engineer native, managed, Electron/JavaScript, packaged, firmware, and browser targets with REA. Use shipped-artifact or requested runtime evidence to explain features, compare versions, decompile code, or guide a reconstruction. Skip REA for ordinary source-repository architecture analysis.
metadata:
  version: "127"
---

# REA

Use REA when a claim depends on a shipped binary or package, decompilation,
passive application runtime evidence, or comparison with
behavior not established by available source. For ordinary analysis of a
complete source repository, use normal repository tools and do not run REA
readiness or provider commands.

## Connect only when needed

Installing this skill supplies instructions; it does not register the REA MCP
server, install analysis engines, or add tools to an already-running agent.

If REA tools are available and their registration is not known to be stale,
proceed directly to the target. Do not run diagnostics or setup before every
investigation. Use the connected server's actual tool list and input schemas;
a skill installed from repository main may describe capabilities absent from
an older npm release. Keep complete inline Evidence when that server does not
advertise retained references.

If tools are absent, a call is blocked by the client, or a required provider is
unavailable, read [connection and recovery](references/connection-and-recovery.md).
Diagnose the observed blocker, continue useful supported work, and resume the
original task after repair. Client approval, shell PATH, registration and engine
availability have different remedies; avoid repeating setup for all of them.

Prefer an existing `rea` CLI. When none is installed and REA package acquisition
is within the authorized scope, use `npx -y rea-agents@latest` in its place.
Configuration repair starts with a read-only setup plan; show paths, backups and
skill replacement before applying authorized changes. Preserve existing approval
and target-execution boundaries. REA setup never installs or upgrades unrelated
software, including Node.js, npm, Homebrew, Java, Ghidra, IDA, JADX, Binwalk or Unblob.

## Route the target first

Choose the first tool from the target the user supplied. Use `open_binary` for
active-target native or archive workflows; target-free tools take their own
explicit path or endpoint and do not need it.

- FC/NES or SFC/SNES ROM, with a goal of understanding how its games play:
  read [cartridge gameplay analysis](references/cartridge-gameplay.md) first.
  Start with `inspect_nes_cartridge` or `inspect_snes_cartridge` for the supplied
  ROM. Organize the investigation around game entries, controls, rules and
  outcomes. CPU, mapper and interrupt analysis supports those questions; its
  coverage alone does not complete a gameplay investigation.
  Read `按输入查看玩法线索` by exact original `input_ref` and source mask; keep
  data, condition, local-gate, region, history, address roles and unknowns separate.
  Outcome meanings remain original-exit caller annotations awaiting verification.
  Read `原输入条件筛选分析` as formula-domain mathematics over actual reads and
  qualified RAM suppliers into their admitted original flag roots. Samples are not
  literals; missing/conflicting sources remain unknown, and fixed parameters or
  formal examples do not prove real presses or game outcomes.
  SFC STZ may retain a separate literal-zero store origin without a register;
  consume it only through its original definite write and qualified actual RAM
  supply. It does not prove reset, fill unknown register bits or become a
  saved-register comparison relation.
  For SFC TSB/TRB, use `memory_register_operands` for the complete original
  before-A source tuple, separately from RAM operand reads and result writes.
  Keep historical M width, byte identities and unknowns; input-copy masks cannot
  fill missing numeric sources. Qualified writeback/reload can feed the original
  condition, without inventing a direct TSB/TRB Z root or gameplay meaning.
  For direct SFC TSB/TRB Z exits, use the separate `memory_tests` root:
  it tests original memory AND before-A, while writeback is separately evidenced.
  Actual ROM/IO operands need no RAM effect; native Z null, scope and source
  unknowns remain intact. Do not infer result-zero, real presses or victory.
  Official NES zp/abs BIT and SFC memory/immediate BIT can retain a complete
  original A-and-operand Z formula. Keep memory/ROM reads as actual-read formula
  parameters and immediate SFC code bytes as literals; do not infer literals from
  samples. Preserve historical M width, byte identities and missing-source cuts.
  BIT adds no update or A result; memory N/V retain their operand-bit proof,
  while immediate BIT preserves earlier N/V. Formal sensitivity and retained
  exits do not verify real button actions or caller outcome meanings.
  Read `状态行为路线` as exact earlier-supplier/update/condition links, keeping
  target-before `store_before_reads` certificates separate from saved-value DAGs.
  Unknown initial RAM can have an actual-read identity proof; absent writers,
  same values and same addresses cannot supply one. Preserve per-byte scope,
  qualified calls/joins and mutation cuts. STZ with an earlier preserved read may
  have target-before evidence; this does not prove reset or an input effect.
  Use `核查路线` to follow an existing task's exact input read/mask or outcome
  exit through original condition continuations. Keep supplier evidence beside
  the graph, not as new execution edges. State/layout navigation, missing paths,
  scope cuts and cycle boundaries do not prove input causality, globally feasible
  play, press counts or victory; keep the original task unverified.
  Read `状态写值分析` as the exact historical final RAM outputs, separately
  from later condition truth or current RAM. Keep logical byte/output-bit
  coordinates and individual same-other-parameter witnesses; never splice
  witnesses across cells into a whole-value execution. Aggregate only structurally associated, retained
  qualified outputs, preserve missing/opaque sources and frozen C/D/model
  assumptions, and do not infer real button counterfactuals or game outcomes.
  For SFC C/D checkpoints, keep only authenticated numeric A ancestry across
  their original effect-free qualification edges. Child carry/decimal choices
  are formula assumptions, not executed status changes or actual button effects.
  Preserve Boolean/control boundaries, original flags and later merge unknowns;
  never select a sibling expression by PC/value or count alternatives as updates.
  Use the leading `输入数据关联路线` to follow one exact actual read through
  qualified write versions, logical byte slots and later condition endpoints.
  Keep data DAG edges distinct from execution continuations and retain each
  endpoint's own write-value or condition sensitivity. Link original formulas
  rather than combining witnesses; preserve unknown, overwritten and merged
  sources and the original missing-guard boundary. A task's requested mask is
  only a question parameter, not source-mask or button-name qualification; do
  not copy its name into the data card.
  Read `本次目标前值更新关系` only for the exact event, final write and
  qualified target-before byte coordinates. Keep independent original reads,
  derived supplier formulas and unknown sources distinct; do not replace the
  original source domain with arbitrary old values. Bit properties can overlap,
  and unclassified is not unknown or no effect. Do not infer counters, lives,
  scores, repeated execution or verified outcomes from these machine equations.
  Use `玩法说明条目` as an event-based reading entry, not a new game rule.
  Distinguish input data, independent gates and exit-region context; preserve
  condition-to-update versus write-to-condition direction. Link original details
  rather than copying formulas or combining witnesses. Keep exact-exit candidate
  meanings unverified and missing before, source or consumer relations unknown.
  Read `hardware_uses` as exact RAM-version consumption by committed DMA, separate
  from CPU operands and ordinary RAM flows. Require both writer and consumer
  context in scope; retain partial OAM layout and unverified destination facts.
  OAM fields or an SFC B-bus port do not identify a player, score, rendered object
  or outcome, and an older numeric witness cannot replace a later physical writer.
  For NES controlled comparisons, keep an original paired input condition as the
  anchor and review each side’s own qualified update, read, judgment and exact-exit
  candidate. Never re-pair suffixes at matching addresses or borrow a side’s proof
  by local point ID. Known input differences can leave paths unchanged; unknown
  input plus caller branch choices remains mixed assumptions, not input causality.
  Without caller controls, use source-derived routes only from admitted original
  input reads, exact masks and condition/gate roles; do not fabricate caller tasks.
  Preserve data, region, history and address roles separately, and name a standard
  pad only through its exact binding. Missing outcome meanings stay unknown.
  Omitted games keeps the unassigned draft; explicit empty games selects none.
  Read `自动用途线索` as candidates for one exact write version, supported by its
  original update and qualified hardware or later actual-read consumer. Preserve
  byte slots, source domains, mode assumptions and unknowns. A sampled threshold,
  same-register comparison, upstream gate or equal-valued overwrite cannot supply
  a missing result-use relation. Do not name players, scores, lives or victory
  from these candidates; public semantic roles and caller meanings stay bounded.
  Read `输入用途作用` through the exact source data route, write slot and use.
  Project existing output-bit mathematics onto the proved consumer mask; keep
  missing parameters unknown and gate/region relations as nonnumeric backgrounds.
  A write's sensitivity, a device field's sensitivity and a later condition's
  truth are separate conclusions. Do not combine per-cell witnesses into one
  experiment or use numerical masks to grant button labels or verified outcomes.
  Read `输入组合条件` as one original Boolean condition. Distinguish required
  input literals from sufficient literals; ALL/ANY requires complete functional
  equivalence in the original domain. Other RAM or unknown sources can leave
  partial requirements. Display only raw read references, bit numbers and values
  in this block; button names elsewhere keep their independent input-owner
  qualifications. Do not turn constants into vacuous button rules, merge
  condition/mode contexts, constrain formal inputs by samples, or infer frames,
  simultaneous presses, feasible play or verified outcomes.
  Read `状态判定转换` as the same original RAM predicate applied to one event's
  certified before/saved vectors, not a past and future branch observation.
  Keep FF/FT/TF/TT in one original Functions domain; each numerical example must
  use one complete parameter assignment. Preserve derived suppliers, unknowns,
  exact byte mapping and mode/carry assumptions. Raw read references do not grant
  button names, feasible presses, repeat counts or verified game outcomes.

  For old-value conditions, preserve D (attainable), P (possible) and G
  (guaranteed under every original assignment at that old value). Never grant
  G outside D or treat an unknown set as empty. Coordinates belong to the
  retained comparison operand, including byte permutations/constant extension.
  Same-old-value examples use two separate complete assignments; do not merge
  them, cut derived suppliers or promote them to feasible gameplay.

- ASAR or extracted JavaScript/Electron tree:
  `analyze_javascript_application`.
- Archive/package member inventory (ZIP/APK/IPA/MSIX/AppX or DMG):
  `open_binary` with the supplied local path; use `inspect_artifact` when its
  graph and findings help answer the question.
- Android APK code, classes, methods, or incoming references:
  `inspect_android_package`, then focused Android tools when advertised.
  Archive member inventory still uses the archive route above.
- Managed PE/CLI assembly: `inspect_managed_artifact`.
- Firmware image: `inspect_firmware_regions` when advertised. Use
  `extract_firmware` when extraction is requested, with a caller-selected new
  absolute output directory. These tools use caller-supplied Binwalk/Unblob on
  Linux; see the [firmware guide](https://github.com/morluto/rea/blob/main/docs/firmware-analysis.md).
- .NET NativeAOT PE/ELF: native Ghidra analysis. Native code can yield pseudocode;
  consult the NativeAOT workflow in `references/native-and-artifacts.md` for
  optional metadata recovery and its supported host/layout boundary.
- User-owned browser page already open: `list_browser_targets`.
- Retained HAR/native mitmproxy capture: `inspect_web_network_capture`. Select
  original record ordinals when useful; inspect producer fields and byte/number
  sidecars without fetching recorded URLs or claiming live attribution. See
  [historical captures](https://github.com/morluto/rea/blob/main/docs/web-network-captures.md) for the exact upstream
  profile and credential exclusions.
- User-owned Electron runtime already open: `list_electron_targets`.
- Explicit local EVM bytecode carrier: `inspect_evm_interface` with caller-selected
  `raw` or `hex` encoding. Preserve carrier/decoded digests and treat selectors,
  argument strings and mutability as inferred candidates; this performs no chain
  lookup or target execution. See the
  [EVM bytecode guide](https://github.com/morluto/rea/blob/main/docs/evm-bytecode.md).
- Explicit Linux ELF file for offline layout, symbols, relocations or static
  mitigation evidence: `inspect_binary_layout`. This target-free operation uses
  caller-supplied pwntools without opening a disassembler database. Preserve its
  raw locations and inference/coverage limits; see the
  [offline binary guide](https://github.com/morluto/rea/blob/main/docs/binary-diagnostics.md).
- Supplied Linux x86-64 ELF core: `inspect_recorded_crash`. Read every recorded
  thread, raw note and source-bound register without opening a live target.
  Historical PIDs do not select live processes. Request `include_debugger_context`
  only when core-only mapping candidates help; see the
  [recorded crash guide](https://github.com/morluto/rea/blob/main/docs/recorded-crashes.md).
- PE resource type/name/language trees and static icon group references:
  `inspect_pe_resources` with an explicit path. This portable operation requires
  no active target or engine; opaque payloads retain file ranges and SHA-256.
- Native executable, library, or analysis database: `open_binary`, then
  use focused analysis tools directly; call `binary_overview` when metadata or
  inventory context is useful and available from the selected provider.

For an existing IDA MCP configuration, use `open_binary` with the original
input binary and `provider_id: "ida"`; do not pass an `.idb` or `.i64` database.
The legacy attached profile binds the already-open GUI input by SHA-256 and
leaves its database open. The modern headless profile creates and closes an
owned private database without saving. Installation and registration reuse
[mrexodia/ida-pro-mcp](https://github.com/mrexodia/ida-pro-mcp); see the
[IDA provider guide](https://github.com/morluto/rea/blob/main/docs/ida-provider.md).
Proceed directly to `analyze_function`, pseudocode, or function/string searches
after opening; IDA does not supply `binary_overview`. Consult session availability
when composing broader workflows. Modern direct callers and unsupported dossier
facets remain unknown; live IDA results are not replayed from snapshots.

If the user says only "my app" without a name, path, or target already selected
for this task, ask which app before searching for artifacts. Paths in unrelated
saved reports and nearby test fixtures do not select the user's target. Resolve
an actual human-readable app name to one clear installed artifact when possible;
ask when matches are ambiguous. Never choose an example app on the user's behalf.

In a target-free session, use `open_binary` to bind any archive/package or
native target whose analysis tool operates on the active target. Do not call an
unadvertised tool; inspect `binary_session` with `{}` and its
`result.tool_availability` for availability reasons and remediation. The tool
list stays complete; availability depends on the operation, target, and host.

## Work summary-first

Start with the default result and use its inline Evidence and graph context.
For a JavaScript application or ELF layout whose size is unknown or large,
call `analyze_javascript_application` or `inspect_binary_layout` with
`"detail": "summary"`, then inspect the retained `parent_evidence_id` with
`inspect_analysis_view`.
Page module identities and select the returned `node_id` before requesting an
item; a single file path can represent several graph roles. Do not repeat an
identical analysis or rejected call without a changed input or resolved blocker.
Recheck session state when a lifecycle change makes that status useful.
Make a focused follow-up only when the
returned result leaves a specific question unanswered.

If MCP reports `resource_constraint` with `details.resource: "transport"`, call
`inspect_analysis_view` with its reported same-session Evidence reference for a
summary, one section/module, or a stable page. Use `trace_application_feature`
once a seed is known, or call `export_evidence_bundle` to write the complete
session to a selected path. The analysis remains complete in the ledger; avoid
repeating it merely to request the same oversized response. Complete CLI JSON
output also streams without a single MCP frame.

When the retained parent ID is unknown, use `get_evidence_bundle` with
`detail: "summary"` and exact filters for operation, target SHA-256,
analysis-profile digest or canonical procedure address. Select its returned
Evidence ID for the next view instead of requesting the complete bundle.
`retention: "complete-record"` means the whole record is stored; native
value-flow truncation and unknown metadata remain separate. For an exported
portable bundle, use `rea inspect-evidence-bundle` with JSON containing `path`,
`detail: "summary"` and the same `filters`. Reading that file still requires
validating its full contents within the local memory budget.

A client can also truncate a successful tool result without a REA transport
error. Treat that preview as incomplete; use the retained parent ID for smaller
views or export when the full record is needed. Do not parse the preview as
canonical JSON or repeat the producer. For JavaScript, read the
[module-view and trace recipes](references/javascript-applications.md) before
drilling into a large graph; a broad bidirectional trace can expand unrelated
containment relationships even after summary analysis.

Every conclusion must distinguish observations, inferences, and unknowns. Cite
Evidence IDs, preserve limitations and incomplete coverage, and never imply
that static analysis observed execution. Runtime requests execute the declared
target and lifecycle; do not broaden the target or action beyond those fields.

Within the user's requested investigation, call available analysis tools
directly. REA does not require permission grants or per-call approval flags.
The agent client can independently require approval. Follow the declared request
scope and the host's actual access requirements; use the recovery guide for an
observed client-policy rejection.

## Plan broader investigations

For requests that span multiple features or subsystems, use a staged workflow:

1. Turn the request into a checklist of questions and the evidence each answer
   needs. Resolve target identity and constraints from the conversation and
   workspace before asking for information again.
2. Inspect the current REA session, artifact identity, saved analysis database,
   bookmarks, and prior evidence. Reuse matching state; do not open duplicate
   sessions or repeat identical analysis.
3. Start with the smallest useful overview or inventory. Follow each question
   from its entry point through relevant data and state changes to its result.
   Batch related operations around a specific hypothesis, then expand only when
   the returned evidence leaves a concrete gap.
4. Inspect relevant packaged resources and configuration alongside code when
   they affect the question. Use format-aware inventory and parsers; do not
   infer behavior from filenames, strings, or layout alone.
5. Corroborate a conclusion with the evidence type it requires. Use runtime
   observation only when static evidence cannot answer the question and the
   required host runtime and OS access are available. For JavaScript behavior,
   run probes against the actual app through the available browser, Electron,
   or process capture workflow.
6. Decompose work into independent questions. When parallel workers are
   available and the questions do not depend on one another, assign distinct
   scopes, point workers to existing evidence, and ask them to return sources,
   conclusions, and unresolved gaps. Otherwise, work sequentially.
7. Keep a concise finding ledger linking each conclusion to Evidence IDs,
   confidence/evidence type, search boundary, and remaining unknowns. Update
   the shared index or investigation report so later passes can reuse results.

Before finishing, revisit the original checklist. Mark each question as
answered, partially answered, or unresolved based on its evidence; keep
bounded negative searches bounded, and do not describe a broad investigation
as complete while required questions remain open.

## Read only the relevant guide

- FC/NES and SFC/SNES game inventories, controls, rules and win/loss conditions:
  [references/cartridge-gameplay.md](references/cartridge-gameplay.md)
- Native binaries, managed assemblies, archives, and extraction:
  [references/native-and-artifacts.md](references/native-and-artifacts.md)
- ASARs, extracted JavaScript, feature tracing, and version comparison:
  [references/javascript-applications.md](references/javascript-applications.md)
- Android APK declarations, classes, methods, and static references:
  [references/android-applications.md](references/android-applications.md)
- Passive browser/Electron observation and static/runtime reconciliation:
  [references/runtime-observation.md](references/runtime-observation.md)
- Evidence paging, comparisons, residual unknowns, and verification:
  [references/evidence-workflows.md](references/evidence-workflows.md)

## Finish the task

Explain findings in plain language and tie them to returned evidence. When the
user asks to build something, use normal coding tools and separate observed
behavior from design choices. Close an opened native session with
`close_binary` when the investigation is complete.
