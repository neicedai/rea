# Cartridge gameplay analysis

Use this workflow when the requested outcome is to explain how the games in an
FC/NES or SFC/SNES ROM play. The deliverable is a game inventory and a readable
rules report for each identified game, backed by ROM evidence. Disassembly,
mapper support and control-flow coverage are supporting results.

## Establish the actual target and game inventory

Resolve the user-selected ROM path and preserve its complete digest, format,
revision and mapping assumptions. If no ROM is selected, ask for its path. Do
not substitute a test fixture, a nearby ROM or a game mentioned only as an
example. Use `inspect_nes_cartridge` or `inspect_snes_cartridge` before choosing
the relevant code workflow from [native and cartridge analysis](native-and-artifacts.md).

For a collection, follow the menu's selection variable and dispatch table to
each game entry. Retain the selector value, CPU address, ROM offset and required
bank context. Record discovered entries and unresolved selections separately.
One bank is not necessarily one game; different menu names may select variants
of the same code, and the same CPU address may select different games under
different mapper states. Merge entries only with evidence for that equivalence.
Titles, strings and tiles can suggest names; they do not establish game rules.

Create a per-game question ledger. Prioritize the player's objective, controls,
main interaction, progression and win/loss conditions. Keep missing menu entries
visible while investigating the first game; finishing one game does not finish
the collection.

## Trace rules from questions

Use focused slices from game initialization, input handling and the main update
loop. Follow each proposed rule from its input or event through state reads,
conditions and writes to its visible or control-flow outcome. Work backwards
from a known result when that is more direct. Avoid exhaustive input-sequence
enumeration as the default investigation method.

| Question                                           | Evidence to seek                                                                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| How does the player start, select a mode or pause? | Menu selector updates, dispatch targets, input masks and state transitions.                                                                |
| What does each button do?                          | Input read/latch, mask or edge test, action branch and the state it changes. Separate held input, newly pressed input, release and repeat. |
| What is the core objective?                        | Repeated update logic, progress variables and the conditions leading to success or failure.                                                |
| How does movement or an action work?               | Position/velocity or action-state updates, counters, tables, boundaries and relevant collision checks.                                     |
| How do scoring, health, lives or resources change? | Initialization, all relevant writers, arithmetic, caps, resets and consumers of each candidate variable.                                   |
| How do turns, levels or difficulty progress?       | State dispatch, completion thresholds, timers and level/table selectors.                                                                   |
| What causes victory, defeat or restart?            | The actual predicates and transitions to result, game-over, next-level or restart handling.                                                |
| Which options change the rules?                    | Mode/player/difficulty selectors and the code or tables they select.                                                                       |

Give candidate RAM variables provisional names until their writers and consumers
establish their meaning. A decrement alone does not identify health, lives or a
timer. A comparison alone does not prove a collision, score threshold or victory.
Record value representation and units when established, including packed decimal,
fractions, frame counts, saturation and wrapping. Preserve table entries and
indexing evidence for formulas; a nearby constant is not automatically a rule.

For asynchronous logic, connect the input latch, frame/NMI update and game-state
consumer before attributing an effect to a button. Distinguish rendering,
animation and audio work from changes to the game's rules. Inspect assets or
text where they clarify an outcome, without treating visual resemblance as
code evidence.

## Reuse existing analysis evidence

When advertised, call `analyze_cartridge_gameplay` with
`{"source": <complete discovery Evidence>}` or an exact same-session retained
Evidence reference. It reuses completed `discover_nes_code`,
`discover_snes_code` or `trace_nes_code` Evidence without rereading or executing the ROM. Start from
its input candidates, unnamed state variables, conditional state changes and
unresolved questions, then inspect the cited JSON pointers in the linked source
Evidence. Preserve the original roots, bank assumptions and discovery coverage.
The report stops conditional attribution at joins, unproved calls and execution-phase
boundaries. A conditional NES trace may follow a balanced JSR/RTS pair when both
actual return-byte reads identify the call's original physical stack writes and
an independent latest-writer scan agrees. Nested pairs retain separate original
references in `conditional_rules[].region.call_contexts`. A same-value stack
overwrite or missing committed continuation grants no call ownership. A region
still stops at its next branch; a condition inside a callee cannot escape through
an unmatched return. Call-qualified guard excerpts and graph links retain this
proof alongside exact RAM update-to-read chains. The frame proof does not carry
register or input-bit identities across calls, establish counterfactual input
effects, or give the update a gameplay meaning.
SFC discovery has separate `local-discovery-call-return` contexts with original
physical-WRAM frame identity and two/three saved return bytes. One call owns its
complete `returns` inventory; instruction and edge references remain distinct.
The region alone selects `traversed_return_edge_ref` after its active frame
crosses that exact return. Before return, closure references qualify entry
without claiming traversal. After return, later effects use only that exit's
own proof; calls entered later cannot support earlier effects. A helper-local
condition cannot borrow an outer active frame. Stop at the next branch, root,
join, cycle, original frontier or phase boundary. This lets an input guard own
helper updates and connect them through actual RAM flows to later thresholds
without merging alternative returns or validating caller game meanings.
Its candidates do not establish button actions, variable meanings
or complete game rules; use them to choose the next focused investigation.

A long chain can repeat provenance across many writes and draft statements.
Gameplay projection checks estimated expansion against live process heap
headroom before materializing references, text and owned JSON/Evidence copies.
On `AnalysisResourceConstraintError` with resource `memory`, preserve the
original Evidence and its source references. Re-analyze a shorter original
trace or smaller discovery selection and pass that complete Evidence; never
trim an authenticated report or invent a partial successful explanation.
Incoming-document parsing and MCP delivery have their own resource boundaries.

With `trace_nes_code` as the primary source, only committed instruction reads
contribute input candidates. A qualified standard-controller D0 read can name
its original A/B/Select/Start/direction sample from the retained serial-position
or high-strobe metadata. The name applies only to that trace sample under its
caller-supplied controller, DMA and branch assumptions. Upper bus bits, unknown
positions and constant tail bits do not establish button identity. A stopped
instruction or hypothetical frontier is not a committed read. Do not transfer
one trace sample's button mapping to another discovery context or treat a
derived trace as observed gameplay.

Use optional `controller_updates` on source tracing or exploration when the
question needs changing button assumptions. Each ordered row names an exact
`before_instruction_index`, `expected_address`, `port` and `buttons`; use the
actual code positions, never assumed frames. Rows at one position share an
address and preserve order, including repeated ports. Nonempty sequences need
`initial_controllers`. Matching groups are staged after boundary DMA/interrupt
work and commit with their containing instruction. A wrong address stops before
the group; no search or realignment is performed. Keep the returned applied
request/event indices, attempted frontier and pending original range separate.
Only committed reads support gameplay clues. A low-strobe frozen report still
needs a source strobe write to capture changed live input. Explore each path
with the same explicit schedule and its own coverage.

For example, an authored three-poll `0→1→0` sequence can support distinct
press/release bit formulas, exact guarded counter updates and a later candidate
threshold. That is a source-model explanation, not observed play, an input
duration or a proved game action. Paired reports retain each side's schedule
coverage. Only button-value differences at identical anchors/ports qualify as
button-only assumptions; changed anchors, missing rows or changed ports remain
mixed, and inconsistent original event/coverage ownership remains unknown.

When two caller-selected conditional NES scenarios already exist, use
`compare_cartridge_gameplay` with `left` and `right` complete `trace_nes_code`
Evidence or exact same-session retained references. The full ROM digest must
match; paths can differ, and each source must retain its own authenticated
identity. The operation compares existing Evidence without acquiring or tracing
another ROM. CLI callers can pass paired inline Evidence with
`rea compare-cartridge-gameplay comparison.json`.

Read the exact assumption differences before interpreting input-bit, branch or
state-effect differences. CPU, RAM, mapper, device, branch-choice and budget
changes remain explicit; controller-button-only differences establish a modeled
conditional contrast rather than observed physical actions. Pairing follows only
the identical ordered ROM-fetched instruction prefix, using original byte
offsets as well as address and bytes. It ends at a changed continuation,
interrupt, unavailable source or unsupported code source, and never rejoins at
a familiar CPU address. Keep the two suffixes and their stop coverage separate;
they do not supply final RAM or whole-game absence claims.

