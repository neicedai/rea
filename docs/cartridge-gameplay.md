# Gameplay clues from NES and SFC analysis

`analyze_cartridge_gameplay` turns completed `discover_nes_code`,
`discover_snes_code` or `trace_nes_code` Evidence into a report of gameplay
investigation clues. It reuses the original ROM identity, conditional graph or
trace sample, and source references.
It does not open or execute the ROM, start a provider or repeat code discovery.

The report includes entry points, controller-register read candidates, unnamed
RAM state variables, concrete state changes, conditional machine-state changes, a mechanic graph and
gameplay explanation drafts.
Each clue cites the original instruction, analysis or state, memory access and
control-flow edge. Original bank/context distinctions, unknown values, excluded
edges, pending work and unresolved boundaries remain explicit.

## Compare two conditional NES scenarios

`compare_cartridge_gameplay` compares two completed `trace_nes_code` Evidence
records from the same full NES ROM SHA-256. Supply `left` and `right` as complete
inline Evidence or exact same-session retained references. The CLI accepts the
same paired JSON through `rea compare-cartridge-gameplay comparison.json`; a
standalone CLI request needs inline Evidence because it has no retained MCP
session. This operation reuses the selected records without reading or executing
a ROM or creating another trace. Discovery Evidence, including SFC discovery,
is not a comparison source.

Each source must authenticate its own original path, format and digest. Two
copies of the same ROM can have different paths. The report preserves both paths,
Evidence IDs, providers, original parameters, branch-choice consumption and stop
coverage. Its `assumptions.differences` keeps exact parameter paths and values,
including the distinction between an omitted member and an explicit `null`.
The `basis` distinguishes identical assumptions, controller-button-only changes,
mixed assumptions and unknown comparability. A different CPU, RAM, mapper,
controller protocol or caller branch choice must not be described as an isolated
button experiment.
Where the source producer retains an original initial-state snapshot, the
comparison checks it against that source's supplied parameters. A missing or
contradictory selected snapshot makes comparability unknown; initialized and
final device states are not substituted for the original snapshot.

`paired_events` follows an identical ordered original-ROM instruction prefix.
Instruction pairing requires the CPU address, bytes and original ROM byte
offsets; trace-local indices or a shared CPU address do not identify the same
instruction across banks. Paired accesses retain their original values and
partial bits, common known bits, differing known bits and each read's qualified
controller binding. Paired branches keep source-derived outcomes separate from
caller-selected outcomes. Alignment stops at changed instruction identity or
continuation, unavailable source, an interrupt or committed OAM/DMC DMA boundary, or unsupported code
source such as RAM code. A later common address does not restart alignment.

After that boundary, `suffixes.left` and `suffixes.right` retain separate state
effects, inputs, branches and frontiers. These are conditional retained tails,
not final RAM images or proof that a missing operation cannot happen. For
example, under otherwise matching caller assumptions, one trace can retain an
A sample of 1, a different branch outcome and a RAM increment from 2 to 3,
while the other trace skips that retained increment. This gives a concrete
modeled contrast to investigate; it does not identify the increment as scoring,
prove a physical press or verify victory. `physical_gameplay_observed` and
`whole_game_rules_complete` remain `false`.

All JSON pointers remain relative to their selected source Evidence. Keep the
left/right role and its `scenarios` Evidence ID when citing a paired event or
suffix; an identically spelled pointer on the other side can name another
instruction. Comparison Evidence links both original records, and its
`summary_text` retains the same qualifications as the structured result.

### Connect the comparison to a selected game

Optional `games` explicitly pairs the caller's game scopes:

```json
{
  "games": [
    {
      "id": "selected-mode",
      "title": "Caller-selected game or mode",
      "left": {
        "entry_point_ids": ["nes-trace:0"],
        "controls": [],
        "variables": [],
        "outcomes": [],
        "objective": null
      },
      "right": {
        "entry_point_ids": ["nes-trace:0"],
        "controls": [],
        "variables": [],
        "outcomes": [],
        "objective": null
      }
    }
  ]
}
```

Add this option beside the required `left` and `right` Evidence inputs. The pair's
`id` and `title` are shared caller descriptions; each side independently supplies
the existing gameplay scope and annotation fields. Every entry, control read,
point-qualified variable and followed outcome edge is validated against that
side's original source. Equal pointer strings, addresses or labels never borrow
the other side's facts, and matching game names do not independently verify that
the two scopes are the same game or mode.

Each output `game_drafts` row contains canonical `left.draft` and `right.draft`
explanations, including the existing rules, state summaries and unverified
verification tasks. Their statements, source pointers, graph-node names and
indices remain local to that side and its `source_evidence_id`. The comparison
returns these drafts without copying two additional raw mechanic graphs.
`left.comparison` and `right.comparison` select the exact existing
`paired_event_indices` and `suffix_point_indices`, `suffix_effect_indices`,
`suffix_input_indices` and `suffix_branch_indices` within each selected scope.
The per-game `draft_text` presents the scoped contrast with the original caller
meanings and coverage qualifications.

Optional `rule_contrasts` connects an original paired branch event to each
side's exact canonical rule summaries. Every record retains its
`paired_event_index`; an admitted side names the original `condition_ref` and
`point_id`, all corresponding `rule_summary_indices`, the existing related
`state_summary_indices`, and `verification_task_indices` owned by those rules.
These indices belong only to that side's canonical draft. State links navigate
existing physical-cell inventories and their original rule roles; they do not
assign gameplay meanings or align individual RAM effects across scenarios.

The Chinese `规则对照` places each side's already qualified input/guard,
state-change, condition and candidate-result parts together. It retains the
source-condition versus caller-branch-choice basis. `outcome_comparison` compares
selected branches only when both original conditions are admitted in their
selected scopes. A null side or null comparison leaves that relationship
unknown; a condition outside one selected scope does not borrow that side's
explanation. Empty contrast inventories are omitted, with no invented default.

This overview uses the existing global common prefix. It never joins suffix
conditions by an equal address or source-pointer spelling. A condition's rules
may retain that side's subsequent state changes, with their original source
qualifications, but those changes are not paired RAM effects. Equal selected
branches need not have equal inputs or updates, and different selected branches
do not prove a physical button caused the difference. Mixed or unknown source
assumptions retain their original limitations. Later threshold or victory
candidates stay on their own original conditions rather than being imported
into an earlier paired branch.

Read a candidate outcome alongside its original condition and supporting rules;
the comparison does not promote its meaning to verified. If a threshold or
candidate win appears only in the left retained tail, the right side's missing
record does not mean a loss or prove that the action cannot occur. Callers can
give different point-qualified meanings on each side without merging them by
address or annotation ID. Every paired game remains `caller-defined` and
`unverified`.

Omitting `games` keeps this optional explanation work and `game_drafts` absent.
An explicit `games: []` requests no paired drafts and returns `game_drafts: []`;
the explicit empty option remains in Evidence parameters. Nonempty game pairs
make the aggregate Evidence confidence `inferred` because the game identity and
meanings are caller interpretations. The underlying machine comparison facts
retain their existing qualifications.

## Read a scoped gameplay draft

Each game draft organizes its explanation into six `sections`: objective,
controls, state, related rules, progression, and win/loss. A section's
`statement_indices` and `question_indices` refer to the draft's original
`statements` and `unresolved_questions` arrays. The section is a reading order,
not a second copy of the facts. Source references, graph nodes, caller annotation
IDs, `basis` and `verification` remain on the canonical statements.

The Chinese `draft_text` places a `玩法导读` and `玩法规则速览` before these detailed chapters
and shows missing evidence in the selected scope. An empty objective or win/loss chapter does not infer a goal
from a write or program stop. A proved input-to-RAM copy remains a useful source
link even when no later condition is connected; conversely, a caller's control
description or a hardware-layout hypothesis does not prove an input-to-condition
chain. Machine derivations, caller interpretations and hardware hypotheses keep
their separate qualifications when displayed together.

Each draft's `coverage` keeps `source_status`, the stop/frontier and pending
references owned by points in that scope, and its `unresolved_transfer_refs`.
`unassigned_frontier_refs` and `unassigned_pending_refs` retain source gaps whose
point ownership could not be established. They remain unknown, rather than being
silently assigned to one game or removed. A gap proved to belong only to another
game's scope does not become a local gap in this draft. The report's original
source coverage remains available. A stop record requires checking its reason;
it does not itself establish missing execution or a victory. These local lists
describe the examined scope, not the entire cartridge. Empty local lists do not
establish whole-game rules:
`whole_game_rules_complete` remains `false`.

### Read the gameplay guide

The leading `玩法导读` is a reading projection of the original scoped
rule-summary owners, not a new serialized fact list or causal chain. It uses
their exact input reads, masks and retained condition contexts, and formats only
the typed effects, values and comparisons explicitly owned by each view. It
separates physical RAM writes from actual value reads, register computation and
comparison consumption. Stores acquire no old value, dummy writes are not
presented as updates, and comparison records acquire no result or writeback.
Native byte values, unknowns, widths, carry/decimal context and write certainty
keep their original qualifications; point-specific caller labels remain
unverified.

An eligible view now starts with `候选动作摘要`, ahead of its complete input,
history, RAM, value and result details. This is a reading projection of that
single owner's original `state_changes`, not a new action fact. It lists each
scoped original RAM effect once by its exact point ID, retaining width,
physical write phase, value knowledge and certainty. Equal addresses, labels
or values do not merge different events or views. Word bytes remain parts of
one original effect; dummy bus writes do not create another action item.
Possible, unknown and unclassified writes remain qualified candidates, not
definite final updates. Pure loads, comparisons, logical/register results and
dummy-only records with no eligible RAM data write produce no action item;
their existing detailed views remain available. Absence is not evidence that
the game has no action.

An item's local conditions come only from already admitted `effect_control`
packets for that same original effect object. They remain separate local
predicates, not a conjunction of simultaneous or necessary button/state
conditions and not a guarantee of execution. Historical records and other
inputs in the same view do not supply missing prerequisites. Certificates do
not expand the owner's original state-change membership merely to populate the
summary. Point-specific caller control and state names stay unverified.

The final `同视图判断` is the owner's original scoped predicate. It does not
claim that every listed update supplied the tested value, happened before that
condition, or caused a candidate result. Caller results remain attached to the
same original condition and are still unverified. The summary introduces no
canonical action/state record, read, write, causal relationship or update
count. The complete guide text, facts, original ordering and navigation indices
remain available below it.

Each relation keeps its own scope and last-writer qualification, original
`关联视图 N` and `原始说明 N` navigation. Historical conditions describe retained
path records, not conditions proved simultaneous, persistent or necessary for
an action. Sharing an address or value does not join views or restore omitted
sources. The guide leaves `rule_summaries`, `state_summaries`,
`verification_tasks`, complete canonical statements and six detailed `sections`
intact below it. Missing input, update, threshold or candidate evidence remains
unknown. Caller outcomes and hardware-layout meanings still need verification;
the guide does not infer a core gameplay loop, a victory or a commercial game's
meaning from the available code relationships.

### Follow a RAM write into an exact comparison input

Optional `comparison_memory_sources` contains positive structural numeric-source
witnesses, derived once from the admitted value provenance and physical memory
flows. Each record names its `comparison_id`, `role` (`lhs`/`rhs`) and
`operand_byte_position`, plus the original `operand_source` node/output byte.
Its ordered `value_path` runs from that selected operand byte to an actual RAM
byte read. `read_ref`/`read_point_id`, `effect_point_id`, `write_ref` and nullable
`write_byte_position` bind that read to its exact last final definite writer.
A null write coordinate remains unspecified; it is not guessed from an address.
`qualification` retains the numeric-provenance boundary separately from
`memory_qualification`, and `source_refs` retain the original proof without
copying native values or flags.

The producer follows numeric recipes only. It stops at the first actual RAM
read and that read's admitted last writer; it does not continue through an
RMW operation-before read to label an older seed as the comparison's direct
source. Word output/input coordinates use the original typed byte rules,
including carry/borrow and shift direction, rather than treating every word
input as a source of every output byte. The derivation computes no new native
value. Index/pointer address selection is a separate relationship and supplies
no numeric witness merely because it selects the ROM value being compared.
Missing identity, unknown sources, cycles and unsupported physical continuity
leave absent witnesses. Equal values or later same-cell writes cannot replace
the original read/writer pair.

Within `候选动作摘要`, `比较输入来源：` lines consume these certificates for the
same original effect already owned by that view. The comparison must be bound
by a `comparison_id` value condition at that exact branch and flag; every
comparison, value-path node, read, write and branch must remain in scope. The
lines preserve side and byte coordinates, point-qualified caller labels and
both provenance qualifications. A bound comparison with no scoped certificate
for an item explicitly retains unknown. A load/result flag or other
non-comparison condition acquires no invented comparison line. Absence alone
does not prove that an update is address-only.

This is structural consumption along the retained numeric recipe, not proof
that changing the RAM byte changes the comparison, an input bit's influence or
a victory condition. `同视图判断` and unverified candidate meanings keep their
original limits. The new report array and reading lines do not expand owner
members, state changes, guards, input masks, update counts, canonical statements
or their indices. Existing graph operand/read/write edges remain available;
no separate action-fact layer or graph shortcut supplies another interpretation.

### Read a condition on the original RAM value

An eligible `候选动作摘要` can add one `变量条件：` line immediately before
its unchanged `同视图判断`. This is a typed reading projection of the original
branch/flag `comparison_id` binding, not another report fact or action record.
For example, it can say that an originally read RAM value equals 2 along the
retained branch exit. It labels the variable at that actual read point, not at
the writer, the later branch or a later same-cell replacement.

A RAM operand requires complete 8- or 16-bit `comparison_memory_sources`
coverage whose byte paths preserve identity through reads and transports only.
All original comparison, branch, path, read and write points must remain in
scope, and each writer must already belong to the same original owner. Native
unknown values can retain complete read identity; unknown values do not become
known merely because an exit was selected. Arithmetic, masks, partial byte
coverage, unknown identities and selected ROM data do not qualify as an
unchanged RAM value reaching a threshold. An unqualified side remains the
original left/right comparison value; if no complete RAM side qualifies, the
additional line is omitted and the original detailed judgment remains.

Word rendering preserves operand low/high slots. A qualified same-instruction
word read is displayed as a RAM read value with separate low-byte and high-byte
labels. A label on one byte does not name the entire word. Reversed bytes,
noncontiguous cells or separate read points, and mixed RAM/constant bytes are displayed as
an explicit low/high combination, without pretending they are one variable
read. Constants require an original constant/transport recipe; a fully known
RAM sample or evaluated right-side operand is not a constant threshold.

The original left/right direction, equality and unsigned comparison semantics
remain intact, including when both sides are RAM values. A subtraction-sign
condition retains the original width's wrapped subtraction and sign-bit test;
it is not rendered as signed less-than. Caller-selected branch exits keep
their explicit assumption, and caller variable meanings stay unverified. The
line qualifies this original exit only: it does not combine local gates into
simultaneous prerequisites, guarantee an update, prove Boolean influence or
verify a game result. Original owner membership, inputs, guards, update counts,
statements, indices, detailed guide and candidate-result qualifications remain
unchanged.

### Substitute original update bytes into that condition

An eligible original update item can add one `条件代入：` line. It applies the
same retained comparison condition to that effect's original operand bytes and
final result bytes, reporting whether each substitution satisfies the condition.
For example, original operand bytes may substitute to “不满足” and result bytes
to “满足”. This is a derived reading view, not an observation that the branch
ran before and after the update. It introduces no report field, canonical
statement, action fact, update count or owner member.

The comparison must retain a complete identity expression with all of its RAM
bytes supplied by that same original effect, and the opposite operand must be
an original constant recipe. Two dynamic sides, several effect writers, opaque
or transformed paths and incomplete identities do not acquire the line. The
original operand slots map explicitly to final write references and original
write-byte coordinates. Byte permutations such as XBA, a selected high byte or
a RAM/constant tuple keep that mapping; comparison width can differ from the
producing operation width. The line therefore describes bytes arranged as the
original comparison input, not the effect's whole word. Bus-write order and
matching sample values cannot replace byte identity.

An operation-before value requires the same effect's actual, scoped operand
read at the matching write coordinate and physical target. An operand read
from another cell is not the target's previous value. A store has no implied
target-before read: its before substitution stays unknown even when the result
substitution can be computed. Dummy writes are excluded, and no earlier flow
is searched to invent a missing before value. Unknown scalar bytes remain
unknown; bit masks or a selected branch do not fill them in. Missing values
or coordinates retain their explicit reason instead of becoming “不满足”.

Only the retained predicate is evaluated; the producing CPU instruction is
not replayed. Original lhs/rhs direction, unsigned comparison or wrapped
subtraction-sign semantics and caller-choice assumptions remain intact. Native
values, flags and branch outcomes are unchanged by this mathematical result.
Each view computes its projection once and associates lines by exact original
effect object. Existing read-point labels, local gates, candidates, detailed
text and indices retain their own boundaries. A changed substitution result
does not prove an input is sufficient, a number of button presses, guaranteed
execution or a win/loss rule.

### Retain SFC A byte sources across status-width changes

Supported local SFC histories retain A's original numeric byte identities
through decoded REP/SEP instructions. Entering 8-bit accumulator mode keeps
the physical hidden A high byte; returning to 16-bit mode reuses its original
source rather than assuming zero. Ordinary memory INC/DEC/ASL/LSR/ROL/ROR do
not replace A: its untouched numeric bytes can also remain connected through
these instructions. The untouched high A byte of supported byte ADC/SBC keeps
its numeric source. This repair does not replay CPU operations or recompute
native values, flags, RAM reads or writes.

For example, an 8-bit RAM INC result can remain the low byte of a later 16-bit
comparison after a real hidden-high literal survives SEP/REP. Existing
`comparison_memory_sources`, variable-condition tuples and condition
substitution views expose that relationship with an 8-bit operation and a
16-bit comparison input. It remains a low/high combination, not a 16-bit RAM
read. A low byte equal to 2 does not establish equality with $0002: a retained
$A5 high byte makes the value $A502 and keeps the original false equality
outcome when compared with $0002.

Numeric source identity and Boolean input influence remain separate. The
original opaque Boolean expressions/copy boundaries, condition subjects and
input-bit/pair proofs are not extended merely because numeric provenance is
restored. A known scalar or bit mask cannot manufacture the source identity
of an opaque high byte, and entering a wider index mode does not restore X/Y
high bytes cleared by narrowing. Calls, original value frontiers, phase and
independent-entry boundaries still cut unsupported histories. Every retained
source point must remain in the selected game scope; caller variable labels
still name the actual original read point. No new schema, reading layer or
gameplay meaning is introduced, and candidate outcomes remain unverified.

### Follow a stored register result directly into a comparison

Optional `comparison_stored_results` records a different relationship from a
RAM reload. Code such as `LDA counter; ADC #1; STA counter; CMP #limit` can
compare the register result directly after storing it. A positive certificate
binds the original `comparison_id`/`comparison_point_id`, operand side and byte
slot to one exact `effect_point_id`, `write_ref` and write-byte slot. The
`operand_source` and `stored_source` paths end at the same original
`shared_source` byte through transports only. Actual reads, operations and
literals remain distinct source events; equal sampled numbers do not establish
identity. Native values and flags are not copied into the certificate.

`history.point_ids` and `history.transfer_refs` retain a unique directed
sequential history from that store to that comparison. Value `qualification`
stays separate from `order_qualification`: conditional NES tracing or local
SFC discovery qualifies the corresponding history. A shared value ancestor
alone does not prove order. Branches, joins, calls, stack/device/phase work,
independent entries, incomplete coverage and unresolved or cyclic history
retain their boundaries. Missing certificates remain unknown. Independent
same-cell stores each keep their own event; no latest writer is selected for
a comparison that never reloads RAM. Word bytes keep exact source/output slots
even when their values are identical.

An original condition card can display `已存结果比较：`, naming the original
store point, actual write-point label and byte/value knowledge, then the CMP
side/byte and that exit's retained typed condition. The card's existing caller
candidate results remain tied to the same exact exit and unverified. Every
branch, comparison, original byte-path point, history point and actual write
must stay in the game scope. The line explicitly preserves “非 RAM 重载，目标原
前值未知”; it proves neither a target-before value nor that changing the RAM
target changes the register comparison.

If no original plain condition card exists, a fully scoped certificate can
append an empty-state-change condition context. Its new canonical support and
owner come after all prior statements and owners, including the original state
overview supports. Previous objects, indices and members are retained. Existing
cards receive only the independent certificate line; the store is not inserted
into their `state_changes` or mechanic IDs. Update counts, source facts, older
comparison-memory-source records and graph value-write/operand edges remain
intact. This association is not an additional action fact, a RAM read, Boolean
input influence, guaranteed execution or a verified game outcome.

### Follow later processing of a stored result

Optional `comparison_stored_dependencies` is separate from unchanged stored
result identity. Code may write a result, then apply AND, a shift or another
arithmetic operation before CMP. Its comparison input structurally consumes
the earlier stored register result, but is not necessarily the same value.
Even `ADC #0` remains a distinct original operation; matching sampled numbers
do not turn it into a transport-only identity certificate.

The dependency packet retains the original stored-result coordinates, two
paths, history and numeric/order qualifications. `store_path` remains
transport-only. Adjacent `operand_path` steps follow the canonical numeric
recipe for that selected output byte, and `transformation_path_indices`
identifies at least one original operation after the store and before CMP.
Those indices follow the path from comparison input back toward its source;
they are not a new forward execution schedule. Word carry/borrow, shift
direction, byte permutations and differing input/operation widths preserve
their original byte coordinates. No CPU values or flags are recalculated.

After-store transformations must move strictly backward along the same
original history in that backtrace. Each new transport-prefix step before
rejoining the stored identity path also needs non-increasing actual order on
that chain. An identity tail before the store can use its original pre-store
history, but is not a post-store transformation. Future or internally
out-of-order prefixes do not acquire the relation.

The same exact condition card can add `已存结果参与运算：`, displaying scoped
canonical operators, widths and path/output slots before the original exit
condition and its unverified caller candidate. It explicitly states that
structural consumption neither makes the comparison input equal to the RAM
write nor proves that the output depends on that input. AND #0 is an example:
the recipe consumes an operand while producing a constant output. This is not
a counterfactual input-impact, guaranteed-action or game-result proof.

Identity and dependency share the same branch/flag, original physical write,
path/history scope and condition-context admission. A missing plain card is
created at most once per exact condition, even when both certificate types are
present. Old identity rows and packet fields stay unchanged; no store is
inserted into prior owners, and no second action/card/support layer is added.
The relation is still not a RAM reload or a target-before observation. Unknown
sources, independent/equal-valued replacements, unrelated branches, calls,
phases and omitted points retain their original boundaries. Existing physical
read/last-writer associations, Boolean input proofs, native facts, update
counts, canonical indices and candidate qualifications remain intact.

### Read per-game gameplay flow drafts

A leading `玩法流程草稿` section organizes the retained evidence into numbered
reading cards. A card keeps one exact original RAM effect, its original
comparison when present, branch point and tested flag. Each actual retained exit has its own condition,
original numeric/order qualifications, evidence navigation and exact-edge
unverified caller outcome. A missing exit is not filled in; C/N/Z tests and
same-address events are not merged.

Local input/mode gate certificates stay separate reachability clues. Historical
records use actual write-point labels and explicit byte positions, with unknown
meanings left unknown. Simple eight-bit saved bytes with original literal AND
masks and literal comparisons can be read directly; consecutive masks retain
their original order and AND0 is not simplified. A certified selected byte from
a word store still names only that historical byte. Complex word, carry,
decimal, permutation or dynamic-input recipes retain the original condition
and navigation to their full typed expressions.

These cards are reading organization, not an execution schedule, current RAM,
observed play, simultaneous input requirements, action counts or verified
victory/loss. Native scope/frontier limits and whole-byte mask identities remain
in force. The complete original guide and canonical report stay below unchanged;
no statement, owner member, action fact, schema field or provider support is added.

Cards also retain qualified physical sources already present in the report.
`comparison_memory_sources` can connect an exact final write to the original
RAM read supplying a comparison byte. Conditions without a numeric comparison
can use their retained actual-read subjects and a qualified last-writer flow.
An admitted `memory_result` can instead bind an official memory INC/DEC or
shift/rotate directly to its native flag condition, without inventing a RAM
reload, register result or CMP. These routes stay distinct from a stored
register-result recipe. Complex or partial operands retain their original
predicate rather than becoming an unchanged RAM threshold.

The supplier is the original certified write event, including when a later
load reads another RAM cell or a same-valued writer replaces an earlier one.
NES dummy writes cannot become result writes; SFC word slots follow the
original logical byte positions even when the high byte was physically written
first. Complete qualified joins retain their original proof; a convenient
predecessor is not selected. A direct flag condition can still belong to an
earlier RMW after an unrelated flag-preserving store, without describing RAM's
current value. Missing source, write certainty, read identity, native flag or
scope remains unknown. These links establish neither Boolean influence nor
that the update caused a candidate game outcome.

### Read the original update process

An eligible card's `原更新过程` describes the same original effect. A physical
read-modify-write keeps its retained operand reads, final result writes and
logical byte positions, including INC/DEC, shifts/rotates and admitted TSB/TRB
write phases. An actual before-to-result pair is named as the target's old
value only when both accesses name that same physical cell. An operand read
from another cell remains an operand. Unknown scalars, partial bits, possible
writes and intermediate dummy bus writes retain their qualifications; word
coordinates do not follow physical high-first bus order.

For an original register store, the description follows its retained
`value_provenance.stores` sources through the complete source graph: copies,
literals, reads and arithmetic/logical/unary operations. Flat definitions
retain every original input byte, carry, decimal mode, low/high extraction and
packing, with unknown, out-of-scope or cyclic sources explicit. Sampled read
values do not become literals. A store has no target-before value merely
because its source came from a register or an equal-valued RAM read.

The process does not recompute an operation, simplify its recipe, or assert that
input changes would affect its result. Two stores of the same earlier arithmetic
result remain two original stores, not two arithmetic executions. This reading
adds no update, action count, reset/initialization meaning or verified game rule;
its comparison exits and caller candidates keep their independent evidence.

### Read the original decision

`原判断依据` retains the exact flag producer used by this original exit:
comparison, register operation, register load/transfer or memory update. Its
native flag value stays independent of the condition's required value, the
branch's taken/not-taken direction and any caller-proposed outcome. An unknown
native flag remains unknown after an explicit caller branch choice. Missing,
ambiguous or out-of-scope ownership does not acquire a producer from matching
values, nearby instructions or another card.

An eligible comparison can separately show `条件代入：` for this exact original
update. It substitutes retained before/result bytes into the same predicate,
preserving operand order, logical byte selection and original width. A store
still has no target-before value. Partial values or a dynamic opposite operand
do not become a complete scalar; N from wrapped subtraction is not a signed
less-than comparison. These calculations do not fill unknown native flags,
assert that an earlier comparison ran, or validate caller game meanings.

### Read exit follow-up clues

`后续线索` belongs to one exact original exit. Original region effects describe
the retained region and its stop reason; a separate local ROM gate certificate
can describe an outcome-gated candidate for the same effect. Both relations may
refer to one original event without upgrading each other. A shared join write
can occur in an original region without being controlled exclusively by that
exit. Other guards, same-cell events and equal write values do not supply a
missing gate certificate.

Preserve original write certainty, phases, logical byte positions and source
operation qualification, including qualified call-prefix evidence.
Matched return witnesses can qualify call entry without asserting that the
current prefix traversed those returns. A scope cut
retains the already established prefix and names the missing remainder. An
unknown stop does not mean there are no effects, and absence of an effect does
not prove an unchanged game state. The next original condition is a one-hop
reference through its admitted continuation, not a transitive promise that its
updates execute. No follow-up line creates a new effect, action count, game
meaning or candidate outcome.

### Read direct original-exit update clues

An original condition can retain updates even when no later load/CMP or numeric
value chain consumes them. These direct exit clues may appear in the leading
flow draft using the same original region and independent local-gate evidence.
They do not require an input candidate: input attribution, variable purpose and
game outcome can remain unknown while the machine-state record is retained.

Keep the exact original exit and each original event separate. Multiple proofs
for the same event do not add executions, and equal addresses or values do not
merge different analysis events. Shared joins retain regional membership without
an exclusive gate; nested conditions remain separate, with only original one-hop
navigation. A direct clue does not insert its events into an earlier update's
value chain, create a new canonical owner, or prove a player action occurred.

### Read the complete stored-result condition

`已存结果条件：` shows both original comparison operands as named definitions,
each displayed once before its consumers. A word operation retains every input
byte, explicit low/high extraction and packing, including exchanged bytes.
Only exact certified bytes from the same store event become historical stored
value aliases. Missing or out-of-scope siblings remain explicit unknowns;
reads and opaque sampled values never become literal constants.

The expression preserves width, CPU model, carry and decimal mode. Unknown
carry stays unknown; NES arithmetic stays binary despite D, SFC BCD retains its
mode, and SBC retains its `1-C` borrow. The final condition keeps the original
left/right order, unsigned comparison or wrapped subtraction sign, and any
caller-selected branch assumption. AND #0 remains a structural operation.
These historical aliases are not current RAM values. No CPU execution,
statement, action, owner or verified game outcome is added by this reading.

### Distinguish structural use from mathematical sensitivity

`原条件筛选分析` separately evaluates the retained formula. For each exact
historical source byte it reports mathematically sensitive, insensitive and
unknown bit masks. A sensitive bit has two formal assignments differing only
in that bit, with every other formal parameter held equal, that change this
condition function. This is broader than recognizing AND #0: full 8/16-bit
operations, byte selection and both comparison operands retain their original
order, width and shared-source aliases.

Each original actual read is an independent formal parameter; the same proved
source remains one parameter wherever it occurs. Equal samples, RAM addresses
or write values do not merge different reads. Sampled reads and unknown values
are not literal constants. The retained exit and native flag facts do not
constrain the formal inputs. Known original carry and decimal-mode parameters
are frozen only for this formula; NES binary and SFC WDC decimal semantics stay
distinct. Missing or opaque parameters remain unknown unless the final function
can eliminate their relevance, rather than receiving guessed values.

The displayed mathematical examples are formal assignments, not observed reads
or executable input changes. Insensitivity applies only to this source bit in
this condition function; it says nothing about earlier gates, other sources,
actual button effects or game outcomes. Original formulas, updates, native flags,
qualifications and unverified caller meanings remain unchanged.

`按输入查看玩法线索` groups each original actual `input_ref` and exact source
mask. Data, current-condition, independent local-gate, exit-region, history and
address-selection roles stay separate, with original-view navigation and unknowns.
Unknown evidence does not mean an input is unused; an unknown mask cannot borrow
a whole-byte or bit-specific button name. Controller samples and layout hypotheses
retain their qualifications. Candidate win/loss meanings remain unverified caller
annotations of the supported original exit, not confirmed actions or gameplay.

`原输入条件筛选分析` extends the mathematical reading to original actual input
reads and the four typed comparison, operation, register-result and memory-result
flag roots. RAM supply requires the exact qualified read/write event and retained
source recipe or bit equation; no same-address/value substitution is allowed.
Incomplete bytes, conflicting suppliers and relevant opaque parameters stay
unknown. Native samples are not literals, and native flag/path choices do not
restrict formal inputs. Explicitly fixed operation parameters describe only this
formula domain; paired examples prove neither reachable presses nor game outcomes.

Examined SFC STZ writes can retain `source_kind: "literal-zero"` in a separate
strict value-store variant with no `register` field. Each original definite write
owns a distinct same-point 8-bit constant-zero source; a word keeps destination
byte positions 0/1 while both sources use their own byte 0. Original write values,
known bits, bus order and analysis-event identities stay unchanged. Known nonzero
values or known-one bits contradict this origin and are rejected; unknown fields
are not filled from the literal.

A qualified later actual RAM read may consume this source through its exact
physical supplier. This does not create a target-before read, a saved-register
comparison association or a reset/score/outcome meaning. Unknown-width paths
retain their original qualifications, and possible write slots are not literal
bindings. A known zero operand in TSB/TRB does not fill unretained A bits: the
whole condition may remain unknown even when a retained masked condition is
complete. Caller meanings and gameplay outcomes still await verification.

### Complete register operands consumed by memory updates

For qualified SFC TSB/TRB instructions, optional
`value_provenance.memory_register_operands` retains the complete original
before-A source tuple. Each record names the consuming point, `register: "a"`,
the historical 8/16-bit M width, logical low/high source bytes and original
proof references. It is a passive input root, separate from `operand_reads`,
result writes, saved-register stores and native flag roots. Word source order is
logical, even when physical RMW writes occur high first; X width, later mode
changes, XBA and later A writes do not replace the original byte identities.

The existing value graph retains constants, actual reads, transports and full
operations, including unknown parameters. A qualified TSB/TRB writeback followed
by an actual RAM reload can use that complete expression in the original
condition formula. For example, an original `A = input AND $80` retains the
literal zero bits outside `$80`; an input-copy mask alone cannot prove those
bits. A known zero memory supplier is still a constant, not a button source.
The WRAM port's actual operand read and result write may name different cells;
neither is substituted with the destination's previous value.