Preserve each pointer's left/right source role and Evidence ID. A left pointer
and identically spelled right pointer need not name the same instruction.
Unavailable sources remain partial comparison facts. This first comparison
workflow does not accept SFC or NES discovery, verify a caller outcome, or infer
button gameplay meaning. See the
[comparison guide](https://github.com/morluto/rea/blob/main/docs/cartridge-gameplay.md#compare-two-conditional-nes-scenarios).

To connect this contrast to a particular game, optionally supply
`games: [{id, title, left, right}]`. Each side contains the existing gameplay
`entry_point_ids`, `controls`, `variables`, `outcomes` and `objective` fields;
shared `id` and `title` describe the caller's explicit pairing. Validate and cite
each side's own source even when its point IDs, pointers or annotation IDs have
the same spelling. Never infer game pairing from bank, address or display names.

Read each returned `game_drafts` row's canonical `left.draft` and `right.draft`
alongside its side-local comparison selectors and source Evidence ID. These
reuse the established rule, state and verification-task semantics without
duplicating raw mechanic graphs. Candidate outcomes remain unverified on their
exact original followed edges. Read optional `rule_contrasts` before the raw
paired events when explaining a selected game's differences. Each contrast names
one original `paired_event_index` and each admitted side's exact condition and
point, canonical rule indices, existing related state-summary indices and
rule-owned verification tasks. All indices remain local to that side's draft.
Use the displayed original input/guard, update, condition and candidate parts
with their own qualifications. State indices navigate physical-cell inventories;
they neither prove a named state role nor pair individual effects.
Only two admitted scoped original conditions receive a selected-branch
`outcome_comparison`. Null sides or comparisons remain unknown. Preserve the
source-condition or caller-choice basis and the overall input-assumption basis;
matching branches need not mean matching inputs, and changed branches do not
prove physical button influence. Missing inventories are omitted rather than
defaulted. Never rejoin suffixes by address, borrow another condition's outcome,
or infer detailed input/effect ownership from aggregated proof references.
A condition present only in one suffix does not
establish the opposite result in the other scenario. Omitted `games` leaves
paired drafts absent; explicit `[]` preserves an empty requested list. Nonempty
pairs make the aggregate Evidence inferred, while the machine facts retain their
original qualifications. See the
[per-game comparison guide](https://github.com/morluto/rea/blob/main/docs/cartridge-gameplay.md#connect-the-comparison-to-a-selected-game).

For committed NES controller-packing loops, inspect `input_bit_links` rather than
inferring a packet layout from a familiar code sequence. Track the original D0
read through LSR A's carry and the actual RAM rotate result; later iterations can
move that bit into another target position. Preserve the physical final write,
source and target bits, intervening committed branch choices and the exact
standard-controller sample identity. A branch on this one committed path does
not establish unexamined alternatives or erase execution-phase barriers.

Bind a packed bit to a later condition only through the actual last-writer/read
proof and the condition's intersecting mask. An eight-read ROL packet tested with
`AND #$80` can use only the first sample's retained bit; do not label the whole
packet or other buttons as that condition's input. After an overwrite, retain
the old standalone packing evidence but do not borrow it for a new read, even
when the byte value is unchanged. Keep all button names conditional on the
retained controller/path model and caller outcome meanings unverified.

Use `input_pair_links` for supported two-source Boolean bit functions. Preserve
both distinct original input reads in trace order, their source bits, the exact
result write/target bit and `truth_table` (`earlier * 2 + later` indexes its four
output bits). `$2` selects `0→1`, `$4` selects `1→0`, `$8` selects two ones and
`$6` selects differing bits. Require dependence on both original atoms and the
actual result-write/read proof before connecting the pair to a condition; do
not recover it from equal numeric results or ordinary RAM names.

Only same-port, same-button D0 samples under the standard-controller model's
active-high meaning can receive a qualified press/release description. Two
reads in the pressed state are not proof of continuous holding. Earlier/later
refer to CPU reads, not frames or fresh hardware sample times. Different ports,
unknown source identities, caller action labels and layout hypotheses do not
supply missing button identity or polarity. Keep machine bit relations separate
from unverified game actions/outcomes and from observed gameplay.

SFC local paths can also retain `input_bit_links` with
`local-path-bit-copy` / `local-path-bit-inversion` and `input_pair_links` with
`local-path-bit-function`. They require the actual local latest-write/read
owner, not numeric witnesses or state-array order. Their mandatory logical
`byte_position` belongs to the result operation; original input and target bits
remain 0–7 within physical bytes. Preserve both coordinates through XBA, word
writes and WRAM-port auto-increment. Two input bytes read by one instruction do
not acquire earlier/later sample order.

Use AND/ORA/EOR relations only within the admitted unique local fallthrough
path. Roots, branches, joins, calls, stack/device phases and unanchored cycles
end continuity. Constants, opaque operands, a single repeated read and larger
input support do not establish a two-input function. After a constant or
same-value overwrite, keep earlier standalone facts but do not lend their input
identity to a later read. For a later single-bit predicate, use the actual read's
logical byte coordinate rather than the old writer's coordinate; otherwise keep
only the proved bit participation. SFC tables describe raw input bits, while
physical press/release meanings still require independent device and sampling
proof. Do not promote the following layout hypotheses into verified mappings.

Treat `masked-result` as a proof about the actual producer result's possible
nonzero bits, separately from BIT-style `masked-value`. It does not equate a
consumed RHS byte with the result. EOR can reverse that bit and ORA can saturate
it; an operand-use subject alone retains participation, not an accepted input
truth table. Require a copy-qualified result subject before applying a local
pair's table to a single-bit result predicate.

SFC automatic-register input candidates can additionally retain per-read
`layout_hypotheses` for `snes-standard-controller-auto`, qualified as
`standard-layout-hypothesis`. Keep their channel, low/high byte, connector and
data line distinct. Even registers `$4218/$421A/$421C/$421E` hold the low byte:
A `$80`, X `$40`, L `$20`, R `$10`; odd registers hold the high byte:
B `$80`, Y `$40`, Select `$20`, Start `$10`, Up `$08`, Down `$04`, Left `$02`,
Right `$01`. Low-byte bits 0–3 are device-format bits, not standard buttons.
Channels 1/3 use connector 1 and channels 2/4 connector 2; channels 3/4 use the
second data line and are not automatically players 3/4. Consult Nintendo's
[register layout](https://floating.muncher.se/bot/manual/book1_text.pdf#page=148),
[device identification](https://floating.muncher.se/bot/manual/book1_text.pdf#page=105)
and [automatic-read procedure](https://floating.muncher.se/bot/manual/book1_text.pdf#page=79).

Preserve all three unproved prerequisites: `standard-controller-data-format`,
`completed-automatic-read`, `valid-serial-protocol`. An address alone proves
neither the attached device nor a completed, fresh sample or actual press.
`$4016/$4017` serial reads also require the actual strobe and shift-position
history. Keep `button_mapping: null`; use dedicated hardware-layout-hypothesis,
unverified-meaning statements scoped to the exact input read. Do not move button
names into factual machine chains or borrow a layout from another read. A layout
hypothesis makes overall gameplay Evidence inferred without altering the original
source Evidence. Caller labels and proposed outcomes remain independently
unverified; this layout does not establish a game inventory or rules.

Use `mechanic_graph` to connect proven local input sources, tested state,
conditional effects and physical writes. Distinguish actual reads from current
value-equivalence bridges. A shared RAM-cell node does not prove that one write
reaches a later condition. Preserve operand roles, byte positions, input masks
and the separate identity of each input sample.

Use instruction-owned `state_changes` to explain concrete assignments and
updates, including writes before a branch or on unconditional paths. Reuse the
same operation for a conditional effect; do not infer a condition merely from
nearby code. Use `operand_reads` and `write_facts` for roles, certainty, physical
phase and logical byte position. Resolve their read/write references in the
original `memory_accesses` for numeric values and partial bit facts.
The `operand-effect` / `actual-operand` edge identifies which read supplied the
operation; keep it separate from a prior write's `reaching-write` edge.
A before-to-after claim needs actual target-byte evidence: an operand from a
WRAM port can differ from the physical cell subsequently written. Keep unknown
and partial facts explicit; possible writes are not guaranteed changes.

Describe one INC/DEC with its real wrapping width. NES dummy/final writes and
SFC high-first word RMW writes remain phases of one operation, not independent
increments. Use producing-operation evidence for TSB/TRB and other bit changes,
not a later condition's mask. A literal write of zero is not automatically a
reset; an early assignment is not a proved game initialization, and numeric
changes do not establish score, health or lives. Keep the operation/read/write
references and mechanic nodes attached to each scoped explanation.

For several updates before a condition, use the generated `状态更新链` slice:
exact write → `reaching-write` → actual read → `operand-effect` /
`actual-operand` → effect → result write, repeated only where those links exist.
Preserve every contributing read/effect/write/condition node and source reference,
its byte position, certainty and source qualification. A same-cell match,
nearby instruction or dummy write is not an additional causal update.

`输入来源与状态更新链` can cite an earlier retained input-copy source, but that
source alone does not propagate a mask or button identity through an RMW into
the final condition.
This slice retains memory operands and explicit local register inputs, not every
register dependency. For supported TSB/TRB operations, `register_inputs` and an
`input-effect` / `local-register-input` edge can prove that a captured input
reached A without first being copied into RAM. Keep the original input mask and
logical operation byte position, separately from the actual RAM operand and
result write. Even a constant result can consume this source. Other A/carry
sources can remain outside the slice. Consumption alone does not transfer that
mask to result bits or establish a complete arithmetic derivation or a counterfactual
button effect. Variable meanings and outcomes attached by the caller remain
unverified, and whole-game completeness stays false.

Use a separate `input_result_links` record for a proved SFC TSB/TRB result-bit
equation. TSB retains `local-bit-copy` only on original RAM operand bits proved
zero; TRB retains `local-bit-inversion` only on old bits proved one. Intersect
that mask with the retained register-input byte. Keep the exact original operand
read, definite result write, input source and logical byte position; a high byte
still has an 8-bit mask. Unknown bits, saturated constant results and coincident
numeric values do not supply this proof. Follow a later actual-read condition
only through its exact write/read relationship. Describe the equation under its
retained facts, not an entire flag difference, a physical button intervention,
observed gameplay or verified win/loss. Preserve hardware hypotheses and caller
interpretations as unverified.

Use `input_state_links` for input values copied into actual RAM data writes,
including paths with no conditional branch. Each byte names its original input
read and point, exact physical write and point, target cell, copied mask and
local provenance. `input-state-write` and `state-write` graph edges retain the
concrete write event. A source mask names only that byte's copied bits; a full
byte copy does not inherit a name proved for D0 alone. Register replacement,
unsupported operations and control or execution-phase boundaries can end the
local proof. Equal numeric values alone never establish these links. The
generated input-state statement explains where the value goes; its movement,
attack, selection or other gameplay meaning remains a separate question.

Conditional NES traces can also supply `memory_flows`: exact internal-RAM
write/read pairs whose raw read source agrees with the physical last write in
the committed prefix. Consult the separate `memory-write` and `memory-read`
nodes and `reaching-write` edges rather than joining through a shared cell.
The matching `read-condition` edge identifies which actual read contributes to
a later predicate, including a historical read whose register value survives a
later memory overwrite. A new RAM reload owns its current cell and read event;
earlier copy references remain provenance rather than replacing that event.
RMW dummy writes, same-value overwrites and interrupt stack writes retain their
distinct ordering. Missing links remain unknown; a common numeric witness,
unexamined frontier or initial RAM value alone does not prove this relationship.
Use the resulting state-transfer statements to explain how a guarded action
feeds a later result test, keeping any score or win/loss interpretation unverified.

SFC discovery can supply WRAM flows qualified `local-path-last-writer` along a
qualified local CPU path, or `local-join-last-writer` across acyclic joins
whose retained original incoming paths all preserve the exact same physical
write event. Require the independently identified latest physical write and
corresponding actual-read position. A raw numeric source index can retain an
older same-value witness; it and RAM versions alone are insufficient. The
`reaching-write` relation retains the qualification. Chinese statements say
“本次局部发现路径” or “本次局部发现保留的全部汇合来路”. These local
derivations establish neither observed play nor an SFC button mapping.
Physical WRAM flows may cross each followed child of a source-qualified branch
with both original alternatives, exact targets and unchanged RAM-version
continuity. Preserve the original branch instruction, facts and both edge
admissions and proof references. A followed sibling remains a separate possible
history; never borrow its writer. At a join, every original followed incoming
edge must be supported and every incoming history must agree on the same exact
write event. Distinct same-value writes, even with identical numeric witnesses,
register origins or versions, do not satisfy this requirement. One unsupported
incoming edge or unknown writer stops the byte's inheritance. Retained constraints
can exclude an outcome even if a scalar flag is null; never infer qualification
from a followed edge or diagnostic reason text alone. Reuse the original
discovery loader's validated branch qualification instead of re-solving the
source condition. Unresolved or incomplete alternatives, cyclic incoming
history, roots, frontiers, unproved calls/returns, staged stack and device
execution phases remain boundaries.
Original direct BRA/BRL/JMP/JML transfers can preserve physical history when
the exact direct encoding, sole target and sole original followed edge agree,
with unchanged RAM version, supported decoded endpoints and no pointer/frame/stack
transfer. Preserve the instruction, edge and source/destination facts in the
proof. Indirect jumps remain boundaries even with known targets, as do
direct-jump cycles. A physical jump does not widen the
separate symbolic register/input/flag or call-context view.
Decoded direct JSR absolute/JSL absolute-long calls can preserve physical data
history through their exact matched nominal RTS/RTL. Require the original
physical-WRAM frame, complete protected saved-byte identities, actual push
events and pulled bytes, exact call/return edges and raw continuation address.
Reuse the discovery validator's ownership proof; an equal target, RAM version
or reusable numeric read witness cannot replace it. A same-value return-slot
overwrite destroys protected ownership. Constructed stack targets do not prove
the original call. Entry-side return references qualify call admission without
asserting that those returns were traversed or lending their writes. Each return
crossing keeps only its own original return packet.
Each crossed edge still requires supported decoded endpoints,
RAM-version continuity, complete incoming history and no root/frontier/cycle.
Pending continuations emit no cross-return data flow. Opaque/staged stack frames,
indirect calls and stack/device execution phases remain boundaries. Apply actual
call/return RAM events: stack writes retire affected data writers and never seed
gameplay data flows. An input-copy → helper update → post-return threshold can
then form a qualified explanation. Physical memory alone does not widen guard
effect ownership; separate original call contexts own that control relationship.
Neither view widens symbolic register/input/flag identities.
Ordinary complete decoded sequential stack saves/restores can preserve physical
data writers disjoint from their original ordered write/invalidation footprints.
Reuse the native width, bus and effect qualification; do not solve them again.
Same-value pushes retire overlapping writers, and unknown SP preserves only
bytes the original footprint proves disjoint. Stack accesses never seed or read
gameplay data flows. Keep the instruction, facts, actual reads, ordered writes
and invalidations and effect inventories in the proof, including zero-write
pulls followed by unchanged corridors. Original roots, frontiers, phases,
all-incoming qualification and cycles still bound this history.
Register `unary` value nodes can retain `ASL/LSR/ROL/ROR`, SFC accumulator
`INC/DEC`, and `INX/DEX/INY/DEY`. Keep their actual register, CPU model, width,
source byte coordinates and native before/result facts. Only `ROL/ROR` consume
the recorded incoming carry; null on the other operators means no carry input.
Null register scalars remain null independently of known bits. Word nodes keep
both original source bytes and share their output coordinates. This value view
does not widen the old Boolean input identities or physical control boundaries.
Register transforms remain separate from memory RMW effects and final stores;
do not infer a store target old value or a counterfactual button effect.

Optional `value_provenance` can bridge actual reads through register copies,
ADC/SBC and logical value calculations into exact data-store bytes. Read leaves
stop at the actual event; only original physical memory flows select earlier
writers. Shared flat value nodes retain ordered byte operands, incoming carry,
decimal mode, CPU model and original before/operand/result knowledge. Do not
recompute missing values or confuse NES 2A03 binary arithmetic with SFC decimal
mode. A word output keeps both operand bytes. Store effects remain stores with
no invented RMW operand or target old value. Keep numeric dependency distinct
from copied input bits and Boolean influence; do not name an entire-byte
dependency using a caller label for one bit. Every source point must belong to
the game scope, and same-value reloads or unsupported phases grant no historical
identity.

For a direct ADC/SBC flag test, follow optional `value_provenance.conditions`
from the exact branch point and flag to its actual operation. Preserve that
node's `flags_after` native C/Z/N/V values, including null, and exact flag
source references. A caller branch choice selects a path outcome without
supplying a missing native flag fact. No result store is required: operand
reads can still lead through their existing physical writer flows. C/V use
the typed `arithmetic-flag` predicate; N/Z retain their existing result
predicates. A graph `value-condition` link names the tested flag, not a result
byte or bit. Every actual flag write retires the previous origin even at the
same value; an unrelated load can replace N/Z while preserving V. Keep all
points within the game scope and original control/phase boundaries, with
qualified FC/NES trace and local SFC discovery provenance separate. This does
not extend NES discovery value coverage or verify gameplay meaning.

The same `operation_id` root can name a logical or register-unary operation.
Logical AND/ORA/EOR own only native Z/N; register shifts/rotates own C/Z/N;
accumulator/index increments and decrements own Z/N. Read their optional
`flags_after` with exact source references and explicit unknowns. A decrement
followed directly by BEQ can retain the original state read and earlier RAM
update without a result store. Shift C uses `shift-carry`, preserving original
operator and width; never interpret it as a result-byte bit or substitute
rotate carry-in. Keep the producer's historical M/X width and per-flag writer
retirement. These calculations do not create RAM writes, memory RMW events or
proof that a particular button changes the outcome.

For direct memory RMW flags, follow the condition's optional `memory_result`
packet: `effect_point_id`, complete `result_write_refs`, `qualification` and
`source_refs`. Qualified NES traces and local SFC discovery support memory
`INC`/`DEC` Z/N and `ASL`/`LSR`/`ROL`/`ROR` C/Z/N. The original `state_changes`
effect alone owns optional native `flags_after`; keep each nullable value and
exact source reference. There is no new V fact, and a caller-selected branch
does not supply a missing native flag.

For `DEC counter; BEQ ...`, keep the real result write separate from the
effect's operation-before `operand_reads`. No reload, register DAG or extra
arithmetic update is needed. Only existing physical flows select earlier
operand writers; missing upstream flows can leave a standalone proved update.
Exclude NES dummy writes from `result_write_refs`. Preserve SFC word bus order
on the effect and logical positions 0/1 on the packet; retain both operand
bytes and count one update, even for a high-bit N predicate. The graph's
`memory-result-condition` link names a flag without a result-byte coordinate
or duplicate native value.

Keep `conditional-trace-memory-result` and `local-discovery-memory-result`
separate from physical last-writer qualifications. This applies only to the
six official operations above: TSB/TRB and undocumented NES combined operations
do not acquire result-flag identity merely from RMW writes. Respect per-flag
retirement, control/phase boundaries and each original point's game scope.
Preserve independent RAM views, point labels and exact-mask versus whole-read
input meanings. Caller candidates remain unverified on their own exact edges.

For memory BIT N/V, use the existing `bit-test` predicate with
`expression: "operand"`. N tests original bit 7/15 and V bit 6/14 at the
producer's byte/word width. Do not translate BIT's V as arithmetic overflow or
either flag as an accumulator/result bit. Z remains the separate A-and-operand
test; SFC immediate BIT does not acquire these N/V origins.

Follow the exact `bit-operand` actual-read subject through its existing
physical writer flow. A word condition names only the high byte, mask `$80`
for N or `$40` for V, at logical position 1. An earlier word RMW still retains
all operation-before bytes and counts once. BIT is a read, adding no effect,
state update, register DAG or `memory_result` root; an ordinary stored operand
can keep a RAM association without an update chain.

Preserve original producer/width/read and native flag references after later
same-cell writes, with per-flag retirement and the original control, frontier,
phase and game-scope limits. Unknown flags and values remain unknown despite
a selected branch. Direct input reads retain their exact physical-byte mask;
neither a whole-read caller name nor another bit's meaning can replace it.
Keep independent RAM views, point labels and exact-edge caller candidates
separate. This relation does not verify a physical input effect or game result.

For documented NES memory BIT Z, preserve both sides of the original
`(A & operand) == 0` / `!= 0` expression. `bit-input` names A's retained
sources; `bit-operand` names the original operand read. Use each admitted
source-byte mask, excluding proved-zero contributions while retaining unknown
bits that may still be 1. Two participating sources do not make either one a
sufficient condition or establish a button's counterfactual effect.

Read `masked-operand` as the original operand under a proved pure constant A
mask; read a BIT `masked-value` as A under a proved pure constant operand mask.
A RAM constant needs the exact writer witness and Boolean constant expression;
an authenticated ROM literal can qualify too. A raw-known dynamic input recipe
is not a structural constant. Partial, dual-dynamic or unproved identities
retain `retained-expression`. Constant-side reads, writers and literal refs
stay in predicate proof and global physical records without being listed as
dynamic subjects. A structurally zero test has no participating subjects;
global input candidates and flows are still observations in their own right.

The `masked-operand` schema supports matching 8/16-bit expression and operation
widths. Keep its existing directional producer/interpretation rules separate
from the complete BIT Z source roots described below. For a two-read bit function, an exact single-bit
acceptance table belongs only to `bit-operand` under `masked-operand` or
`bit-input` under BIT `masked-value`. Joint or ambiguous legacy SFC conditions
retain the bit function and source association without claiming that one side's
table decides the complete condition. Existing AND/result predicates are
separate.

Do not add a fake reload, write, register result, update or `memory_result` for
BIT. Follow any earlier real update through its exact read/writer relation and
preserve independent RAM cards. Keep original producer/flag proof, unknowns,
per-flag retirement and existing control/frontier/phase/scope limits. Use exact
input masks and point-qualified labels; caller-selected branches do not fill
native unknowns or verify candidate progression, victory or loss.

For a bare load or register transfer followed by N/Z, follow the explicit
`register_result_id` condition into `value_provenance.register_results`. Each
record retains its original producer point, operator, destination register,
CPU model, historical width, nullable source-byte tuple, native after-result
facts and required native Z/N facts with exact references. Qualification stays
on `value_provenance`; do not turn a caller branch choice into a native fact.
The record is neither an arithmetic node nor an update. Direct RAM/IO loads
and indexed ROM loads can appear in zero-update condition views and the play
guide; a real upstream update alone qualifies an update chain.

Preserve the full packet, but follow all destination source slots for Z and
only the last destination slot for N. For word N this is the high slot; never
select by a source byte's own `byte_position` or substitute the low slot for a
null high source. Z with a null slot remains incomplete. Native scalar or bit
knowledge does not recover missing identity. Keep unknown source slots visible
in the guide and preserve original width across later M/X changes. The graph
uses `register-result` and `register-result-source` with `result_mapping`
source/result coordinates, then a flag-only `value-condition` link. Do not add
a fake read, write, result-bit condition or duplicated native flag value.

NES supports loads, `TAX/TAY/TXA/TYA` and `TSX`; SFC supports loads and the six
A/X/Y copies plus `XBA`, excluding `TSX`. XBA's N/Z result is always one byte.
An unknown TSX source is not a new stack-pointer read. Keep original actual
reads and physical writers, per-flag retirement, control/frontier/phase limits,
each source/read's scope and independent RAM views. Point labels and whole-read
input uses do not borrow exact-bit meanings. Boolean influence, counterfactual
button response and candidate outcomes remain unverified on their exact edges.

For indexed ROM reads, follow optional `value_provenance.address_selections`.
Each original instruction owns its model, point, qualified direct mode, X/Y
index width, nullable source-byte identities, native index byte facts and one
or two exact actual ROM reads with CPU addresses and file offsets. Preserve
index width separately from read width, including word reads sharing a byte
index. A null high-index source stays unknown; its known native byte does not
recover a missing source identity.

For the direct variant, producer-qualified absolute-indexed NES/SFC X/Y reads and SFC
long-indexed X reads gain this relation. `Access.other` is not a ROM claim, and
shared admission does not remap ROM or solve the effective address. The packet
is retained through an existing numeric store, operation or comparison read
root, or through the explicit original load/transfer `register_result_id`
binding. Bare `LDA table,X; BEQ` can therefore retain its selection; do not
recover a use by searching producer references or PC values. Keep the existing
direct indexed packet unchanged; RAM/IO targets and unproved modes remain
outside its ROM qualification.

For `addressing_mode: "indirect"`, NES conditional traces support official
`LDA`/`ADC`/`SBC`/`AND`/`ORA`/`EOR`/`CMP` in `izx`/`izy`. SFC supports `(d)`,
`(d,X)`, `(d),Y`, `[d]`, `[d],Y` and `(d,S),Y` with complete native pointer and
ROM-read evidence. Follow `pointer.reads` as the original two/three actual
access refs, not numeric value leaves or operands of the fetched value. Read
values and partial bits remain in the accesses. Each nullable flow belongs
only to its pointer slot, not top-level `memory_flows`; a non-null flow needs
the exact original definite, non-dummy physical write. Do not substitute a
numeric witness, equal-valued writer or current RAM contents.

Preserve the optional index's `pointer-address` pre-X versus `data-address`
post-Y stage and historical 8/16-bit sources/facts, independently of pointer
16/24 bits and data 8/16 bits. Unindexed SFC packets have `index: null` even
when X mode is unknown. Null source identities and unlocated null-CPU/null-flow
stack reads remain unknown; incomplete pointer arrays must not be guessed into
low/high slots. DBR/D/SP references qualify native addresses without proving
their upstream dependencies. Keep native mapping instead of recomputing an
effective address or parsing display operand text.

Keep graph `address-selection`, `read-index`, `read-pointer` and `selected-read` separate from
numeric operands and `value-read`. Their coordinates belong to index or pointer slots,
not result bytes or bit masks. Address selection produces no value byte, write
or update. For N, trace the highest result source byte but retain the complete
address packet and all pointer reads. A pure lookup can appear in an ordinary condition view and guide;
only genuine upstream operations qualify an update chain. Follow RAM
`address-source` navigation for pointer/index reads at their original points, retain independent RAM
cards, and preserve both numeric/address roles when an input serves both. An
actual pointer RMW counts once; pointer reads and initialization do not by
themselves qualify an update chain. Caller labels and candidate outcomes remain
unverified.

Preserve same-PC event identities, equal-valued writers, historical M/X widths,
unknown slots and each source/read/condition scope. Use only the admitted input
mask; deriving an index through AND does not justify borrowing a bit-specific
button label. Explain address selection and loaded values separately: different
addresses can hold the same value, and this relation proves neither Boolean
bit influence nor a counterfactual gameplay effect. Caller meanings and
candidate outcomes remain unverified on their own original edges.

For computed values tested by `CMP`/`CPX`/`CPY`, follow the condition's
`comparison_id` into canonical `value_provenance.comparisons`; `operation_id`
remains the separate register-operation flag root variant. Preserve the original
comparison point, register/model/width, every LHS/RHS byte source, native
before/operand facts and C/Z/N flag unknowns and references. A comparison
consumes values without producing a register-result byte, writeback or update.
Keep its typed threshold predicate: comparison N is wrapped LHS-minus-RHS sign,
not register sign. Follow actual operand reads only through original physical
writer flows; keep independent RHS RAM cards. Scope, local-path, frontier and
phase limits still apply even when a comparison predicate survives. Do not
rebind CMP's flags to a previous ADC or promote caller gameplay meanings.

A final threshold can retain multiple physical updates and their original
input guards. A common input-copy write can survive several joins into a later
actual update operand, without enumerating path combinations. A fresh physical
write resets its own flow history; a state-update chain keeps the join
qualification when any accepted upstream flow crosses a join. Same-value stores
still replace physical writers and cannot resurrect earlier input chains.
Describe these as conditional source derivations, preserving point-owned labels,
outcomes and game scopes. Keep this memory view separate from the original
fallthrough-only register/input/Boolean/flag-origin view and `local_paths`;
a broader flow does not grant those symbolic identities a branch or join crossing.
Known flags can outlive the core's retained value predicate. A supported local
comparison can retain provenance through the actual instruction that last wrote
the tested flag, using that producer's original operand and read source. Follow
each flag separately; matching flag values, summary text and shared cells are
insufficient. An unsupported flag writer or unproved path leaves that value
source unknown, even when a separate physical write/read flow is established.

For SFC known results, the original N/Z producer can also be `LDA`/`LDX`/`LDY`,
one of `TAX`/`TAY`/`TXA`/`TYA`/`TXY`/`TYX`, or `XBA`, after native
`condition_value` retires. Preserve the producer's historical width and exact
earlier `actual-read` subjects. Never borrow the branch's current RAM aliases
or replace the original read with a same-value event. Existing retained
predicates, including partial or unknown values, remain preferred. Constants or
unowned source bytes do not invent RAM reads.

For a word producer with retained data reads, Z retains both actual source
bytes; N names only the high byte's sign mask. Byte copies and XBA keep their
original source coordinates.
Later M/X settings do not relabel an earlier flag's width, and an actual flag
write retires that flag's origin even when its value is unchanged. Keep the
original local control, frontier, phase and game-scope boundaries. Physical
memory continuity alone does not extend register or flag identity.

Use the existing zero/sign predicate, actual-read subject and physical writer
flow to explain an input guard → RAM increment/decrement → known reload →
BEQ/BMI → caller candidate. These actual-read subjects remain separate from
the optional register-result packet; neither creates an arithmetic update or
CPU solver. Keep independent RAM views, point-qualified labels and whole-read
versus exact-bit input meanings separate; the proposed outcome remains
unverified. Do not extend SFC support to `TSX`, `TCD`, `TDC`, `TSC` or stack
pulls, whose additional source identities are not established here. NES TSX
result packets retain their own qualified source or explicit unknown.

For an input-to-state-to-condition explanation, require the input-copy link and
the last-writer flow to identify the same write reference, point and physical
cell, then follow the condition's actual-read subject. Preserve all four input,
write, read and condition references and their mechanic nodes. A same-value
overwrite replaces that event; do not reconnect its later read to an older
input through the shared cell. Source-only text explains the machine sequence.
The copied mask and actual-read test mask must overlap; only that proven
intersection can bind a sampled button or an exact-mask caller label. A full
byte copy can support a D0-only later test without naming all its copied bits,
while disjoint masks support no input-to-condition attribution.
Any exact-mask button label, point-qualified variable meaning or outcome
interpretation supplied by the caller remains unverified in the combined
statement. Preserve whether the flow is a conditional NES trace or a local SFC
discovery path; neither establishes whole-game behavior or verifies the caller's
outcome names.

Use each condition's typed `predicate` when explaining its trigger. It retains
the original comparison width, exact unsigned/equality operator, operand bit
fact, zero test or result/operand bit test. A partial operand is not a complete
threshold; an N test after subtraction describes a wrapped difference bit,
not signed ordering. Zero expressions preserve their operation width separately
from source coordinates, including narrower SFC BIT operations. Complex retained
expressions remain identified as such rather than becoming invented AND masks.
`predicate: null` leaves the numeric relationship unknown. `outcome_basis`
distinguishes a source condition from an explicit caller branch choice. The
generated Chinese rule text uses these fields, while `summary` remains the
original diagnostic wording; neither wording nor caller labels verify gameplay
meaning.

To build per-game explanations, supply optional `games` with explicit qualified
entry point IDs and source-backed control, variable, objective and outcome
interpretations using the advertised schema. Bind a control to its exact input
read reference and mask, and a variable meaning to the actual points where that
meaning applies. Outcome interpretations cite an actual followed conditional
edge. Caller meanings and game identity remain unverified; do not promote them
to observed rules. Reuse `game_drafts` and their statement references as the
next editable rules report, keeping missing causal links and gameplay questions
visible. Omitting `games` yields an unassigned investigation draft; roots and
banks never automatically determine the game inventory.

For NES, `discover_nes_code` supplies bank-context code nodes, conditional edges,
invocations and `data_references`. Follow reads and writes through their RAM
origins and writer witnesses. `trace_nes_code` and `explore_nes_code` can check a
focused, explicitly qualified input/state hypothesis. Use the advertised
controller model only with its stated input assumptions; an assumed button is
not an observed play session. Preserve unknown branches and source frontiers.

For SFC, `discover_snes_code` supplies qualified states and edges, `data_reads`,
`ram_writes`, indirect pointers and actual call/interrupt return proofs. Use
`disassemble_snes_code` for a focused instruction slice. Preserve the CPU width,
bank and RAM version of a rule's evidence. A RAM routine or interrupt handler can
participate in gameplay, but finding it or matching RTI does not establish its
purpose. Unsupported controller reads remain unknown; a standard-layout
hypothesis does not authorize inventing a device model or input history to
make the rule appear proved.

Reuse captured Evidence and inspect the relevant slice before rerunning a broad
discovery. If an unresolved instruction, mapping or copy blocks a specific rule,
record the exact blocked question and source location. Extend the analysis
engine only when that gap is necessary for the gameplay question, and validate
the improvement against the selected ROM. Synthetic CPU tests alone do not
verify a game's rules.

Use a small targeted runtime observation only when static evidence leaves a
specific ambiguity and the user has authorized the required execution. Compare
the predicted state change with that observation. Do not require traversing
every animation, input sequence or screen to explain a rule supported by code.

## Deliver a per-game rules report

Start with the Chinese `玩法导读`, a view-only projection of the original scoped
summary owners, then follow its original view/statement navigation. Keep exact
input reads, masks and condition contexts; distinguish physical RAM writes,
actual value reads, register operations and comparisons. Unknown native values,
write certainty and point-specific caller labels retain their qualifications.
Historical conditions do not establish simultaneous or necessary action guards.

Use each eligible view's leading `候选动作摘要` as a short reading aid, then read
its full original details. It lists only scoped RAM effects from that same
owner's original `state_changes`, by exact original point ID and width. Keep
different events and scopes separate even when addresses, labels or values
match. Word bytes belong to one effect, and dummy bus writes do not become an
extra action. Preserve unknown values, possible writes, unknown occurrence and
unclassified phases. A view containing only loads, comparisons, register/value
processing or dummy writes has no action item; do not infer that the game has
no action from this omission.

Only an already admitted `effect_control` for that same effect supplies an
item's local condition. List such predicates independently; do not rewrite them
as simultaneous necessary conditions or guaranteed execution. Neither other
input sources nor historical records supply a missing prerequisite, and gate
certificates do not add state-change members to the owner. Keep point-specific
caller action/state names and candidate results unverified.

Read `同视图判断` as the owner's original scoped predicate, not proof that every
listed update feeds it, precedes it or causes the candidate outcome. The new
reading block adds no canonical action/state fact, data dependency, read/write
event or update count. Its complete original guide details, relation ordering,
statement indices and view navigation remain intact.

Each relation view remains independent; the guide supplies no new causal fact,
core loop, victory or unobserved game-specific meaning. Caller outcomes and
hardware layouts stay unverified. Read the unchanged `rule_summaries`,
`state_summaries`, `verification_tasks`, canonical statements and six detailed
`sections` for the full evidence.

Use optional `comparison_memory_sources` only as positive numeric recipe
witnesses. Preserve the original `comparison_id`, `role`, operand-byte slot,
`operand_source` node/output coordinate and ordered `value_path`, together with
the actual read reference/point, exact effect/write reference and nullable
original write-byte coordinate. Keep value `qualification`, physical
`memory_qualification` and `source_refs` separate. Native values and flags are
not copied into these records.

The path ends at its first actual RAM read and that read's last final definite
writer. Do not extend it through RMW-before history to borrow an older seed,
or through an index/pointer selection to call an address source a numeric
operand. Typed word-byte dependencies retain carry/borrow and shift direction;
complete word retention does not make every input byte a source of every
output byte. Missing or unknown recipe identities, cycles or unproved physical
continuity stay unknown, even when sample values or RAM addresses match.

Read each `比较输入来源：` line only for its original owner/effect and exact
branch/flag `comparison_id` binding. Require the comparison, all path nodes,
actual read/write points and branch in the game scope. Keep side/byte
coordinates and caller read/write labels point-specific and unverified.
Bound comparisons without a scoped item certificate explicitly retain unknown;
non-comparison result/flag views do not acquire a fabricated comparison.
Missing numeric witnesses do not establish address-only behavior.

The witness establishes structural recipe consumption, not counterfactual
influence, guaranteed execution or a verified game result. Preserve the
original `同视图判断`, owner members, guards, exact input masks, state/update
counts, canonical statement indices and detailed guide. There is no second
canonical action fact or independently inferred graph shortcut.

Read an optional `变量条件：` line as a typed projection of that owner's exact
branch/flag `comparison_id`, not as a new canonical predicate or action fact.
An unchanged RAM operand needs complete 8/16-bit comparison-byte certificates,
identity-only read/transport paths, original owner writers and scope covering
every branch, comparison, path node, read and write. Use caller labels at the
original actual read point; do not borrow a writer label, branch alias or later
same-cell value. Complete identity can survive unknown native values, but
selected exits never fill those unknown values.

Keep word low/high slots explicit. A same-instruction RAM word read retains
separate byte labels; one byte annotation does not name the whole word.
Reversed, noncontiguous-cell, separate-read-point and RAM/constant tuples remain explicit
low/high combinations. Arithmetic, masks, partial byte coverage, selected ROM
data and missing identities do not become unchanged RAM threshold predicates.
The unsupported side remains the original comparison-side value. With no
complete RAM side, keep the original judgment without adding the line.
Accept a constant only from its original constant/transport recipe, never from
a known dynamic sample or evaluated operand.

Preserve original lhs/rhs direction and unsigned operators when both sides
are variables. Keep wrapped-subtraction sign tests as wrapped bit facts, not
signed inequalities. A condition describes its retained original exit; retain
caller-choice assumptions and unverified variable meanings. Do not combine it
with separate gate/history conditions as simultaneous prerequisites, guarantee
execution or infer a win/loss result. Keep the original owners, inputs, guards,
update counts, statements, indices and detailed guide unchanged.

Read an optional per-effect `条件代入：` line as a calculation using that
original effect's operand and final result bytes in the same retained
condition. It is not an observation of two executed branches. Require a
complete identity expression whose RAM bytes all belong to the same original
effect and whose opposite operand is an original constant recipe. Dynamic
opposite operands, several writers, transformed or incomplete identities do
not qualify. Preserve exact operand-slot/write-reference/write-byte mapping;
XBA permutations, selected high bytes and RAM/constant combinations are
comparison-input arrangements, not necessarily the effect's whole word or
operation width.

Use an operation-before byte only from that effect's actual scoped operand
read, at the matching write coordinate and physical target. Keep a different
cell's operand separate. A store does not imply a target-before read; retain
unknown before substitution even when its result can be evaluated. Exclude
dummy writes and never borrow an older memory flow to fill missing before
facts. Unknown scalar values, missing coordinates and unsupported actual
operands retain their reason, not a false predicate value. Do not fill scalar
unknowns from bit masks, native flags or the selected exit.

Evaluate only the original predicate, preserving lhs/rhs, unsigned or wrapped
sign semantics and caller-choice assumptions; do not replay CPU arithmetic or
replace native flags/outcomes. Compute the view once and associate each line
with its exact original effect. Keep read-point labels, gates, unverified
candidates, full evidence, owner membership, update counts and indices intact.
“不满足” to “满足” substitution does not establish input sufficiency, a button
press count, guaranteed execution or a verified game outcome. No new canonical
action, statement or report field is introduced.

For supported SFC numeric histories, preserve A's original physical byte
sources through decoded REP/SEP. Byte accumulator mode retains hidden A.high;
returning to word mode does not zero-fill it. Ordinary memory
INC/DEC/ASL/LSR/ROL/ROR leave A's numeric bytes untouched, and supported byte
ADC/SBC preserve the untouched high A source. Native execution facts, values,
flags and physical reads/writes are not recalculated by this provenance repair.

An 8-bit RAM update can therefore supply the low slot of an existing 16-bit
comparison tuple and substitution, with the original high literal shown
separately. Do not call that tuple a word RAM read. A low byte of 2 with a
retained $A5 high byte is $A502, not $0002; preserve the native false equality
and original exit when the comparison is with $0002.

Keep numeric identity separate from Boolean/copy and input influence proofs.
REP/SEP and the newly retained numeric corridors keep their original opaque
Boolean boundaries; do not add input-bit/pair relations or condition subjects
from the restored numeric path. A known scalar or bit mask does not prove an
opaque high source. Index narrowing clears X/Y highs rather than hiding them;
widening does not recover their old identity. Calls, value frontiers, phases,
independent entries and missing scoped points retain their original cuts.
Use original actual-read labels and unverified caller meanings. Existing
schemas and reading views suffice; no new gameplay action or outcome is
proved by this source repair.

Use optional `comparison_stored_results` to connect an original stored
register result directly to a comparison input without inventing a RAM reload.
Retain comparison ID/point, operand side/byte, store effect/write/byte and both
original source paths to their exact `shared_source`. Transport identity can
share an original arithmetic result, but equal values, different reads,
new arithmetic and opaque sources do not establish the same event identity.
Preserve native unknown values and flags unchanged.

Keep numeric qualification separate from the original sequential history's
`order_qualification`, point IDs and transfer refs. A shared value ancestor is
not an order proof. Retain branch/join, call/stack, device/phase, independent
entry, coverage, unresolved and cyclic boundaries. Distinct same-cell stores
remain distinct; do not choose a latest writer when there is no RAM reload.
Word slots remain separate even when byte values match.

A leading `玩法流程草稿` section groups existing qualified RAM effects
by exact effect, original comparison when present, original branch point and tested flag.
Card numbers are reading order, not an execution schedule. Each retained exit
keeps its own original predicate, numeric and order qualifications, source
views and exact-edge caller candidates; no missing complementary exit is
invented and different C/N/Z tests are not combined.

Independent local gates appear separately with original view navigation.
Historical byte records use exact write-point labels and byte positions, not
current RAM or guessed score/life meanings. Whole-byte null-mask input names
remain distinct from bit names. Existing native scope/frontier limits still
apply; unsupported or unretained gate relationships stay unknown.

A complete eight-bit historical byte may be described through its original
constant AND masks and original constant comparison, preserving operand side
and every mask in order, including zero. Native sampled scalars or known bits
are never constants. An exactly certified selected byte of a word write must
name that byte; it cannot label the whole word. Word operations, carry,
decimal mode, permutations or incomplete/dynamic siblings that cannot be
safely shortened keep their original condition and full-recipe navigation.
No CPU operation is evaluated or simplified by the draft.

The section keeps unknown game/variable/button meanings explicit and caller
outcomes unverified. Multiple gates are not simultaneous prerequisites or
proof of input influence, guaranteed execution, player action counts or
victory/loss. The full original guide, canonical statements, owner members,
indices, counts and graph remain unchanged beneath it.

Read physical-source cards through the existing proof route. A
`comparison_memory_sources` packet names the exact final write and actual RAM
read supplying that comparison byte. An actual-read condition can retain the
same qualified last writer through its original subject and mask, even without
a numeric CMP root. A `memory_result` binds an official memory update directly
to its original N/Z/C flag producer; it does not add a reload or register result.
Do not replace these routes with a stored-register identity recipe or an
address-only claim. Transformed or partial comparison paths do not mean that
the original RAM scalar equals a displayed threshold.

Use the certified supplier, not an earlier same-cell event or a desired counter
label. NES dummy writes remain intermediate bus facts; SFC word byte slots
remain logical slots despite high-first physical writes. A complete join proof
must retain every required incoming path. Original flag ownership can survive
a later flag-preserving store without describing current RAM. Missing read,
certainty, native flag or scope leaves the relationship unknown. These reading
cards do not establish input influence, action counts or verified game results.

Read `原更新过程` as the same original effect, not an additional action. For
RMW instructions, keep the original operand/read and final result/write byte
coordinates, phases, width and uncertainty. Call an operand the target's
before value only if its actual physical cell matches that target. TSB/TRB and
port reads can have operands that must not be borrowed as another cell's old
value; dummy bus writes do not add updates.

For register stores, follow the retained `value_provenance.stores` source graph
with complete literal, copy, read, arithmetic, logical and unary inputs. Preserve
carry/decimal facts, word extraction/packing and scope/cycle unknowns. Do not
replace a sampled read with a constant or evaluate the expression. This source
graph is not a target-before proof, and two stores sharing an arithmetic source
do not imply two arithmetic executions. Keep original comparison/gate proofs
and unverified gameplay interpretations separate from this process description.

Read `原判断依据` as the exact retained comparison, register operation,
load/transfer or memory-update flag owner. Keep its native flag, required
condition value, actual branch direction and caller outcome meaning separate.
An explicit branch choice cannot fill an unknown native flag. Missing,
ambiguous or out-of-scope ownership stays unknown rather than borrowing a
same-valued producer or another card's event.

Read an eligible `条件代入：` only for the same original effect and comparison.
Retain original operand order, selected logical bytes and historical width.
Unknown or partial values, a store without target-before, and a dynamic opposite
operand keep their limits; wrapped-subtraction N is not signed less-than.
Before/result satisfaction is a calculation using retained bytes, not evidence
of two actual comparisons, a repaired native flag or a verified game outcome.

Read `后续线索` per exact original exit. Keep original region membership and
stop metadata separate from an independently certified local ROM gate. They may
name the same original effect, but neither relation upgrades the other. Shared
joins, equal values or another guard's certificate cannot establish exclusive
control. Retain possible writes, unknown phases, logical bytes and qualified
call-prefix refs; missing later or unselected return paths add no effects.
Matched-return refs may be entry-admission witnesses; do not treat their presence
as proof that this prefix has traversed those return points.

At a scope cut, keep only the established original prefix and its explicit
boundary. Unknown stop reasons do not prove no effects or unchanged state. A
next-condition link is one admitted continuation hop, not outer-to-inner effect
control, guaranteed execution, another update or verified gameplay meaning.

Retain direct original-exit updates even without a subsequent RAM load/CMP or
numeric value chain. Their leading flow clues use the same original region or
independent gate proofs and can have unknown input attribution. Do not require a
button label, invent variable purpose or treat a constant-output condition as
input influence. Keep each original event separate, preserve shared-join and
scope boundaries, and navigate only one original next-condition hop. These clues
add no canonical owner, update count, earlier data cause or observed action.

Read `原条件筛选分析` as a separate mathematical function analysis. Keep its
sensitive, insensitive and unknown source-bit masks distinct from structural
consumption. Each original read is an independent formal parameter; reuse one
parameter only for the same proved source identity, never matching samples or
addresses. Read values are not constants, and neither retained exit choice nor
native flags constrain formal input assignments. Known C/D are frozen original
operation parameters only; unknown parameters retain their boundary. Preserve
8/16-bit routing, both comparison operands, WDC decimal semantics and shared
aliases. A mathematical witness is not observed play, a reachable counterfactual
or proof of button/game effect; insensitive bits do not erase earlier gates.

Read `按输入查看玩法线索` by the original actual `input_ref` and exact source
mask. Keep data, current-condition, local-gate, exit-region, history and
address-selection roles independent. Preserve unknowns and original-view
navigation; missing evidence does not establish that an input is unused. Unknown
or whole-byte attribution must not borrow bit-specific button names. Controller
samples, layout hypotheses and supported original-exit caller outcome annotations
retain their separate qualifications; none proves presses, frames or gameplay.

Read `原输入条件筛选分析` as mathematics over original actual reads, optionally
composed through exact qualified RAM suppliers. Preserve the original comparison,
operation, register-result or memory-result flag root and logical byte slots.
Supply only retained source recipes or qualified bit equations; samples, equal
addresses and native flags cannot replace missing identities. Relevant opaque
bytes or conflicting suppliers remain unknown. Fixed operation parameters belong
only to this formula domain, not a real input intervention or verified outcome.

For SFC STZ, preserve the separate `source_kind: "literal-zero"` store variant
without `register`. Every definite actual write has an independent same-point
constant-zero byte source; destination word slots do not merge those sources.
Only an exact qualified RAM supplier can pass that origin to a later actual
read. Do not turn it into a saved-register comparison, target-before RAM, reset
or outcome meaning. Native unknown values remain unknown, and unretained A bits
can still leave a TSB/TRB whole condition unresolved.

For SFC TSB/TRB, read `value_provenance.memory_register_operands` as the
complete original before-A source, not a saved-register store or native result.
Preserve the consuming point, historical M width, logical low/high slots and
original value ancestry. X width, later REP/SEP, XBA and later A writes cannot
replace those identities. Explicit unknown nodes and existing call, branch,
frontier, phase and scope cuts remain unknown; old selected input-copy bits do
not fill missing complete numeric sources.

A qualified physical write and later actual reload may compose the source into
the original condition formula. Keep RAM operand reads separate from result
writes, including WRAM-port accesses whose physical cells differ. Literal zero
suppliers do not become button sources. Passive register input roots neither
upgrade write certainty nor create a direct TSB/TRB Z root, executable input
counterfactual or verified caller outcome.

For direct SFC TSB/TRB Z branches, use the separate `memory_tests` record and
Z-only `memory_test_id` root. The test is original old-memory AND before-A,
using complete logical actual-read references and the same-point full A tuple.
Its native Z value/reference is independent of TSB's OR or TRB's AND-NOT
writeback. No retained RAM E or definite write is required for an actual
ROM/IO operand test; do not synthesize one. WRAM-port operand and write cells
may differ.

Preserve historical M width, logical low/high slots and XBA/source ancestry,
with original call, branch, frontier, phase and scope cuts. Null native Z is
never filled by a caller-selected exit, and native flag facts do not restrict
formal input assignments. Missing/contradictory sources stay unknown; constant
native cases may retain no legacy predicate or producer list while the explicit
new root carries its own proof. Original predicates, subjects and raw facts
remain unchanged. Keep direct test, writeback, later reload and caller outcome
meanings separately qualified; gameplay meanings remain unverified.

For official NES zp/abs BIT and SFC memory/immediate BIT, the separate BIT test
variant can own a complete original A-and-operand Z formula. Keep the unchanged
TSB/TRB variant separate. Only an original selected BIT Z root retains its
same-point full before-A tuple; do not add A provenance for N/V-only BIT. Unknown
numeric identities remain unknown even if a weaker Boolean copy or sampled
register value survives a call, branch, frontier or phase cut.

Memory BIT operands are original actual reads. ROM is still an actual-read
formal parameter in this complete-source formula, not an immediate literal or a
constant proved merely by a sample; older predicate/mask evidence stays
separately qualified. Immediate SFC BIT takes literal bytes from its own original
encoding and introduces no data read, ALU result, physical write or update.
Preserve original M8/M16 and logical byte coordinates through XBA and later SEP;
a wider retained expression does not enlarge the actual test width. Existing
memory N/V operand-bit sources and immediate N/V preservation are unchanged.

Use the exact read and tested exit when connecting input/state evidence and
qualified later actions. Different actual reads of one address do not become the
same formal input by value or address. Native Z null, caller branch selection
and mathematical assignments remain separate; no formula witness verifies an
actual press, executable alternative path or victory meaning. This support does
not add immediate or undocumented NES BIT forms.

Read `状态行为路线` by exact original update event. Keep qualified prior
supplier, saved-value recipe, target-before evidence and later condition routes
separate. A supplier stops at its actual writer; do not relabel it initialization
or reset or infer one game variable from a shared physical address. Retain each
condition's original exit, flag, native unknowns and unverified caller outcome.

For ordinary NES trace STA/STX/STY and SFC discovery STA/STX/STY/STZ stores,
optional `store_before_reads` identifies an actual target read preserved until
that exact write. Every record retains read/write refs, logical write byte,
complete history members and qualification. History members are proof membership,
not a new execution sequence. The read can anchor unknown initial RAM without a
prior writer; never compare two missing epochs or sampled values as identity.
SFC uses original qualified calls and acyclic unanimous joins. All incoming
histories must preserve the same actual read; another harmless read need not erase
an older common anchor. Target writes, invalidations, independent roots, cycles,
unproved control and phases preserve their original cuts. A read in an RMW does
not survive its own target writeback.

Target preservation does not require the saved value to depend on that read.
An earlier target guard read may therefore support STZ or a literal save; no
read still means unknown. Claim a self-source relation only from the independently
retained selected-byte value path. Logical word slots and XBA permutations do not
swap physical target-before bytes, and a partial overwrite retires only its
matching byte. Numeric source continuity may be unknown even when physical
preservation is proved. AND #0 remains structural consumption without influence.
Keep ordinary store operation/operand fields unchanged; use certified byte facts
only for supplemental same-condition substitution, without upgrading old native
flags, target-before fields or gameplay meanings. Require the entire proof in the
selected scope; do not borrow another root, event, same-cell history or caller
label. Candidate score, life, mode, reset and victory meanings remain unverified.

Use `核查路线` as a per-target verification graph over the existing tasks.
A control task must retain the exact actual input read and mask, plus its
original condition-subject or independent gate proof. An outcome task starts
from its exact retained caller candidate exit and follows original predecessor
continuations. State, layout and rule tasks provide view navigation without
introducing a new input effect.

Only original `guard_continuations` form condition-order connections. Preserve
their source kind and qualification, exact rule objects, complete corridor scope
and qualified-call proofs. Display qualified suppliers separately as data side
evidence; never turn them into sequence edges or place a supplying update after
its condition. Native flags, same-address events, distinct exits and caller
annotations keep their own identities. A candidate belongs only to its
supported original exit.

Read checkpoint numbers as navigation, not as a complete execution order.
Retain missing/invalid continuation stops and cycle boundaries rather than
expanding iterations. No graph path proves global feasibility, simultaneously
necessary guards, independent frames, a press count or real victory. Return to
the original suggested check and keep every task unverified; preserve all
canonical facts, task indices and the earlier detailed guide.

Read `状态写值分析` from each exact historical final RAM-write byte, not from a
later predicate or the cell's current value. Its roots must retain the canonical
original effect, final definite phase, logical byte slot, source qualification
and complete scope. Store DAGs and qualified RMW operands provide equations;
possible writes, dummy phases, equal samples and shared addresses cannot supply
missing output identities.

Keep the input-bit by output-bit matrix. Sensitive bits in a retained output
vector are the union of proved per-output sensitivities; insensitive bits are
the intersection across explicitly retained, structurally associated qualified
outputs, and the
remainder stays unknown. Do not generalize that domain to an omitted word slot.
A witness belongs to one original input, output byte and output bit, with only
that input bit changed and all other formal parameters equal. Never splice
witnesses from different cells or fill unknown output bits to invent a complete
numerical write.

Actual-read samples and known bits are not literal constants. Retain explicit
frozen original carry/decimal/model assumptions, unresolved source or scope
cuts, and the distinction between no input association and proved insensitivity.
An AND #0 condition may be insensitive while the earlier stored value is
sensitive. Preserve the original values, native flags, counts, conditions and
unverified candidate meanings; formal equations do not establish feasible play,
actual button interventions, variable purposes or victory.

For SFC carry-input and decimal-mode `mode-condition` checkpoints, preserve A
numeric ancestry only through the original complete authenticated encoding,
zero-effect checkpoint and exact qualified edges/child facts. Require the original
eligible incoming lineage and retained branch coverage; roots, cycles, phases,
frontiers and unrelated checkpoint types do not supply continuity. Known facts
may refine under the mode hypothesis, but they are not new literals.

Keep each decoded child's input carry, decimal mode and operation identity
separate from its native produced flags. These values freeze that formula domain;
they do not execute CLC/SEC or CLD/SED or prove a feasible input intervention.
The bridge changes numeric ancestry only, not Boolean-copy, subject or control
qualification. When child paths later merge, do not select one sibling expression
or merge parameters by PC, address or equal value. A shared event may have unknown
numeric source even though the original separate ADC children are retained.
Count actual writes independently of mode alternatives and leave gameplay
meanings and candidate outcomes unverified.

Use the leading `输入数据关联路线` to inspect one canonical actual input read's
selected data subgraph. Retain each original write event, write reference and
logical byte slot, then follow only its qualified actual read supply edges to
later values or the exact original condition. Do not flatten a supplier list into
an execution path, merge same-cell versions, or select one mode sibling at a
shared merge. Other formal inputs and complete operand sources remain in the
original formulas, outside this selected subgraph when appropriate.

Keep write-value sensitivity and condition-truth sensitivity separate. An AND #0
endpoint may be insensitive after sensitive writes; missing ancestry does not
establish insensitivity. Preserve source/scope stops independently of mathematical
conclusions. Task links retain the same canonical read and the task's originally
requested mask only as question navigation; that mask does not certify a source
mask or button name for the data subgraph. Keep names with their separately
qualified control evidence. This navigation cannot turn a missing guard anchor
into a proved control action. Unannotated inputs may have data routes without
names, and candidate outcomes require the exact supported
condition edge. Reuse the original witnesses rather than splicing examples into
one play sequence, and keep variable purposes and game outcomes unverified.

Read `本次目标前值更新关系` as a same-event equation between qualified
target-before and final definite write bytes. Ordinary stores need their separate
actual-read preservation certificate; RMW reads must be the original same-cell
operand for that final slot. Copying another cell, a same-valued intervening
write or a WRAM-port source does not establish the destination's old value.
Keep word adjacency, logical slots and source permutations explicit; partial
before proofs do not create a complete word relation.

Preserve the original numeric domain. Independent original reads remain formal
parameters even when their samples are known; qualified earlier writers continue
to define derived before-values. A relation in that derived domain cannot be
advertised for arbitrary old states. Unknown ancestry is not filled from samples,
partial bits, a sibling expression or caller choices. Retain every frozen original
carry/decimal/model assumption separately from native flags and feasible play.
Identity, constants, fixed modular differences and bit relations are mathematical
claims only where the original equations prove them. Per-bit properties may
overlap; unclassified is different from unknown and does not mean no effect.
Keep original store/RMW facts, counts, condition links and candidate meanings
unchanged, and do not name counters, flags, modes, lives or scores from the pattern.

Read `玩法说明条目` as four fields about one original update: associated inputs
and context, the retained change, qualified value uses, and candidate meanings or
gaps. Keep the original event, writes, logical slots and context as identity;
labels, addresses and PCs are not grouping authority. Input data, independent
gate certificates and original exit-region records retain their distinct roles.
A condition leading to an update is not a use of that update's written value.
Actual RAM supply, shared register sources and producer flags also keep their
separate proof kinds. Candidate meanings must retain the exact original exit and
their unverified caller basis. Navigate the original formula and witness views;
do not splice assignments into a button sequence, fill missing before or consumer
proofs, or advertise derived-domain equations as arbitrary-state rules.

Use `hardware_uses` only for its original committed DMA read and consumer. Match
the exact RAM write version and logical byte, not an equal numeric sample or a
shared address. Keep its consumer context and phase with the source writer, and
require both in the game scope. A null writer or context stays unknown; a
hypothetical frontier supplies no completed-use proof. The independent DMA read
identity is not an instruction operand and must not restore ordinary memory-flow
continuity across a DMA phase.

For NES OAM, preserve start-address rotation, partial index/field facts and the
destination mask (`$E3` for attributes, `$FF` otherwise). A field can be common to
all compatible starts while the entry index remains unknown. Do not apply the
destination mask retroactively to RAM or name an OAM entry as the player. For SFC,
name only the original A-to-B B-bus port; do not infer sprite coordinates, decoded
VRAM, rendering or gameplay outcomes. Hardware interpretations and the caller's
unverified game meanings remain separate.

For NES controlled comparison plans, begin with an admitted original paired
condition inside each selected game scope. Keep every side’s evidence identity,
actual input read and admitted role mask, update event, final write byte, later
actual read and judgment distinct. A task’s selected mask remains question
navigation; it does not supply a missing input-role or button qualification. Condition continuations establish original path
order; a physical supplier establishes a value source. Neither relation alone
proves that a button caused the later update or that a candidate outcome holds.

Retain the comparison’s original prefix boundary. The later common PC, matching
cell, reused local IDs or caller names do not pair suffixes or transfer proof.
Candidate descriptions stay attached to the exact side exit. Missing or foreign
continuations and suppliers, phase cuts and excluded anchors remain unknown. A
changed D0 sample may leave the selected branch unchanged; an unknown sample
plus caller branch choice remains a scenario assumption. Navigate the original
side draft and formula instead of joining witnesses into a play sequence.

Source input routes can provide the same qualified navigation without caller
control annotations. Require the original actual read, retained mask and an
admitted condition or independent gate. Reuse the original continuation and
write/read owners, preserving path-background versus written-value-consumption
direction. Do not synthesize a caller control, annotation ID or verification
task to obtain an anchor. Region, history, address-only and unclassified
associations do not independently establish a direct input condition.

Keep source and caller origins separate. Null, FF and unknown masks remain
distinct; task masks do not override source masks. Standard-controller naming
requires the exact original read/mask binding. Empty annotations leave machine
relationships available, but candidate meaning unknown. Omitted `games` retains
the existing unassigned draft, while explicit `games: []` selects no draft.
Late scopes, missing proof, unknown values and mixed caller branch assumptions
still limit the route; an automatic relationship does not prove button effects,
variable meaning, complete rules or victory.

Read `自动用途线索：` as typed candidates for one original RAM write version.
Require the exact event, final write and logical slot, together with its admitted
hardware consumer or later actual-read comparison/bit test. Use the original
update relation and source domain; do not infer a counter from an opcode or
promote a derived source-domain equation to an arbitrary-state law. Immediate
code literals and sampled comparison operands remain distinct. A same-register
comparison is not a RAM reload, an upstream gate is not a result consumer, and
same-cell equal-valued writes cannot share a use by name or value.

Retain partial words, field masks, unknown source or consumer context and each
mode child's assumptions. OAM field supply and an SFC B-bus port are hardware
storage roles; they do not establish players, scores, lives or victory. Keep
public semantic roles unknown and caller meanings unverified. Navigate the
existing detailed proofs rather than copying witnesses into a play sequence.

Read `输入用途作用：` inside an existing automatic-use clue. Join only the
original branded input data route, its exact final write byte/slot and that
use's original output-bit matrix. Select the consumer's proved mask: OAM
attributes `$E3`, other retained OAM bytes `$FF`, an SFC raw B-bus byte `$FF`,
or the actual tested bits. Aggregate sensitive bits by union and insensitive
bits by intersection; keep the rest unknown. Do not invent a row for an input
absent from the original matrix, or merge formal parameters by address or value.

Gate and region records remain separate backgrounds without numerical fields.
A subsequent condition retains its own exact original-rule analysis, assumptions
and candidates; never borrow an upstream predicate or another mode child's
formula. Individual cell witnesses are separate examples, not one intervention
or play sequence. These results do not verify a physical button effect, visible
feedback, a reachable state or game victory, and numerical masks do not grant a
new source-mask or button-name qualification.

Read `输入组合条件：` within the exact original-rule judgment group. Necessary
input literals are required when that formula is true; sufficient literals each
make it true throughout the retained original formal domain. A complete ALL or
ANY classification requires exact equality to the original function, including
all other formal parameters and opaque sources. Partial requirements are not
sufficient. Constants do not acquire vacuous requirements; XOR or other
nonliteral functions keep the original formula without a false simple pattern.

Preserve actual-read identity, byte/bit coordinates, selected exit polarity,
source qualification and each original carry/decimal assumption. Samples do not
constrain formal assignments. Combination text uses only raw read references,
bit numbers and values, without looking up caller or hardware button names.
Names elsewhere retain their independent original input-owner qualifications;
shared addresses do not identify one button. Read order does not establish
frames, simultaneous presses, continuous holds or a
reachable input experiment. Retain the earlier two-read tables and sensitivity
witnesses separately; game meaning and candidate outcomes remain unverified.

Read `状态判定转换：` only inside the owning update and exact later judgment.
The certified before and saved vectors are substituted into the same original
constant-side RAM predicate. FF/FT/TF/TT are separate Boolean cases in the same
retained formula domain, classified as impossible, always, conditional or
unknown. Pbefore is mathematical substitution, not evidence of an earlier
branch execution.

Each certified numerical example uses one full assignment of the original read
parameters for both vectors and both predicate truths. Do not mix examples,
BDD identities, selected exits or mode children. An unknown native scalar can
retain a certified formal relation; an active opaque source does not supply a
certified example. Derived source domains remain restricted and are not cut to
free old RAM values. Keep the actual target-before certificate, final write,
logical byte map, literal recipe, consumer scope and original flag semantics.

Use only raw read references and numeric values in this block. Retain caller
meanings, physical input feasibility, repeat counts, visible effects and victory
as unverified. A different-cell operand, same-valued overwrite, incomplete word,
register-only condition or sampled dynamic RHS cannot replace missing evidence.
The old native facts and scalar-substitution results remain unchanged.

Read `原域旧值范围：` as attainable values D of the retained comparison
operand, not necessarily a physical RAM word: preserve original byte
permutation and constant-extension mapping. Each `该转换的旧值条件：` keeps
possible values P and guaranteed values G distinct. P needs some original
assignment; G requires an attainable old value and all original assignments
with that value to satisfy the same joint case. Keep G inside P and D. An
unattainable value does not gain a guarantee by vacuous quantification, and an
unknown set never means an empty set. Derived old-value domains remain
restricted, including IO&1 domains of zero and one.

If P differs from G, retain both complete original assignments at the same old
comparison value, one in the case and one in its complement. Evaluate each
before/saved vector and predicate in that original Functions owner; do not
combine parameters, examples, mode children or BDD identities. Keep raw read
refs, source qualifiers and carry/decimal/model assumptions. Complete ranges,
bit conditions and shared numeric decisions describe the set without a fixed
value cap or a mandatory sparse-word expansion. None proves executable input,
repeat counts, visible gameplay or a verified candidate outcome.

Read `已存结果比较：` inside the exact branch/flag comparison condition card.
It names the actual store point and write-point label/value/byte, the CMP
input slot and the original typed exit condition beside its unverified caller
candidate. Scope must cover the branch, comparison, every source-path/history
point and actual write. Preserve “非 RAM 重载，目标原前值未知”; do not infer
target-before RAM, counterfactual input influence or guaranteed game results.

A missing plain card may be appended as `relation: condition`, null physical
flow qualification and empty `state_changes`, with its canonical support after
all old statements/state supports. Do not insert the store into old owners or
mechanic IDs. Keep old indices, objects, update counts, physical facts,
comparison-memory-source records, detailed graph edges and independent cards.
The certificate is the independent qualified association; no new action fact,
fake read or latest-writer relation is supplied by the reading layer.

Keep optional `comparison_stored_dependencies` distinct from unchanged
stored-result identity. A result can be written and then consumed by a later
AND/shift/arithmetic recipe before CMP. Equal sample values, including ADC #0,
do not make two original operations the same result identity.

Retain both paths and original history/value qualifications. The store path
is transport-only; the operand path uses the canonical per-output-byte
recipes. `transformation_path_indices` names original post-store operations
in comparison-to-source path order. Preserve word carry/borrow, shift
direction, permutations and input/operation widths; do not calculate new
native values or a forward execution schedule from the displayed list.
Require strictly reversed actual order for after-store transformations and
non-increasing actual order for each new transport prefix before rejoining
the stored identity path, all on the same original history chain. A valid
pre-store identity tail keeps its original pre-store history; it is not a
post-store operation. Reject future or internally out-of-order prefixes.

Read `已存结果参与运算：` beside the same exact condition and unverified caller
candidate. Its operators/widths/output-byte/path slots describe structural
consumption, not equality with the RAM write or Boolean influence. AND #0
can consume an operand with a constant output. Preserve “非 RAM 重载，目标原
前值未知” and never infer input sufficiency, a button count or victory.

Both certificate families share one scoped branch/flag/physical-write gate
and one missing-plain-condition fallback. Keep old identity packets/rows,
owners, support indices, counts, physical read/writer relationships and
Boolean input channels unchanged. Mixed identity/dependency byte slots can
appear in one condition card without being merged into one claim or creating
another card. Original replacement, branch/call/phase/frontier/root and game
scope boundaries remain in force.

Read `已存结果条件：` for a complete symbolic recipe of both original
comparison operands. Each named byte or word definition appears once, before
its consumers. Word operations retain all input bytes and explicit low/high
extraction and packing, including exchanged bytes. Only exact certificate
bytes from the same store event become historical stored-value aliases;
uncertified siblings retain their original reads or explicit unknown sources.
Literal constants come only from original constant nodes, never sampled
scalars or known-bit masks. Preserve native model, width, carry and decimal
mode, including unknown carry, NES binary arithmetic despite D, SFC BCD and
SBC's `1-C` borrow. Keep the original left/right order, unsigned predicates,
wrapped-subtraction sign and caller-selected branch qualification. Do not
simplify AND #0, replay CPU operations or interpret these aliases as current
RAM. This reading adds no statement, action, owner or verified game outcome.

Read `已存结果门控关联：` for independently scoped original local gate
certificates associated with the same exact historical store event. Navigation
uses original view positions and each view's own relation/qualification. A
plain guard view may hold a gate certificate without owning any physical
state-change members; this reading never expands that membership.

Only already admitted controls with their complete original region, witness
and frontier scope qualify. Input names come from that guard's exact read and
mask, preserving whole-byte null masks and caller/hardware qualifications;
other input/history records in its view supply no gate. Original packet
identity deduplicates navigation across views, while distinct packets and
same-cell store events remain distinct. A gate already shown in the current
view is not repeated. Missing qualified controls add no connection.

The adjacent stored-result expression and destination caller outcome keep
their independent evidence and qualifications. Several gates are not stated
as simultaneous requirements, guaranteed execution, button sufficiency or
necessity, or verified victory/loss. AND #0 still proves no input influence.
The connection adds no statement, action, owner member, update count, physical
flow, new CPU capability or expanded native-platform claim.

The following `玩法规则速览` presents the original `rule_summaries`. Each summary names one
exact `condition_ref` and retains its `condition`, `memory-flow` or
`state-update-chain` relation. Preserve the source's conditional-trace or
local-path last-writer qualification for flows and update chains; a direct
condition has a null qualification. Several independently qualified associations
can belong to the same condition.

The text groups the same exact `condition_ref` into one numbered `判断` within
that draft. Each `关联视图 N` still navigates to original `rule_summaries[N-1]`.
An existing update chain is displayed before memory-flow and direct condition
views. This reading order adds no execution order or evidence ranking. Preserve
each view's independent effects, qualification, missing inputs and candidate
meanings; do not union them into a new causal rule. Repeated CPU addresses and
different game scopes never substitute for the exact condition identity.

State cards and the verification checklist navigate to the same view and
canonical statement numbers. The six chapters keep each canonical statement in
full once. A rule part uses a canonical reference only when its explicitly linked
owner has the same complete text, basis, verification and provenance record.
Mixed caller paragraphs cannot replace separately labeled machine excerpts.
Text equality alone, shared addresses and overlapping references supply no such
ownership. Keep unresolved meanings and the structured fact lists intact.

Use optional `guard_continuations` only as adjacent condition path-order
witnesses. Preserve the exact original outcome endpoints, corridor point IDs,
ordered transfer references and any source-proven call contexts. Distinguish
`conditional-trace-path-order` from `local-discovery-path-order`; neither is an
observation of play. Canonical path statements and their summary excerpts keep
the same typed `guard_path` identity, and graph `guard-continuation` links join
the exact condition nodes. Read “先检查状态，随后检查输入” as historical order on
that retained path. It does not make earlier state values current, imply
simultaneous truth, expand direct `effects`, or prove an action is unavailable
in other states. Both endpoints and all corridor points must stay in the
selected game scope. Never import another entry's meanings or move a candidate
outcome from its exact original condition. Independent entries, joins, cycles,
phase boundaries and unproved calls leave this relationship unknown.

Use optional `guard_effect_controls` as positive local discovery certificates,
separate from path history. Preserve the original `guard_edge_ref`,
`opposite_edge_ref`, `effect_point_id` and
`qualification: "local-discovery-rom-outcome-gate"`. Read the claim only in the
complete local prefix **before the first shared ROM-code frontier**: only the
selected side can reach that original update candidate instruction there.
The whole predicate can still be followed by conditions that prevent the
instruction. Do not turn this into guaranteed execution, a sufficient or
necessary single-button effect, global exclusion of the other arm, or a proved
progression/win/loss condition. Omission leaves a specific unknown.

Keep `region_point_ids`, `boundary_point_ids`, `boundary_transfer_refs`, original-event
`witness_point_ids`, ordered `witness_transfer_refs`, `transfer_refs` and
`source_refs`. A private conservative comparison of source instruction addresses
and ROM file-offset sequences only supplies shared-site cuts or vetoes. It
never merges state IDs, equal-valued writes or register/mode facts. The positive
witness still follows actual original IDs; a shared store cloned under both
outcomes is not an exclusive inner-arm effect.

The two boundary arrays can individually be empty, but at least one boundary
must remain. A code-only boundary transfer resolves to an original
`control_target_frontiers` certificate with qualification
`local-discovery-rom-code-target`, edge/source point, native model, ROM CPU
address, complete file-offset sequence, candidate point IDs and proof refs.
It qualifies an immutable NES code entry while leaving the original direct
edge's event target unresolved. Do not choose one candidate, follow its values
or memory history, execute its instruction, or add its ID to game reachability.
Candidate states cannot provide another scope's variables, labels or outcomes.
The canonical admission owns source/candidate qualification; neither display
text nor an unresolved-reason string supplies it.

Require both original source-qualified guard outcomes and complete interior
ROM control. Independent entries, external bypasses, unproved calls, phases,
unresolved paths before the cut, unowned gaps and internal cycles cannot supply this proof.
A known common ROM entry or coverage boundary can end the prefix; do not include
that boundary instruction's execution. Trace-selected branches do not establish
the opposite outcome. NES discovery retains an explicit native operation, and
SFC canonical `jump` for BRA/BRL comes from the original decoded non-indirect
single-target branch structure, never from display text. Raw native records
remain available.

Resolve graph `effect-control` links into the original condition and existing
effect nodes. Canonical statements and summary `inputs_and_guards` parts retain
the same typed `effect_control` identity of guard, effect and qualification;
`guard_path` remains separately typed history. Only original effect-owning views
and the same guard's plain condition view receive this attachment. It cannot
extend `conditional_rules[].effects`, propagate new membership through another
gate, or add an update, read or write. Preserve possible/unknown/unclassified
write facts and original values; a reachable candidate is not a definite write
or a new `state_changes` item. The guide's `局部 ROM 门控` line retains these
limits. Require all original guard/effect, region, witness and boundary points
inside the game scope. For code-only cuts, require the original canonical
certificate and all its proof refs in the packet, with the edge's source point
inside the scoped region; candidate target IDs do not satisfy this requirement.
Separately retain actual-read scope, exact masks and
point-specific labels. Caller meanings and candidate outcomes stay unverified.

Read `inputs_and_guards`, `state_changes`, the current or later `condition`,
`candidate_results` and `boundaries` as separate parts. Preserve exact input
masks, source reads, operation widths, physical phases and write certainty.
Read each machine state-change part's retained operand and write values before
assigning a gameplay meaning. Only an explicit same-cell operand of a definite
RMW result is a target operation-before value. A port's different source cell
stays an actual operand; stores, missing operands, unknown values and partial
bits do not supply a destination old value. Complete word results require known,
definite final store/RMW-result bytes with explicit low/high positions.
Caller target and actual-operand labels stay in separate unverified parts.
Wrapping decrement `$00` to `$FF` is not itself a loss, and writing zero is not
itself a reset or restart.
Use only the admitted rule/read relationship when including a packed-bit or
two-input function; sharing a RAM cell cannot assign it to another condition.
Keep candidate outcomes on their actual followed conditional edge. Empty parts
remain explicit unknowns. Do not turn the list into serial execution steps,
require every listed guard to hold simultaneously, or infer a player action
from its display position.

Direct input parts keep the actual original read, its source-byte mask and
operand role, including comparison left/right operands, a tested result source
or bit-test input/operand. Distinguish current-condition inputs from those of
already retained path conditions, and require the input source point to remain
inside the game scope. A direct condition card can also retain register-input
notes for the exact operations in its `effects`. Attribute those notes to the
consuming update; do not promote an A operand into the branch trigger or claim
that input consumption proves a changed output.

Use the exact original read and source-byte mask when naming an input. A label
for another mask, including an unspecified mask, does not name this use.
Packed-bit, two-read and input/result summaries preserve that source identity
independently of target-bit and logical operation-byte coordinates. XBA can move
the result to a high logical byte without changing the source register byte or
its mask. Keep conditional NES sample names under their retained controller
model and caller action names under their unverified caller basis.

Resolve each part's nonempty `statement_indices` against the same draft's
canonical `statements`. Its source references, annotation IDs and mechanic node
IDs must be supported by those selected statements, and the condition part
must include its own `condition_ref`. Keep each part's `basis` and
`verification` separately from the overall supporting paragraph: a mixed caller
and machine paragraph can support separate qualified parts. A
`static-derivation` part uses `machine-evidence` and has no caller annotations;
caller interpretations and hardware-layout hypotheses use
`unverified-meaning`.

An SFC layout excerpt in `inputs_and_guards` belongs to one admitted input use
and its exact `[read, source-byte mask]`; it remains a separate
`hardware-layout-hypothesis` / `unverified-meaning` part. Its source references
and nodes must retain that use's proof and the layout descriptor. The supporting
canonical layout statement can aggregate several uses of the same read/mask
pair, but its unrelated condition references must not become the excerpt's
proof. Preserve that complete canonical statement for detailed inspection.
These excerpts do not change raw input values or `button_mapping`, identify an
observed physical press, or supply a missing machine input-to-condition link.

Use the generated statement or part's structured
`input_layout: { layout, access_ref, mask }` as the layout-use identity.
`layout` is `snes-standard-controller-auto`; `mask` retains source-byte bits,
with `null` identifying a whole-byte use. The excerpt and its canonical support
must match all three fields even when their proof also contains other reads.
Do not choose a layout by proof-reference membership, rendered text or array
order. Other facts omit this field, and the wire field remains optional for
compatibility with earlier statements.

For illustration only, a record can read:

```text
输入与路径条件：【机器推导】已保留路径条件的输入读取以来源字节掩码 $10 参与比较；完整按键作用未知。
输入与路径条件：【硬件布局假设（待验证）】该读取采用标准手柄格式时，$10 可能对应 R；设备及读取完成情况未验证。
状态变化：【机器推导】所列 RAM 操作在保留的局部路径中为一次 8 位递增。
后续判断：【机器推导】保留的比较用值等于 1。
候选结果：【调用者解释（待验证）】调用者将此条件解释为候选进程推进。
关联边界：其他运算输入和未覆盖路径尚待核查。
```

This format example is not an identified game's rule or an observation. A
direct condition uses `当前判断`; a flow or update chain uses `后续判断`. No
summaries means that the selected scope lacks enough retained association
evidence. Summaries do not establish a game inventory, a verified core loop or
whole-game completeness, and do not replace the detailed chapters or coverage.

Use each draft's `state_summaries` and the Chinese `状态变量速览` between the rule
overview and detailed chapters to investigate a state cell's machine role.
Its exact `space` and `address` identify a physical cell, while `semantic_role`
remains `null`. Resolve `read_refs`, `write_refs` and `operation_point_ids` in the
original records. Keep this scope-specific index distinct from the report's
global `state_variables`. The machine overview distinguishes actual operand and
write-target roles and displays retained values or unknowns, widths, byte
positions, write certainty and intermediate/result phases. Its read/write totals
count physical data events; a dummy write is not another increment, and a byte
of a 16-bit operation is not an independent counter. Preserve the original
operation records when investigating those details.

Read `condition_uses` with its original condition reference, analysis point,
operand role, mask, byte position and supporting references. An `actual-read`
must name a retained local read; `value-equivalent` can have a null access
reference and does not establish a physical read. Resolve the state's
`statement_indices` to its pure machine state overview, whose source references
support the access inventory and condition uses.

Follow each `related_rules.rule_summary_index` only into the same draft. Keep
`tested-value`, `guard-value`, `write-target`, `update-operand` and `value-source` roles distinct.
Reuse that rule summary's already proved input relations and separately
qualified candidate outcomes rather than deriving another link through the
common cell. An old input copy in the cell inventory cannot supply a later
condition's input after an overwrite; an operation's read cell and write target
can differ. These lists identify existing associations, not a lifetime data-flow
proof or a complete execution order.

`meanings` references the exact standalone caller state statement and annotation
with the caller's original `at_point_ids`. Preserve that point qualification
when the same physical cell has different proposed uses. Do not promote a label
into a global score, life or phase interpretation. Keep machine statements,
caller meanings and association `boundaries` separate; an empty state overview
or an unexplained cell remains a specific investigation gap.

Use each draft's required `verification_tasks` and Chinese `待核查清单` as the
next question ledger.
Every task retains `status: "unverified"`, a concrete `question`, a
`suggested_check` and original `source_refs`. Resolve its `statement_indices`,
`rule_summary_indices` and `state_summary_indices` within that same draft. These
are existing support/navigation indices, not new causal relationships or
observations of a completed check.

Keep the typed `target` exact: `control-meaning` names the caller annotation,
original input `access_ref` and source-byte `mask`; `state-meaning` names the
caller annotation, physical cell and original `at_point_ids`;
`outcome-meaning` names the caller annotation, original conditional `edge_ref`
and outcome `kind`. `controller-layout` names its canonical
`statement_index`; resolve that statement's exact `input_layout` and verify its stated device,
automatic-read and protocol prerequisites. `rule-behavior` names one exact
`rule_summary_index`; check that retained condition/update association under its
source assumptions before claiming a gameplay rule.

A caller question can remain unlinked, with empty rule/state navigation arrays
and its original canonical caller statement as support. Preserve that question
when an older actual read lies outside the selected scope; do not fabricate a
local read or state cell to attach it.

Use the proposed check to gather additional evidence without treating a caller
label as a machine fact, a layout as a physical press, or a local relation as
complete game behavior. Generation performs no check and verifies no meaning.
The task remains unverified in this report. An empty task list does not establish
that the game is understood; preserve the original `unresolved_questions`,
coverage and whole-game limitations alongside it.

Read the unchanged six `sections` in objective,
controls, state, related-rule, progression and win/loss order. Resolve
`statement_indices` and `question_indices` against that draft's canonical arrays;
do not copy or reinterpret the same fact as a new observation. Retain each
statement's source references, graph nodes, annotations, basis and verification.
Machine evidence, caller descriptions and hardware-layout hypotheses remain
distinct even when they occur in one chapter.

Use draft-local `coverage` when identifying a game's blocked paths. Owned gaps
from another game's scope do not belong to this scope. Keep unassigned frontier
and pending references as unknown ownership, and inspect unresolved transfers
whose source point is in the scope even when their target is unknown. A proved
input-to-RAM copy can exist without a proved input-to-condition chain; report
the latter gap precisely rather than saying no input source was found. Empty
chapters identify missing evidence, not nonexistent mechanics. Clean local
coverage does not make `whole_game_rules_complete` true.

Lead with how to play, then attach the evidence. For each identified game report:

1. Identity, menu/entry selection, ROM revision and modes investigated.
2. Objective and the main play loop in player-facing language.
3. Controls and action timing, with unknown mappings explicitly marked.
4. Core mechanics, important resources, scoring and relevant formulas.
5. Level/turn progression, victory, failure and restart conditions.
6. A rule-to-evidence table: claim, conditions, code/data locations, Evidence ID,
   evidence type and any remaining uncertainty.

Distinguish source-derived rules, runtime observations, tentative interpretations
and unknowns. Do not fill gaps with rules from a similarly named game or another
ROM revision. Put assembly details in supporting notes rather than making them
the player's explanation.

Maintain a collection coverage table listing each known selection, whether its
rules are explained, and its unresolved questions. Worklist exhaustion, a high
decoded-byte count or passing engine tests does not complete that table. Before
finishing, check the original gameplay questions against the report and continue
with the highest-impact missing rule or game. State missing evidence precisely;
do not claim that every game is understood while required entries or mechanics
remain unverified.