Unknown M emits no guessed tuple; separately decoded native width alternatives
keep their own points. Missing byte identity remains an explicit unknown value,
and calls, branches, frontiers, execution phases and scope retain their existing
cuts. A passive operand record does not prove a definite physical write; later
supply still needs its original write and flow qualification. Weaker input-copy
facts cannot fill an unknown complete numeric source. This addition does not
create a direct TSB/TRB Z flag root, simulate gameplay or verify caller outcome
meanings.

### Direct TSB/TRB zero tests

A separate optional `value_provenance.memory_tests` table retains the original
TSB/TRB test of `old memory AND before-A`. Its Z flag describes whether that
intersection is zero. This test owns only Z; C/N/V retain their original flag
writers. TSB writes `old memory OR A`; TRB writes
`old memory AND NOT A`. Those writeback bytes and any later reload remain
separate evidence: a nonzero TSB result can accompany Z=1, and a zero TRB result
can accompany Z=0.

Each test record keeps its original point and 8/16-bit width, complete logical
operand-read references, original Z value/reference and proof. A Z-only
`memory_test_id` condition root selects that record; the original same-point
`memory_register_operands` tuple supplies before-A. It adds no synthetic ALU
result, memory-result packet or flag field on a RAM effect. Original predicate,
subjects and references remain intact, including a constant-test condition whose
legacy predicate or producer list was absent. The explicit new root owns its
additional proof; conflicting legacy owners are rejected.

The tested reads may be RAM, ROM or IO, and need no retained RAM effect or
certain final write. IO can itself be the actual input read. For RAM, an exact
qualified supplier may provide the old value. An actual read without a retained
supplier stays an independent formal parameter; incomplete or conflicting supplier
proof stays opaque. A WRAM-port read and write may select different cells, so the
write destination and result cannot stand in for the tested operand. Historical
M width and logical low/high read order survive later width changes and XBA
source paths; physical high-first writes do not set test slots. Calls, branches,
frontiers, phases and scope keep their original continuity limits.

Native Z may remain null while both original exits are retained. A selected
caller exit does not fill that native fact, and a known native flag does not
constrain formal input assignments. Input-condition mathematics reuses the
original old-read and A sources; sampled values and weaker copy facts cannot
replace missing sources. Candidate outcome names and gameplay meanings still
require verification.

### BIT zero tests over complete original operands

Official NES zero-page/absolute memory BIT and SFC memory/immediate BIT can use
an explicit original-input Z test. The two operands are the complete A sources
consumed by that original instruction and its original memory reads or immediate
code bytes. Z describes whether their bitwise intersection is zero. BIT itself
changes no A value and adds no write, physical update, register result or
`memory_result`. Earlier state updates connect only through their own qualified
actual-read suppliers, independently of any later outcome annotation. A prior
state write may supply the later BIT read through that exact writer/read
certificate. An input-loaded A can participate in the same Z formula; the exact
exit's continuation keeps its own region or gate qualification.

The BIT variant is distinguished from the unchanged TSB/TRB test records. Only a
BIT producer selected by an original Z use retains the additional before-A tuple;
N/V-only BIT does not acquire an unrelated A root. SFC keeps the original M-based
8/16-bit width and logical operand slots through later SEP, XBA or copied-byte
paths. A retained predicate with wider expression coordinates does not change the
actual BIT width. Memory BIT N/V still describe the operand's original sign and
next-highest bits; immediate BIT replaces only Z and preserves earlier N/V. All
BIT forms preserve C.

Memory operands remain actual-read events, including ROM and controller/IO
reads. A ROM read is a formal read parameter in the complete-source formula,
not an immediate code literal or a constant inferred from its sampled value.
Older retained mask/predicate proofs keep their separate qualification. Immediate
BIT uses the original code-byte literals, with no invented data read. Distinct
reads of one address remain distinct unless an existing qualified supplier
establishes their original source identity.

Missing, partial, scoped-away or phase-cut A sources remain unknown; weaker
Boolean copies cannot restore them. A literal zero mask may eliminate an opaque
source mathematically, but a sampled zero cannot. Native Z, the retained exit,
caller branch choices and formal assignments remain separate: unknown Z is not
filled from an exit, and known native flags do not constrain the formula domain.
The explanation can connect input/state evidence to this particular condition
and its qualified continuation, while button meanings and candidate victory or
loss remain unverified. This adds no undocumented NES opcode or immediate NES BIT.

### Follow state behavior through exact events

`状态行为路线` connects qualified earlier suppliers, original updates and retained
conditions or caller-proposed outcomes. Each supplier ends at its exact earlier
write. Same-cell navigation does not combine distinct events, infer an initializer
or reset, or assign score, life or mode meanings. Read-only conditions can remain
separate endpoints without creating an update or a new gameplay rule.

Optional `store_before_reads` records provide a separate target-before proof for
ordinary STA/STX/STY stores on a committed NES trace and STA/STX/STY/STZ stores in
SFC discovery. Each byte names the original target read and write, logical write
slot, complete history members and source qualification. The actual read is the
anchor even when its initial value and prior writer are unknown; two missing
writers or equal sampled values are not an identity proof. SFC follows its
existing qualified calls and acyclic unanimous incoming histories. A common
actual read can survive a join, while independent same-valued reads do not become
one. Intervening target writes, invalidations, unsupported control, independent
roots, cycles and execution phases retain their original cuts.

The target-before certificate is independent of the saved-value DAG. A literal
save or STZ can have a preserved earlier target read; without that read its old
target remains unknown. A self-source path must separately retain the original
selected-byte dependencies. AND #0 may structurally consume an old value without
being sensitive to it. Ordinary stores keep their original operation and operand
metadata; they are not relabeled RMW. Word slots are checked independently, so a
partial overwrite retires only its actual byte and XBA does not exchange target
old-byte identities. Scope must contain the full proof. Supplemental condition
substitution uses only certified corresponding bytes and never fills native flag
unknowns. Variable purposes, button effects and candidate win/loss meanings remain
unverified; no complete state machine or automatic reset detection is implied.

### Follow a verification target through original checkpoints

`核查路线` groups existing `verification_tasks` by their original target and
support statements. A control task starts only at its exact actual input read
and mask, using an original condition subject or independently qualified gate.
An outcome task follows retained predecessor conditions back from that exact
caller-proposed exit. State, layout and rule tasks retain original view
navigation without turning those associations into input causality.

Multi-hop connections use only original `guard_continuations`, preserving the
source qualification, analysis-event identities, corridor scope and qualified
call evidence. Data suppliers remain separate side evidence; they are never
inserted as condition-order edges or moved after the condition they supply.
Checkpoints retain native flags, unknowns and exact-event updates. Candidate
meanings attach only to their supported original exit, and same-address events
or different flags are not combined.

The finite connection graph exposes missing or invalid continuations and stops
cycle expansion. Checkpoint numbers and display order do not establish a full
execution sequence, globally feasible path, simultaneous prerequisites, number
of presses or independent frames. Each route returns to the task's suggested
check; it neither executes the game nor confirms variable, button or victory
meanings. The original tasks, evidence and detailed guide remain intact.

### Inspect the historical value of a final RAM write

`状态写值分析` starts at an exact canonical final-write byte on a qualified
NES trace or SFC discovery source, independently of any later condition. It
uses original store-value DAGs, physical operand slots and qualified suppliers;
possible writes and RMW bus dummy writes do not become final outputs. Logical
word bytes, XBA source permutations and different same-address events retain
separate identities. The result describes that historical write, not current RAM
or a new update count.

For each retained output bit and actual input read, the analysis reports input
sensitive, insensitive and unknown masks. A retained, structurally associated output vector is sensitive
if any output bit has a proved witness; it is insensitive only if all retained
output bits are proved insensitive. The remaining input bits stay unknown.
These summaries cover the explicitly retained, structurally associated qualified
output bytes, without
claiming an omitted or uncertain word slot is known.

Every witness changes one input bit while keeping its other bits and all other
formal reads equal. It names one output byte and bit; witnesses from different
matrix cells cannot be combined into a full-value execution. Original known
carry, decimal mode and model choices are explicitly frozen formula parameters.
Unknowns that still affect an output stay unknown, sampled read values and
known bits do not become literals, and an absent input parameter does not prove
insensitivity. Later masking can make a condition constant while its earlier
saved value remains sensitive. None of these equations confirms button meanings,
feasible gameplay interventions or victory, and original native writes, flags,
conditions and candidate qualifications remain unchanged.

### Keep numeric sources through qualified SFC C/D choices

A fully authenticated SFC `mode-condition` checkpoint for incoming carry or
decimal mode can preserve an earlier physical A byte's numeric source into its
original decoded child. The bridge requires the original complete encoding,
effect-free checkpoint, exact edges and qualified child facts/context, with one
eligible incoming lineage. It performs no CLC/SEC, CLD/SED, operand read or CPU
operation. A child may refine known facts; those sampled or derived bits do not
become new literals.

The original child retains its operation and historical width. Its input carry
and decimal mode are explicit formula assumptions, separately from native result
values and flags. The numeric bridge does not grant Boolean copy, input-subject,
control or general join continuity. Roots, unsupported checkpoints, phase cuts,
frontiers and incomplete branches remain boundaries. If children later merge,
shared PC or equal results cannot select one child's numeric expression for the
shared event; its source may remain unknown. Count only actual original updates,
not the number of mode alternatives. These qualified formulas do not establish
feasible button interventions, necessary actions or verified game outcomes.

### Follow an input through historical write versions

The leading `输入数据关联路线` reads the selected input-linked subgraph of the
original value computation. It connects one actual input read to exact final RAM
write versions, qualified later reads and a particular original condition edge.
A write version is identified by its original event, write reference and logical
byte slot. Same-address writes, mode alternatives and separate actual input reads
do not become one variable history. Data supply edges remain distinct from
condition continuations and execution steps.

Each endpoint retains its own mathematical result. A saved value can be sensitive
while a later AND #0 condition is insensitive; missing input ancestry is not a
proved insensitive result. Partial words, overwritten sources, scope cuts and
merged lineage remain bounded or unknown. Other formal reads and complete
operands stay in the original formulas. The compact view links those analyses
without repeating or combining their independent witnesses.

An existing control task can navigate a data route for the same canonical read.
Its originally requested mask identifies the question; it does not certify the
data subgraph's source mask or button meaning. Names remain with their separately
qualified control evidence, and this navigation does not repair a missing guard
anchor. Unannotated canonical inputs can retain data routes without a button
name. Caller candidates belong only to their supported original condition edge
and remain unverified.
These routes neither infer a variable's gameplay purpose nor prove that changing
a real button reaches a result or wins the game.

### Compare a preserved target-before value with its final write

`本次目标前值更新关系` is attached to one original state event. It compares
qualified target-before reads with the same event's final definite RAM write
bytes and logical slots. An ordinary store requires its separate preserved-read
certificate; an RMW requires the original same-cell operand. A source read from
another cell is not the target's old value. Native values may remain unknown
even when a retained formula relation can be proved.

The analysis preserves the original source domain. An independent original read
remains a formal parameter, while a read derived through earlier qualified
suppliers keeps that derived expression. A relation proved in the latter domain
is not a law for arbitrary previous RAM values. No supplier is cut or sampled
value replaced to make a relation true. Original carry, decimal and model
assumptions remain separate from native result flags and gameplay feasibility.

Relations can include identity, a constant, a fixed modular difference and
per-bit preservation, zero, one or inversion where proved. Bit properties can
overlap; an unclassified bit is different from an unknown source and does not
mean no effect. A word relation requires the original complete same-event target
byte coordinates; partial byte proofs do not fill the word. Missing sources,
intervening writes, scope and phase cuts stay bounded or unknown. None of these
machine equations names a counter, mode, life or score variable, proves how often
an update executes, or confirms a candidate victory.

### Read one update as a gameplay explanation entry

`玩法说明条目` is an event-based reading entry before the detailed input routes.
Its four fields collect associated inputs and context, the original update,
qualified uses of that value, and candidate meanings or unresolved gaps. Each
entry retains its exact event, write bytes and context. An input data source,
independent local gate and original exit-region record are different relations;
none alone proves that a button triggers the update.

Keep the direction of each link. A qualified write-to-read-to-condition use is
different from a condition whose region contains the update. Shared register
sources and a producer's own flags keep their original proof rather than being
called RAM reloads. Candidate meanings belong to their exact original exit and
remain caller interpretations. Missing before proofs, consumers or meanings stay
unknown; sampled values do not fill them. Entries navigate the existing update
relations, formulas and witnesses without copying them or combining their
assignments into a play sequence. They do not add state events, merge same-address
versions, infer variable purposes or establish gameplay outcomes.

### Follow original DMA byte consumers

Optional `hardware_uses` retain a separate chain from an exact physical RAM write
version through an actual committed DMA read to a hardware byte consumer. The
source writer may be unknown even when the read or destination is known. A
same-valued replacement remains a new physical writer; an older numeric value
witness does not select that writer. These records do not add CPU operands,
restore ordinary RAM flows across DMA, or change original values and flags.

NES consumers can identify the destination OAM byte, entry index and Y, tile,
attribute or X field. The starting OAM address is retained, including rotations
and partial facts; unknown index bits are not replaced by zero. Attribute storage
uses mask `$E3`, while other bytes retain `$FF`; this does not clear bits in the
source RAM value. Only committed packets or ordered transfers supply consumers,
and an uncommitted budget prefix is not a transfer. PPU access and retention
qualifications remain explicit. An OAM field is a hardware storage role, not
proof of a player object or observed rendering.

SFC consumers name the original A-to-B DMA byte and B-bus port. This does not
decode SFC sprite X/Y, VRAM contents or displayed objects. Direct CPU reads and
stores and reverse transfers are different operations. Each record keeps its
writer and consumer phase context; both must be in the current game scope before
a use is attributed to that game. Missing context, unverified destinations and
source boundaries stay explicit. Caller names and candidate outcomes retain
their existing unverified status.

### Follow each comparison scenario to its own checks

NES controlled comparisons start at an original condition in the authenticated
paired prefix. Each side can retain its own qualified condition continuation,
exact update and write byte, actual later read, judgment and caller candidate.
A condition containing an update and a written value supplying a later judgment
keep different proof directions. A candidate belongs to its exact side exit;
it does not migrate from an upstream condition or from the other scenario.
A task’s selected mask is question navigation, not a new source-mask or button
qualification; names require the original admitted input anchor.

The synchronized comparison still stops at its original boundary. Later paths
are reviewed separately, including when they reach the same ROM address at
different instruction indices. An excluded anchor, missing continuation or
supplier, an unproved phase, or a foreign proof does not acquire a path through
a matching cell or name. Existing canonical side drafts and their detailed
formulas remain available without turning witnesses into an execution sequence.

Changed known controller bits may select different paths, or may retain the
same selected branch and update. Unknown input with explicit caller branch
choices is a comparison of assumptions. Neither case verifies physical button
effects, complete rules or candidate victory; scope and unknowns stay visible.

### Start with source evidence when controls are unnamed

An original authenticated input read and its exact retained mask can start a
source route from an admitted condition or independent gate, without a caller
control annotation or a fabricated verification task. The route reuses original
condition continuations, event links and actual write/read sources. A condition
leading to an update remains different from a written value supplying a later
judgment. Region, history, address-only and unclassified associations keep their
original roles rather than becoming direct input anchors.

Source and caller routes retain separate origins. A task’s selected whole-read
or FF mask cannot replace a different source mask; a conditional standard-pad
name requires its original exact-read/mask binding. A route without caller
outcomes keeps candidate meaning unknown. Missing scope, phase or source
certificates do not acquire proof from an address, sibling or sampled value.

Omitting `games` still produces the existing unassigned draft; an explicit empty
list still selects no drafts. Empty annotation lists do not discard independent
machine input roles. Neither automatic routes nor a changed sample establish
physical input causality, complete game rules or a verified outcome.

### Review automatically derived state-use candidates

`自动用途线索：` inside an existing entry classifies the exact historical write,
not every value ever held at that RAM address. It joins qualified evidence for a
hardware field supply, a modular update later consumed by an actual-read literal
comparison, or certified saved-bit relations tested through a later read. Each candidate retains
its original event, write byte, read and consumer; caller variable labels and
outcome descriptions do not establish the classification.

A saved register compared directly after STA is not a RAM reload. A sampled RAM
comparison operand is not a fixed threshold, a same-valued overwrite is a new
version, and an upstream gate is not a use of the resulting value. Keep derived
update domains, partial words, phase cuts and consumer scope visible. A qualified
OAM field can identify a hardware storage role; an SFC B-bus port alone does not
identify sprite X/Y. These are candidates for review, not evidence of players,
scores, lives, execution counts or verified victory. Public state semantic roles
and caller meanings keep their existing unknown or unverified status.

### Distinguish input effects at a particular use

`输入用途作用：` within an automatic-use clue connects the exact original input
read, written byte and logical slot to that use's admitted data route. Its
numerical summary selects the original output-bit cells consumed by the device,
byte comparison or bit test. Sensitive input bits are the union of those cells;
insensitive bits must be insensitive in every selected cell; remaining bits stay
unknown. The summary does not combine witnesses from different cells or formula
contexts into one experiment.

A RAM byte may depend on input while the consumed field does not: NES OAM
attributes use `$E3`, independently of the RAM value. SFC raw B-bus bytes retain
`$FF`, without inferring sprite coordinates or display contents. A fixed bit test
uses its proved mask. Gate and region associations keep their original direction
and have no numerical sensitivity fields. Missing input parameters or source
proofs do not manufacture an insensitive row. Each subsequent condition retains
its own exact-rule mathematics and unverified candidates; input effects on a
write, on a hardware field and on branch truth remain distinct. No result proves
that a physical press is feasible, changes visible gameplay or wins the game.

### Read requirements and sufficient choices for one condition

`输入组合条件：` belongs to one original rule and Boolean formula. A necessary
input literal must hold whenever that formula is true; a sufficient literal
alone makes it true throughout the retained original formal domain. These are
different statements. ALL combines the required literals and ANY combines the
sufficient literals only when the resulting complete Boolean function equals
the original condition. Different reads remain separate parameters, including
reads of the same address; observed values do not restrict their formal domain.

A condition may retain requirements without a complete input-only expression:
for example, two IO bits can be necessary while an additional independent RAM
bit is also required. Such a result stays partial, and the input requirements
are not sufficient. Constant conditions do not receive vacuous input rules. XOR
and other functions without fixed necessary or sufficient literals keep their
existing detailed formulas rather than being described as ALL or ANY. Every
rule, selected exit, mode assumption and unknown retains its original scope.

Combination text identifies raw read references, bit numbers and values only;
it does not look up caller or hardware button names. Names elsewhere retain
their independent original input-owner qualification. Read order is not a frame
or simultaneous-button model. The patterns prove neither execution feasibility
nor an observed press, continuous hold, visible action or victory. Existing two-read truth
tables, numerical sensitivity and per-cell witnesses remain separate evidence.

### Compare one original predicate across an update

`状态判定转换：` belongs to the exact event and its later constant-side RAM
predicate. It substitutes the certified target-before and final saved vectors
into that same predicate in one original Boolean-function domain. The four
classes are false/false, false/true, true/false and true/true. Each is classified
as impossible, always, conditional or unknown within that original domain;
conditional does not mean the corresponding game state is physically reachable.

The old-value substitution is mathematical, not a past branch observation. A
coherent numerical example uses the same complete assignment for both vectors
and predicate evaluations, retaining all original read parameters. Examples
from different cases cannot be combined into a play sequence. Read references,
bit and byte coordinates, the selected exit, unsigned or wrapped-subtraction
semantics and original carry/decimal/model assumptions stay separate and scoped.

An independent original RAM read may remain unknown natively while its symbolic
condition changes are certified. A before value derived from earlier suppliers
keeps that original expression and is not freed into arbitrary RAM. Active
unknown sources retain their limitations and do not supply certified numerical
examples. Actual target-before and unique final-write/consumer proofs remain
necessary: equal-valued overwrites, incomplete words, a different-cell operand,
a register-only comparison or a sampled dynamic RHS do not fill missing proof.

This reading adds no public DTO fact, observed state transition, button-effect
claim or verified outcome. Existing scalar substitutions and native flags remain
unchanged. It proves neither repeated execution counts nor an actual action,
visible effect or game victory.

The nested `原域旧值范围：` gives the attainable domain D of the retained
comparison operand's old value. For each joint case, `该转换的旧值条件：`
distinguishes possible values P (some original assignment gives that case)
from guaranteed values G (the value is attainable and every original assignment
with that value gives the case). Thus G stays inside P and D. Unattainable
values do not become guaranteed through a vacuous universal condition, and an
unknown domain or image is not replaced with an empty set.

These coordinates follow the original comparison byte mapping, including XBA
permutations or constant extension; they are not automatically a physical RAM
word. Derived suppliers keep their original restrictions, such as an IO&1 old
value domain of only zero and one. Original source qualification, mode/carry
assumptions, unknowns and selected-exit qualifications remain in force.

When P differs from G, the reading can show two complete original parameter
assignments with the same old comparison value: one produces this case and the
other its complement. Each assignment evaluates both before and saved vectors
in the same original formula owner. The pair is not mixed into one witness or
an executable input experiment. Sets use complete ranges, bit conditions or a
shared decision graph without expanding sparse words into every singleton.

### Connect original gates to a stored-result condition

`已存结果门控关联：` links independently retained local input or mode gate
certificates to the exact same historical store event beside its expression.
It cites original view numbers and keeps each view's relation and qualification.
A plain guard view may carry a certificate without containing a physical update;
the connection never inserts that update into the view.

The original gate region, witness and shared ROM frontier must stay in scope.
Button names use only that guard's exact input read and mask; whole-byte null
masks do not borrow bit labels. Other inputs or historical conditions in the
source view are not treated as gates. Repeated navigation for one original
packet is combined, distinct packets and same-cell writes stay separate, and
a packet already shown in the current view is not repeated.

The stored expression and destination candidate result retain their own evidence.
Local gates neither establish simultaneous requirements nor guarantee execution,
button sufficiency or necessity, input influence, or victory/loss. Missing
qualified gates add no connection. No canonical statement, owner member, update
count, physical-flow proof or native-platform coverage is added.

### Read the rule overview

Each draft's `rule_summaries` groups already retained facts around an exact
`condition_ref`. Its `relation` distinguishes a direct `condition`, a
`memory-flow`, or a `state-update-chain`. The latter two keep their original
`conditional-trace-last-writer` or `local-path-last-writer` qualification;
a direct condition has `qualification: null`. These are different supported
associations, so several records can refer to one condition.

The text overview gives each exact `condition_ref` one numbered `判断` within
that draft. Its `关联视图 N` numbers still refer to the original one-based
`rule_summaries` positions. An existing update chain is displayed first, then a
memory-flow view and a direct condition view. This is a reading order, not an
execution order, evidence ranking, or a union of their effects. Each view keeps
its own qualification, inputs, changes, candidate meanings and unknowns.
Repeated occurrences at one CPU address and references in different game drafts
remain separate. State and verification navigation use these same view numbers.

The six chapters retain each numbered canonical statement in full once. State
cards reference those statements instead of copying their paragraphs. A rule
part can reference its explicitly linked canonical statement only when its
complete text, basis, verification and provenance record match exactly. A pure
machine excerpt of a mixed caller paragraph keeps its own labeled text. Shared
words, addresses or overlapping evidence references do not qualify for reuse.

Optional `guard_continuations` retain adjacent condition order separately from
conditional effects. Each packet names its original `from_edge_ref` and
`to_edge_ref`, the intervening `corridor_point_ids`, ordered `transfer_refs`,
original proof references and any proved NES call contexts. Both outcomes must
be followed. `conditional-trace-path-order` describes that conditional trace;
`local-discovery-path-order` describes one unique local discovery corridor.
Independent entries, joins, cycles, unresolved transfers and unproved call or
phase crossings supply no packet. Absence leaves the relationship unknown.

Within a selected game scope, these packets add separately qualified path-order
statements and `inputs_and_guards` excerpts. Each keeps the same typed
`guard_path` identity in its canonical statement and summary; a graph link of
kind `guard-continuation` joins the two exact condition nodes. A state test can
therefore remain visible beside a later input-qualified update and exact RAM
chain, even when the earlier condition owns no direct write. This does not
expand either condition's `effects`. The text describes historical order:
“先检查状态，随后检查输入”; it does not assert that the state still has its earlier
value, that every listed condition holds simultaneously, or that the state is
necessary for an action. Point-qualified caller names remain separate
unverified interpretations. Both conditions and the full corridor must belong
to the game scope; another entry's labels and outcome candidates are not
inherited. Candidate results keep their existing exact conditional owner.

### Read local outcome gates

Optional `guard_effect_controls` contains positive certificates from qualified
NES/SFC local discovery. A certificate names one original `guard_edge_ref`, its
`opposite_edge_ref`, an original `effect_point_id` and qualification
`local-discovery-rom-outcome-gate`. The complete local decision prefix ends
**before its first shared ROM-code frontier**. Within that prefix, only the
selected outcome can reach the named update candidate instruction. The selected
whole predicate does not guarantee that instruction executes: later conditions
can still prevent it. This is neither a single input bit's sufficient or
necessary effect nor a global claim about the other arm or a game outcome.
An absent certificate leaves the relationship unknown.

`region_point_ids` and `boundary_point_ids` retain the examined original events
and event boundaries. Required `boundary_transfer_refs` can instead name a
proved code-only cut; both boundary arrays may be empty individually, but at
least one boundary is required. `witness_point_ids` and ordered `witness_transfer_refs` retain
an actual original-event path from the selected outcome to that exact effect;
`transfer_refs` and `source_refs` preserve both outcomes and the examined proof.
A conservative private comparison of instruction addresses and original ROM
file-offset sequences supplies shared-site cuts and vetoes. It does not merge
states, physical writes, register values or mode-specific event identities.
Thus two different events executing the same shared store cannot supply an
exclusive inner-arm update merely because their point IDs differ.

Both original guard outcomes must be followed and source-qualified. Interior
ROM events and original direct transfers must be complete; independent roots,
external incoming bypasses, unproved calls, phase boundaries, unresolved paths before the cut,
unowned coverage gaps and internal cycles prevent a certificate. A known common
ROM entry or coverage boundary can be the cut, but its instruction does not
execute inside the proved prefix. A conditional trace does not establish the
opposite path and supplies no such discovery certificate. NES native discovery
records its explicit `discover_nes_code` operation. The SFC adapter normalizes
an original decoded, non-indirect, single-target unconditional branch such as
BRA/BRL to canonical `jump`; it uses native control-flow structure, not mnemonic
or display-text inference. The raw native branch record is preserved.

Optional `control_target_frontiers` qualifies a narrower NES discovery boundary
when an original direct sequential/jump edge has an unresolved analysis event
but a proved immutable ROM code entry. Each certificate keeps `edge_ref`,
`from_point_id`, model `nes-2a03`, qualification
`local-discovery-rom-code-target`, `cpu_address`, the complete instruction
`file_offsets`, original `candidate_point_ids` and `source_refs`. The owning
admission binds the original edge and all candidate code coordinates; display
text and the unresolved-reason string do not select a target. This proves only
the code entry used as a cut. It does not resolve the original edge, choose a
candidate event, grant register or physical-memory continuity, or execute the
target instruction. Candidate IDs do not extend game reachability or supply
variables, labels, effects or outcomes to another scope.

These certificates keep `conditional_rules[].effects` and `guard_continuations`
under their original owners. The graph adds an `effect-control` link from the
exact condition node to the existing effect node. Canonical statements and
their `inputs_and_guards` excerpts retain the same typed `effect_control`
identity: `guard_edge_ref`, `effect_point_id` and `qualification`. This metadata
does not replace a historical `guard_path`. Attachment uses each view's original
effect membership, plus the same guard's plain condition view; newly attached
candidate excerpts cannot spread another gate into additional views.

The guide labels this relationship `局部 ROM 门控` and keeps the original update
candidate description. A certificate does not upgrade possible, unknown or
unclassified write facts, infer a value or operation-before read, create a
physical flow, or add to read/write or update counts. Candidate descriptions
remain separate from the view's original `state_changes`. The original guard,
effect and every region, witness and event-boundary point must remain in game scope;
each code-only boundary must resolve to its canonical certificate, retain that
proof in the packet and have its original edge's source point in the scoped
region. Candidate target events are not substituted for that source point.
Input/state subjects separately retain their actual-read scope, exact masks and
point labels. Caller control names, state meanings and candidate progression or
win/loss results remain unverified on their own exact conditions.

The overview labels each record's `inputs_and_guards`, `state_changes`,
`condition`, `candidate_results` and `boundaries` separately. The condition is
displayed as `当前判断` for a direct condition, or `后续判断` for a flow or update
chain. Input parts preserve an admitted bit relation or exact caller mask;
state parts keep their operation, width, write certainty and physical phase.
They also display retained operand and write values directly. Only an explicit
same-cell operand for a definite read/modify/write result is described as that
target's operation-before value. A WRAM-port operation that reads another cell
keeps that cell as the actual operand; a store or missing operand never acquires
an invented old value. Unknown and partially known bytes remain qualified.
An assembled word result requires known, definite final writes with explicit
low/high positions; dummy, possible and unclassified writes do not complete it.

These transition parts use technical cell names and retain pure machine status.
Point-qualified caller target and actual-operand labels appear in separate
unverified parts, each supported by its original write or operand-read evidence.
Neither a decrement wrapping from `$00` to `$FF` nor a zero assignment alone
establishes a loss, an exhausted resource or a restart.
Candidate outcomes remain caller interpretations attached to that same followed
condition. Empty groups explicitly retain an unknown instead of supplying an
action or result.

Direct input parts identify the actual read, its exact source-byte mask and its
role: comparison left side, right operand, tested result source, or either side
of a bit test. They distinguish an input of the current condition from an input
of an already retained path condition. Both the condition and the source input
point must belong to the selected scope. A direct condition card also includes
retained register-input notes for the operations in that condition's `effects`.
Those notes identify the consuming update; they do not make its A operand the
branch trigger or prove that changing the input changes the update's result.

Input names require the exact original read and source-byte mask. A caller
label for `$40` or an unspecified mask cannot name a `$80` use of the same read.
Packed-bit summaries, two-read functions and input/result equations retain
these source coordinates separately from the target bit and the operation's
logical byte position. XBA can move a source into a logical high byte without
changing which original input byte or source-bit mask supplies its name.
Conditional NES sample names retain their existing model qualification; caller
action names remain interpretations awaiting verification.

Every part's nonempty `statement_indices` identifies its exact supporting
canonical statements. Its `source_refs`, `annotation_ids` and
`mechanic_node_ids` must be supported by those statements; the condition part
also retains the record's own `condition_ref`. A part keeps its own `basis` and
`verification`, even if the full supporting paragraph combines machine facts
and caller descriptions. A machine part is `static-derivation` /
`machine-evidence` without caller annotations. Caller descriptions and hardware
layout hypotheses remain `unverified-meaning`. A caller name does not turn the
neighboring machine part into observed gameplay.

When an admitted input use has an SFC layout hypothesis, the overview adds a
separate `hardware-layout-hypothesis` / `unverified-meaning` input part. It uses
that exact `[read, source-byte mask]` and the references and nodes of that use.
The canonical layout statement can aggregate several uses of that same pair;
its complete provenance remains available, while each overview excerpt keeps
only its own use's proof and the layout descriptor. References from an unrelated
condition are not copied into the excerpt. Neither the raw input value nor
`button_mapping` is changed, and a physical press remains unobserved.

Generated layout statements and overview parts retain this identity explicitly
as `input_layout: { layout, access_ref, mask }`, with
`layout: "snes-standard-controller-auto"` and a source-byte mask or `null` for a
whole-byte use. An excerpt and its canonical support share that exact identity,
even when their supporting proof includes another input read. Select a layout
by these fields, rather than source-reference membership, text or display order.
Other statements omit the field; it is optional for compatibility with earlier
statement documents.

For example, the following illustrates the format only. It is not an analysis
result for an identified game or an observed play session:

```text
玩法规则速览
判断 1
关联视图 1（状态更新链；本次局部发现路径）
输入与路径条件：【机器推导】已保留路径条件的输入读取以来源字节掩码 $10 参与比较；完整按键作用未知。
输入与路径条件：【硬件布局假设（待验证）】该读取采用标准手柄格式时，$10 可能对应 R；设备及读取完成情况未验证。
状态变化：【机器推导】所列 RAM 操作在保留的局部路径中为一次 8 位递增。
后续判断：【机器推导】保留的比较用值等于 1。
候选结果：【调用者解释（待验证）】调用者将此条件解释为候选进程推进。
关联边界：其他运算输入和未覆盖路径尚待核查。
```

These labeled records do not assert a complete execution order, a logical AND
of all listed guards, or a confirmed player action. Exact input/read/write
associations cannot be replaced by a common RAM address. The overview does not
discover the game inventory or establish a game's core loop. It reuses the
canonical facts while the six detailed chapters, unresolved questions and local
coverage remain available unchanged. With no supported summaries, the overview
states that this scope lacks enough association evidence.

### Follow register calculations into a state write

A draft can connect an actual state read, register calculation, data store and
later threshold through optional `value_provenance`. Its flat `nodes` and
`stores` retain the original event identities and share common prefixes. The
qualification is `conditional-trace-register-value` for a qualified FC/NES trace
or `local-discovery-register-value` for an SFC discovery path. Older sources
without this capability keep the field absent.

For example, `LDA counter; CLC; ADC #1; STA counter` can retain the original
counter read, incoming carry, operand, register result and actual store instead
of describing only the final assignment. `SBC`, register copies and the retained
`AND`/`ORA`/`EOR` value dependencies use the same graph. A read leaf identifies
one actual byte read; existing `memory_flows` alone choose its earlier physical
writer. A copy through another RAM cell can therefore retain an earlier update
without equating the two cells or extending symbolic input identities.

The source owns each node's `id`, `point_id` and `source_refs`. `read`, `constant`
and `unknown` leaves distinguish actual reads, original immediate bytes and
unproved earlier origins. `transport` retains one original register-continuity
step. `arithmetic` and `logical` nodes retain ordered `left` and `right` byte
references and the original `before`, `operand` and `result` byte facts. An
arithmetic node also retains `carry_in`, `decimal_mode` and its CPU `model`.
These are source facts, not a new arithmetic simulation. Unknown scalars remain
unknown even when known bits survive. NES 2A03 arithmetic remains binary with
D set; SFC arithmetic keeps its own original decimal qualification. A mode or
carry selection that splits SFC discovery retains its separate states and does
not acquire a register-history bridge by sharing a program address.

Register unary nodes (`kind: "unary"`) retain `ASL/LSR/ROL/ROR`, SFC
accumulator `INC/DEC`, and `INX/DEX/INY/DEY` with the original `register`, CPU
`model`, width, `sources`, and `before`/`result` byte facts. `ROL/ROR` keep the
native incoming `carry_in`, including unknown; other unary operators use null
because they do not consume carry. These records use native results and never
recompute values or promote a null scalar from known bits. A word unary node
keeps both source bytes even when only one output byte is used.

This can connect an upstream RAM counter read and INC through `ASL A`, a later
ADC/store and a threshold. Register unary operations are counted separately
from RAM stores and RMW effects; a later STA does not acquire a fabricated
read of its target's old value. Memory RMW shifts keep their existing operand,
bus-write and result phases. Existing Boolean input-bit identities do not gain
register arithmetic support merely because the numeric value graph expands.
Same-value reloads, actual read events and original scope/control/phase limits
continue to govern provenance. Input contribution and gameplay meaning remain
unverified.

Each store binding names its actual data `write_ref`, destination
`byte_position` and source `{node_id, byte_position}`. A word operation is one
node with both low/high operand bytes, shared by its actual output writes. Its
high byte does not discard the low-byte carry dependency. Mechanic graph nodes
of kind `value` and links `value-read`, `value-operand` and `value-write` retain
these identities. `value_mapping` on operand/write links keeps source and
target byte positions explicit.

The original RAM effect stays a `store` with `operand_reads: null`: a register
calculation is not a RAM read/modify/write operation. Rule parts separately
describe the value calculation and the actual write. A source read at one cell
is not called another cell's operation-before value. A same-value immediate
reload starts a new origin; a new RAM writer cannot replace the identity of a
read that already loaded a register. Unsupported operations, missing origins,
source frontiers and execution phases retain explicit boundaries. SFC value
history uses its original local fallthrough owner; qualified physical memory
can still carry the completed store through its separately supported control
transfers. FC value history retains its original committed trace qualifications.

Every visited read, operation, transport and store must belong to the selected
game scope. State overviews can link an original read with role `value-source`;
that role does not rename the cell or make it the store target. Candidate
outcomes still belong to the exact terminal condition. Numeric input dependency
does not create an input-copy, bit-function or counterfactual-effect proof, and
an entire-byte dependency does not borrow a caller label for one bit. Gameplay
meanings and whole-game coverage remain unverified.

### Follow register-operation flags directly into a condition

An arithmetic node's optional `flags_after` retains its own native C/Z/N/V
facts as `value: true`, `false` or `null`, each with its exact `source_ref`.
These original operation facts remain separate from the later branch outcome.
An explicit caller branch choice cannot replace an unknown native flag.

Optional `value_provenance.conditions` binds one exact branch `point_id` and
`flag` to the actual register `operation_id`, with the producing flag's
original source reference. This root can retain an ADC/SBC calculation without
a result store and follow its operands to actual reads; only existing physical
`memory_flows` identify those reads' earlier writers. Equal values or a shared
RAM cell cannot establish that relationship.

C/V conditions use the typed `arithmetic-flag` predicate with the original
ADC/SBC operator, width, flag and tested state. N/Z keep their existing result
predicates. Mechanic graph links of kind `value-condition` connect the original
operation to its condition and name the tested flag; they do not map C/V to a
result-byte bit or invent a byte coordinate.

Logical `AND`/`ORA`/`EOR` nodes can retain their native Z/N flags. Register
`ASL`/`LSR`/`ROL`/`ROR` nodes retain C/Z/N, while accumulator/index increments
and decrements retain Z/N. Their optional `flags_after` contains only the flags
actually written by that operation, with the same nullable facts and exact
source references. For example, `INC counter; LDX counter; DEX; BEQ ...` can
connect the actual RAM update to the decrement's zero test without an extra
store, reload or comparison. A direct logical test retains the calculation and
its original read sources, without establishing which input bits affect it.

Shift/rotate C uses the typed `shift-carry` predicate with its original operator,
width and tested state. This is the operation's carry output, not a bit in the
result byte; incoming rotate carry remains a separate native fact. Z/N retain
the original result predicates and the producer's historical register width,
even if later M/X settings change. None of these register calculations invents
a RAM write or a memory RMW event. A later operation retires only its written
flags: a logical Z/N write cannot replace an earlier shift C or arithmetic V.

Each flag's actual writer retires its earlier origin even when the flag value
stays the same. Thus `ADC; CLC; BCC` cannot reuse ADC's carry, while
`ADC; LDA; BVS` can preserve ADC's V origin after LDA replaces N/Z. All visited
points must remain in the selected game scope and obey the original control
and execution-phase boundaries. The existing qualified FC/NES trace and local
SFC discovery qualifications remain distinct; this adds no NES discovery value
coverage or verified gameplay meaning.

### Follow a load or register transfer directly into a condition

Optional `value_provenance.register_results` binds a bare load or register
transfer to a later N/Z test. For example, `LDA table,X; BEQ ...` can now
retain the actual selected ROM read and its original index ancestry without
inserting a store, comparison or arithmetic operation. Direct RAM and input
reads also qualify without a ROM selection. A zero-update result remains a
`condition` view and appears in the play guide; only genuine upstream RMW or
register operations create an update chain.

Each `register_results` record owns its original `id`, `point_id`, `operator`,
destination `register`, CPU `model`, historical `width_bits`, nullable `sources`
byte tuple, native after-result `result` tuple and required Z/N `flags_after`.
Every native flag keeps its nullable value and exact `source_ref`. A condition
names the record with `register_result_id`, its branch point, tested `z` or `n`
and original `source_refs`. Source qualification stays on `value_provenance`:
conditional NES trace and local SFC discovery remain distinct. The packet is
neither a numeric value node nor an update, and adds no fake read or write.

NES supports `LDA/LDX/LDY`, `TAX/TAY/TXA/TYA` and `TSX`; SFC supports the same
loads and four A/X/Y copies plus `TXY/TYX/XBA`, excluding `TSX`. SFC `XBA` owns
an 8-bit N/Z result even when M selects a word accumulator. Unsupported stack,
direct-page and pull identities are not recovered from numeric knowledge.
`TSX` can retain an unknown source rather than inventing a stack-pointer read.

The full original packet remains available. For causal explanation, Z follows
all destination result slots; N follows only the last slot, the high byte of
a word or the sole byte of a byte result. A source byte's own `byte_position`
is not its destination result slot. A relevant null slot leaves an explicit
unknown boundary: N does not borrow the low byte when its high source is
missing, and Z does not treat a partial tuple as complete. Native known bits,
result values and a caller's branch choice cannot fill missing source identity
or unknown native flags. Later M/X settings do not replace the flag writer's
historical width.

The graph has a separate `register-result` node and `register-result-source`
edges with `result_mapping` source/destination byte coordinates. Its
`value-condition` edge names the original flag without a result-byte bit or a
duplicate flag value. Existing actual-read leaves and physical memory flows
alone select earlier writers. Same-value later writers, branch-local aliases
and aggregate producer references do not replace those identities.

Keep original per-flag retirement, phase/control/frontier boundaries, source
and read scopes, independent RAM cards and point-qualified labels. Whole-byte
value dependencies do not acquire a caller's exact-bit meaning or expand the
Boolean input model. Input contribution, counterfactual response and candidate
progression, victory or loss remain unverified on the exact caller-selected edge.

### Follow a memory RMW result directly into a condition

Conditional NES traces and local SFC discovery can bind a branch directly to
the physical result of memory `INC`, `DEC`, `ASL`, `LSR`, `ROL` or `ROR`.
For example, `DEC counter; BEQ ...` can retain the decrement and its original
input guard without inserting a reload or comparison. The original
`state_changes` effect alone owns optional native `flags_after`: `INC`/`DEC`
write Z/N, while the four shifts and rotates write C/Z/N. Each fact retains
`value: true`, `false` or `null` and its exact `source_ref`. No V fact is added,
and a caller branch choice cannot fill an unknown native flag.

The condition's optional `memory_result` names that exact `effect_point_id`,
its complete `result_write_refs`, source `qualification` and `source_refs`.
The qualification is `conditional-trace-memory-result` or
`local-discovery-memory-result`; it does not claim an earlier physical writer
was found. Width and operator remain on the original effect. This packet
creates no register-value DAG node, fake reload or extra arithmetic update.
The effect's `operand_reads` are operation-before inputs, never the result
tested by the branch. Existing physical memory flows alone identify their
earlier writers.

Only definite `rmw-result` writes bind the result. A NES dummy write stays in
the physical event inventory but cannot be selected as the result. SFC word
effects keep their original bus order; the packet lists result references by
logical byte position 0 then 1, which is not a new execution order. The whole
operation keeps both original operand bytes and counts as one physical update,
including when the typed N predicate tests its high sign bit. Missing upstream
flows leave explicit boundaries while the proved terminal update can stand
alone. A `memory-result-condition` graph link connects the existing effect to
the exact condition and names its flag, with no result-byte coordinate or copy
of the native flag value.

This result support covers only those six official instructions. SFC TSB/TRB
test an operation-before expression, and undocumented NES combined operations
can set flags from a different calculation; their writes do not qualify merely
because they are RMW events. Per-flag retirement, original control and phase
boundaries, and each producer, read and writer's game scope still apply.
Independent RAM views, exact input masks and point-qualified caller labels
remain separate. A candidate outcome stays bound to its original edge and
remains unverified; an update or branch does not establish its gameplay meaning.

### Read memory BIT N/V as operand-bit conditions

For memory `BIT`, N and V can retain the original operand read on a qualified
NES trace or local SFC discovery path. The existing typed predicate is
`bit-test` with `expression: "operand"`: N selects bit 7 or 15 and V selects
bit 6 or 14 at the original 8- or 16-bit width. In this condition, V names an
operand bit rather than arithmetic overflow, and neither test describes an
accumulator or written result bit. BIT's Z expression remains a separate test
of A with the operand. SFC immediate BIT does not produce these N/V identities.

The `bit-operand` subject names the exact actual read. A word N/V condition
names only the high physical byte, with mask `$80` or `$40` and logical byte
position 1; the original low-byte read remains in the source inventory.
Existing physical `memory_flows` alone identify that read's earlier writer.
Thus `INC flags; BIT flags; BVS ...` can connect a real earlier update to its
later use, while BIT itself adds no write, state update, register-value DAG
node, `memory_result` root or schema field. A word update still retains both
operation-before operand bytes and counts once. A plain stored operand can
retain its independent RAM association without becoming an update chain.

Keep the BIT instruction, original width and flag/read references even if a
later store changes the same cell before the branch. Equal values and current
RAM aliases cannot replace that earlier read. Each later flag writer retires
its own origin; original control, frontier, phase and game-scope boundaries
still apply. Unknown native flags and read values stay unknown independently
of the chosen conditional branch or an explicit caller branch choice.
Exact-bit input names do not widen to whole reads or other bits, and a source
bit relation does not prove a button's effect. Candidate outcomes remain
unverified interpretations on their own exact edges.

### Keep both sides of NES memory BIT Z distinct

On a qualified NES trace, documented zero-page and absolute memory `BIT` can
retain the original test `(A & operand) == 0` or `!= 0`. The `bit-input`
subjects identify A's retained sources, and `bit-operand` subjects identify the
original operand read. Both sides can contribute independent actual input and
RAM reads. Their source-byte masks limit which retained bits participate; this
does not establish that one input alone is sufficient to select the branch.
Partial known-zero bits exclude impossible contributions, while unknown bits
that can still be 1 remain possible participants.

A proved pure structural constant supplies a directional mask. A constant A
uses `zero-test` with `expression: "masked-operand"`, testing the original
operand under that mask. A constant operand uses the existing `masked-value`,
testing A's retained value. Proving a RAM constant requires the exact physical
writer as well as its Boolean constant expression; an authenticated ROM literal
can also supply a constant. A known numeric sample from a dynamic input recipe
is not such a proof. Dual dynamic inputs, partial expressions or missing
identity keep `retained-expression` and their admitted sources. The new
`masked-operand` contract has matching expression/operation widths of 8 or 16
bits. That directional predicate retains its existing NES producer and SFC
interpretation rules; complete BIT Z source formulas above are a separate root.

The constant side remains in original predicate proof, with actual reads,
writers and literal references preserved. It is not listed as a dynamic
condition subject. A structurally proved zero expression has no participating
subjects; its original accesses, input candidates and physical flows remain in
the global report. Do not reconstruct omitted participation from current RAM
aliases, equal values or the chosen branch.

Two-read input functions retain their original bit equations. An exact
single-bit acceptance table applies only to the named direction:
`masked-operand` uses the `bit-operand` side, while a BIT `masked-value` uses
the `bit-input` side. A joint or ambiguous legacy SFC predicate keeps the
functions and source associations without promoting either side's table into
the whole condition's trigger rule. Existing AND/result predicates retain
their separate meanings.

BIT still adds no update, write, value-DAG result or `memory_result` root.
Earlier real updates follow their own actual reads and physical writers, while
independent RAM views remain available. Retain the original producer and flag
references through permitted later stores, with the existing per-flag,
control, frontier, phase and scope boundaries. A native unknown stays unknown
despite a caller branch choice. Exact input masks and point labels do not
widen, and candidate progression or victory remains unverified on its exact
edge.

### Follow an index or pointer into a selected ROM read

Optional `value_provenance.address_selections` records one original ROM-selection
instruction per owner. It keeps the native model, point, ROM-read qualification,
direct indexed mode, X/Y register, historical 8/16-bit index width, nullable
source-byte identities and native `before` byte facts. Its one or two `reads`
retain exact actual-read references, CPU addresses and ROM file offsets. Index
width and read width are independent: a byte index can select a word read, and
a word index can select one byte. A null source slot stays unknown even when
the corresponding native byte is numerically known.

The native factories qualify direct absolute-indexed X/Y ROM reads on NES/SFC
and SFC long-indexed X reads. A qualified record establishes ROM classification;
`GameplayAccess.space: "other"` alone does not. Shared admission binds the
original packet to its actual reads and source identities without remapping the
ROM or solving another address calculation. This direct indexed wire shape and
its existing behavior remain unchanged. RAM/IO targets and unproved modes do
not acquire a ROM-selection claim.

The `addressing_mode: "indirect"` variant records original pointer-selected ROM data reads:
NES conditional traces support official `LDA`, `ADC`, `SBC`, `AND`, `ORA`, `EOR`
and `CMP` in `izx`/`izy` modes. SFC discovery supports `(d)`, `(d,X)`, `(d),Y`,
`[d]`, `[d],Y` and `(d,S),Y` when complete original pointer evidence and actual
ROM operand reads are retained. It preserves native address/mapping results;
display operand text and a current register value never reconstruct the address.

Each indirect packet's `pointer` owns its 16-bit two-read or 24-bit three-read
tuple. A slot contains `read_ref`, nullable `cpu_address` and nullable `flow`;
the actual access remains the sole owner of its value and partial bits. NES
pointer refs are the original `data_reads/0` and `/1`, separate from operand
read `/2`; SFC refs name original `data_pointer/source_bytes` entries. A
non-null flow belongs only to that slot, rather than being duplicated in
top-level `memory_flows`. It must bind the exact actual read to an original
definite, non-dummy physical write fact. Numeric write witnesses, equal values
and later same-cell writes do not select a different physical writer.

An indirect packet's nullable `index` keeps `stage: "pointer-address"` for
pre-indexed X or `"data-address"` for post-indexed Y, its historical 8/16-bit
width, nullable sources and native `before` facts. Unindexed SFC modes have
`index: null` and do not require a known X mode. Pointer width, index width and
the one/two selected data bytes remain independent. Unknown index identities
are not recovered from known native values. Complete unlocated stack-relative
pointer reads may retain null CPU addresses and flows; missing or partial
pointer tuples are not assigned guessed low/high slots. DBR, D and SP
qualification references do not imply that their upstream sources were traced.

Retention follows an existing numeric store, operation or comparison root, or
an explicit `register_result_id` load/transfer condition, into its actual read.
It then retains that read's selection and original index sources without adding
selection or pointer reads to the numeric operand iterator. Bare `LDA table,X; BEQ ...` is
covered through its explicit original result binding, never by searching
aggregate producer references or a matching PC.

The mechanic graph has a separate `address-selection` node. `read-index` edges
carry source-byte and index-byte coordinates into it; `selected-read` edges
point to existing actual ROM reads. Indirect `read-index` edges retain their
index stage, while `read-pointer` edges retain original pointer-byte positions,
including the third bank byte. These edges supply no result byte, mask,
arithmetic operand or new write. Word reads share their complete address owner.
An N condition follows the highest relevant result source byte while retaining
the complete original address packet and all pointer slots.
Repeated PCs, equal index values and later overwrites retain distinct original
event identities, widths and references.

The draft distinguishes index/address sources from numeric value sources.
RAM navigation uses `address-source` for actual pointer or index-source reads, and an
input used in both paths retains both roles. Existing independent RAM views
and exact point labels remain available. Value-source input names use their
admitted whole-byte mask; an AND or index width does not itself prove a button
bit's effect. A zero-update lookup can appear in a `condition` view and the
play guide; only real upstream RMW or register operations create an update
chain. The lookup itself adds no update.
An actual pointer RMW counts once at its original instruction, including word
operations; pointer reads and initialization stores do not by themselves qualify
an update chain.

An index explains the selected address; the loaded value remains its separate
actual-read fact. Different addresses may contain the same value, so this
dependency does not establish Boolean bit influence or a counterfactual effect
on a branch or game result. Source, read and condition scopes, unknown slots,
control/phase limits and exact-edge unverified caller candidates remain in
force. Historical widths are not replaced by a later M/X mode or register value.

### Follow computed values into a comparison

Optional `value_provenance.comparisons` retains canonical consumption records
for original `CMP`/`CPX`/`CPY` instructions. Each record names its original point,
register, CPU model and historical width, all `left`/`right` byte sources, native
`before`/`operand` facts and C/Z/N `flags_after` facts with exact references.
Null scalars and flags remain unknown independently of known bits. A comparison
has no register-result byte or writeback and does not itself count as an update.

Each `conditions` entry is a strict union: a register-operation flag use names
`operation_id`, while a comparison flag use names `comparison_id`. Both bind an
exact branch point and tested flag. For `INC counter; LDA counter; ASL A;
CMP #2; BEQ ...`, the comparison use can retain the computed value and earlier
RAM update without a result store or reload. An ADC before CMP remains a value
source; CMP owns the tested comparison flags.

Word comparisons retain every LHS and RHS byte. Immediate operands keep their
original bytes; memory operands identify actual reads, and existing physical
`memory_flows` alone select earlier writers. The existing typed threshold
predicate keeps its meaning: comparison N describes the wrapped subtraction
sign of LHS minus RHS, not the register's sign bit or a signed less-than test.

Every visited source must satisfy the original game scope, local path,
frontier and execution-phase boundaries. A retained comparison predicate alone
does not grant a numeric bridge across those boundaries. RHS dependencies do
not automatically suppress independent RAM association cards. These records
add no Boolean input influence or verified action, variable or victory meaning.

### Read each state's machine role

The Chinese `draft_text` places `状态变量速览` after the rule overview and before
the detailed chapters. Each draft's `state_summaries` indexes supported RAM data
uses in that game's scope. A cell's identity is its exact `space` and `address`, and
`semantic_role` remains `null`. Its `read_refs`, `write_refs` and
`operation_point_ids` lead to the original access and update records. This local
index does not replace the report's global `state_variables` inventory. An empty
local list means no supported state overview is available in that scope.

`condition_uses` preserves each retained condition reference, analysis point,
operand role, mask and logical byte position. An `actual-read` use identifies a
specific retained read in that cell's local `read_refs`; a `value-equivalent`
use can have `access_ref: null` and does not invent a physical read. The
overview's `statement_indices` refer to pure machine state statements for that
physical cell, whose original source references support the listed accesses and
condition proofs. The referenced machine text distinguishes an operation's write target
from its actual operand and displays its width, retained values or unknowns,
write certainty and physical phase. A total counts physical read/write events;
an intermediate bus write remains separate from the operation's result and does
not count as another increment. A byte's position in a 16-bit operation does
not turn it into an independent counter. Full details remain in the original
operation records.

`related_rules` navigates to this same draft's `rule_summaries` by
`rule_summary_index`. Its roles distinguish `tested-value`, `guard-value`,
`write-target`, `update-operand` and `value-source`. Those associations come from the original
rule or update owner. Read the linked rule's existing input parts, condition,
candidate results and boundaries with their qualifications; a shared address
does not create an additional input-to-condition or state-to-outcome proof. A
cell inventory can retain an old input copy and a later constant overwrite
without reconnecting the old input to the later test. A port operation can read
one cell and write another without making the read cell its write target.

`meanings` keeps caller labels separate: each entry retains its `annotation_id`,
the exact `at_point_ids` where that label was supplied, and its standalone caller
state `statement_index`. A label at one point does not rename the cell at all
other points or establish score, health, lives or a game phase. The pure machine
overview and these unverified meanings remain separate, and `boundaries` retains
the limits of the association. Counting updates or finding a threshold alone
does not verify a gameplay role or a victory condition.

### Choose the next verification task

Each draft's required `verification_tasks` array turns supported interpretations
and rule associations into explicit investigation questions, shown in the Chinese
`待核查清单`. Every task keeps
`status: "unverified"`, a `question`, a `suggested_check`, and the original
`source_refs`. The list suggests further work; generating a check is not evidence
that it was performed or that a game meaning is correct.

Resolve `statement_indices`, `rule_summary_indices` and `state_summary_indices`
against the same draft's canonical statements and two overview arrays. These
indices preserve the task's actual support and provide navigation; they do not
create another input-to-state or state-to-outcome proof. A task's typed `target`
keeps the interpretation or association being checked:

- `control-meaning` retains the caller's `annotation_id`, exact `access_ref` and
  source-byte `mask`; a label for another mask does not identify this action.
- `state-meaning` retains the caller's `annotation_id`, physical `space` and
  `address`, and original `at_point_ids`. A proposed meaning at one point does
  not rename the cell throughout the game.
- `outcome-meaning` retains the caller's `annotation_id`, exact conditional
  `edge_ref` and proposed outcome `kind`.
- `controller-layout` identifies its canonical layout `statement_index`; resolve
  that statement's structured `input_layout` identity. Check the stated device, automatic
  read and protocol prerequisites before assigning real button meaning.
- `rule-behavior` identifies one exact `rule_summary_index`. Check that retained
  condition/update association and its source assumptions before treating it as
  a player-facing rule.

A caller question can retain empty rule/state navigation arrays when the local
evidence does not qualify an association. Its original canonical caller
statement still supports the question. A historical read outside the selected
scope does not create a local read, state cell or rule link.

Keep caller meanings, hardware-layout hypotheses and conditional machine
relationships distinct when recording additional evidence. The task's status
stays unverified in this generated report. An empty task array means no
supported task of these kinds was generated in that scope; it does not establish
verified gameplay or whole-game completeness. The original
`unresolved_questions` and coverage gaps remain available.

## Reuse a completed cartridge analysis

In an MCP session, pass the exact Evidence ID returned by one of those tools:

```json
{
  "source": {
    "kind": "retained-evidence",
    "evidence_id": "ev_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

The example ID is a placeholder. References resolve only within the session
that retained the source analysis. The workflow retains its contributing source
before publishing the gameplay Evidence, whose `evidence_links` identifies it.

The CLI uses the same input and application workflow. Put complete portable
cartridge-analysis Evidence under `source` in a JSON document, then run:

```bash
rea analyze-cartridge-gameplay /absolute/path/gameplay-request.json --json
```

Its request has the form `{"source": <complete cartridge-analysis Evidence>}`. A bare
report is insufficient: the workflow authenticates the Evidence ID,
parses the original report and checks that the source subject's path, format
and SHA-256 match the cartridge. A one-shot CLI command has no earlier MCP
session from which to resolve a retained ID. Source paths and ROM coordinates
inside authenticated Evidence are preserved as supplied.

## Capacity while producing complete evidence

Long input and state chains can repeat a growing provenance prefix at many
writes and conditions. The application estimates those reference unions, draft
text and owned JSON/Evidence copies before materializing them, using live
JavaScript heap headroom. This admission check has no fixed gameplay document
or proof-count cap; available capacity depends on the running process. It does
not replace the CLI reader's or MCP SDK's incoming-document handling or the
MCP response delivery budget.

If complete projection exceeds that capacity, the workflow returns
`AnalysisResourceConstraintError` with resource `memory`, the allocation phase
and the relevant runtime string limit or measured heap headroom. It publishes no partial gameplay Evidence and does not
trim source references or alter the authenticated source. Select a shorter
original trace or smaller original discovery scope and submit its complete
Evidence; editing an authenticated report or deleting its proofs is not a
valid recovery. Source analysis and ROM bytes remain unchanged.

## Read concrete state changes

`state_changes` retains instruction-owned RAM writes throughout the examined
source, including assignments before any branch and writes on unconditional
paths. A conditional rule reuses the same operation record when that write falls
within its qualified basic block; the condition-to-effect link remains separate.
A write's existence alone does not make it conditional on a nearby branch.

Each operation keeps its actual width, `operand_reads` and `write_facts` with
certainty, physical write phase, logical byte position and supporting source
references. An `operand-effect` graph edge with relation `actual-operand` links
the actual `memory-read` node to its operation, preserving logical byte position.
It establishes the operation's input, separately from a `reaching-write` proof
that an earlier write reaches that read. Numeric values and partial bit facts
remain in the original `memory_accesses`; these links identify which records
support the explanation.
Unknown values stay unknown, partial bits are not complete numbers, and a
possible write is not described as guaranteed.

A proved store of 1 can be explained as “write 1”. An 8-bit INC with an actual
operand read of 2 and final write of 3 can be explained as “8-bit increment, 2 → 3”.
Without the original target-byte read, the old value remains unknown. In
particular, a device-port read can supply an operand without reading the physical
cell later written; that does not prove the target cell's old value. A prior
same-value write, display order or numeric source index cannot replace an actual
operand-to-target relationship.

Read-modify-write phases remain distinct. An NES dummy write is not a second
increment or a new initial value. One SFC 16-bit operation can read low then high
and write high then low; logical byte positions preserve the word while physical
order remains visible. The draft must not turn those bytes into two independent
increments. Increment/decrement descriptions retain their 8/16-bit wrapping width.
Bit-set/clear descriptions use the producing operation's own evidence; a later
condition or historical zero-test mask cannot supply a missing write mask.

A literal zero assignment is simply “write 0”. Its position near an entry does
not establish initialization or reset, and a counter change does not establish
score, health or lives. Those meanings still need further evidence or an
explicitly unverified caller description. Chinese state statements retain the
operation, read and write references and mechanic nodes within their game scope.

## Follow several updates into a condition

Chinese drafts can combine retained memory events into a `状态更新链`, qualified
as the same conditional trace or local discovery path as their source. The
sequence follows each exact write through `reaching-write` to a later actual
read, through `operand-effect` / `actual-operand` to its instruction, then to
that operation's result write. The sequence can repeat across several
read-modify-write operations before ending at a condition that names the final
actual read. Dummy writes remain separate physical phases, not additional updates.

The explanation retains the contributing read, effect, result-write and condition
nodes and their source references. It combines the supported slice for that
condition rather than joining through a shared RAM cell or including every nearby
instruction. An unrelated write on the same path is not part of this slice.
This is a dependency slice, not a complete execution timeline. Missing links, ambiguous or possible writes and unproved phase boundaries do not
become guaranteed transitions. Each operation keeps its original width and
before/after evidence.

When the retained beginning also has an exact input-copy link, an
`输入来源与状态更新链` can identify that earlier input source. An input-copy or
register-consumption proof alone does not transfer its mask or a button name
through a read-modify-write operation to the final tested bits. A separate
`input_result_links` proof can retain a qualified bit equation. This slice reuses retained memory operands and explicitly retained local
register-input records; it does not enumerate all register dependencies or carry.
TSB/TRB can retain an input source consumed through A, but an unrepresented A
source remains outside the slice. The explanation
does not establish a complete arithmetic derivation or show that changing a button
would change the result.

Source-only text describes the qualified machine sequence. Caller descriptions
of variables or outcomes on its actual followed condition stay
`caller-interpretation` and `unverified-meaning`, including multiple candidate
outcomes on one edge. The chain does not establish observed play, a verified
victory condition or whole-game completeness.

## Follow input values into RAM

`input_state_links` identifies an actual input-register read copied into a
physical RAM write, whether or not the program later branches on it. Each link
retains the input and write references and point IDs, target `space` and canonical
`address`, local relation, mask, and supporting `source_refs`. It describes one
actual written byte; a word store can have separate links for its bytes.

`local-copy` with `mask: null` retains an unchanged input byte.
`local-masked-copy` with a mask from 1 through 255 retains an input byte after a
locally proved AND. The original read, intermediate copies or mask operation,
and actual data write must form the supported local chain. Replacing a register,
unsupported arithmetic or an unproved control/phase crossing does not acquire
an input-copy claim. An input-controlled increment of a counter is a different
relationship and does not copy that input byte into the counter.

The mechanic graph connects the input node to the concrete `memory-write` node
using an `input-state-write` edge. Chinese control statements retain both exact
references and node IDs. Unknown raw byte values remain unknown even when the
copy relationship is proved. These links do not supply a button identity or
give the target a score, health or other game meaning; those interpretations
remain separately qualified or unverified. Control labels still require an
exact input-reference-and-mask match.

## Follow input consumed through a register

A supported SFC TSB/TRB operation can retain an input read that reaches its A
operand directly, without first copying that input into RAM. Its
`register_inputs` records keep the original `input_ref` and `input_point_id`,
`register: "a"`, the operation's logical `byte_position`, the input byte's
retained `mask`, the relation `local-register-input`, and source references.
These records are separate from the operation's actual RAM operand reads and
from `input_state_links`; consuming A does not establish a copied input byte.
An operation with no proved register-input source retains an empty array.
A scoped controls statement retains proved input-operand consumption even when
no later condition has been linked; that missing condition does not establish
progression or win/loss.

The mechanic graph uses an `input-effect` edge with relation
`local-register-input` from that input node to the consuming operation. An exact
operation/result-write and reaching-write/read chain can then connect this
consumption to a later condition. Chinese drafts retain the input, operation,
RAM write, actual read and condition references and their local-path
qualification. Their statement does not transfer the input mask to the result
bits or prove a counterfactual button effect. For example, TSB can consume an
unknown A while an already-set target still produces a constant result.

The source can therefore establish that an operation consumed a captured input
source without establishing a pressed button, a changed output bit or a victory.
Standard-layout button hypotheses and caller names remain separately qualified;
caller variable and outcome interpretations remain unverified.

## Read a proved input/result bit equation

`input_result_links` is separate from `input_state_links`. It records a supported
SFC TSB/TRB bit equation between an original register-input source and one definite
result-write byte. Each record retains `input_ref`, `input_point_id`, the original
RAM `operand_read_ref`, `write_ref`, `write_point_id`, logical `byte_position`,
an 8-bit `mask`, its relation, and supporting source references.

For TSB, an old RAM bit proved zero makes that result bit equal to the retained A
input bit: `local-bit-copy`. For TRB, an old RAM bit proved one makes that result
bit the inverse of the retained A input bit: `local-bit-inversion`. The admitted
mask intersects the original register-input mask with those proved old operand
bits. Unknown old bits supply no equation. Saturated constant bits—old ones for
TSB or old zeros for TRB—also supply no input/result link, even if a numeric
result happens to match an input value. Input consumption can remain proved
without any input/result equation.

The logical byte position can be high after a supported word/XBA path, but its
mask still names bits within that original input byte, from 1 through 255.
Physical byte order, result certainty and the original operand read remain
separate evidence. An equation does not replace an unknown raw byte with an
invented numeric value or substitute another cell for the actual operand. A WRAM
port can read one cell and write the next; the equation uses that actual operand,
not an assumed old value at the write destination.

A scoped controls statement can retain the equation even when no later
condition has been linked. An exact later write-to-read flow and actual condition read can consume these
proved result bits. The explanation retains the source qualification and the
input, operand, result-write, read and condition references. The equation is
conditional on the retained source facts; it does not prove a difference in an
entire flag, the effect of changing a physical button, an observed press or a
verified victory. Hardware-layout hypotheses and caller meanings retain their
separate unverified status.

## Explain a conditional NES trace sample

The same `source` field also accepts completed `trace_nes_code` Evidence.
This adds no second source or separate witness list: every point, input read,
branch, RAM change and JSON Pointer in the gameplay report refers to that one
trace's normalized result.

When the trace retains an actual standard-controller read source, the report
can identify the sampled button from its serial position and supplied controller
state. Those names describe the conditional model and selected sample. The
mapping stays unknown when a sample does not prove one button position, including
ambiguous positions or the serial tail after all eight buttons. The trace tool
derives a path from explicit CPU, RAM, mapper and controller
assumptions; branch choices are assumptions as well. It does not observe a
physical console, an emulator session or a player pressing a button.

Only applied trace instructions support state changes and followed branches.
Stopped or unsupported work remains an explicit boundary; an attempted frontier
read is not an applied instruction. One sampled path cannot establish an
unexamined branch or whole-game coverage. Discovery-only reports continue to
leave button mappings unknown. Score, objectives and win/loss names still need
independent evidence or explicitly unverified caller descriptions.

Conditional attribution may follow nested NES `JSR`/`RTS` calls in this one trace.
Each admitted pair retains `conditional_rules[].region.call_contexts`: original
call, entry, return and committed continuation points, plus the low and high
return-byte stack writes, actual reads and their original RAM origins. Both
origins must identify those exact writes, and an independent scan must agree
that they are the latest physical writers. Matching numeric return addresses
alone is insufficient: even a same-value overwrite of a return slot breaks this
ownership. Missing returns or committed continuations, interrupts, DMA phases,
unproved calls and unmatched returns stop this attribution. NES discovery retains its
existing basic-block boundary; SFC discovery has the separately qualified call
contexts described below.

A followed input guard can therefore own a callee's actual counter update, and
an exact RAM write-to-read chain can connect it to a later threshold and caller
candidate outcome. The region still stops at the next branch; a condition inside
a callee cannot use a return from a frame it did not enter. Guard statements and
their rule-summary excerpts retain the physical call proof. Each graph link to
an effect includes only calls entered by that point, preserving repeated calls
as distinct events. Calls remain barriers to register/input-bit propagation.
This is a conditional source relation, with unverified action, score and victory
meanings; it does not establish a physical press or whole-game behavior.

### Explicit controller updates

Use `controller_updates` in `trace_nes_code` or `explore_nes_code` to describe
changing caller input assumptions at exact code positions. For an authored
routine with its second poll at instruction 5 / `$800B` and third poll at
instruction 8 / `$8012`, the following fields describe `0→1→0` for live A:

```json
{
  "initial_controllers": {
    "model": "standard-controllers",
    "buttons": [0, null],
    "strobe": true,
    "dma_reads": "absent",
    "oam_dma_pending": { "status": "none" }
  },
  "controller_updates": [
    {
      "before_instruction_index": 5,
      "expected_address": 32779,
      "port": 1,
      "buttons": 1
    },
    {
      "before_instruction_index": 8,
      "expected_address": 32786,
      "port": 1,
      "buttons": 0
    }
  ]
}
```

Add those fields to the ordinary source request and substitute the actual
instruction ordinals and addresses of the selected ROM path. They specify
source positions, with no frame, elapsed-time or physical-input claim. An address
mismatch stops before the whole group; the tool never searches for a matching
address later. Groups preserve caller order, including repeated port updates.
Partial byte facts and explicit unknowns retain their uncertainty. Under low
strobe, a previously frozen report keeps its earlier sample until source code
relatches it; changing live input alone does not replace that report.

The update group commits only with its containing instruction. Retained
`controller_updates.applied` entries identify original request rows and actual
relative mapper-event indices. `frontier` identifies rows attempted by a failed
instruction, and `pending: {start,count}` names the exact untouched suffix of the
original input array. They do not enter committed final controller state.
Inspect each exploration path's own coverage. Omission and an explicit empty
sequence stay distinct.

In the literal three-poll regression, the two bit formulas distinguish a
conditional released-to-pressed pair and a later pressed-to-released pair. Their
actual result reads guard two counter increments, which reach a later threshold
through exact physical RAM writes and reads. A same-ROM `0→0→0` source retains
its own path without those increments. Drafts preserve both machine chains and
unverified caller action/result names. No frame rate, input duration, commercial
game meaning or observed victory follows from this example.

Paired gameplay reports retain each side's update coverage inline. Button-only
classification requires identical ordinal/address/port anchors; changes to
anchors, ports, presence or sequence length remain mixed assumptions. Missing or
inconsistent coverage, unowned original button events, or changed original event
payloads prevent the model contexts from being confirmed. This checks retained
source ownership and does not replay CPU feasibility.

### Exact memory write-to-read chains

`memory_flows` connects a qualified internal-RAM write to a later actual read in
the same conditional trace. Each record keeps its physical address, write and
read point IDs, exact `write_ref` and `read_ref`, supporting `source_refs`, and
the qualification `conditional-trace-last-writer`. A separate scan of committed
CPU and interrupt writes must identify that physical cell's latest write, and
the read's original RAM provenance must identify the same write. The dummy and
final writes of a read-modify-write instruction remain distinct: a later load
must cite the actual final write when that is the retained source.

The mechanic graph keeps these concrete writes and reads as separate nodes,
joined by a `reaching-write` edge. Drafts can then explain a sampled sequence
such as “an input-qualified path increments this cell; the later load reads
that final write; a comparison tests the loaded value”. Sharing a RAM cell node
alone cannot establish that sequence. Initial values, mismatched or ambiguous
origins, and unrepresented writes do not acquire a last-writer claim. These
links retain the trace's assumptions and do not establish observed gameplay,
general cartridge-RAM bank behavior or a variable's score/health meaning.

## Follow a committed NES controller-packing loop

`input_bit_links` retains bit-level provenance in a supported conditional
`trace_nes_code` path. A standard-controller read's D0 can reach carry through
LSR A, then enter an actual RAM ROL result. Repeated committed loop iterations
can move earlier input bits through later rotates into a packed byte. Each link
names the original input read and point, source bit, target bit and actual
physical result-write event. Dummy writes are separate bus phases and do not
become the packed result. The ordinary input-copy and SFC result-equation arrays
keep their own meanings.

For an eight-read ROL packet, the first read's D0 can reach bit 7 and the eighth
read's D0 bit 0. This is proved from the retained instructions and physical write
order, not inferred from a familiar address or a coincident numeric packet.
An ordinary branch already committed in that trace can preserve the carried bit
state along its selected path. The report keeps explicit caller branch choices
as assumptions; it does not generalize across unexamined branches, calls,
interrupt barriers or unknown operations.

A later condition uses a packed input bit only when its actual-read mask
intersects that bit and the read reaches the same physical result write. Testing
the packet with `AND #$80` can therefore select the first retained serial sample
without attributing the other seven buttons to that condition. A same-value
overwrite owns a different write: earlier standalone bit-packing facts remain,
but they cannot supply input identity to a condition that reads the replacement.

Standard-controller names describe each exact conditional trace sample and its
retained serial position. They establish neither observed button presses nor a
global mapping for every read at that code address. Chinese statements preserve
the input and physical write references, bit positions and qualified condition
use. Caller action, variable and candidate outcome meanings remain unverified;
packing eight bits does not establish whole-game behavior.

## Compare two retained input reads

`input_pair_links` preserves a supported Boolean function of two distinct actual
input-read bits in a conditional NES trace. The earlier and later references are
ordered CPU reads, not automatically previous/current frames or two separate
hardware sampling times. A frozen report may be read after its original latch;
retain the original live/report origins rather than assigning a frame label to
RAM.

Each link names both original input reads and points, their source-bit positions,
the actual result write and target bit, and a four-bit `truth_table`. Table bit
`earlier * 2 + later` is the output for that input pair: `$2` is true only for
`0→1`, `$4` only for `1→0`, `$8` only for two ones, and `$6` when the bits differ.
The retained function must depend on both source bits. Its output value in one
trace alone does not establish this relation; constants, unknown operands or a
replacement RAM write do not acquire a missing source identity.

When both original bits are D0 samples of the same port and button in the
standard-controller model, the model's active-high meaning can qualify the
`0→1` pattern as a transition from released to pressed state, and `1→0` as the
reverse. Two ones mean only that both retained reads have the pressed state;
they do not prove uninterrupted holding between reads. A function combining
different ports or buttons remains a bit relation. Unknown identity, polarity or
caller-provided action names do not establish a physical button transition.
SFC layout hypotheses alone do not provide this NES conditional-trace proof.

A later condition can use the pair only through its exact result-write/actual-read
flow and intersecting target-bit mask. Pair graph edges preserve each input's
earlier/later role, the original source bit, target bit and truth table. Chinese
input-comparison and state-update statements retain these references and the
selected branch assumptions. Caller control, variable and outcome descriptions
remain unverified; the relation does not establish an observed press, a
counterfactual response to another input or complete gameplay.

## Follow a local SFC discovery path

SFC discovery can supply WRAM `memory_flows` qualified as
`local-path-last-writer` or `local-join-last-writer`. The first identifies the
actual latest physical data write along a qualified local CPU path; the second
requires every retained original incoming path at each crossed acyclic join to
retain that exact same physical write event. Both identify the corresponding
later actual-read position. A raw numeric source index can retain an older
same-value witness; it does not select the latest write. A RAM-version
identifier alone does not prove this relationship either. Unproved path or execution
phase boundaries do not acquire a flow, and each same-value overwrite retains
its own write event.

Physical WRAM continuity can cross each followed alternative of an original,
source-qualified conditional branch. When both alternatives are followed, each
child inherits the incoming physical writers and keeps its own subsequent
writes; the two histories are separate conditional possibilities. The proof
keeps both exact edge records with their original followed or excluded
admissions, the branch instruction and source facts, and the unchanged
RAM-version boundary. Each destination must be a supported decoded CPU state outside
independent roots. At a join, every original followed incoming edge must have
a qualified continuation and agree on the exact writer. One unsupported incoming
edge, missing writer or conflicting writer stops inheritance for that byte.
Distinct same-value writes cannot agree through equal values, numeric indices,
register origins or RAM versions. Unresolved or incomplete branch packets,
cyclic incoming history, frontiers, unproved calls or returns, staged stack operations, interrupts and
device-transfer phases also end this continuity. A numeric known flag is not required when retained source
constraints independently exclude an alternative; a followed edge alone is
insufficient.
The original discovery loader validates these alternatives against the source
constraints before gameplay adaptation; memory continuity reuses that validated
qualification rather than running another condition solver.

Physical WRAM history can also follow original direct `BRA`, `BRL`, `JMP`
and `JML` transfers. The decoded direct encoding, sole target and sole original
followed edge must agree, with supported decoded CPU endpoints, unchanged RAM version
and no pointer, frame or stack-transfer owner. Relative byte/word jumps and
absolute/long jumps retain their exact original instruction, target edge and
source/destination facts. This lets an if/else arm's update reach its later
actual-read threshold after an unconditional jump. Indirect
jumps remain boundaries, even when an indirect target has a concrete value.
Cycles through direct jumps still cut inherited memory history.

Physical history can also cross decoded direct `JSR` absolute and `JSL`
absolute-long calls with their source-proven, fully matched nominal `RTS` or
`RTL` returns. Each admitted pair requires an original `physical-wram` frame,
the exact call and return edges, complete saved-byte identities, actual push
events and pulled-byte records, and the exact raw continuation address.
The original discovery validator owns that protected frame proof. An equal
return address, old numeric RAM read witness or unchanged RAM version cannot
replace it: even a same-value overwrite of a saved return slot destroys the
original ownership. Constructed stack targets grant no saved-call identity.
An entry-side flow retains the matched returns that qualify its call admission;
these references do not mean it has traversed those returns or inherited their
writes. A return-side flow retains only its own matched return packet.
Each retained edge still requires supported decoded endpoints, unchanged RAM
version at that edge, no frontier or independent root, complete qualified
incoming history and no cyclic inheritance. Pending continuations emit no
cross-return data flow. Opaque frames, staged `stack-step` calls, indirect calls,
interrupts and stack or device execution phases remain boundaries.

Ordinary complete decoded stack saves and restores can also preserve physical
WRAM history through their original sequential edges. The original decoder owns
width, bus order and complete effects; gameplay does not resolve them again.
Actual stack writes and ordered invalidations retire only the physical data
writers they can affect, including same-value writes. Unknown SP can retain a
disjoint writer when the original footprint proves disjointness; a full WRAM
invalidation retains none. Stack reads and writes keep their stack purpose and
never become gameplay data flows. The proof retains the original instruction,
facts, reads, writes, invalidations and effect inventories, including a pull
with no RAM writes followed by an unchanged instruction corridor. Original
phase, frontier, root, incoming-history and cycle boundaries still apply.

Call, return and ordinary stack instructions retain their actual ordered RAM
writes and invalidations as physical effects. A stack write retires a writer at the same
cell and never becomes a gameplay data writer. This allows an input byte copied
into WRAM by a caller, an actual increment in its helper, and a threshold read
after return to appear in one qualified state-update explanation. Physical
memory continuity alone does not assign the helper's effects to an earlier input
guard. The separate call-context proof below owns that control relationship.

### Follow an input condition into an SFC helper

An SFC condition can retain a helper's actual state updates through original
`local-discovery-call-return` contexts. These reuse the decoded direct JSR/JSL,
physical-WRAM frame and matched nominal RTS/RTL proof above, while the
conditional-region owner independently follows the unique original control
corridor. `call_ref` identifies the original instruction and `call_edge_ref`
identifies its separate transfer record; neither substitutes for the other.
`frame_ref` and the low/high or low/high/bank stack pairs retain the actual
pushes, protected identities and return reads. Continuation addresses retain
their full 24-bit CPU identity.

One call owns its complete `returns` inventory. Each return packet has its own
return and continuation points, instruction and edge references, ordered stack
pairs and source proof. Entry-side references qualify the call without claiming
that every return was traversed. A region records `traversed_return_edge_ref`
only after its own active call frame reaches that exact original return and
continuation. A later effect uses that return's proof; a future nested call
cannot support an earlier effect. An input condition inside a helper starts
with no borrowed active caller frame and stops at an outer return it did not
enter.

For a retained input branch followed by JSR/JSL, an increment inside the helper
can therefore belong to that branch. Its exact result-write/actual-read chain
can connect it to a post-return threshold and a caller-proposed game result.
The region still stops at the next branch, independent root, join, cycle,
original frontier or execution-phase boundary. When a helper has two possible
returns separated by another condition, the earlier guard owns only the prefix
before that condition; it does not combine both arms into one execution.
Ordinary fully decoded sequential stack saves/restores can preserve this control
corridor while their writes remain stack effects. Staged or unproved calls,
opaque frames and indirect transfers do not supply a call context.

These are local discovery relations, distinct from a conditional NES trace and
from observed play. A guarded increment followed by a decrement can restore the
original number; ownership of both updates does not prove that another input
would change the final condition or victory. Each per-game scope, action label,
variable interpretation and candidate win/loss keeps its exact point and
verification status. Register/input-bit identities and `local_paths` retain
their original fallthrough-only boundaries.

For example, an input-guarded increment from 2 to 3 can reach a second increment
from 3 to 4 across a proved intermediate test. The final actual-read threshold
can then retain both updates and the first update's original input guard. Each
condition keeps its own direct effects and caller candidate outcomes. A later
same-value store still replaces the physical writer and ends the earlier update
chain; matching the old numeric read witness does not revive it.

For an unknown input condition, a common assignment of 2 can therefore reach
an increment to 3 on one side and a decrement to 1 on the other. Each later
actual-read threshold retains only its own update and the common initialization.
The draft can describe the two conditional chains without treating them as one
execution or moving a caller's variable or outcome label between their points.

When a copied input byte survives both alternatives unchanged and those paths
join before a counter update, the later update can retain the common input
write as its actual operand source. Its flow is `local-join-last-writer` and
keeps every original join arrival and branch qualification in its proof.
Nested joins share that proof without enumerating path combinations. A fresh
write starts its own history; a later flow from it can again be
`local-path-last-writer`. A state-update chain that uses both qualifications
retains `local-join-last-writer`, including when only an upstream operand
crossed the join. Scope boundaries still exclude out-of-scope input meanings.

This memory view is separate from the fallthrough-only register, input-byte,
Boolean-function and flag-origin view. A broader physical `memory_flow` does
not restore an earlier symbolic input/register/flag identity across a branch.
The same separation applies to direct jumps and matched calls; a physical transfer does not
create a register, flag, input-bit or call-context crossing.
Existing `local_paths` retain their original narrow meaning. Matching original
input-copy and physical write/read records can still support a qualified
input-to-state explanation without widening those symbolic identities.

The graph's `reaching-write` relation retains this qualification. Chinese
state-transfer statements say “本次局部发现路径” or
“本次局部发现保留的全部汇合来路”, distinguishing these local
discovery derivations from a conditional NES trace sample. The qualification
does not establish an observed execution, an entire game's path or an SFC
controller-button mapping. Input candidates keep `button_mapping: null`; a separate standard-controller
layout hypothesis may describe how the captured register byte would be laid out
under explicit hardware assumptions.
Known flags can remain after the core's active value predicate has retired.
For supported comparisons, the workflow can still identify the actual local
instruction that last produced the tested flag and retain its comparison width,
operand and actual-read source. That proof follows per-flag writers along the
qualified path, using the producer's original inputs. Equal flags, display
summaries and a shared RAM cell do not establish it. An unsupported flag writer
or unproved path leaves the condition's value source unknown while preserving
any independently proved physical write/read flow.

SFC `LDA`/`LDX`/`LDY` and the supported `TAX`/`TAY`/`TXA`/`TYA`/`TXY`/`TYX`
copies and `XBA` can also retain the original N/Z producer after a fully known
result causes native `condition_value` to retire. The condition keeps that
producer's original width and the exact earlier data-read subjects. It does
not look up a RAM alias at the later branch or reconstruct identity from equal
values. Existing retained predicates, including partial or unknown values,
remain preferred; raw unknown byte values are not filled from known bits.
Constants or unowned source bytes do not invent RAM reads.

For a 16-bit producer with retained data reads, a Z test retains both actual
source bytes, while N names only the high byte's sign mask. Byte producers keep
their own byte coordinates;
copies and XBA do not turn the branch's current M/X settings into the producer's
width. A later mode change preserves an earlier flag's historical width unless
it actually writes that flag. Each flag writer retires its own earlier origin,
including same-value replacements. Original local control, frontier, execution
phase and game-scope boundaries still apply. A broader physical RAM flow does
not extend this register or flag identity through an unproved boundary.

These subjects reuse existing typed zero/sign predicates and physical
`memory_flows`. The separate optional `register_results` binding described above
can retain the load/transfer result without creating a value-DAG operation,
arithmetic update or CPU solver. For example, an input guard followed by `DEC counter; LDA counter;
BEQ ...` can connect the actual decrement and known reload to a caller's
candidate outcome. Independent RAM cards, point-qualified labels and exact
input masks remain separate, and the candidate meaning remains unverified.
For SFC this support does not add identities for `TSX`, `TCD`, `TDC`, `TSC`
or stack pulls. NES `TSX` result packets follow their separate qualified path.

## Compare SFC input bits on a local path

Completed SFC discovery can retain bit functions through byte loads, register
copies, XBA, and immediate or memory AND/ORA/EOR operations. The input owner and
`memory_flows` use the same actual latest-write index. A matching numeric value,
old `write_index` or ordinary RAM name never restores an overwritten input.

SFC `input_bit_links` use `space: "snes-wram"` and relation
`local-path-bit-copy` or `local-path-bit-inversion`. SFC `input_pair_links` use
`local-path-bit-function` and the same four-row truth table described above.
Every SFC variant additionally keeps the result operation's logical
`byte_position` (0 or 1). Source and target bits remain positions 0–7 within their
own physical bytes; a logical high byte does not change them into positions
8–15. Original NES trace variants keep their existing fields and qualifications.

Earlier/later order comes from a unique local fallthrough chain, not discovery
state indices, array order, frames or hardware sample times. Two bytes read by
one instruction are not assigned a temporal comparison. Separate roots, branches,
joins, calls, stack and device phases, and unanchored cycles grant no cross-state
input continuity. Unknown RAM, constant results, two copies of one input read,
or an expression without exactly two retained input leaves do not become a
pair. A simplified single-leaf expression can retain its precise bit relation
without regaining the older byte-copy qualification.

For example, `(later XOR earlier) AND later` gives table `$2`; exchanging the
final operand for `earlier` gives `$4`. These are code-derived functions of two
original input bits even when both source values remain unknown. They do not
observe a physical press or release. SFC button names remain separate hardware
layout hypotheses with their original device and sampling prerequisites.

An XBA keeps each input's original read byte while exchanging its destination
byte. A WRAM port read and following write retain their actual physical offsets,
even when the CPU port address is the same. Subsequent condition use still
requires the exact result-write/actual-read flow. Its predicate bit coordinate
comes from that later read's logical byte position, which can differ from the
earlier writer's position after a byte load or exchange. Multi-bit or ambiguous
predicates retain participation without inventing a single-bit trigger.

For ordinary result-zero tests, `expression: "masked-result"` records a
producer-proved possible-nonzero mask, separately from the original BIT-style
`masked-value` predicate. It narrows the result, not an arbitrary consumed
operand. A right-side read used by EOR or another operation can have a different
bit value from the result; it retains participation until an independent result
identity is proved. A complete single-bit trigger table therefore requires the
matching read's copy-qualified result subject as well as the mask and byte
coordinates. Unknown bits and unsupported arithmetic never acquire a mask by
coincidence or display wording.

Chinese drafts can join these local input functions to a guarded state update
and a later threshold or caller-proposed outcome. The original input, operation,
write, read and condition references stay attached; caller-provided variable,
objective and win/loss meanings remain unverified.

## Treat SFC button layouts as hypotheses

Each SFC automatic-controller read can carry a separate `layout_hypotheses`
entry qualified as `standard-layout-hypothesis`, with layout
`snes-standard-controller-auto`. It retains the exact input `access_ref`, byte,
automatic-read channel, physical connector, data line and supporting source
references. The channel is not a proven player number: channels 1 and 3 use
connector 1, while channels 2 and 4 use connector 2; channels 3 and 4 use the
second data line and can depend on the attached expansion device.

Under the standard-controller format, each even register is a low byte and its
following odd register is the high byte:

| Registers    | Channel | Connector / data line |
| ------------ | ------- | --------------------- |
| `$4218–4219` | 1       | 1 / 0                 |
| `$421A–421B` | 2       | 2 / 0                 |
| `$421C–421D` | 3       | 1 / 1                 |
| `$421E–421F` | 4       | 2 / 1                 |

The low byte has A=`$80`, X=`$40`, L=`$20`, R=`$10`. The high byte has
B=`$80`, Y=`$40`, Select=`$20`, Start=`$10`, Up=`$08`, Down=`$04`,
Left=`$02`, Right=`$01`. Low-byte bits 0–3 are not standard button positions;
for example, `$4218 AND #$01` does not identify A. Nintendo documents the register
layout in [the original manual, page 148](https://floating.muncher.se/bot/manual/book1_text.pdf#page=148)
and distinguishes controller and peripheral IDs in
[page 105](https://floating.muncher.se/bot/manual/book1_text.pdf#page=105).

Every hypothesis retains three prerequisites: `standard-controller-data-format`,
`completed-automatic-read` and `valid-serial-protocol`. An address alone does not
prove those conditions, the attached device, a fresh sample or an actual press.
Nintendo's automatic-read instructions on
[page 79](https://floating.muncher.se/bot/manual/book1_text.pdf#page=79) and
[page 80](https://floating.muncher.se/bot/manual/book1_text.pdf#page=80) require the read to finish and the serial strobe to be set appropriately.
Direct `$4016/$4017` reads additionally need device and serial-position history;
the address alone cannot select a button. Discovery does not invent that history.

`button_mapping` remains null. A dedicated Chinese statement marks any layout
interpretation as `hardware-layout-hypothesis` and `unverified-meaning`, retaining
its input references and mechanic nodes within the selected scope. Factual
input/write/read/condition chains remain machine derivations; a layout does not
rename their variables or establish a win/loss rule. The copied and tested bits
must intersect a legal layout position before that position is discussed for
an action. Unused per-read layouts and low-byte mask `$01` produce no button
statement; a whole-byte use can list several related positions without claiming
a pressed chord. An unrelated input read cannot lend an action a button name. Overall gameplay Evidence is
`inferred` when any layout hypothesis is present, even without caller `games`.
The original discovery Evidence and its confidence remain unchanged.

## Connect input, state and conditions

When an `input_state_links` record and a `memory_flows` record name the same
physical write event, a state-transfer statement can follow the original input
through that write, the later actual read and its qualified condition. The
write reference, point and physical cell must agree; the condition must name
that actual read. The statement retains the input, write, read and condition
references and their mechanic nodes. An equal value or a shared RAM address is
insufficient: even a same-value overwrite owns a new write event and cannot
borrow the earlier input's copy link.

The copied input bits and the condition's actual-read mask must also overlap.
Only their proven intersection participates in the joined input explanation.
A full-byte copy followed by a D0-only test can describe that sampled D0 under
its exact mask; it does not name the other copied bits. Disjoint masks produce
no input-to-condition claim, and caller control labels must match the effective
mask rather than merely sharing the same input reference.

The source-only statement explains the conditional machine sequence without
calling it a victory or another game result. An exact-mask caller control
label, point-qualified variable label or outcome attached to that same followed
condition can make the draft more readable, but the combined interpretation
remains `caller-interpretation` and `unverified-meaning`. A condition's numeric
relationship and a caller's proposed win/loss meaning remain separate facts.
If the caller attaches several outcome interpretations to one followed
condition, the draft retains each candidate without selecting a verified meaning.
The joined explanation preserves its source qualification: NES uses
`conditional-trace-last-writer`, while SFC uses `local-path-last-writer`.
Neither qualification turns a caller's proposed outcome into a verified game rule.

## Read the Chinese condition rules

Each conditional rule retains the original `summary` and a typed `predicate`,
or `null` when the value relation is unavailable. Chinese draft text is produced
from the typed producer facts; the workflow does not parse the English summary
to reconstruct a condition.

Comparison predicates retain their original `width_bits`, operator and operand
bit facts. The operand records `origin` (`immediate` or `evaluated-operand`),
`known_mask` and `value`. A numeric threshold is printed only when every bit at
the comparison width is known. For example, a full 8-bit operand 3 can produce
“比较用值（8 位，无符号）大于或等于 3”. Partial operand bits stay partial; they
do not become an exact threshold. The neutral name “比较用值” does not assign a
score, health or other gameplay meaning.

Zero tests distinguish an ordinary result, a masked value and a retained
expression. They preserve both the historical input-coordinate `width_bits`
and the actual `operation_width_bits`; a byte BIT test that retains two input
coordinates remains a byte operation. Bit tests identify the actual tested bit.
A wrapped-subtraction sign describes the sign bit after arithmetic wrap, rather
than claiming a signed less-than comparison. If `predicate` is `null`, the
draft reports only the known flag condition and leaves its value relation
unresolved.

`outcome_basis` separately records `source-condition` or `caller-branch-choice`.
An explicit trace branch choice remains a caller assumption in the Chinese
explanation. Translating the condition does not turn that choice into an
observed event, verify a caller's gameplay interpretation or expand coverage.

## Add caller descriptions for each game

Start with the source-only request to inspect point IDs, input access references,
state variables and conditional rules. Then call the same tool with the same
original source Evidence and optional `games` descriptions. Do not pass the
gameplay report as `source`: it is a derived explanation rather than the
original NES/SFC discovery or conditional NES trace.

Each game supplies a caller-selected ID and title, one or more `entry_point_ids`,
`controls`, `variables`, `outcomes`, and an `objective` object or `null`. All
three annotation arrays are required, and may be empty. IDs within a game's
controls, variables and outcomes must be unique together. Game IDs are unique
within the request; separate games may share routines or use the same local
annotation IDs.

The following `games` fragment illustrates the shape. Replace every point ID
and reference with an actual value from your own report before submitting it:

```json
{
  "games": [
    {
      "id": "selected-game",
      "title": "Caller-selected game title",
      "entry_point_ids": ["nes-analysis:12"],
      "controls": [
        {
          "id": "activate",
          "access_ref": "/code_discovery/data_references/17",
          "button": "A",
          "mask": 1,
          "description": "Caller says A activates the action"
        }
      ],
      "variables": [
        {
          "id": "counter",
          "space": "nes-ram",
          "address": 0,
          "label": "Caller-described score",
          "description": "A proposed meaning for this counter",
          "at_point_ids": ["nes-analysis:15"]
        }
      ],
      "outcomes": [
        {
          "id": "finish",
          "edge_ref": "/code_discovery/edges/20",
          "kind": "win",
          "description": "Caller says this branch marks victory"
        }
      ],
      "objective": {
        "text": "Reach the caller-described threshold",
        "source_refs": ["/code_discovery/edges/20"]
      }
    }
  ]
}
```

A scope starts at actual source points and follows only qualified, followed
edges while preserving their original contexts. The title and the claim that
the scope represents a game remain caller descriptions. Roots, bank numbers and
entry counts do not establish game identity. Shared code may appear in several
caller-defined scopes; this does not establish isolation between games.

Controls must reference real input-read candidates within the selected scope.
Each control's required `mask` is a positive bit mask or `null`; a control label
is used in a condition explanation only when both its access reference and mask
match exactly. `null` matches only an unspecified mask. Distinct masks can share
one input read, while repeating the same access-and-mask pair within one game
is rejected.
Variable annotations must select a physical RAM cell actually accessed outside the stack or
supported by a condition subject at every chosen point. Two descriptions of
the same cell cannot overlap at one point within a game. Outcomes may reference
only actual followed conditional rules within that scope; excluded or
unresolved branches cannot be described as reached outcomes. Objective references
must resolve to actual JSON values in the original source's normalized result,
using JSON Pointer syntax. Inherited properties and array metadata are not
source evidence.

`game_drafts` keeps caller descriptions marked `caller-defined`,
`interpretation_origin: caller` (or `caller-and-hardware-layout-hypothesis`
when layout statements also apply) and `meaning_verification: unverified`.
Individual statements distinguish static machine derivation from caller
interpretation and link their annotation IDs, original source references and
mechanic nodes. A valid reference establishes where a description attaches;
it does not verify that “A”, “score” or “victory” is the game's actual meaning.
The original machine variables retain unknown semantic roles.
Evidence containing nonempty caller `games` descriptions has overall
`confidence: inferred`. Any SFC layout hypothesis also makes overall confidence
`inferred`; without either kind of interpretation, source-only and explicitly
empty descriptions remain `derived`. Each statement retains its separate machine,
caller or hardware-layout basis and verification status.

The CLI and MCP use the same validation and draft producer. With MCP, retain
the original source reference and add `games`; with the CLI, keep complete
source Evidence under `source` in the JSON request file and edit its adjacent
`games` field. Supplied descriptions are committed in the result Evidence's
parameters. Omitting `games` remains distinct from supplying an empty array,
and neither asks REA to infer a game inventory from the graph.

## Interpret the report

A rule such as “on the taken branch, a nearby instruction increments RAM
`$0900`” is a conditional machine-state candidate. Keep the supplied source
assumptions and consult its edge and effect references before assigning a game
meaning. An increment could be a timer, a score, an index or another variable;
the report leaves its semantic role unknown.

Controller-register read candidates locate potential input handling. They do
not identify what a button does. NES source tracing can use explicit
[standard-controller input assumptions](ghidra-nes.md#standard-controller-inputs-and-input-selected-code-paths).
The SFC discovery read model does not establish controller behavior; its separate
standard-layout hypotheses keep their unproved device and sampling prerequisites. Gameplay
names, objectives, progression and win/loss conditions require further evidence
such as a reproducible play sequence, a manual or additional code analysis.

`coverage` describes only the completed source graph or conditional trace sample. Worklist exhaustion is
not whole-ROM or whole-game rule completeness. The report keeps
`whole_game_rules_complete: false` and lists unresolved gameplay questions even
when discovery has no pending work. Unsupported discovery retains its source
identity and unavailable coverage rather than inventing gameplay rules.

For each game, use the report to build a gameplay card containing controls,
the main loop, objectives, progression, win/loss conditions and evidence for
each claim. Distinguish established behavior, static conditional deductions
and hypotheses that still need a check.

See [NES ROM analysis](ghidra-nes.md) and [SFC ROM analysis](snes.md) for the
discovery tools that supply this workflow.
