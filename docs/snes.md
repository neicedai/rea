# SFC / SNES cartridge analysis

REA's SFC/SNES workflows inspect local cartridge bytes, relate CPU
addresses to physical ROM locations, decode sequential 65C816 instructions and
discover rooted direct control flow and call references.
They run without Ghidra, IDA or an emulator and preserve the original file.

Use [cartridge gameplay analysis](cartridge-gameplay.md) to turn completed
discovery Evidence into input, RAM, conditional-change and dispatch clues for a
per-game gameplay report.
Local input-copy clues can identify each actual WRAM data-write byte.
`local-path-last-writer` flows can join an actual latest physical write to a
later data read along a qualified, unique local CPU path, including each followed
alternative of an original source-qualified branch. When both alternatives are
followed, each keeps its own physical writer history. At acyclic joins,
`local-join-last-writer` requires every retained original incoming edge to be
qualified and to retain the exact same physical write event. Matching input-copy
and actual-read proofs can then support an input → WRAM write → read → condition
explanation qualified as “本次局部发现路径” or “本次局部发现保留的全部汇合来路”. A shared cell, equal value, numeric
write index or RAM version alone cannot establish that chain. Crossed branch
proof retains both original edge admissions and source facts. Unresolved branch
packets, conflicting or unproved join histories, cycles, independent roots,
unproved calls or returns, staged stack and device execution phases stop it. Equal values or RAM versions do not
merge different physical writer identities. A new write starts its own history;
an update chain keeps the join qualification if any accepted upstream flow uses it.
Original direct `BRA`/`BRL`/`JMP`/`JML` transfers can preserve that physical
history when their encoding, sole target and followed edge agree with exact
RAM-version continuity. The proof retains the original transfer instruction and
source/destination facts. Decoded direct JSR/JSL with original physical-WRAM
frames and exact matched nominal RTS/RTL can preserve physical data history.
Their proof retains saved-byte identities, actual push events, pulled bytes,
call/return edges and the exact raw continuation. Same-value return-slot
overwrites destroy that frame ownership even when numeric values and RAM
witnesses survive. Actual stack writes retire affected data writers and never
become gameplay data writers. Opaque frames, staged stack calls, indirect jumps
or calls, unproved returns and cycles remain boundaries. Physical memory alone
does not grant conditional effect ownership. Complete decoded ordinary stack
saves/restores can preserve disjoint physical data writers through the original
sequential edges. Their ordered RAM writes and invalidation footprints retire
overlapping writers even for same-value pushes; unknown SP preserves only cells
proved disjoint by the original footprint. Stack accesses keep their purpose and
never become gameplay data flows. Original reads, effects, facts and instructions
remain in the proof, including zero-write pulls and the corridor after them.
Staged operations and source frontiers remain boundaries.
Separate `local-discovery-call-return` contexts can let an input condition own
actual helper updates through that original frame proof. Each call retains its
own complete `returns` inventory; the region marks an exact
`traversed_return_edge_ref` only when its active frame crosses that return.
Instruction references and call/return edge references stay distinct. The
region stops before branches, roots, joins, cycles and original phase/frontier
boundaries; a helper-local condition cannot borrow an outer caller's return.
Per-effect proof excludes calls not yet entered and uses a traversed return's
own packet for later effects. This can connect an input-guarded helper update
to the caller's threshold and candidate result while keeping action and win/loss
meanings unverified. See [SFC helper conditions](cartridge-gameplay.md#follow-an-input-condition-into-an-sfc-helper).
Computed register values can also retain actual reads, copies, ADC/SBC and
logical operations into later data stores through `value_provenance`. Original
carry, decimal mode, width and byte facts remain explicit; a store does not
acquire a fabricated RMW operand or target old value. Shared value nodes retain
word dependencies and original point identities, while same-value reloads and
source phase/frontier boundaries keep their limits. See
[register calculations](cartridge-gameplay.md#follow-register-calculations-into-a-state-write).
Physical memory continuity does not widen the separate fallthrough-only
register, symbolic input, Boolean read-order or flag-origin identities. This is a local
discovery derivation; `button_mapping` stays null. Per-read `layout_hypotheses`
can separately describe the standard-controller automatic-register format,
qualified as `standard-layout-hypothesis`. They preserve channel, byte, connector
and data line, and assume standard-controller data, a completed automatic read
and a valid serial protocol. They establish neither a connected device nor an
actual press. Dedicated layout statements remain unverified, while machine
chains retain only their code-derived facts and caller gameplay meanings remain
unverified. See the [layout boundaries and original Nintendo references](cartridge-gameplay.md#treat-sfc-button-layouts-as-hypotheses).
Local byte loads, copies, XBA and AND/ORA/EOR can also retain exact input-bit
copy/inversion and two-read Boolean functions. SFC variants preserve each
physical source/target byte, the result's logical byte position, and the unique
local path's read order. They share actual last-writer evidence with WRAM flows;
constants, overwritten or unknown sources and control/phase boundaries do not
supply missing input history. Drafts can connect these functions to a guarded
update and later condition, while raw bit transitions remain distinct from
observed presses or verified game outcomes. See [SFC input functions](cartridge-gameplay.md#compare-sfc-input-bits-on-a-local-path).
Instruction-owned `state_changes` also retain unconditional assignments, actual
operand reads and ordered write facts. A word RMW's high-first writes remain one
16-bit change with explicit logical byte positions. Unknown or partial bytes and
possible writes stay qualified; a port operand need not be the old value of its
physical write target. Zero assignments do not establish reset or gameplay roles.
State-update drafts can follow several exact WRAM read/operation/result-write
steps into an actual-read condition. This retained memory-operand slice excludes
unrelated nearby writes. Supported TSB/TRB effects can additionally retain
`register_inputs` when a captured input reaches A directly, with its original
input mask and the operation's logical byte position. An `input-effect` /
`local-register-input` graph edge records consumption separately from the RAM
operand and from an input-copy write. Even a constant result can consume this
source; the link does not prove changed result bits or a counterfactual button
effect. Other unrepresented register/carry dependencies remain outside the slice,
and candidate outcomes remain unverified.

The per-input view groups the original actual `input_ref` and source-byte mask,
separating data, condition, local-gate, exit-region, history and address roles.
Unknown evidence is not input uselessness, and unknown or whole-byte masks cannot
borrow bit-specific button names. Controller layouts remain hypotheses; supported
original-exit caller outcomes do not prove presses, frames or verified gameplay.

Original input-condition mathematics preserves the actual-read identity and each
qualified RAM supplier before testing the original comparison, operation,
register-result or memory-result flag. Word slots and fixed C/D/model parameters
retain their formula-domain meaning. Native samples do not become literals,
partial/conflicting sources remain unknown, and the result does not verify button
interventions or game outcomes.

STZ can retain `source_kind: "literal-zero"` without a register source. Each
original definite byte write owns its own constant-zero node and logical
destination slot; word bytes and separate analysis events are not merged. A
qualified actual RAM reader may consume that exact supplier, while native values
and unknowns remain unchanged. This is neither a target-before read nor a
saved-register comparison relation, and it does not establish reset or victory.
Unretained A bits in TSB/TRB still keep a whole condition unknown where required.
Optional `value_provenance.memory_register_operands` separately retains the
complete original A source consumed before each qualified TSB/TRB instruction.
The record uses the original M width, with one or two logical low/high source
bytes, independently of X width and physical high-first RMW write order. XBA,
REP/SEP and later register writes preserve their own historical source paths;
unknown width or missing identity is not reconstructed from native samples.
Complete sources may include literals, copies, logical/unary operations and
ADC/SBC with their original carry/decimal parameters.

Qualified RAM writeback and reload can consume this source in a later condition
formula. The WRAM port's actual read cell may differ from its result-write cell;
operand reads, consumed A, result writes and target-before knowledge remain
separate. Existing call, branch, frontier, phase and scope cuts still apply, and
weaker copy masks cannot fill unknown numeric bytes. This passive input record
adds no write certainty, stored-register result or direct TSB/TRB Z flag root,
and does not verify reset, button actions or victory.

For direct TSB/TRB Z branches, optional `value_provenance.memory_tests` owns
the original `old memory AND before-A` zero test. Each record carries complete
logical old-read references, historical M width and only the original Z native
fact. A Z-only `memory_test_id` root selects it and the same-point full A tuple;
no scalar snapshot, synthetic operation/result or duplicate RAM-effect flag is
introduced. TSB's OR writeback and TRB's AND-NOT writeback are separate facts.

No definite RAM write or effect is needed: original ROM and IO operands can be
tested too. A WRAM port's operand cell can differ from its result-write cell.
Old-memory suppliers and register sources retain their own qualifications;
unknown sources stay unknown. Word read slots follow original logical order,
independently of high-first writes, X width or later mode changes/XBA. Existing
call, branch, frontier, phase and scope cuts still apply. Null native Z is not
filled from a selected exit; legacy predicate/subjects and raw values are
preserved. These conditional and mathematical explanations do not verify pressed
buttons, reset, score or victory meanings.

SFC memory and immediate BIT can independently retain the complete original
A-and-operand zero test for a selected Z exit. Memory BIT uses its actual logical
read bytes; immediate BIT uses constant bytes from that instruction's original
encoding, without a fabricated read or AND result. The original M width is 8 or
16 bits, independent of a later mode, X width or retained expression coordinates.
XBA and byte transports preserve their original source slots and unknowns.

Memory BIT keeps its existing N/V operand-bit evidence, and immediate BIT changes
only Z while earlier N/V survive. A ROM memory operand remains an actual-read
formal parameter in this formula route, not an immediate literal or a sampled
constant. Qualified RAM suppliers, if present, retain their exact earlier writer;
BIT itself is never a RAM update. Missing or cut before-A identities remain
unknown, including across calls, branches and phases. Original Z nulls, branch
choices and formal input assignments are not interchangeable, and the resulting
condition explanation does not verify real presses or gameplay outcomes.

The gameplay `状态行为路线` can connect qualified earlier suppliers, original
updates and retained conditions or caller-proposed outcomes. Separate
`store_before_reads` certificates preserve an actual target read until an ordinary
STA/STX/STY/STZ store, independently for each logical byte. Initial scalar values
may remain unknown: identity comes from the actual read and complete no-write
history, not from equal samples or missing writer epochs. Existing qualified
calls and acyclic unanimous joins remain eligible; a shared earlier read survives
harmless extra reads, while target writes, matching invalidations, unsupported
control, roots, cycles and phases cut preservation.

Saved-value ancestry retains its separate numeric-source continuity. A prior
actual guard read may supply STZ's target-before proof even though STZ saves a
literal zero; no target read means unknown old value. Partial word writes and
XBA source permutations keep physical target bytes separate from saved source
slots. Ordinary store metadata stays unchanged, and AND #0 structural use does
not establish influence. Scope must retain the entire proof. These routes do not
automatically identify initialization, reset, game variables or win/loss meanings.

The per-task `核查路线` groups retained SFC condition checkpoints around an
exact input read/mask or caller-proposed outcome exit. Original local-discovery
continuation certificates, including qualified call evidence, are the only
connections; numeric suppliers and updates remain separately qualified event
proofs. A retained input/mode/update/threshold chain can guide a check without
claiming that every condition is necessary or that a number of presses wins.
Scope cuts, missing paths, native unknowns and cycles remain explicit. State
and layout tasks keep navigation, and all gameplay meanings stay unverified.

`状态写值分析` separately examines the historical final RAM values of qualified
SFC updates. Word output slots and XBA source permutations keep their original
coordinates; partial or uncertain slots are not silently completed. Each output
bit has its own actual-input masks and paired formal witness. The vector summary
uses any proved changing bit, and claims insensitivity only across its retained,
structurally associated qualified outputs. Frozen original C/D/model parameters remain explicit;
unresolved carry, decimal mode, source or scope cuts remain unknown. Different
output-bit examples are not one execution and do not verify presses or outcomes.

For a complete, effect-free incoming-C or decimal-mode checkpoint, numeric A
ancestry can cross the original qualification edges into its selected decoded
child. Complete authenticated bytes and exact child facts/context are required;
only the numeric source is preserved, with old Boolean and local-path rules
unchanged. Carry comes from that child's input context, not its produced carry;
decimal mode belongs to the same child. Both remain explicit formula assumptions.
Native values and flags are unchanged. A later multi-parent merge does not pick
one sibling expression, even when values or PCs agree; missing ancestry stays
unknown and the number of alternatives does not become a write count or a claim
about real presses or victory.

`输入数据关联路线` connects selected input-linked value paths through exact
historical write bytes and qualified later reads to the original condition edge.
Logical word slots, XBA mappings and each separately qualified C/D child remain
independent. A shared later write with unknown ancestry cannot borrow a sibling
expression by PC or address. The leading view separates write-value and condition
sensitivity and links their original formulas; it does not combine witnesses,
change native flags or promote caller button/outcome meanings to verified rules.

`本次目标前值更新关系` compares qualified original SFC target-before and final
write functions without changing native facts. Logical byte slots and XBA source
permutations remain explicit; partial target-before proofs cannot create a whole
word relation. An auto-advancing WRAM-port operand at another cell is a source,
not the destination's old value. Carry/decimal/model assumptions stay with their
original formulas, and derived before-values are not promoted to arbitrary RAM
parameters. Fixed modular or bit relations do not establish a game variable's
purpose, button sequence or outcome.

`玩法说明条目` places a short four-field entry for each original SFC update
before the detailed input routes. It distinguishes input data, independent gates
and exit-region records, then links the retained update to its qualified value
uses and exact-exit candidate meanings. Same-PC or same-cell states, C/D branches
and logical byte slots remain separate; a merged or missing source is not filled
from a sibling. The entry navigates existing formulas and witnesses and preserves
their source domains. It does not turn an input association or caller's outcome
name into a proven operation or result.

`hardware_uses` retain original A-to-B DMA reads and their B-bus byte consumers.
Physical writer proofs are separate from numeric read witnesses: an equal-valued
later store is still the new RAM version. This terminal query preserves the
ordinary CPU memory-flow boundaries around DMA. Word bytes retain their original
slots, while direct CPU accesses and reverse transfers are not relabelled as this
DMA route. A port address is not SFC sprite X/Y or decoded display content.
Writer and transfer context must both be within the current game scope; missing
sources and unverified destinations remain explicit, without assigning gameplay
meaning to the buffer.

Paired gameplay verification plans currently use the existing NES trace
comparison workflow. SFC single-scenario entries, source versions and candidate
judgments keep their own context; matching addresses, caller names or arithmetic
mode children do not establish a paired SFC scenario or a verified outcome.

Single-scenario source routes can start from a qualified original IO input role
without caller control annotations. Preserve its exact input byte and mask,
condition or independent gate, update event and later actual read. Mode children,
word slots and shared-region updates remain distinct; history, address-only or
whole-value associations are not automatically direct input conditions. Missing
caller outcomes stay unknown, and an IO bit does not name a physical button or
prove that input changes game behavior.

`自动用途线索` can combine an exact SFC write version with its qualified
A-to-B DMA port use, or with an update law and a later actual RAM read used by a
literal comparison or bit test. Keep historical widths, logical byte slots,
source domains and per-child mode assumptions. A partial word does not become a
complete counter, a sampled RHS is not a fixed threshold, and a same-valued
replacement cannot borrow an older version's use. Direct flag producers and
upstream conditions retain their original direction. Candidate shapes do not
name a player, score, life value, sprite position or verified game outcome.

`输入用途作用` keeps each SFC source read, final write version and logical byte
slot tied to its original formula context and qualified use. A raw DMA B-bus
consumer selects the original byte, without decoding display objects. A step's
later branch retains its own condition sensitivity; input data affecting a save
is different from an input condition gating whether that update occurs. Preserve
per-child carry/decimal assumptions, overwritten or merged sources and partial
words. Gate/region-only backgrounds and absent input parameters do not become
numerically insensitive rows or verified game meanings.

`输入组合条件` keeps each SFC condition in its original formula and C/D child.
It may prove input literals necessary, sufficient, or an exact complete ALL/ANY
expression. An additional RAM parameter or unknown source can leave a partial
result even when some IO literals are necessary. Do not treat those requirements
as sufficient, merge mode children, constrain formulas by native sample values,
or infer simultaneous hardware presses from IO read order.

`状态判定转换` preserves the exact SFC target-before/write byte mapping and
constant-side consumer predicate for each original event. Word cases retain
logical low/high slots independently of bus order; unsigned comparisons and
wrapped subtraction signs keep their original meaning. Before and saved values
are evaluated under one complete assignment and the same original mode/carry
assumptions. Derived suppliers are not cut, partial or overwritten sources are
not completed, and unknown native samples are not literals. The result is not
an observed pair of branch executions or a verified gameplay rule.

Old-value images preserve the retained comparison operand's coordinates,
including original byte permutations and constant extension. Possible values
need one original assignment; guaranteed values must be attainable and require
all original assignments with that same value. Derived IO&1 domains stay at
zero and one, and inactive mode children are not joined. Unknown images remain
unknown rather than empty. Two complete assignments can explain why one old
value alone does not guarantee a conversion; neither freezes native samples
nor proves a feasible input, repeat count or game outcome.

Separate `input_result_links` can prove a local bit equation for definite
TSB/TRB result bytes: TSB copies retained A bits where the original RAM operand
bits are proved zero; TRB inverts them where the old bits are proved one. The mask
intersects that original input byte's retained bits and stays 8-bit even for a
logical high byte. Unknown or saturated constant bits produce no link; equal
numeric results alone are insufficient. The record preserves the actual operand
read and result-write identity. A later actual-read condition can consume that
equation without proving a whole-flag difference, a pressed button or victory.
Supported local comparison producers can retain their actual-read provenance
after the core's active predicate retires. This follows the actual writer of
each tested flag; unsupported flag writes leave the value source unknown.

Per-game drafts organize those canonical statements into objective, controls,
state, related-rule, progression and win/loss chapters. Section indices retain
the original statement evidence and qualifications. Coverage is local to the
selected followed-point scope: another entry's owned frontier is not a missing
path in this game, while gaps with unknown ownership remain separately visible.
Empty chapters show missing evidence; they do not turn a hardware layout or a
caller description into a verified rule. Whole-game completeness stays false.
Draft-local `verification_tasks` identify the exact caller meaning, controller
layout or rule association to check next, retaining original evidence and
navigation indices. Suggested checks remain unverified; see the
[verification-task guide](cartridge-gameplay.md#choose-the-next-verification-task).

The inspector distinguishes the optional 512-byte copier prefix from the
cartridge's internal header. It examines LoROM, HiROM and ExHiROM header
locations and retains each candidate's original bytes, physical offset, raw
hardware codes, checksums and interrupt vectors. Header selection is a
derivation from these observations. Multiple plausible candidates remain
ambiguous; a filename extension alone does not select a memory map.

Standard LoROM, HiROM and ExHiROM address resolution includes ROM mirrors and
keeps CPU addresses, payload offsets and original file offsets separate. WRAM,
I/O, cartridge RAM and unavailable regions do not acquire ROM bytes. The upper
save-memory windows of a small LoROM cartridge with declared RAM remain unknown
where board wiring can overlay ROM. Declared sizes remain distinct from actual
bytes; a capacity mismatch keeps the header but leaves mapping unmodeled.
A damaged checksum is retained as an observation rather than silently repaired.

Sequential decoding and rooted discovery use a privately owned, bounded copy of
the captured cartridge bytes. Source admission checks its complete SHA-256,
header observations and original-file extent before analysis, so a provider
reusing its returned buffer cannot change later instruction or vector reads.
Caller-selected paths, lookup coordinates, omissions and acquisition budgets
remain separate checks at the application boundary.

Named report contracts bind every ROM instruction, vector, pointer, transfer
read and frontier byte to the cartridge's CPU/file mapping. Mirrored CPU
addresses must agree on a physical byte, including bytes already retained in
the raw header candidates. A mapped captured ROM byte cannot become an
unavailable-source claim. These checks establish consistency of the retained
report; authenticating arbitrary ROM contents still requires the source
snapshot and its complete digest.

Cartridges with unmodeled board or coprocessor layouts retain their header facts
and an explicit unsupported mapping. This includes SA-1, Super FX, S-DD1 and
SPC7110 layouts. Standard mapping support does not establish those chips'
registers, bank switching, decompression or execution semantics.

Use the `inspect_snes_cartridge` MCP tool for a local absolute path. Its optional
`cpu_address` and `file_offset` queries inspect a 24-bit CPU location and an
original file location respectively. The corresponding CLI command is
`inspect-snes-cartridge`; its help documents the same inputs and file budget.
The resulting Evidence retains the source SHA-256 and caller-selected path.
If acquisition and descriptor cleanup both fail, `cleanup_incomplete` retains
both `primary_error` and `cleanup_error` diagnostics. Failed cleanup ownership
remains available for retry.

```bash
rea inspect-snes-cartridge '{"path":"/absolute/path/game.sfc","cpu_address":32768,"file_offset":0}' --json
```

`disassemble_snes_code` / `disassemble-snes-code` returns sequential 65C816
instructions with every source byte's CPU address, original file offset and
value. Omitting `start_address` selects the unique header's reset vector. When
`initial_cpu` is also omitted, E, M and X default to emulation mode. An explicit entry leaves omitted context
unknown. Supplying `initial_cpu` also makes its omitted flags unknown; E=true
requires M and X=true.

```bash
rea disassemble-snes-code '{"path":"/absolute/path/game.sfc","instruction_count":64}' --json
```

The decoder propagates E/M/X/carry facts through instructions such as CLC, SEC,
XCE, REP and SEP to determine immediate widths. Unknown M or X stops at an
explicit frontier. Calls, branches, jumps, returns, interrupts, waits and stops
retain their static targets and end the sequential prefix. Indirect pointers
remain unresolved; instruction fetches wrap the 16-bit PC within its program
bank. A caller-selected `instruction_count` bounds the returned prefix.

`discover_snes_code` / `discover-snes-code` follows branches, jumps, calls,
qualified returns and ROM/WRAM-backed indirect targets from qualified roots,
including code copied into WRAM along an examined path. Omitting `roots` selects reset with its
emulation decode defaults. Every supplied root owns its context; numeric roots
and explicitly supplied CPU objects leave omitted flags unknown.

```bash
rea discover-snes-code '{"path":"/absolute/path/game.sfc"}' --json
rea discover-snes-code '{"path":"/absolute/path/game.sfc","roots":[{"address":12615680,"initial_cpu":{"e":false,"m":false,"x":false},"initial_stack_pointer":8176}],"max_work_items":4096}' --json
```

The graph's `states` retain each CPU address, E/M/X/carry context and `facts` separately.
An address reached with different M/X flags can have multiple decodings; CPU
mirrors remain distinct even when their original file offsets coincide.
`edges` identify calls, proven returns and other successors by retained state index.
`facts_after` retains A bytes, X/Y, D, DBR, the stack pointer, RAM version and compact stack/frame
references; `effects` explains lost stack proofs. Different callers retain distinct
frames even when they reach the same callee with identical decode flags.
Known carry excludes contradictory BCC/BCS edges. `condition_flags` retains
nullable `negative`, `zero` and `overflow` facts for BMI/BPL, BEQ/BNE and BVS/BVC.
Unknown predicates keep both alternatives and refine only their own child
state. Predicate-distinct paths at one PC remain separate until their actual
resulting facts coincide. Every decoded branch retains both alternatives,
including an explicit excluded edge when its condition contradicts known facts.
LoROM, HiROM and ExHiROM use the same authenticated source mapping
as inspection and sequential decoding, including 16-bit PC wrap within a bank.

`max_work_items` bounds examined address/control/data-fact states, including failed decodes
and individual MVN/MVP or MDMA bytes, HDMA control/table/data steps, interrupt entries and unresolved transfer spans.
Its default is 4096. A `work-limit` result retains all admitted but unexamined
successors as `pending` states. Coverage counts actual CPU-decoded, DMA, HDMA, interrupt, blocked and
pending states; `queue-exhausted` means only that this worklist is empty.
It does not establish whole-game coverage or resolve the separately reported
`frontiers`. Frontier bytes are the original bytes causing a boundary or the
partial fetch of a failed decode, rather than speculative target bytes.
Dense call graphs can exceed the default MCP message budget even at 4096 work
items. The complete Evidence is retained, and the transport error reports its
`evidence_id`; use `get_evidence_bundle` summary and `export_evidence_bundle` to
retrieve the complete record. The analysis graph is not truncated to fit the
transport. CLI output retains the complete Evidence directly.

`call_frames` and `stack_bytes` retain the actual saved JSR/JSL continuation
bytes and their producing instruction. RTS, RTL and RTI derive targets from
the actual retained bytes at the current stack position, including PEA, PER,
PEI and ordinary register/status pushes. Return edges reference the exact
`stack_reads`. RTS keeps the current program bank; RTL pulls its bank byte,
following the [Ares 65C816 return implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-pc.cpp).
Both increment only the 16-bit PC, without carrying into the bank. RTI pulls P
and PC without increment, plus PBR in native mode; emulation retains current
PBR. The callee's resulting E/M/X/carry context reaches the
continuation. PHP/PLP preserve and restore tracked status facts, and pushes/pulls
respect their widths. PLA/PLX/PLY/PLB/PLD also read current addressed stack data;
an 8-bit PLA preserves A's hidden high byte even when the low byte is unknown.
Push values are checked against their register, operand or saved-status source.
Addressed pulls use the current CPU bus: RAM byte writers, original ROM offsets,
WRAM-port auto-increment and DMA-register witnesses remain in `data_reads`.
Unknown bytes cannot supply a known pointer, data bank or direct page.
A call alone does not preserve flags or imply a return.
An edge's non-null `frame_index` identifies a fully matched compatible saved
call/interrupt frame. Frame identity proves its saved bytes were consumed;
the original continuation is proven only when `target_address` equals that
frame's full raw 24-bit `return_address`. RTS and emulation RTI can consume an
intact frame while retaining a different program bank. Their real target and
matched frame identity stay in the return edge, and the original CPU address
retains an unresolved call/interrupt continuation. Even ROM mirrors with the
same file offset keep separate CPU identities.

A constructed target retains null even if its numeric address equals an
earlier continuation; it does not prove that caller's original continuation.
If one examined path reaches the original address with a matched frame, it
proves that continuation while other redirected returns keep their own actual
targets. Stack trampolines above an intact frame preserve it for a later
matched return. Any ordinary or return pull that consumes a protected frame
byte retires that frame, while untouched ancestors and remaining byte facts
stay available. Unknown PC/PBR bytes retain an unresolved return with its
actual examined `stack_reads` and the proven resulting stack position.
Calls without a matched return to their original CPU address retain unresolved `call-continuation`
edges, including when the work budget leaves a callee pending.
Every decoded JSR/JSL retains one callee outcome, its actual stack-push
admission and its nominal continuation uncertainty. A known target can survive
an unqualified saved frame; an intact frame can coexist with an unknown
indexed-pointer target. These facts remain independent. Calls without qualified
frames retain null `frame_index` on their own callee and continuation edges,
with the original `pointer_index` for indirect calls. The decoded instruction
and stack plan own report validation: erasing a complete saved frame and its
RAM writes, deleting an unknown callee outcome or assigning call uncertainty
to an ordinary or unexamined instruction cannot produce a valid report.

TXS/TCS can select a stack built by CPU stores, MVN/MVP, MDMA or qualified HDMA.
Each addressed pull reads its exact CPU address once, in hardware order;
RTI restores saved comparison and N/Z relationships from its actual first
pulled original owned PHP/interrupt P when the original register bytes remain
continuous. Handler comparisons and flag changes can replace every current flag
owner without writing that register; restoring P can then recover its original
owners. N and Z sources are checked independently, including BIT's separate
tested operand. Subsequent branches can narrow the register and resolve an
indirect call into copied RAM code. Nested NMI/IRQ and BRK/COP use this same
P-byte ownership rule. Changed or unavailable PC/PBR bytes do not erase an
already proved P source. A constructed RTI can therefore recover a genuine
owned PHP P while its original frame and continuation remain unproved.
The rule follows the [RTI status restore](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-pc.cpp);
the retained relation is a static derivation from those effects and source
continuity. Equal masks, unowned data status, overwritten P and replaced
registers supply no source identity. Executed register reloads invalidate this
continuity even when the new value has the same unknown masks. Index narrowing
retires word relations if it can change their high byte; untouched low bytes
and proven zero high bytes remain continuous.

`register_continuity` retains at most nine byte identities and the newest/oldest
owned register/P save indices. Each identity has a `save_index` and a source
`register_byte`; independent byte values at the same P save remain distinct,
while explicit copies share their first captured identity.
Original PHA/PHX/PHY/PHD/PHB bytes have `register_source` tags and an explicit
`register_identity` recording the captured value after earlier bytes of the
same push. The physical source and captured value remain separate. Actual owned
pulls and explicit transfers, including XBA and the A/D transfers, can recover
the original identities after handler writes. Narrow pulls recover only the
bytes actually read. Unknown reloads, unrelated saves and lost high bytes do
not borrow another register's identity from equal masks.

`register_parent_index` retires these value resources without copying
stack-depth arrays into every state. Actual pulls and stack aliases maintain
the owned bounds. A captured value identity can refer to an older consumed
save while another original save still needs it; that grants no stack/frame
ownership. Consuming the final register/P save removes the record. Repeated
fully unknown register saves can reaffirm an earlier RAM value witness when
their captured identities match. Every physical write and protected byte
remains separate, and no known instruction byte is invented. Balanced save
loops under an older P can then converge without exhausting the work budget.

`register_aliases` retains explicit equality among the nine physical register
bytes, including copies made before any register/P save. It is a flat canonical
partition with at most eight links, independent of stack depth and instruction
history. Actual writes detach their destination bytes; equal unknown masks do
not prove equality. Owned pulls can rejoin values using their captured identity,
even when they consume the final save resource.

RTI/PLP can bind saved conditions to an intact copied value after the producer
register changes. For example, a pre-interrupt TCD can leave its saved A-related
flags attached to restored D, and a saved CMP A can qualify restored X, Y, D or
DBR copies. `condition_value.register` and `condition_compare.register` name the
current carrier; `origin_state`, the comparison operand and historical width
continue to identify the actual producer. D supplies two physical bytes and DBR
one; the required source bytes must fit, while producer width remains historical.
Partial knowledge propagates through shared bytes, and incompatible
byte equalities exclude impossible paths. Reloads, lost high bytes and damaged
P/frame ownership still prevent the corresponding proof.

Saved ordinary N/Z produced together remain one relation at their original
width, bound to the current complete or partial Z carrier. The original sign
may be missing while a tested original byte still survives: N constrains that
missing logical sign, never another surviving or replacement byte. Z=true
implies N=false; N=true implies Z=false. Joint branch constraints and immutable
original bounds can therefore qualify a surviving byte or exclude a
contradictory path after RTI/PLP. For example, after `AND #$8080`, BPL followed
by BNE proves a surviving original low byte is $80 even when the high byte has
been lost. Unknown other high bits can still satisfy nonzero and leave the low
byte unresolved.

N-only and independent N, including N preserved across BIT, still require the
real original sign byte. BIT Z can retain a surviving original tested byte at
the producer's original width. Z=true clears surviving known operand-one bits;
Z=false cannot select a byte when missing or unknown tested bits can supply
nonzero. Replacing or retiring joint Z also retires N if its sign has no real
carrier. Losing all original tested carriers retires the relation. A zero BIT
mask retains its known scalar flag without a tested-value owner. Comparisons
keep their original arithmetic width and subtraction borrow dependencies.

An ordinary producer copied into D keeps its joint N/Z on the D view; explicit
byte aliases project constraints to other intact copies. Independent sources
are never joined by equal producer indexes, snapshots or masks. Constructed or
overwritten P and reloaded bytes cannot borrow the original relationship or
frame proof. Earlier reads and writers retain their actual evidence.

`condition_support` separately retains the current P's supported C/Z/N/V
combinations. Its `allowed_mask` uses bit index `C + 2*Z + 4*N + 8*V`, giving
16 possible rows. `origin_state` identifies the last examined instruction that
produced or transformed this support. Different flags can retain different
earlier producers; this witness is not byte or frame identity. The relation
creates no current register, RAM or saved-byte value and cannot qualify M/X or E.

Ordinary results and actual register pulls retain their supported N/Z pairs,
including stronger bounds from known original bits. Binary and decimal ADC/SBC
collect joint C/Z/N/V outcomes from the actual arithmetic, while CMP/CPX/CPY use
wrapped subtraction's C/Z/N and preserve V. Decimal V follows the value before
the final correction and N/Z follow the adjusted result, as in the
[ares 65C816 implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/algorithms.cpp).
No complete byte or word input products are expanded.

An independent flag write projects away only the replaced flags and combines
the newly produced support with the remaining relation. Memory INC/DEC replace
N/Z while retaining C/V relationships; memory shifts and rotates also replace C.
CLV can preserve an existing C/N relationship, and an N/Z-only load can preserve
C/V. BIT/TSB/TRB follow their actual write sets. Separately written N and Z can
legally both be true. Scalar closure propagates every common flag and omits a
support record once scalar facts fully express its remaining combinations.

A fresh N or Z write can preserve an earlier relationship when its actual test
is proved equivalent. N compares its real sign byte and bit; Z compares
the ordinary whole-value or BIT/TSB/TRB zero test through current copied-byte
identities. Known zero contributions can disappear, while missing unknown
bytes and unknown operand bits retain their uncertainty. Each flag is checked
independently: word XBA can keep N while changing Z, and an immediate BIT with
all operand bits set can keep Z while leaving N/V untouched. Width, byte order,
split carriers and independent N/Z owners keep their actual meanings.

The support image joins previous and fresh rows through a producer-owned
transition relation before applying the instruction's full write set once.
Logical operations and shifts derive this relation from actual input bits,
current C and proved historical N/Z tests. It can express sign inversion,
sign-to-carry and joint zero constraints, as well as identical retests. For
example, EOR of the sign bit inverts N while preserving C/V; ASL copies the
input sign into C, and its zero result requires the original ordinary result
to be zero or negative. These statements require the actual input carrier and
width. Lost historical bytes remain independent contributions to their old
tests, and unknown BIT operand bits remain optional tested bits.

Explicit register copies, value-preserving logical operations and original
owned register pulls use their actual byte identities. Matching unknown masks,
origins or historical snapshots alone cannot connect unrelated current bytes.
The transition has sixteen old-P rows, each with a fresh-P row set; bit-level
analysis stays bounded by the architectural width and finite flag states,
without expanding complete unknown byte or word products. These value proofs
grant no protected stack or frame identity.

When the actual current low/high input bytes belong to one copied-byte class,
word logical operations, shifts and BIT share their corresponding physical
bits. This input proof does not require an earlier N/Z owner: an independent
LDX can replace the flags while A's copied-byte class survives. For repeated
input bytes, ASL/LSR and C=0 ROL/ROR cannot produce both C=1 and Z=1. EOR
`#$0080` cannot produce zero; AND `#$8080` cannot produce N=0 and Z=0 together.
The matching input bits are processed as one bounded group. Operand bytes
remain independent, and equal masks, a historical alias or a replaced byte do
not establish this current input proof. Byte operations keep their actual width;
memory shifts do not borrow A's copied-byte class.

Word ADC/SBC, comparisons and register increments/decrements also retain the
actual left register's current equal-byte class. Binary bits and decimal
nibbles share one bounded carry propagation. Proved current register/RAM
byte classes share their actual input digits; unproved operand bytes remain
independent. Classes crossing low/high positions use two carry lanes. The guessed
carry into the high byte must match the final low-byte carry. This preserves
result known bits and joint C/N/Z/V outcomes without enumerating complete
operand values. A memory left operand or derived stack expression cannot
borrow A's class; byte operations ignore the hidden high byte.

For repeated input bytes, binary ADC `#$0080` with C=0 cannot produce zero or
signed overflow; SBC `#$0080` with C=1 also cannot produce either. Decimal ADC
can produce overflow while zero remains impossible. Unknown D joins both
modes, retaining the legal decimal overflow. Decimal SBC uses V before the
final correction and N/Z from the adjusted result, including invalid BCD
digits. For example, repeated A=`$0101`, SBC `#$8080`, C=1, D=1 produces
`$2021`, N=0 and V=1; the binary result is `$8081`, N=1 and V=1. These facts
survive an actual owned P restore even when the handler replaces all original
result carriers. They do not establish a complete PC/PBR frame or grant a
nominal caller return.

Losing every original value carrier leaves current P's compatibility intact.
For example, byte CMP `#$80` has C opposite to N; binary ADC `#$80` with input
C=0 also has V equal to C. Restoring the comparison's original P can exclude
BCS followed by BMI; the addition also excludes BCS followed by BVC before an
otherwise resolvable RAM call. These binary examples do
not apply to decimal arithmetic, unknown operands or different input carries.
Dependencies not represented by the operand facts remain unknown.

PLP or RTI can restore this compatibility from its actual first pulled
original owned PHP/interrupt P without surviving register bytes. A later owned
PHP save can recover it again. I/D and pure width changes preserve the current
flag support. The P source remains independent of later PC/PBR pulls: a
redirected RTI retains proved P conditions, and an unknown return target stays
unresolved. Neither case restores an incomplete original frame or its nominal
continuation. Unowned data P, overwritten P and arbitrary caller initial flags
grant only their actual known bits. Current values and earlier bus witnesses
keep their own evidence.

`byte_swap: true` on a condition source means its current register bytes are
exchanged relative to the actual producer. Omission means ordered. The same
involution maps masks and known bits during queries; the original operand,
`origin_state` and historical `width` stay unchanged. A historical byte value
can occupy a current high byte. A word sign can use DBR when the original sign fits its one real byte.
Ordinary Z, BIT Z and comparisons can retain one proven DBR byte while their
other original byte remains explicitly unknown.

Exact transfers and permutations preserve unaffected live flag owners. XBA
updates N/Z while leaving C unchanged in the
[ares 65C816 implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).
REA can therefore retain comparison C on the exchanged value and use BCS/BCC
to qualify later RAM calls. Restored P can similarly rebind N/Z or a complete
comparison to an exchanged current view. Repeated exchanges and saves compose
the view, including a return to ordered bytes. This is a static derivation from
the explicit value movement; it grants no extra saved P or frame ownership and
never rewrites an earlier operand/read/writer witness.

When no complete current register view survives, `register: null` and
`byte_sources`, for example `{ low: "x_low", high: "dbr" }`, retain the original
word's logical bytes in their actual physical carriers. The producer's width,
origin and comparison/BIT operand remain unchanged. Every non-null byte must have explicit
copy or saved-value identity; matching masks and later reloads cannot supply it.
A joint closure over the nine physical register bytes and their aliases gathers
knowledge in producer order, applies the original flag constraints and returns
only proved bits to each carrier. This preserves comparison carry/borrow across
separate registers without enumerating unknown values. Ordinary value-Z, BIT
and comparisons preserve their full original width, with lost current positions
unknown. A write retires only affected byte identities, and a complete rejoined
register replaces the split representation.
Original saved P and compatible frame ownership remain necessary for RTI/PLP.

A comparison may retain only one original byte. A null `byte_sources.low` or
`high` marks the lost logical position, and at least one real carrier remains.
A word view on DBR similarly supplies just its actual low byte (or original high
byte with `byte_swap`). The immutable optional `input_snapshot` records known
bits of the actual input before CMP/CPX/CPY, in original byte order. Omission
means unknown. It preserves historical bounds across loss, transfers and RTI;
it grants no identity to a later reload or a reconstructed word.

The comparison solver combines this snapshot with continuous current bytes,
checks original C/N/Z at the original width and projects only onto real carriers.
For example, a saved equality may qualify the surviving original low byte after
the handler replaces the high byte. Carry/borrow can use the old high-byte bound
without constraining its unrelated replacement. Losing every original carrier
retires the current comparison view. Saved P/frame ownership remains required,
and original operand/read/write witnesses are unchanged.

N/Z relations can also retain an optional immutable `value_snapshot`: known
bits of the actual value tested by the producer, in its original width and byte
order. Ordinary N/Z instructions capture their result; BIT, TSB and TRB capture
A at the test, separately from the original operand snapshot and any memory
write result. Pulls capture their actual returned bytes. Omission means unknown.
Each independent N source keeps its own snapshot through transfers and saved-P
restoration.

For example, an original word whose high byte is known zero may lose that byte
in a handler. Restoring Z=false can still prove the surviving low byte's only
possible nonzero bit. An unknown or already nonzero lost byte cannot establish
that proof. Snapshots keep their original coordinates through XBA and never
supply current byte or frame identity. N-only and single-byte BIT views may have
unrelated current bytes outside their flag dependency; the solver applies only
snapshot bits relevant to that owner. Those replacement bytes retain their own
values. Normalization does not retire an owner while its snapshot still supplies
needed current knowledge, and later branch facts never update the snapshot or
rewrite original bus reads and writes.

PLP applies the same condition-source rule to an actual currently owned PHP
or interrupt P byte. The original saved identity and its examined producer
are required; ordinary data or a raw value pulled and pushed again does not
borrow that proof. Nested PHP/PLP and PHP/PLP inside an interrupt handler can
therefore preserve qualified branches and indirect RAM calls, including
opaque stack positions. Consuming interrupt P retires that interrupt frame;
new calls and an untouched outer caller may still return, while the original
interrupted continuation stays unproven. PLP also restores the real D bit:
subsequent arithmetic uses decimal mode unless the code clears it explicitly.

`data_reads` retains all such reads, up to native RTI's four bytes. Opaque
emulation pulls retain logical `stack_reads` without inventing physical reads.
After an affected frame loses its proof through a pivot or alias, known byte
values can still establish a target, while `frame_index` remains null and its original call/interrupt
continuation stays unproven. No saved frame identity is reconstructed from
equal byte values. Partial words retain independently known bytes.

All decoded contexts apply the architectural mode constraints: E=true forces
byte M/X, while either known word width establishes E=false. This also applies
to caller-supplied widths before the first instruction or scheduled interrupt;
the original caller object remains unchanged in Evidence parameters. Byte
widths alone do not distinguish native and emulation modes.

Supply a root's `initial_stack_pointer` when its value is known. It is an
explicit caller assumption, preserved in Evidence parameters. Concrete
bank-zero WRAM positions can come from this assumption or proven register
values through TCS/TXS. Native mode can also qualify logical byte chains from
partial SP domains when every accessed byte remains in bank-zero WRAM.
Ordinary emulation JSR can use opaque page-01 positions without guessing an SP;
actual ring collisions retire overwritten saved bytes. A supplied emulation SP
must be in `$0100..$01FF`. A supplied SP outside that page establishes E=false
when E was unspecified. An unrelated pointer replacement retires still-unlocated
saves, while fixed saved coordinates can survive it. Unmodeled writes and
possible saved-byte aliases invalidate protected proofs. An unmatched return may still
resolve a constructed target from its actual bytes. Native-style emulation
push/pull boundary behavior is retained; it is not replaced by ordinary page
wrapping. Known writes disjoint from protected stack bytes preserve frames,
including direct-page pointer stores inside a callee. Writes through a WRAM
alias of a protected byte invalidate its return/status proof. Unknown addresses
or possible device effects cannot preserve those proofs.

Push movement and retained caller ownership are qualified separately. Before
allocating a new save, concrete writes retire their first overlapping old byte
and its older tail. Unaffected top bytes and complete frames survive, and a
fresh call or NMI/IRQ entry can own its new frame even if an older caller was
overwritten. `parent_frame`, `caller_stack_index` and `caller_stack_height`
describe that retained caller. Same-valued writes still retire original
identity; matching RAM values can supply a constructed target without completing
the original continuation. Opaque ordinary pushes use their correlated ring
positions, retaining recent saves without selecting a physical SP.

Emulation fixes SP to page 01; it does not confine every saved physical byte to
that page. Native-style PHD/PEA/JSL writes and a mode transition can leave proven
bytes outside it. For example, 255 live bytes followed by PHD at SP=$0100
produce 257 distinct saves at actual positions, with final SP=$01FE. Restoring
SP=$01FC can discard the locals and preserve an untouched original long-call
frame. A byte push that really reuses an old slot instead retires that old
identity. No artificial total of 256 replaces these physical proofs. Pending
bus phases allocate no incomplete frame; unproved WRAM backing remains explicit.
These rules follow the [WDC65816 stack primitives](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/memory.cpp)
and [native-style saves](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).

Physical push effects and protected stack ownership are separate. When a push's
addresses are known but its frame/byte chain is unqualified, its bus events use
`source.kind: "unowned-stack"`, with the opcode/status-derived value or partial
bits and ordered `byte_index`. They allocate no `stack_bytes` or saved frame.
Writes through WRAM and WMDATA retain real byte witnesses; DMA configuration,
CPU/PPU/APU registers and ignored ROM writes use their existing bus admissions.
Unmodeled destinations still invalidate affected facts. An ignored ROM push
does not erase unrelated RAM code. A later SP pivot can support fresh RAM calls;
it cannot recreate the unqualified original interrupt or caller frame.
Unknown positions or widths retain their conservative write uncertainty.

An unqualified new save does not by itself retire an older protected frame.
Ignored ROM writes preserve its unchanged bytes; actual WRAM overlaps and
unmodeled side effects still retire affected ownership. For example, a native
JSR at SP=$0001 saves a valid caller at $0000/$0001 and ends at SP=$FFFF. A
nested call writes ignored ROM and moves SP, allocating no new frame. Restoring
SP=$FFFF can still match the original RTS. The same rule preserves an older
NMI/IRQ frame for RTI and lets a RAM handler unwind an unqualified new entry
without claiming that entry returned.

`stack_height` counts owned identities rather than CPU SP movement. TCS/TXS
match only currently live saved positions and discard the corresponding owned
prefix; ignored-write gaps are not counted as saved bytes. When earlier opaque
saves acquire a concrete SP before an unqualified push, `stack_anchor` retains
that source state's SP, E mode, head and bound. Later alias checks and addressed
reads use those old coordinates without inventing a physical RAM writer.
The anchor cannot cross the current ownership bound or restore a consumed or
overwritten byte. A same-value write still destroys original identity; if an
opaque sibling has no remaining value witness, its return target stays unknown.

An independent TCS/TXS replacement also preserves already located saved memory,
even when the new SP is partial or outside proven stack backing. Physical bytes
keep their addresses; exact branch-located opaque bytes retain their source
coordinates in `stack_anchor`. The replacement itself creates no RAM write or
return proof. A RAM NMI/IRQ handler can temporarily select a disjoint partial
stack, call a fresh child there, restore its old SP and then prove the original
RTI and caller returns. Still-unlocated old saves gain no guessed anchor, and
previously consumed or overwritten identities cannot return.

Fresh opaque saves above an older absolute anchor keep their own current-SP
relationship. Their `d,S` reads and nested pushes use that correlation without
borrowing the older anchor's position or selecting an unknown physical SP.
For example, a child can copy its own saved return byte into RAM, call the
resulting code, return to the handler and preserve the original interrupt
ancestry. Actual writes to the older fixed locations still retire those
identities, including same-value writes. TCS/TXS's register-only effects follow
[ares's WDC65816 transfer implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).

Repeated pivots can preserve several separately located opaque segments. The
latest `stack_anchor` retains earlier segments in flat `older_positions`, each
with its own examined SP, E, head, gap and bounded prefix. For example, an NMI
handler and two RAM callees can use three temporary stacks, restore them in
order and still prove their original RTL, RTI and caller returns. Addressed
reads use each segment's own word/page coordinates; newer `d,S` reads keep
their current-SP correlation. Sources locate existing identities only. New
spans record `opaque_tail_index`, the lowest opaque saved-byte index in the
span; when the descending live head passes it, that source retires and the
earlier source resumes. Source history cannot accumulate across balanced
returns or revive an aliased, consumed or still-unlocated save.
For a staged stack operation, `origin_state` retains the operation-start
coordinates and optional `created_state` identifies the actual push phase
that introduced the source. Ordinary sources are created at their origin.

Qualified pulls also separate CPU movement from saved-byte consumption. A
known bus read disjoint from every live saved byte is unowned and consumes no
old identity. For example, an unqualified nested call's RTS can read actual
ROM at $FFFE/$FFFF, derive a raw target and restore SP=$FFFF while the older
caller at $0000/$0001 remains intact. That raw return has no matched frame;
only a later exact return can complete the old caller. RAM interrupt handlers
can similarly cross an ignored JSL/RTL save and then complete their older RTI.
Equal numeric targets do not qualify an unowned call's nominal continuation.

Unknown or possibly overlapping reads remain conservative. An actual owned
byte consumed after an unowned prefix retires its frame immediately. Return
`stack_reads` lists only owned identities in bus order, while `data_reads`
retains all addressed values. The internal per-byte slots preserve nulls at
unowned positions so register-copy restoration cannot shift a high byte into
a low-byte proof. If native-style emulation pulls read disjoint WRAM outside
page 01, `stack_anchor` preserves the still-live older page positions even
when the pulled values are unknown; a proved later SP restoration can use
those bytes without creating a physical write or reviving retired identities.

Stack ownership is a bounded ordered top segment: `stack_index` names its
top byte and `stack_height` counts its owned bytes. A possible write alias
retires the first matching byte and every older byte, preserving the intact
segment above it. Historical `stack_bytes.parent_index` links beyond that
count remain source evidence. Their presence does not restore byte or frame
ownership. A current `frame_index` must fit completely inside the segment;
each pull stops claiming `stack_reads` at its boundary and rechecks the next
parent frame against the remaining segment.

Each later RAM alias check in the same instruction uses the segment that
survived earlier writes. Once that segment is empty, later checks stop reading
historical stack bytes. Physical writes, bounded invalidations, sparse patterns
and correlated port domains share that bound. RAM writes still establish fresh
byte witnesses; the historical stack pool remains available as source evidence.

This lets a handler overwrite an outer return while preserving its own RTI,
nested interrupts, handler calls or ordinary pushed status above that byte.
An incomplete original frame stays retired even when its values or SP are
restored. Actual bus values can still yield a constructed target with null
frame identity and an unresolved original continuation. The representation
does not bridge holes to older frames. Possible page-01 writes with opaque
positions remain conservative. CPU, WRAM-port, MDMA and HDMA writes use the
same segment rule; sparse bank-qualified block writes use their possible
physical offsets without enumerating unknown destinations.

With E unknown, concrete pushes, pulls and JSR/JSL retain their proofs when
both modes agree on every address and final SP. Unlocated movements can also
qualify `opaque-common` byte chains and frames: every access must be WRAM,
and both the initial and native final SP candidate domains must lie wholly
in page 01. These bounds prove pointwise agreement and exclude page wrapping;
two null address lists alone prove nothing. JSL and indexed-JSR still retain
their late-operand and post-push table rules. Frame `model` describes the proof
at entry and remains unchanged when current E is narrowed or switched.

Before PHP/PLP with unknown E, rooted discovery retains a `mode-condition`
with `cause: "stack-mode"`, flag `e` and the complete authenticated opcode.
Native and emulation children encode or restore P independently. Emulation
forces M/X to byte mode; native PLP uses both actual saved bits. An unknown E
must not turn a raw P=$00 into independently selectable M/X widths, or hide a
concrete emulation PHP byte that can become an opcode in copied RAM.

The same checkpoint precedes TCS/TXS with unknown E unless a full zero-offset
SP copy or equal fully known source/SP proves the physical pointer unchanged.
A byte-only TSX copy or independent equal partial masks is insufficient. Each
child applies its real word or page-01 destination before checking saved-byte
and frame ownership. For example, TXS from X=$00ED at SP=$01ED preserves the
original frame in emulation and loses it in native mode. PHP/PLP and pointer
checkpoints execute no instruction or bus effects; a held MDMA opcode keeps
its original RAM writer until a qualified child consumes it.

This keeps NMI/IRQ RAM handlers, nested calls and RTI linked to the compatible
original caller. A lost native frame stays lost even if retained RAM bytes
later yield the same numeric return target. RTI restores actual saved P and
never restores E; choosing a mode hypothesis likewise changes no previously
saved status, RAM writer or interrupt progress. PHP/PLP and TCS/TXS follow
[ares's WDC65816 implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).
Other fixed-count pushes, pulls, calls and returns use `stack-mode` when their
complete native/emulation movements lack a common proof. Width-dependent
operations qualify M/X first; each known-count child then qualifies E if needed.
The shared movement planner retains exact common physical or `opaque-common`
proofs without a redundant branch. Ordinary stack accesses wrap within page 01
in emulation, while PHD/PLD/PLB, PEA/PEI/PER, JSL, indexed JSR and RTL use full
word steps and then project the final SP. These definitions are shared by the
mode decision and actual instruction effects.

JSL authenticates its opcode and two early operands before its E checkpoint;
indexed JSR authenticates its opcode and low table operand. The late operand
remains unread until the qualified child follows the actual push/fetch order.
An aliased RAM bank or table operand therefore uses its new writer, while
already latched equal-valued bytes keep their earlier writers. Mode selection
performs no push, pointer read or frame allocation. Pending children execute
no unexamined bus effects. These orders follow
[ares's WDC65816 call/return implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-pc.cpp)
and its [stack bus primitives](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/memory.cpp).
Interrupt timing remains a caller-qualified event assumption.

Before REP clears M or X with unknown E, rooted discovery retains a
`mode-condition` with `cause: "status-mask"`, flag `e` and the complete
authenticated two-byte encoding. Native children clear the selected width
bits; emulation children keep both widths set. This preserves the E/M/X
relationship before later immediate fetches, PHX/PLA byte counts, generated
RAM instructions and return-frame checks. For example, REP #$30 cannot
produce native byte-M/word-X or word-M/byte-X alternatives. A mask clearing
only one width still retains its actual intentionally unequal native widths.

The checkpoint changes no status, register, stack, RAM or event facts. Known E,
SEP and masks leaving M/X unchanged skip it; repeated REP keeps the selected
E. A held MDMA opcode retains its earlier writer while REP's mask is fetched
from current RAM. NMI/IRQ entry saves the actual correlated P; handler REP/SEP
changes do not qualify that older status. RTI restores saved M/X/C/D/I and the
compatible original caller without restoring E. Pending work executes no
unexamined child effects. Linear disassembly retains its conservative common
context. These status rules follow
[ares's REP/SEP implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).

Before XCE with unknown E or C, discovery retains a `mode-condition` with
`cause: "xce"` and the authenticated $FB opcode. It first qualifies original E
through `mode-native`/`mode-emulation`, then original C through
`carry-clear`/`carry-set` if needed. These checkpoints execute no exchange or
bus operation and preserve frames, saved P, RAM, event progress and held MDMA
opcode ownership. Known inputs skip them. Linear disassembly still reports the
common decoded context; rooted discovery retains the separate hypotheses.

Each actual XCE then swaps its qualified C/E, forcing M/X byte mode, clearing
X/Y high bytes and projecting SP to page 01 when entering emulation. A.high
and N/Z/V remain unchanged. Its two inputs must stay separate: two XCEs can
restore the original E while an emulation detour has already discarded SP.high
or index high bytes. With native SP $1FED, a C=0 round trip preserves $1FED;
C=1 projects it to $01ED, and switching back retains $01ED. A copied RAM
routine can therefore recover a compatible return immediately; the projected
path still needs the actual saved coordinates before it can prove its return. Index-dependent tables likewise keep
their actual $0100/$0000 selectors. These instruction effects follow
[ares's WDC65816 XCE implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).

XCE changes CPU addressing without writing saved memory. Physical saved bytes
keep their original coordinates even when the new SP points to another page;
this also preserves complete located segments larger than the emulation ring.
If a branch has selected the exact SP of earlier opaque saves, a mode projection
that would change their derived positions freezes their old E/SP/head/gap/bound
in `stack_anchor`. This retains their source identities without creating a
physical RAM write or filling in the original nullable byte addresses. Compatible
positions need no additional anchor.

A native SP `$1FEA` can project to `$01EA` while its interrupt bytes remain at
`$1FEB..$1FEE`. A handler can call RAM code in the temporary mode, switch back,
restore its old SP, and then prove the original RTI and caller returns. Merely
switching modes or restoring a pointer proves no return. A later pull still
uses its actual bus addresses and count: saved `$01FF/$0200` bytes cannot be
read as an emulation frame at `$01FF/$0100`, and a three-byte emulation RTI
frame cannot cover an extra native pull.

Bytes whose original positions remain unlocated still require compatible
geometry: native-to-emulation compares old word positions with the page
projection, and emulation-to-native compares new word positions with the old
page ring. The first incompatible unlocated byte and its older tail retire.
Existing absolute anchors keep their bounded coordinates; newer unanchored
opaque bytes above them must satisfy their own position proof. Same-value
writes to the old saved locations retire those identities, even while current
SP points elsewhere. Writes confined to the new page preserve disjoint saves.

Direct stack operations retained at unknown E require shared SP geometry; differing movements first qualify E. Joining differing native
and page-projected SP candidates cannot grant a missing E/SP relationship.
Disjoint CPU, WRAM-port, MDMA and HDMA writes use the same per-slot positions;
possible aliases still retire old proof. Independent TCS/TXS replacements
preserve located saved memory but retire unlocated saves lacking a position proof.
Only exact complete frame consumption proves an original return: three
emulation RTI pulls cannot complete a four-byte native frame, and a fourth
native pull cannot be invented from a three-byte emulation frame. Equal values
or later numeric SP restoration cannot revive a retired frame.
Mode-qualified copied RAM NMI/IRQ handlers can keep their child, RTI and outer
return relationships. RTI restores the actual saved C/M/X/D/I/N/Z/V independently
of the handler's exchanges; it does not restore E. The handler must retain a
compatible current mode and the actual saved bytes. A pending XCE checkpoint or
child applies no unexamined SP, width, register or RAM effects at a work limit.
Before RTI or NMI/IRQ/BRK/COP entry, unknown E produces a `mode-condition`
checkpoint with `flag: "e"`, its `cause` and two same-address alternatives:
`mode-native` and `mode-emulation`. It qualifies knowledge without executing
XCE, changing I/D, consuming an event, reading a bus byte or pushing/pulling the
stack. Existing frame identities, RAM versions and device facts remain intact.
CPU checkpoints retain the authenticated opcode and, for BRK/COP, signature;
hardware checkpoints have no instruction source bytes. Each child rechecks the
pending input or decodes the CPU instruction under its selected E. Native keeps
existing widths; emulation requires page-01 SP and forces M/X byte modes.
The selected child performs its own vector reads or three/four-byte RTI pulls.
`mode_states` counts examined checks separately from CPU instructions and
hardware input checks. A budget can retain both children pending and unfetched.
Equal ROM offsets or return values do not merge different raw CPU banks or E
contexts.
For an immediate opcode requiring unknown M or X, discovery instead retains a
`mode-condition` with `flag: "m"` or `"x"`, `cause: "instruction-width"`, and
exactly its authenticated opcode byte. `width-byte` and `width-word` qualify
the same CPU address, then fetch each selected two/three-byte instruction from
the unchanged ROM/RAM version. The parent reads no operands, executes no
REP/SEP, consumes no event and changes no stack/frame identity. A word choice
establishes native E; byte X supplies both index high-byte zeros only where
compatible with current facts. Missing operands retain their actual partial
prefix without applying instruction effects.

These are conditional width alternatives, including after PLP/RTI, rather than
an observed width or a recovered historical register relationship. Equal
resulting facts may share a continuation; different flags, values, caller
frames or RAM versions remain separate. Fixed-length scalar memory
instructions qualify their access width before pointer and data effects too.
`mode_states` counts E/M/X
checks together. Discovery replaces its former `unknown-width` frontier and
removes the now-unused `required_flag` from discovery frontiers; the condition
itself owns `flag`. Sequential `disassemble-snes-code` retains its separate
unknown-width frontier and `required_flag`.

Native-style JSL/RTL and indexed-JSR movements retain the byte order and final
page-01 adjustment in the [ares processor implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-pc.cpp).

In emulation, partial SP bits can qualify PHD/PEA/PER/PEI, JSL/indexed JSR,
PLB/PLD and RTL without selecting physical stack addresses. Every bus access
must stay in page 01: for `n` pushes the lowest compatible SP low byte must be
at least `n-1`; for `n` pulls the highest must be at most `255-n`. A final push
at `$0100` can qualify even when the final SP wraps, while a pull through
`$0200` cannot reuse an opaque page-01 byte. Qualified movements retain the
existing logical byte chain and complete frames. Possible page crossings,
lost byte ownership and SP replacement keep their existing limits; unknown E
requires the separately qualified common movement.
RAM call operands still need disjoint prefix footprints; indirect tables use
the RAM version after pushes. This supports RAM interrupt prologues that save
D/DBR, select the handler's bank, call a child, restore registers and execute
RTI. Register/status values can remain explicitly unknown.

Native mode also admits partial-SP byte chains for ordinary pushes/pulls,
JSR/JSL and NMI/IRQ/BRK/COP when every accessed word-SP position lies in
`$0000..1FFF`. Word wrapping precedes physical WRAM projection. No compatible
SP or physical byte is selected. CPU, WRAM-port, MDMA and HDMA writes compare
their exact footprints with each retained slot, using bounded carry states
for translated sparse domains. The first possible alias retires that byte
and every older identity; the intact top segment can still supply a raw
return target. For SP `$1FEE/$1FEF` before JSL, a write at `$1FEF` may hit only
the saved bank: PC low/high remain usable for RTS, while the old RTL frame
is retired even if the stored bank value is equal. Possible device/ROM accesses
and independent SP replacement do not gain ownership from this rule; XCE and
unknown E use their separate coordinate-agreement checks.

Each examined blocked state owns one matching `frontiers` record. Its address,
reason, message and source bytes are the state's projection, including the
distinction between an unavailable source and a possible late-operand alias.

`sp_bits` retains additional partial 16-bit SP facts with a `known_mask`,
zero placeholders for unknown `value` bits, and the producing `origin_state`.
Full pointers use `sp_value`; wholly unknown pointers use null, and emulation's
implicit high byte is not duplicated. TCS/TXS project the actual register bits
through each possible E mode. In emulation, TCS needs only a known A low byte,
even when A's hidden high byte is unknown. TSC/TSX copy the retained SP bits.
Known-count pushes, pulls and interrupt entry advance SP in binary, without
changing ALU flags. `sp_domain` retains additional candidate correlations that
common bits cannot express. Its `{ width, known_mask, offset, span,
origin_state }` denotes `(base + offset + delta)` modulo 256 or 65,536, with
`base & known_mask = 0` and `0 <= delta <= span`. Width 8 denotes physical page
01; width 16 denotes bank-zero word SP. Full values still use `sp_value`, and
`sp_bits` remains the common-bit projection. A domain is omitted when these
older fields already describe the candidate set completely.

Known-mode translations and contiguous unknown-count spreads preserve this
geometry through repeated balanced JSL/RTL calls, RAM interrupt prologues and
RTI. Equal common bits with different candidate domains remain distinct flow
states; producing-state witnesses remain separate from convergence identity.
DMA/HDMA and boundary reads retain the pointer facts. A mode/count union that
cannot fit this representation conservatively widens. TCS/TXS ordinarily rebuild
pointer candidates from their source register bits. A proved unchanged SP copy
preserves its exact candidate geometry. Pointer precision never restores
retired saved-byte ownership or an earlier invalidated RAM writer. XCE can recover a physical page-01 pointer from a
known low byte after earlier native/emulation alternatives remained unresolved.
Unknown M/X in PHA/PHX/PHY or PLA/PLX/PLY creates `mode-condition`, cause
`stack-width`, with the exact required M/X flag and one authenticated opcode.
The parent changes no SP, stack/frame ownership, registers, memory, port or
event progress. `width-byte` and `width-word` children refetch the same opcode
under their selected width and perform one or two actual byte accesses. A
word choice establishes native E; byte X requires compatible zero high index
bytes. Known widths execute directly without this checkpoint.

The selected width stays correlated through later operations until a real
status change. A balanced PHA/PLA can therefore preserve a complete JSL frame
when M was initially unknown, including an opaque native SP. NMI/IRQ/BRK/COP
handlers can save registers, call RAM children and RTI on both width paths.
A pull consuming only part of an original frame retires that frame while
preserving untouched bytes; a constructed target keeps null frame identity.
Actual read witnesses and WRAM-port increments belong to their own child:
a word PLA may read `$2180` while its byte alternative stops at `$217F`.
Those different cursors can change which RAM code a later port copy discovers.

Stable-width loops keep separate fixed byte/word SP paths, rather than
inventing an independent count choice on every push. Each path uses its own
WRAM write footprint and alias checks. Contiguous SP candidates use ranges;
sparse positions retain holes through masks or translated domains. Unknown E
can still leave fixed-count movement or a suffix unqualified; only actual
common physical read prefixes then survive. Possible I/O or native underflow
keeps the affected ownership boundary. Work limits can stop before the
checkpoint, before either child, or after a selected read, retaining complete
pending work and every examined effect.

For ordinary emulation pushes, only the low eight SP bits decrement.
Native-style emulation pushes proven entirely within page 01 use the same
physical candidate footprint. Contiguous wrapped sets use one or two
half-open ranges. Sparse wrapped sets use
`page_01_domain: { known_mask, offset, span }`, a periodic low-byte domain
clipped to physical `$0100..01FF`; the same low-byte pattern in another RAM
page is disjoint. Nonwrapping and simple product sets keep existing range,
mask or global-domain forms. The low-byte mask/offset fit eight bits; span is
at most 255, covering both retained unknown-count spread and the operation's
bus positions. This retains sparse holes without enumerating compatible SP
values. Fully unknown SP low bits still
invalidate the complete page. These footprints preserve RAM code, pointers
and transfer configuration without inventing physical push addresses or a
native frame. Existing opaque emulation frames still require their intact
logical byte chain, and external aliases of unknown physical positions remain
conservative.

`stack_pointer_copies` records examined A/X/Y/D copies of current SP separately
from known bits: `{ width, offset, origin_state }` proves the register equals
SP plus `offset` modulo 256 or 65,536. TSC copies the whole word; TSX follows
index width. Pure register transfers retain the copied low byte or word, and
known stack movements translate the offset. Emulation movement keeps only the
low-byte relationship when page wrapping could change word arithmetic.
INC/DEC, index increments/decrements and block-move counter/index changes
translate an existing copy. Binary ADC/SBC need a constant operand byte/word
and known incoming carry; a known low operand can preserve just low-byte
identity when the upper operand is unknown. AND/ORA/EOR prove each byte's
difference independently from its admitted input and operand bits. A changed
low byte can therefore preserve a neutral high byte. Bits already clear/set
and EOR's modulo-byte top-bit change can also preserve a fixed difference;
unknown operand bits do not acquire a correlation. These operation proofs
retain an existing source and never create one from equal masks or constants.
When every admitted low input has the same carry, independently proved low
and high byte differences also form one word difference: for byte deltas
`dL/dH`, it is `(dL + 256 * (dH - carry)) mod 65536`. A byte operation uses
zero for its unwritten high in this numeric proof while keeping that byte's
original source. This preserves an existing complete ordinary SP copy through
operations such as EOR/ORA `#$0080` with low bit 7 known clear. TCS/TXS can then
discard the actual 128 owned local bytes while retaining the original NMI/IRQ
and caller frames. Unknown carries or missing high differences stay partial;
exchanged sources and unproved reservations grant no original return credit.
A byte accumulator operation preserves hidden A.high;
its internal ALU carry or known input/output low bytes can therefore prove a
full word difference, including `+255/-255` at a byte wrap. INC/DEC still preserve
architectural C/V. Decimal operations use proved concrete input/output
differences; they do not borrow a binary translation merely because D is unknown.
Each qualified width/decimal path retains its own proved byte/word offset.
Other register writes retire affected copies. Equal partial masks and independent
loads establish no dynamic identity. DMA/HDMA preserve CPU copy relationships.

A copy may carry `byte_swapped: true`, preserving which byte of `SP + offset`
supplies its destination. A complete word is the byte exchange of that sum.
For a single surviving byte, the field selects its destination and the marker
selects its source:

| Report field                      | Value relation                    | Offset range |
| --------------------------------- | --------------------------------- | ------------ |
| Main copy, width 8                | Register.low = low(SP + offset)   | 0–255        |
| Main copy, width 8, byte_swapped  | Register.low = high(SP + offset)  | 0–65535      |
| Optional high slice               | Register.high = high(SP + offset) | 0–65535      |
| Optional high slice, byte_swapped | Register.high = low(SP + offset)  | 0–255        |

The high-source expressions use word addition before selecting their byte.
XBA exchanges the two actual slices regardless of M. A low-byte write or index
truncation retires only the affected destination; an unwritten high byte keeps
its source. Transfers and actual owned push/pull bytes retain each source
independently. Compatible low/high expressions reconstruct a complete word
only when their order and offsets agree. Arithmetic keeps each proved byte
contribution; ambiguous written carries remain unknown. XBA's N/Z follow its
resulting low byte, as in the [CPU reference](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).

Qualifying either SP or a copied byte refines the other in its actual source
order, without moving SP or creating frame identity. Restoring a high-source
byte also needs one proven word difference between its push and pull SP. The
analysis checks their actual ordinary/native page rules and original producer
domain at the finite wrap boundaries. A source-low byte needs only the shared
low difference, even when word projection is ambiguous. No compatible SP
addresses are enumerated. These proofs can recover RAM pointers and original
RTI/caller returns after byte exchanges, register saves or partial replacement.

An exchanged word is not an affine register-minus-SP difference: TCS/TXS use
actual register bits and physical-position rules. Constants and equal bits
cannot create a copied-byte witness or revive an original frame. A pull that
consumes interrupt status retires that frame even if its surviving value source
later resolves a RAM target. RTI may then follow a constructed address while
the original interrupt continuation remains unproven. See the
[word](testing.md#sfc-complete-sp-copies-through-xba) and
[byte-source](testing.md#sfc-byte-sources-through-xba) verification lanes.

With `byte_swapped` omitted, an optional `stack_pointer_copies.a_high` retains
the ordinary hidden accumulator byte: A.high equals the high byte of
`(SP + offset) mod 65536`. An actual low-byte
write retires A.low's relation without losing this independent high-byte proof.
An independently restored or transferred low-byte copy can reconstruct a word
relation when both offsets agree modulo 256, even when physical SP spans several
pages. Exact stack movements translate both halves together. A word identity or
whole-page translation can preserve the high-only relation; an unproved carry,
high-byte write, unknown-width write or incompatible page projection cannot.
Omission means no high-byte relation; it is never inferred from equal masks,
constants or another root's facts. This lets a byte-wide RAM NMI/IRQ handler
save and restore A.low, return through RTI, and preserve an earlier word-SP copy
and its still-owned caller without choosing a physical SP.

Branch-qualified values feed back through these live copies: subtracting the
retained offset constrains current physical SP without executing TCS/TXS or
moving the stack. Byte comparisons constrain its low byte; sign/zero tests and
word comparisons retain their actual producer width. Native and emulation
alternatives are checked separately against the original candidate geometry.
If the admitted physical position is unique, subsequent addressed reads can
locate still-owned bytes, including RAM pointers and NMI/IRQ status/return
bytes. Partial refinements retain representable bit facts; a correlated domain
stays intact when the narrower intersection cannot be represented. Knowledge
from one branch does not locate a sibling's stack.

The high-only `a_high` witness participates in both directions of this closure.
Only A.high constrains the high byte of `SP + offset`; current A.low remains an
independent value. A different live byte copy can supply SP.low and prove the
offset's carry or borrow. Partial high observations also intersect the original
translated SP domain, so a sign comparison or a page boundary can prove a unique
physical position without a complete low copy. Each native/emulation alternative
keeps its own geometry. A proved empty intersection excludes only that path;
unrepresentable nonunique intersections keep their original correlated domain
and the retained register witnesses. Projection from SP refines only the copied
high byte and its provenance. It does not execute TCS/TXS, grant a full A copy,
change a historical stack coordinate or restore retired ownership.

SP knowledge also feeds back into still-live A/X/Y/D copies. A register can
become concrete even when a different copy supplied the branch condition:
if X proves SP `$0A00` and A still equals SP plus three, A becomes `$0A03`.
Stores can then construct a RAM code pointer and preserve its call/RTI chain.
Partial projections retain their establishing state and known-bit masks through
RAM stores and later copy retirement. Byte copies add no hidden high-byte facts.
Word projection uses physical page 01 before addition, including a wrapped byte
candidate domain. Register, mode and SP constraints close to a fixed point at
flow continuation without executing an instruction or allocating stack identity.

PHA/PHX/PHY/PHD can save these relations while the register is changed. A later
PLA/PLX/PLY/PLD restores the relation from the actual owned bytes and their earlier
examined push instruction. It creates no historical register snapshot or extra
stack-byte representation. Each half must occupy its actual saved low/high
position. A word PLA can restore just A.high when only that relation was saved.
The high-byte identity also suffices when the low bus slot reads an unowned RAM
or ROM byte. The low value comes from that actual read; it gains no SP-copy
relation. Only the second slot's examined word-save source proves A.high.
Subsequent register qualification can resolve a RAM pointer from this partial
copy and discover copied RAM code, including an interrupt handler's RTI and its
outer caller. An unrelated value or an overwritten high byte grants no copy,
and a numerically reconstructed target still cannot revive a retired frame.

Independent high slices also use optional `x_high`, `y_high` and `d_high` beside
`a_high`. A word PLX/PLY/PLD retains its actual saved high-byte proof without
claiming the low byte is a copy of SP. Word TAX/TAY/TXY/TYX/TXA/TYA/TCD/TDC and
PHX/PHY/PHD save/restore paths carry the selected slice to its destination. This
works before SP is known: a later comparison can qualify SP and resolve the
copied register, RAM pointer, RAM handler, RTI and original outer caller.
All live high-slice constraints intersect together with the retained SP geometry;
they cannot qualify incompatible positions independently. Byte index writes,
index-width truncation (including RTI), and whole-register replacements retire
the affected high slice. An unwritten accumulator high byte keeps its own
previous source. Constants and equal numerical values create no new relation.
Independently saved low/high proofs can form a word when their post-pull offsets
agree modulo 256, including across different pushes. Otherwise A can retain
the two separate relations without claiming a word. These are value proofs;
they do not restore retired byte or frame identity. Cross-register pulls are
supported, including PLD followed by TDC. Different byte counts adjust the offset and retain only
the low-byte relation when the full word is unproved. PLD's emulation page
projection can add `$0100` to the restored word offset; mixed alternatives
retain only their common low-byte relation. Independent constants and unmatched
or retired bytes establish no copy. Pulling a saved high byte into the low
position does not prove a low-SP relation. A restored value
can support TCS/TXS without restoring a retired caller or interrupt frame.

Arithmetic proof does not allocate new stack identities. Same-value aliases and
retired frames remain retired even after balanced arithmetic restores a pointer.

Word INC/DEC, index steps, and binary ADC/SBC with an examined word difference
also preserve an independent high slice when the incoming low-byte bits prove
one carry or borrow. A nonwrapping `$84 + 1` leaves the high relation's offset
unchanged; `$FF + 1` adds `$0100`, while `$00 - 1` subtracts `$0100`. The raw word
difference is not the high-slice offset. Partial low masks can suffice: every
value `$80..$8F` has no high carry when incremented. Ambiguous low carries and
unproved decimal differences keep no word high-slice relation. Byte accumulator
operations still preserve their unwritten high byte with its previous source.
Word MVN/MVP register steps use the same examined carry proof. Later SP
qualification can then resolve a RAM pointer and original NMI/IRQ RTI without
creating a low-SP relation, a new stack byte, or a retired frame.
Exact target SP values take precedence over a wider candidate domain. Earlier
opaque pushes keep their original null physical coordinates; later narrowing
does not create missing RAM write witnesses for addressed return reads.
Pushes executed after a physical position is proved record their actual RAM
writes and addresses; earlier opaque pushes retain their original metadata.

If SP becomes concrete while the bytes are still owned, reads can instead
carry `source: "stack"`, their original `stack_index`, physical `ram_offset`
and actual `access` route (`ram` or `wram-port`). This proves the current read
without changing historical stack coordinates or inventing past RAM writes.
Ordinary data and pointer reads, status/RTS/RTL/RTI pulls, block moves, DMA/HDMA
and known instruction fetches share the proof. Partial saved status bits keep
their original producer. Copies into RAM create normal physical write witnesses
without transferring protected frame identity.

The proof applies only to the current path's bounded, intact stack segment.
Staged pushes move SP before joining that segment, so its reads and aliases
use the operation-start position until the push completes. An opcode prefetched
before DMA keeps its authenticated earlier stack read after a later overwrite;
subsequent fetches need current ownership or a RAM write. Unknown positions,
retired bytes, same-value overwrites and incompatible native/emulation wrapping
remain boundaries. A physical position proved on one branch cannot bind another.

When SP remains unknown, `d,S` and `(d,S),Y` can read a still-owned opaque byte
through `source: "stack-relative"`. Its `stack_index` and `displacement` prove
the relative position; `cpu_address` and `ram_offset` stay null. Address addition
uses the full word even in emulation mode, so a possible crossing beyond page 01
cannot borrow a byte from the page-wrapped logical stack. Offset zero can name
the oldest byte of a complete emulation ring; a native word read's high byte
can have displacement 256. See the [WDC datasheet, sections 3.5.23–24 and 7.1](https://www.westerndesigncenter.com/wdc/documentation/w65c816s.pdf).

Data/ALU reads and both mandatory pointer bytes share these proofs. A pointer's
`base_address` may remain null while its retained relative bytes prove the value
and a concrete indexed operand. A lone known high byte still bounds a later
unknown store; its displacement identifies the missing low-byte position.
Copied values and partial saved status bits can establish normal RAM writes,
indirect calls and RAM code discovery. NMI/IRQ handlers can use those bytes and
return through their intact RTI/caller ancestry. Aliases, retired identities,
overflow and unproved word/page agreement retain unknowns.

TCS/TXS derive physical movement from a dynamic copy or concrete old/target
pointers. Byte copies outside emulation need independently matching target
high bytes; unknown E needs the same physical endpoint in both modes. A proved
forward movement releases CPU positions, including unowned local gaps, and
discards only the saved bytes it crosses. Partial or fully consumed frames retire; complete remaining
ancestors survive. Skipped bytes cause no CPU reads and restore no P/I/D flags.
The exact candidate geometry advances without selecting an unknown physical SP.
Balanced pushes/pulls and RAM calls can restore offset zero; copies can also
remove local saves before RTI or bypass complete nested calls/interrupts.
Those bypassed continuations remain unresolved. A direct interrupt escape
retains handler I/D effects until an actual status pull changes them.

Proved backward transfers can reserve local space while retaining the original
saved bytes. Every reserved position must be writable bank-zero WRAM in native
mode or page 01 in emulation, and the live span must fit the corresponding
65,536/256-position ring. Optional `stack_gap` counts unowned positions before
the head; `parent_gap` on a saved byte records its separation from the retained
parent. Neither creates byte identities, values or physical RAM writers. Nested
pushes, calls and interrupts retain these separations; matching pulls restore
the caller's gap. A concrete older anchor snapshots its source `head_gap` and
keeps its bounded absolute positions authoritative.

`d,S` writes keep the same SP correlation in
`ram_invalidations.stack_relative_displacement`, alongside their actual possible
WRAM footprint. Local writes leave disjoint protected bytes intact even with a
partial SP; a same-value overwrite of saved status still retires that identity
and its older tail. Reads in unowned gaps remain unknown unless the physical
bus supplies a value. A raw gap pull can advance SP without consuming a saved
byte, and a pull crossing the gap consumes only the saved bytes actually read.
Only the exact original frame's complete byte sequence proves its return.

Only the current bounded segment grants ownership. An unproved pointer
replacement, inadmissible reservation or alias cannot recover historical bytes by
following old parent links. Rewinding a pointer can still derive a constructed
return from current RAM values, with a null frame. Ring arithmetic distinguishes
emulation page wrapping from native word wrapping; a byte X whose zero high
byte selects another native page cannot pretend to skip a live local byte.

Pointer bits and saved byte ownership are separate. XCE retains only its
compatible saved-byte segment under the mode rules above.
Alias checks use the saved physical byte locations after a mode change, even
when an earlier emulation wrap made those locations noncontiguous. Same-value
alias writes still retire the protected identity.
Equal partial masks, restoring a previous numeric SP, and equal byte values
cannot recreate that identity. The eventual return must consume exactly the
saved frame's bytes: an emulation frame's three matching bytes followed by an
extra native RTI pull remain a constructed return, even when its target equals
the original continuation. A complete fixed-count RTL read can establish a
constructed target even when native/emulation rules leave different final SPs;
its frame remains null and the resulting SP bits retain the difference.
Unknown-E RTI uses the E checkpoint above, retaining each mode's own status,
PC/PBR reads and resulting SP. A partial prefix never completes an original
frame. Qualification preserves an intact current identity but cannot revive a
frame previously retired by an alias, consumed byte or unknown movement.

Decoded instructions own their ordinary successors. A fallthrough retains its
exact next PC; JMP/JML retain their direct target or their own indirect-pointer
witness, including an unresolved outcome and source boundary for an unknown
target. STP has no successor, including when a later interrupt was supplied.
Additional roots cannot authorize a fabricated edge or replace an omitted one.
Block moves and MDMA retain their separate transfer-phase continuations.
Known disjoint stack-write footprints preserve a RAM call's late operand.
JSL reads its bank after the first push; indexed JSR reads its high operand
after both pushes. The prefix query reuses PPU/APU/CPU-register admissions,
DMA-register write rules and WRAM-port address/domain arithmetic. Zero MDMAEN,
zero or caller-qualified HDMAEN, and ignored ROM writes can preserve that byte
without granting a protected return frame. The scratch port allocates no RAM
witness and changes no incoming facts. A partial SP whose entire prefix stays
in WRAM can also preserve a disjoint late operand, including sparse address
holes, without proving a frame. Actual writes and port increments still
occur once when the call executes. Possible unresolved bus effects remain a
boundary before that operand, with only the actual preceding bytes retained.

Concrete WRAM stack aliases use `stack-step` admission, individual push states,
a late fetch and a completed call-control state. Earlier operands keep their
original RAM witnesses; the late operand uses the version after its preceding
pushes. Indexed tables are then read from that resulting memory. A complete
qualified physical call derives a new frame from exactly those actual push
events, without duplicating writes. `call_state` identifies completed control;
each saved byte's `origin_state` identifies its earlier push. Physical events
keep `unowned-stack` sources because pending prefixes have no saved identity.
An intact caller frame remains below them and can survive a nested return or
RTI. Budgets can stop at every phase, retaining only actual writes and pending
cursors; saved bytes and the new frame appear only after completed control.

JSL and indexed JSR use the full physical SP between native-style pushes,
including temporary page crossings in emulation, and apply the page-01 high
adjustment at completion. Restoring the resulting SP does not establish that
RTL reads the original physical bytes: a constructed return at the same numeric
continuation still retains null frame identity. Unknown E keeps common final
SP bits without inventing an agreed frame. Unlocated possible aliases and
unqualified device effects keep the earlier explicit boundary.

`indirect_pointers` records each indirect transfer, pointer byte locations,
known X, derived target or failure reason. JMP `(abs)` reads a two-byte pointer
in bank zero and retains PBR; JML `[abs]` reads three bytes in bank zero and
selects the target bank. JMP/JSR `(abs,X)` use a table in PBR with a qualified
X on each examined path. Immediate LDX, INX/DEX, TSX and intact PLX supply X facts. Pointer arithmetic
wraps within the table bank, without the NMOS 6502 page-wrap bug. Pointer bytes
can come from mapped immutable ROM or proved writes to WRAM. Each byte's
`source` distinguishes `rom` with an original `file_offset`, `ram` with a
canonical `ram_offset` and `write_index`, or `unavailable` with a reason. A null
RAM value remains unknown; its write index distinguishes an unknown overwrite
from uninitialized memory. Once the table address is known, all two or three
pointer bytes are read and retained even when an earlier value is unknown.
`source_bytes` preserves their complete bus order, including WRAM data-port
reads and their committed address increments in the state's `facts_after`.
The first unknown-byte reason remains explicit and the target stays unknown.
An unknown X selects no table entry before value qualification. Discovery retains
an `index-value-condition` checkpoint with `register: "x"`, the first effective
unknown `bit_index` (0–15), and exactly the authenticated opcode. The
`index-bit-clear` and `index-bit-set` edges qualify that bit at the same CPU
address. These are logical assumptions: they execute no register assignment,
change no CPU flag and perform no operand, pointer or stack bus access. The
existing alias, saved-value continuity, comparison and SP-copy owners refine
or exclude each child without gaining a new protected frame.

Each child then follows the ordinary decoder and reads only its own selected
table entry. Missing pointer bytes retain an unresolved sibling while a known
entry can discover RAM code, child returns and the original RTI/caller chain.
The checkpoint follows any required index-width qualification and precedes
indexed-JSR prefix pushes and late operand fetches. Those operations retain
their existing physical order and current RAM writers. A held MDMA opcode
keeps its earlier witness across value qualification; subsequent bytes use
the ordinary current-memory rules. Each examined indirect transfer still owns
exactly one pointer record, whose actual reads are replayed during validation.

Value qualification branches lazily, with at most two children per examined
checkpoint and no separate selector-count limit. Every checkpoint consumes
`max_work_items`; unexamined alternatives remain pending at the same CPU
address without pointer reads or call pushes. Even completely unknown word X
can therefore retain a bounded work-limit result rather than allocating all
65,536 values in advance. Positive `coverage.index_states` counts these
checkpoints; it is omitted when none were examined. Queue exhaustion describes
examined coverage, and does not turn an unknown table byte into a known target.
Constructed RTI can follow proven pushed PC/PBR bytes with a raw
or partial saved status byte; only a matched interrupt frame establishes that
interrupt's return. WAI requires a qualified wake event. Decoded BRK/COP use
software interrupt frames. Additional roots can qualify otherwise blocked code.

WRAM begins unknown. Examined STA/STX/STY/STZ and stack pushes record their byte
writes in `ram_writes`, including source registers or stack-byte references.
Loads can copy ROM tables or prior RAM values; immediate values, transfers and
immediate or memory AND/ORA/EOR also propagate constants. A's hidden high byte survives
8-bit operations. `data_reads` retain operand read sources. Physical offsets unify
`$7E0000..$7FFFFF` with the first 8 KiB mirrors in banks `$00..$3F/$80..$BF`.
Direct-page arithmetic respects E-mode page wrapping, while absolute and long
data accesses carry across bank boundaries. Indexed JSR pushes its return bytes
before reading a possibly aliased RAM table.

Scalar data operands use X for LDX/LDY/STX/STY/CPX/CPY and M for accumulator
loads/stores, arithmetic, logical and memory RMW operations. Thus a byte M
does not truncate a word LDX/LDY, and a word M does not cause a byte index load
to read an extra byte or advance WMDATA.

A scalar high data byte exists only on its word alternative, which implies
native E. Address and footprint queries use that condition for this byte while
the instruction's incoming/outgoing context remains unchanged. For unknown
E/M, D=`$FF00` and `STA $FF`, the low write is `$FFFF`; the possible high write
is native `$0000`, never emulation `$FF00`. Its `definite: false` witness
cannot establish a definite value. Disjoint RAM code and complete interrupt
frames survive. A byte operation has no high data access. These rules follow
the [Ares opcode width selection](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instruction.hpp)
and [direct-page memory helpers](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/memory.cpp).

Indirect pointer reads still use the original CPU mode and retain only their
examined common source bytes. A possible word data access cannot qualify a
native pointer read for the whole instruction. PEI independently reads and
pushes two pointer bytes with native direct-page arithmetic, including in
emulation mode; its fixed word is independent of M/X data width.

Accumulator and memory ASL/LSR/ROL/ROR/INC/DEC, plus memory TSB/TRB, derive byte
results from incoming register/carry facts and examined operand reads. Shifts
and CMP/CPX/CPY can establish carry for BCC/BCS, PHP/PLP, RTI or a later XCE.
Rotations may prove outgoing carry while an unknown incoming carry leaves part
of the result unknown. Word operations preserve independently known bytes;
8-bit accumulator operations preserve its hidden high byte. Scalar memory,
immediate and accumulator RMW operations qualify an unknown width before their
effects. Width-dependent transfers, index increments/decrements and block moves
also qualify their destination/index width before execution.

Loads, transfers, increments, shifts, comparisons and intact register pulls
derive N/Z at their architectural destination width. An 8-bit accumulator's
hidden high byte does not influence those flags, while TCD/TDC/TSC use their
full word and XBA tests its new low byte. An unknown 8-bit index still has a
zero high byte when transferred into 16-bit A. Operations that do not write V
preserve it. BIT immediate writes only Z; memory BIT supplies N/V from its
highest operand byte. TSB/TRB test the original memory value against A for Z,
independently of the byte they write.

Optional root `initial_condition_flags` supplies nullable N/Z/V assumptions;
omitted fields remain unknown, including at reset. CLV and REP/SEP bits 7/1/6,
PHP/PLP and RTI preserve their distinct status semantics. Saved P records
use `status_condition_flags`; ordinary raw P bytes can also establish the flags.
Unknown status cannot retain a handler's stale flags. Flags can differ from
current A after RTI because the saved status is restored while A keeps the
handler's changes.

`condition_value` retains non-comparison relationships between N/Z and current
A/X/Y/D/DBR values. The primary source owns Z and can also own N. When immediate
BIT or TSB/TRB replaces Z while preserving an older N relationship, the optional
`negative_source` records that older producer separately. Each source has its own
instruction origin and width, even after a later M/X change. Flags from the same
producer share its fixed width; separate producers can retain different widths.
Every producer selects its width before execution. A zero branch can establish a loaded or computed register as zero;
an inverse zero test can resolve its last unknown bit.
BIT, TSB and TRB retain an expression for the original A AND operand test,
separately from the operand reads observed before the instruction's writes.
An equivalent unary expression uses `zero.kind: "bit-test"`. Z establishes zero A bits at known
operand ones. Non-Z requires at least one A one at a possible operand one; it
resolves an A bit only when exactly one candidate remains. A multi-bit mask
does not select an arbitrary bit. Partial or unknown operand bits keep their
uncertainty and original read/write witnesses. The same constraints can qualify
SP copies and addressed saved-byte reads, supplying RAM instructions and nested
interrupt returns without assigning physical addresses to older opaque pushes.
Sign branches qualify the producer's sign bit. These conditional facts can
resolve indexed jump/call tables, generate RAM instructions and qualify later
data/address operations without changing the original read witnesses.
In this field, `negative=true` keeps the sign relationship active; `zero`
contains the ordinary zero test `{known_mask: 65535, value: 0}`, a tagged
bit-test snapshot, a `bit-joint` expression, or null after retirement.
The joint expression preserves cross-byte AND terms from the original
BIT/TSB/TRB inputs when a mask alone cannot express their dependencies.
Eight finite tables describe the original low/high bit pairs; memory BIT's
original N/V may select the corresponding sign/overflow table. Replacing N or
V unions that flag's alternatives, and replacing Z retires the expression.
Branches and later binary/decimal arithmetic use these same admitted inputs,
including when Z=true leaves no individual A bit known. Explicit byte copies,
exchanges and owned P restoration through NMI/IRQ and RTI preserve the
historical expression; missing original bytes remain independent historical
values rather than current replacement bytes. It supplies no RAM writer,
saved-P ownership or interrupt/call frame identity. Original operand reads and
TSB/TRB writeback remain separate evidence.
The actual nullable flag values remain in `condition_flags`. Width true means
byte and false means word. Every producer retains one non-null width, selected
before its instruction effects. Later REP/SEP, XCE or RTI does not reinterpret
historical N/Z using the new M/X. The old nullable width and `width_flag` fields
are removed. A current word M/X establishes native E; byte X supplies both
physical index high-byte zeros. Known nonzero bits in a current index high
byte can independently establish word X.

`condition_compare` owns CMP/CPX/CPY's still-active C/N/Z relationships. It records
the source A/X/Y register, producer width and instruction, original operand
known bits, and `active_flags`. C means unsigned no-borrow, N is the sign of the
wrapped subtraction, and Z is equality. These flags use one common operand and
width, so an impossible combination such as C=false with Z=true is excluded
even when the operand is partly unknown. Compare's N can differ from the
current register's sign. The old nonzero comparison operand representation in
`condition_value.zero` is replaced by this joint source.

Optional `operand_partition` retains the original comparison's authenticated
`[AL, AH, BL, BH]` byte-value classes. Independent endpoints are omitted; byte
producers prune the inactive high endpoints before canonicalizing the classes.
Later branches use this immutable expression together with the original input
and operand known bits, preserving cross-byte carry and borrow dependencies.
For example, comparing A with its original high byte as a zero-extended word
can take the equality branch only when A is zero. A bounded grouped subtraction
solver projects the admitted original input bits without enumerating unknown
word products. CMP/CPX/CPY use binary subtraction with internal carry set,
independently of incoming C or decimal mode.

The expression survives explicit carrier transfers and restoration of its
actual owned saved P, including NMI/IRQ followed by RTI. Its width and byte order
remain those of the comparison. A later RAM overwrite cannot reinterpret the
historical operand. Missing original bytes remain existential historical inputs;
they do not constrain replacement register bytes. The expression supplies no
new current RAM equality, saved-P ownership or return-frame proof.

BCC/BCS, BMI/BPL and BEQ/BNE can now qualify register bits, RAM instructions,
indexed write footprints, indirect-address checks, SP copies and block-move
counters from these comparisons. Partial operands preserve their original
read/write witnesses. Each comparison has a fixed producer width: immediate
instructions qualify their encoding width before fetching operands, and memory
instructions qualify their access width before reading the pointer or data.
The historical comparison width does not constrain current M/X after a mode
change. No comparison retains a nullable width or a `width_flag` link.

Each flag has one owner. A new N/Z-producing load can preserve an unrelated
comparison's C relation; immediate BIT can replace Z while retaining the
comparison's N and C. CLC/SEC, C writes in REP/SEP, XCE and carry-producing ALU
operations retire the old C relationship. Register replacement retires that
register's comparison. PLP/RTI retire handler-only owners and can restore original
relations through actual owned P bytes and surviving or explicitly recovered
original carriers. Handler register bits and restored status remain separate.
Acquired common bits survive a flag replacement; arbitrary historical ranges
and live aliases to overwritten operands are not retained.

Fixed-word TCD/TDC/TSC and fixed-byte XBA retain their architectural flag
widths without qualifying M. Mode selection executes no earlier instruction
again and invents no optional high-byte bus access.

Each register/flag write retires the affected relationship; harmless index
widening or an already zero high byte preserves its selected value view.
BIT's operand sign
cannot become A's sign; immediate BIT preserves N while replacing Z. These
distinct BIT and TSB/TRB flag effects follow the
[WDC instruction table](https://www.westerndesigncenter.com/wdc/documentation/w65c816s.pdf#page=33).
Caller
flags and PLP/RTI status do not establish a relationship to an unrelated current
register. Already acquired value bits remain available through a flag change,
RAM/port stores and ordinary pushes; a push can own its newly derived partial
bits. Current handler register bits survive RTI while its saved flags are
restored separately. Predicate witnesses do not establish protected frame or
dynamic value identity, and their indices do not prevent loop convergence.
PLP/RTI do not recreate an old register-to-width association. A width established
before an interrupt can be saved and restored normally, including a derived
native frame and a later matched RAM return. Unresolved or retired associations
remain unknown. Historical register snapshots, register aliases, RAM writeback
and ADC/SBC carry or overflow back-propagation remain outside these predicates.

PHP, NMI/IRQ and BRK/COP retain a concrete saved `value` when every P bit is
known. Native bytes encode N/V/M/X/D/I/Z/C. In emulation, bit 5 is one and bit 4
is B: PHP and BRK/COP set it, NMI/IRQ clear it. This saved B bit does not change
the CPU's forced eight-bit X mode. P is encoded before interrupt entry sets I
and clears D; E is never stored in P. If any required bit is unknown, `value`
stays null and the separate status fields retain their partial facts.

Restoration uses the current E, including its forced byte widths. At unknown E,
PLP can establish a byte width from a saved M/X one, while a zero stays unknown
because emulation can force it back to one. Such zero bits cannot prove
current native E, and the source status's E is never restored. RTI qualifies E
before pulling P and applies each selected mode's own restoration rules.

`status_emulation_break` retains the actual saved B bit separately from the
source CPU's X mode, conditionally when source E is unknown; native status and
data without saved-status provenance retain null. Saved P retains only encoded
bits common to possible modes. PHP can therefore save a concrete byte at
unknown E when native X and emulation B agree and all other bits are known.
RAM and
WRAM-port reads can recover partial saved status through their exact byte
writer, including direct MVN/MVP copies. Each transfer retains its actual read
witness; a copied value does not create a new protected stack/frame identity.
Unknown replacement writes and unknown port addresses cannot select old status.
Restoration after an E-mode change uses the stored
P bits, including B as native X and the forced emulation bit 5 as native M;
the source E mode is provenance and is not restored.

Direct copy chains preserve partial bits even while the complete byte remains
null. PLP/RTI restore only the original known flags; unknown carry/condition bits
stay unknown. A status read through WMDATA increments its address exactly once.
The DMA bus owner supplies blocked-transfer values independently, so an invalid
WRAM-to-WRAM transfer cannot inherit the saved P merely because the port points
at it.

`register_byte_facts` retains known bits of A/X/Y/D/DBR bytes. Each of its nine
nullable fields records `known_mask`, `value`, `origin_state` and `origin_byte`;
the object is null when no additional byte facts remain. Unknown bit positions
have zero placeholders, and their values remain unknown. Fully known registers
use the ordinary numeric facts. Independently known index bytes remain available
even while their full word is unknown. RAM writes and ordinary partial stack
data use `byte_facts` with the same representation; genuine PHP/interrupt status
retains its original saved CPU metadata. This replaces saved-P-only register
origins and copied status snapshots.

`current_value_domains` retains proved byte or byte-pair value sets independently
of the current P flags. For example, `BIT #$0F; BNE` followed by `CMP #$10; BCC`
retains the exact inputs 1 through 15, so a later `CMP #$00; BEQ` cannot invent
a RAM call. Unrelated flag writes, actual register copies and original owned
register saves preserve the corresponding knowledge. Replacing a byte removes
its old constraint; a lost byte is existentially projected and never binds its
replacement. An actual owned P may restore a comparison's immutable
`input_domain` bounds only through the existing original-byte continuity proof.
These sets grant no saved P, RAM writer or return-frame identity.

Each domain is a canonical eight-level decision DAG over low/high bit pairs.
Only current unary or pair factors are retained, using `register_aliases` as the
sole current equality owner. This is a pair abstraction, not a complete relation
over all registers. Comparisons consume these domains, including partially known
operands. INC/DEC and INX/DEX/INY/DEY map admitted input tuples to exact finite
result sets, including modulo-byte/word wrap and hidden A.high. A paired carry
transducer supplies the result image and fresh N/Z from the same input paths;
qualified old P rows preserve their remaining C/V relationship. Partial bit
cubes can also produce nonproduct images. Real surviving copies of old input
bytes keep proved result/old-value pair constraints without regaining saved
status or frame identity. Accumulator ASL/LSR/ROL/ROR also retain exact result
sets and derive C/N/Z from the same admitted inputs, preserving V and byte
A.high. ROL/ROR consume the existing incoming-C qualification before effects.
These maps visit at most the architectural 65,536 physical scalar words,
without expanding independent operand products. Byte-local transforms preserve
independent pair factors when neighboring carry or shift bits are proved;
dependencies on an unrepresented third class remain conservative.
Accumulator AND/ORA/EOR also map finite current input sets with every admitted
bit choice of a partially known operand. The eight paired bit levels share
proved current input/operand byte classes, including crossed low/high copies;
byte operations preserve physical A.high while N/Z use the active byte width.
The result domain, viable original inputs, old-copy pair constraints and fresh
N/Z come from the same assignments. Qualified old P rows preserve C/V. No
unknown operand byte is selected as a concrete value, and no independent full
word-pair product is expanded. External pair transforms require each RHS
dependency to be independent, the corresponding source byte or a proved
constant other A byte; unrepresented third-class dependencies remain unknown.
These constraints survive actual owned register saves and can qualify branches
after NMI/IRQ and RTI without granting original frame identity.
CMP/CPX/CPY also derive their joint C/N/Z directly from the admitted current
register domain and actual partial operand, preserving each qualified old-P
row's V. Comparison subtraction sets its internal carry independently of old C
and decimal mode. The resulting `condition_support` belongs to this producer
and remains valid if every compared-value carrier is later overwritten. An
original owned P restored through NMI/IRQ and RTI can therefore exclude an
impossible joint C/N path without recovering a lost register value or frame.
The historical comparison predicate still keeps its original input bounds and
requires real surviving carriers; this flag support grants no value identity.
ADC/SBC consume the same admitted current input domains for binary and WDC
decimal byte/word arithmetic, including partially known operands and proved
physical endpoint classes. Each old-P row supplies its actual incoming C before
all fresh C/N/Z/V are produced together. Result common bits and flags come from
the same admitted paths. Word domains retain their paired-bit cursor alongside
carry and zero states; decimal transitions reuse identical local RHS effects
across input cursors. No complete unknown word-pair product is enumerated.
These flags survive original owned P restoration after all result carriers are
replaced. Arithmetic output nonproduct sets remain unrepresented; this improves
common result bits and producer-owned support without granting byte or frame
identity.
BIT/TSB/TRB derive original A-and-operand zero from each admitted current A
set and qualified old-P row. Memory BIT takes N/V from the same actual operand
assignments that determine Z, including partial operands and proved byte
classes. Immediate BIT and TSB/TRB preserve old N/V; all preserve C. This
producer-owned support survives original owned P restoration after every
tested-value carrier is replaced. The operation uses its captured operand
reads; TSB/TRB keep the existing physical writeback, common bits and provenance.
These flag proofs add no current-value or frame identity.
For byte tests, the current input partition also retains physical A.high when
an actual captured RAM copy makes it equal to the active operand. This includes
the WRAM port's original selected byte before the cursor advances. Operand
reads still follow the active byte width; an unread high operand stays
independent. When the operand is an actual copy of hidden A.high, the original
zero expression retains both physical AL/AH coordinates. Its `width: false`
names that input layout; `operation_width: 8` records the actual byte
BIT/TSB/TRB. The same producer keeps byte results, memory BIT N/V and RMW width.
Real byte copies and owned saves carry the expression through split/exchanged
views and original P restoration by RTI. Branches intersect it with surviving
current domains: `A=0x0001..0x0101` and `AL & AH != 0` leave only `0x0101`.
Missing original bytes remain existential at their known-bit snapshot bounds;
an unrelated replacement byte never supplies the lost coordinate. Losing a
nonproduct pair factor can still leave a conservative unary set. Replacing Z
retires the operation metadata; an independent N owner keeps its own width.
Equal known-bit masks or a reused numeric writer witness cannot establish this
copy after an independent overwrite.
Other ALU writes retain their existing bit/flag precision
and can discard nonproduct output constraints. No persistent RAM-only value-set
owner or hardware interrupt timing is inferred.

The address-register fields are `d_low`, `d_high` and `dbr`. A partial D word
can retain a complete low or high byte while `d_value` remains null. Once both
bytes are known, `d_value` owns the word and both masks clear; a fully known
DBR uses `dbr_value`. Root assumptions still supply only the existing numeric
D/DBR fields. Partial bytes derive from examined instructions and their actual
sources, following the same byte provenance as A/X/Y.

TCD/TDC transfer the full D/A word independently of M; PHD/PLD save and restore
both D bytes, while PHB/PLB transport the DBR byte. Their stack behavior follows
the [Ares transfer and stack implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).
PLD and PLB associate N/Z with the current D or DBR value. Their fixed word/byte
widths cannot infer M/X; the register-discriminated output Schema rejects such
an association. TCD retains its existing relationship to unchanged A. Copies
preserve bits without introducing historical value aliases. An unknown TCD or
PLB result clears the register's old bits. MVN/MVP preserves D while replacing
DBR with its destination bank. RTI retains handler D/DBR changes while restoring
status and retiring the handler's current-value flag relation.

Partial D/DBR can exclude impossible WRAM-port reads and bound ordinary write
footprints. Direct-page E alternatives retain their page/word wraps; a carry
into DBR is evaluated at eight bank bits, including bank wrap. No D, DBR, pointer
or index assignment is selected, and unresolved data addresses and reads retain
their original uncertainty. Fully qualified values promote to the existing
numeric fields and can resolve normal data accesses. Producer state/byte
annotations remain witnesses and do not prevent equal value contexts converging.

PLA/PLX/PLY, loads, transfers, XBA, stores, PEI and block/port copies preserve
known bits and their witnesses. AND/ORA/EOR, BIT, shifts/rotates, INC/DEC,
TSB/TRB, binary ADC/SBC and comparisons derive new masks and flags. Word shifts
move known bits across byte boundaries; unknown incoming carry affects only
its possible bit. Arithmetic follows bit carries in constant space per CPU bit,
without enumerating unknown-byte combinations. Arithmetic retains bounded
carry and zero-prefix states per bit. This can prove Z=false even when no result
bit is always one: an unknown value in `$00..$0F` plus one is always nonzero.
ADC/SBC, CMP/CPX/CPY, accumulator or memory INC/DEC and index increments/decrements
use the same bit transfer. INC/DEC and index steps preserve C/V; comparisons
preserve V. Saved P retains the stronger Z through PHP/PLP and interrupt/RTI.
Storing and reloading only the result's bit mask does not retain this extra
nonzero relation. N/Z/V and carry can qualify
branches and RTI even when the complete byte is unknown. Once all bits qualify,
the resulting concrete bytes can supply RAM code or indirect pointers.

Before ADC/SBC, comparisons and register increments/decrements, surviving
relationships to earlier N/Z and masked BIT tests constrain the actual left
input. The arithmetic transfer checks the old input separately from its produced
result, retaining only admitted histories when joining result bits and flags.
ADC/SBC consume the supported old C; comparisons and increments/decrements use
their internal arithmetic carry while preserving architectural flags outside
their write set. An input BIT constraint therefore cannot become an unchanged
constraint on the new result: an admitted `$FF` plus one still produces zero.

Historical widths, optional BIT operand bits and missing old bytes retain their
own meaning. An old high-byte snapshot of zero cannot be replaced by a newly
written high byte, and a historical test retained in X cannot constrain an
independently replaced A. Memory INC/DEC do not borrow A's input relationships.
MVN/MVP's internal counter and index updates keep their existing behavior.
The resulting joint status survives an original owned P through NMI/IRQ and RTI
even after the handler replaces every original value carrier. It can exclude an
impossible RAM callee and its outer return while preserving the original RTI and
all compatible child/caller paths.

Actual stores, selected RAM loads, physical register pulls and definite copies
retain current byte equality separately from reusable known-bit writer witnesses.
For example, storing unknown A and subtracting that unchanged RAM value with
C=1 produces zero in binary and decimal mode. The resulting P support can
exclude a false RAM call after NMI/IRQ and RTI while retaining the interrupt
return itself. Independent same-mask overwrites, replaced current bytes and
missing logical read positions do not establish equality.

Logical and bit-test operations use the same actual left/right byte classes.
Storing unknown A and then EOR with that unchanged RAM value produces zero;
AND and ORA preserve A and its current copy relationships. TSB and TRB test
the original `A & memory` for Z before modifying memory. With identical inputs,
TSB preserves the selected RAM value and TRB writes zero, while neither changes
N, V or C. In particular, a nonzero original value makes TRB's Z false even
though its writeback is zero. Result bits, guaranteed byte copies and joint
flag outcomes come from the same admitted input assignments. Independent writes
keep independent variables; no equal mask or writer snapshot establishes a copy.
These value relationships do not restore overwritten P bytes or return frames.

A logical result can also copy its actual RAM operand: `AND` with A=`$FF`,
or `ORA`/`EOR` with A=0, preserves the selected byte even when it is unknown.
The result rejoins that current value class before fresh N/Z tests are bound,
so later arithmetic and equivalent flag tests see the real copy. Word proofs
apply per byte; a byte operation does not bind A's hidden high byte. WRAM-port
copies use the actual captured read before cursor advancement. Later physical
overwrites detach their memberships and cannot borrow the earlier copy.

BIT/TSB/TRB retain a normalized masked-zero expression for later branches,
separately from their original operand reads. A test of A with its unchanged
copy is equivalent to testing A for zero, so a taken zero branch qualifies A
before a later comparison. For a word with only its low input byte shared,
the expression qualifies only that byte; independent high bytes and exchanged
inputs do not become a complete self-test. Guaranteed zero terms are removed
from the expression without rewriting the historical RAM value or writer.

An actual data read also retains known bits proved by its incoming current-value
class. For example, after storing unknown A, a taken equality condition can prove
that the unchanged RAM byte is `$EA`; loading that byte again keeps the proved
value. Data and control pointers consume the same selected-read knowledge. Their
retained source bytes and old writer values remain unchanged, including null
raw values. Partial bounds establish only their common bits; independent writes
and an advanced WRAM-port cursor do not borrow the earlier selection.

PEI reads its low and high pointer bytes before pushing high then low. Those
actual read values remain copies when a push overlaps its pointer or PLA replaces
the last register carrier. Copy references belong only to the original read
transaction and never create a protected register save or return frame. Staged
PEI writes that can start MDMA select only `$420A`–`$420C`; they retain captured
numeric observations across phases and do not acquire WRAM copy bridges. Current
value knowledge remains separate from the original witnesses used for stack/P
and return ownership. Caller roots cannot declare instruction-derived register
equalities.

The RAM relation follows physical WRAM mirrors and ordered CPU/DMA/HDMA writes
and overlap invalidations. Copies can remain related in RAM after every register
carrier is replaced, then reconnect through an actual later load. A selected
WRAM-port read keeps its incoming byte and advances once. Current-value classes
never restore a saved P, stack slot or original return frame. Existing RAM read
values, writer provenance and instruction-fetch evidence keep their own sources.

Equal register bit patterns can share a continuation, allowing loops to reach
a fixed point. Every examined producer keeps its own output witnesses, and a
shared state's register annotations must come from an admitted incoming path.
These are derivation witnesses, not dynamic value or protected-frame identities.
Consuming an interrupt byte and pushing a copied or modified value cannot
recreate its original frame. A's hidden high byte survives byte operations;
restoring X clears index high bytes when required, and a later width change
retains their actual zero value. Unknown overwrites cannot select earlier bits.
Partial-byte decimal ADC/SBC retain known bits through two or four WDC nibble
stages, including input digits A-F. Bounded states carry the next carry bit,
produced zero prefix and, when needed, the historical input's tested-zero prefix
across a digit, with at most sixteen values per operand digit. Byte/word input
products are not expanded. V is derived before the final
high-digit correction, while N/Z use adjusted digits. The zero-prefix state
can prove a nonzero result even when no result bit is always one; zero
placeholders in `value` never establish that the actual byte is zero.
Arithmetic width and unknown P.D are qualified before execution. Unknown C joins
all admitted results and flags within each binary/decimal path. Input-bit/carry correlations
outside this digit state machine remain conservative.

Concrete saved bytes feed the existing stack and WRAM owners. PLA, ordinary RAM
reads, copied indirect pointers and RAM instruction fetch can use them while
preserving their exact stack/write witnesses. For example, a native saved P of
`$6B` can become an RTL instruction, directly on the stack or after copying to
RAM. Overwriting the saved slot invalidates the original return/status proof
even if the replacement has the same value. A copied raw P byte can be modified
and pushed again; PLP then restores that actual raw value.

ADC/SBC derive byte or word results and carry for binary and WDC decimal mode,
including invalid BCD nibbles. They use the same immediate, ROM/RAM and indirect
operand witnesses as other data operations. Computed values can supply RAM
instructions, indirect targets or later register transfers. An 8-bit operation
preserves A's hidden high byte; word operations can retain one byte when the
other is unknown. Width, unknown decimal mode and unknown incoming carry
retain separate paths before the operation executes.
N/Z use the final adjusted result; V uses the intermediate value before the
last decimal correction, so decimal zero can coexist with V set. Common flags
can remain known even when no single resulting accumulator byte is known.

Before ADC/SBC with unknown P.D, discovery retains `mode-condition` with
`cause: "decimal-mode"`, `flag: "d"` and the complete authenticated instruction.
`mode-binary` and `mode-decimal` qualify the same CPU address after width and
addressing checks, before operand data reads, port increments, flags or RAM
effects. No CLD/SED executes, and no event, frame or saved P changes. For
`A=$09; CLC; ADC #$01`, the two byte results are $0A and $10; each can independently
generate a RAM opcode or control pointer. The selected D stays stable across
successive arithmetic until an examined status change replaces it. Known D
and non-arithmetic CMP/CPX/CPY skip this check. Partial operands retain their
actual unknown bits, and byte arithmetic preserves hidden A.high.

WMDATA operands retain one actual read and cursor increment on each qualified
path. An MDMA-held ADC opcode keeps its earlier writer while its immediate
operand comes from the current RAM version. A copied RAM NMI/IRQ handler can
generate a child RTS/RTL from either arithmetic mode and return through RTI to
the original caller. RTI restores the D and M/X saved at entry independently
of the handler's selected arithmetic mode. Native and emulation stack layouts
and PBR rules remain separate. Binary/decimal arithmetic, including invalid
BCD digits, follows
[ares's WDC65816 algorithms](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/algorithms.cpp).

ADC/SBC and ROL/ROR with unknown incoming C retain `mode-condition` with
`cause: "carry-input"`, `flag: "c"` and the complete authenticated encoding.
`carry-clear` and `carry-set` qualify the same CPU address after width, indexed
address, direct-page and decimal checks, before operand reads or ALU effects.
The checkpoint executes no CLC/SEC and preserves RAM, port cursors, pending
events, saved status and protected frames. Existing comparison predicates may
refine register/SP facts or exclude an incompatible C alternative. Missing
operand bytes and their remaining unknown bits stay unknown on each path.

The input C belongs to the operation's `context`; its produced C belongs to
`instruction.context_after`. They need not agree. For example, ROL of $B5
produces $6A/$6B for C=0/1 but sets C on both paths. A following ROR consumes
that produced C rather than reusing the earlier hypothesis. Word rotates,
memory RMW writes and WMDATA increments keep their actual ordering. Known C,
CLC/SEC and comparisons skip this checkpoint. Byte operations retain hidden
A.high, and qualified arithmetic may preserve a proved SP-copy translation.

Computed bytes can select RAM opcodes, indirect JML/JSR targets and DMA/HDMA
enable writes. A held MDMA opcode retains its earlier writer through the C
checkpoint while its operands use current RAM. Native and emulation RAM
NMI/IRQ handlers can follow the generated child, RTI and original caller
returns. RTI restores the entry's saved C/D/M/X independently of the handler's
input and produced C. Qualifying current C never rewrites a prior saved P.
Work limits leave unexamined alternatives pending without their bus effects.

Root `initial_decimal_mode` is a nullable P.D assumption, separate from the
direct-page register. Omission defaults to false only for reset with omitted
`initial_cpu`; other omitted cases and explicit null remain unknown. Path
`decimal_mode` follows CLD/SED, REP/SEP bit 3, PHP/PLP and RTI. Stack status
metadata retains `status_decimal_mode`; raw pushed P bytes can also establish
the bit. Interrupt entry saves the prior D flag and then clears it. Masked IRQ
does not clear it, and an unproven pull or RTI cannot retain a stale flag.

Memory read-modify-write operations read low then high before writing a word
high then low. Their `source.kind: "read-modify-write"` retains the original
operand's indices in the producing state's `data_reads`. Derived writes share
RAM/port/DMA and protected-stack ownership with ordinary stores, so changed
code and pointers feed later fetches and saved return aliases invalidate the
call chain. Ignored ROM writes retain their bus evidence and original bytes.

Indirect LDA/STA support `(dp)`, `(dp,X)`, `(dp),Y`, `[dp]`, `[dp],Y` and
`(offset,S),Y`. Each decoded state's nullable `data_pointer` records the pointer's
bank-zero `base_address`, examined `source_bytes`, raw `value`, first effective
`data_address` and an unresolved `reason`. Pointer bytes use the incoming RAM
version; `data_reads` separately retain the operand bytes loaded from the resolved
address. A word store selects its whole address before writing either byte,
including when it overwrites its own pointer.

After any required index check below, a still-unknown scalar memory operand
width creates a `mode-condition` with cause
`operand-width` before pointer reads, operand reads or writes. It retains the
complete one-to-four-byte instruction encoding and both `width-byte` and
`width-word` alternatives. Index loads, stores and comparisons use X; other
scalar loads, ALU reads, stores and memory RMW use M. PEI, block moves and
control-flow pointer reads keep their own fixed access rules. A checkpoint
does not move the WRAM port, alter RAM or consume an interrupt/HDMA event. It
retains any already-held MDMA opcode; each qualified child uses that opcode
and the current operand bytes before consuming the prefetch once.

Each child records its actual one- or two-byte access. A byte store preserves
the prior high RAM byte; a word store writes it definitely. Word RMW reads both
bytes and writes high before low. Distinct RAM versions can therefore yield
different instructions and return chains. For example, a handler's word write
can replace a child STP with RTL, while its byte sibling still stops. A matched
RTI restores the original saved status, including an unknown saved M/X, and
retains the handler's register and RAM effects. Choosing the handler's operand
width does not retroactively qualify the interrupted status or its call frame.
An exhausted work budget leaves qualified children pending before their
pointer, operand and bus effects.

The six one-byte accumulator RMW instructions ASL/LSR/ROL/ROR/INC/DEC use
`cause: "accumulator-width"` when M is unknown. The checkpoint retains exactly
the authenticated opcode and both byte/word alternatives, without changing A,
carry, N/Z, SP copies, RAM or pending event identity. Each child computes its
own value, flags and register-to-SP translation before any later mode write.
Byte operations preserve B; word operations update the full accumulator. These
rules follow [WDC's accumulator model and six-opcode table](https://www.westerndesigncenter.com/wdc/documentation/w65c816s.pdf#page=37).

For A=$12FF, INC A produces $1200 in byte mode and $1300 in word mode.
Qualifying M only after merging those results loses the high byte's low bit.
The new checkpoint retains it, allowing XBA and a later byte store to generate
different RAM instructions and matched returns. A RAM NMI/IRQ handler can
therefore produce a child RTL and return through RTI while its byte sibling
stops. RTI restores the original saved M and flags independently of the
handler's selected operation width and acquired register values. Width-specific
SP translations likewise preserve an intact word return while a byte wrap
can retire it. A held MDMA opcode survives this checkpoint and is consumed once
by each child, even if DMA replaced its RAM location. Fixed-width XBA/TCD/TDC/TSC
do not create this checkpoint. The register-width checks below handle index
updates and transfers. This remains conditional static analysis.

Register transfers and index updates use `cause: "register-width"` before
any destination, N/Z or SP-copy effect: TXA/TYA select M;
TAX/TAY/TXY/TYX/TSX and INX/DEX/INY/DEY select X. Their checkpoint retains
exactly the one-byte opcode, unchanged facts and both byte/word alternatives.
For A=$1200 and X=$1300, TXA keeps A=$1200 in byte mode and A=$1300 in word
mode. INX at X=$00FF yields $0000 or $0100. Both differences survive a later
width change, allowing XBA and a RAM store to create a callable RTL only on
the word path. The transfer source supplies all physical bits; destination
size controls the stored bits and flags, following
[WDC §7.20](https://www.westerndesigncenter.com/wdc/documentation/w65c816s.pdf#page=53).

MVN/MVP select X at a register-width checkpoint with their complete three-byte
encoding before the first copy read or write. A remains a 16-bit counter.
The byte and word paths retain their own successive source/destination
addresses at an index-page boundary; a later JSL can therefore discover code
copied only by the word path. These byte/word updates agree with
[ares's 65816 block-move implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).
Selecting width does not consume an interrupt
or HDMA event, alter a call frame or repeat an MDMA opcode fetch.

A copied RAM handler can generate a child RTL from these register results,
then return through RTI to the interrupted caller and its original return
frame. RTI restores the status saved at entry, including unknown M/X,
independently of the handler's selected width. Handler register values and RAM
writers retain their own evidence. Fixed TCD/TDC/TSC/XBA and stack-pointer
TCS/TXS retain their existing semantics.

When X is unknown and the physical address index is not proven, with a high
byte not already known zero, indexed addressing first uses `cause: "index-width"`, `flag: "x"` and exactly one
authenticated opcode byte. This applies to X and Y indices, because the X
status bit selects both index widths. It precedes operand/pointer fetches,
RAM/port effects and indexed JSR's prefix pushes. Byte X can establish the
index from a known low byte; an unknown low byte still bounds writes to a
256-byte index span. Word X keeps its unproven high bits and unresolved
addresses. A proven full index or an already-zero high byte skips this
checkpoint and retains current X uncertainty. Unindexed instructions do not gain a width assumption.

For example, a partial index with low byte zero can resolve a byte-path RAM
load, store or indirect callee while its word path stays unresolved. Data
index addition carries across 24-bit banks; indexed JMP/JSR table addresses
wrap within PBR, as implemented by
[ares's data reads](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-read.cpp)
and [indexed control flow](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-pc.cpp).
A $00FF byte index can carry a long $7EFFFF data address to $7F00FE, whereas
an indexed JSR operand $FF01 wraps its table base to $0000 in the current
program bank.

Qualification never supplies a protected call frame or consumes an event.
If JSR's pushes change its high operand or table, the qualified child follows
the existing ordered stack bus and uses the actual late fetch and post-push
RAM witnesses. A copied RAM NMI/IRQ handler can consequently return from an
indexed child through RTI to the original caller, restoring saved unknown X
separately from the handler's selected width. An MDMA-held opcode survives
index qualification even after its RAM location changes; missing operands
remain genuine partial fetches in each child. Sequential disassembly keeps
its existing encoding rules without requiring a physical index.

When E is unknown, a direct-page scalar access uses `cause: "direct-page"`,
`flag: "e"` and its complete authenticated two-byte encoding if the retained
D/index bits admit different native and emulation page rules. This follows
index and operand-width qualification, before any pointer/data read, write or
port effect. For D=$1200, X=$01, `LDA $FF,X` reads $1300 in native mode and
$1200 in emulation; either value can supply a later RAM instruction. A short
`($FF)` pointer also has different high-byte locations. For `(dp,X)`,
emulation wraps the pointer high byte within its first byte's page even with
non-aligned D, following
[ares's direct-page memory helpers](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/memory.cpp).
Long direct-page pointers and PEI keep native-style arithmetic and need no
E check. Common addresses, known E and D bits excluding these differences
skip the check. A bounded eight-bit carry calculation tests possible page
crossings without enumerating candidate addresses; partial D/index values
remain unknown and retain conservative write ranges.

The same qualification distinguishes ordinary bus addresses from WMDATA and
MDMAEN/HDMAEN. Only the path actually reaching an enable register can start a
qualified transfer that modifies RAM code or a call operand. An MDMA-held
opcode keeps its original writer through the check even if DMA overwrites
its RAM location. A copied RAM NMI/IRQ handler can read the mode-specific
value, create a child RTL and return through RTI to the original caller.
RTI uses the handler's current E for its three/four-byte frame layout and
restores the saved status separately; the E choice must match that layout
to retain the original interrupt frame. Emulation RTI retains current PBR,
so a RAM handler returning to a ROM bank must transfer there before RTI.
Qualification consumes no event and grants no new frame identity.

Two-byte pointers require DBR; long pointers supply their own bank. Index addition
and operand-byte increments carry across banks and wrap at 24 bits. Pointer
locations follow direct-page or stack-relative wrapping, including `(dp,X)`'s
emulation high-byte page wrap with a non-aligned D. Long pointers and PEI use
native-style direct addressing even in emulation. PEI records and pushes its
pointer word without dereferencing it (`data_address` is null); independently
known low/high bytes remain useful to later pulls. Missing D, SP, X/Y, DBR or
pointer bytes preserve examined partial sources and keep unresolved values unknown.

Unlocated data reads also retain a bounded WRAM-port footprint. Known DBR and
bank carry/wrap, index bits and their N/Z predicates, direct-page rules, partial
SP candidate domains and partial pointer-byte bounds can exclude WMDATA without selecting an
operand address or inventing a read. Each contiguous pointer or operand span
can encounter `$2180` at most once. Each qualified width has its actual span.
Pointer and operand phases remain separate and can each have a possible access.
When access remains possible, its zero/one increment domain survives, including
correlations across repeated pointer and operand phases. Partial pointer
intervals are conservative envelopes, so an
unresolved value stays unknown even when its port footprint is excluded.
An NMI handler's actual index changes or saves/restores determine the resumed
read's footprint. Preserved port facts can feed later RAM copies and calls;
restoring a retired SP never restores its original frame identity.

Unlocated ordinary stores and memory RMW instructions can also retain bounded
WRAM write footprints. Current index bits, partial SP and pointer bytes supply
conservative interval envelopes; direct-page alternatives follow E, while
DBR/long additions retain bank carry and wrap. These address rules follow the
[Ares store implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-write.cpp)
and [memory helpers](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/memory.cpp).
Only an envelope wholly inside WRAM and its mirrors qualifies. A transfer past
`$7F:FFFF` into `$80:0000` can retain two disjoint physical ranges. No address
or index is selected and no `ram_writes` witness is invented; an unresolved
data pointer keeps its original reads, null address and reason. Sparse holes
may be included in the interval, so the footprint remains conservative.

Each possible operand byte invalidates only its physical ranges, preserving
disjoint RAM code, pointers, WRAM-port facts and DMA/HDMA configuration. Ordinary
word stores retain low-first order; word RMW retains high-first order.
Unknown M/X uses separate byte/word paths before either access.
Two bytes with at most two ranges each
bound a state's `ram_invalidations` to four records. An overlap retires the
first possibly changed stack byte and every older identity while retaining
complete RTI or handler-call frames above it. For an intact opaque
segment, each saved byte's possible positions follow the current SP candidate
domain plus its depth above SP: emulation uses page-01 eight-bit wrap, while
native uses word wrap and requires every position to remain bank-zero WRAM. A disjoint write
preserves that byte without selecting a concrete SP or physical address.
Ranges, sparse masks and translated port domains use the same intersection
rule for CPU, WRAM-port, MDMA and qualified HDMA writes. Fully unknown SP low
bits still admit every position in the page. A restored SP or equal byte value
cannot recreate an original return. If the envelope can reach an unmodeled
destination or required D/DBR facts are missing, the full invalidation remains.
Actual and possible pointer-read port effects occur before this write check.

`ram_versions` are compact deltas: each names its parent and producing state.
The state's `ram_writes` retain their physical bus order. Each
`ram_invalidations` record has `write_position`, the number of those writes
preceding that invalidation. Apply invalidations at their position before the
next write, keeping their retained order when positions are equal. An earlier
clobber cannot erase a later definite write. A later clobber still removes
earlier witnesses, and repeated full clobbers remain separate ordered effects.
This includes a word RMW at `$1FFF`: its high `$2000` unmodeled write invalidates
old RAM first, then its low WRAM write can establish a fresh opcode or partial
byte. A low-first word store crossing the same boundary loses its earlier low
byte. An unlocated high write keeps its invalidation
without suppressing a later qualified low write, including an indexed high
envelope that reaches unmodeled bus space while its low envelope stays in WRAM.
Each remaining operand retains its own address/value uncertainty.
The original protected stack/frame identities remain retired even when a
fresh value matches old data. New pushes can build a new call frame or a
constructed RTI target, without completing the damaged original frame.

An invalidation is a physical half-open `{start, end}` range, a sparse
17-bit `{known_mask, value}` pattern, or a correlated port `domain` described
below. An offset matching
`(offset & known_mask) === value` loses its witness. Contiguous patterns use the
range form. Sibling paths keep separate versions, so two pointers reaching the
same instruction are analyzed separately. Equal concrete writes and
writes with the same nonempty known-bit mask/value retain the earlier value
witness while every examined physical write event remains recorded. This lets
stable partial-value store, copy, RMW and save/restore loops reuse states instead of spending
the entire work budget on new RAM versions. Unknown bits may differ between
writes: a retained `write_index` proves the common known bits, not concrete
byte equality or the latest bus event. Changed masks/values and fully unknown
writes establish new witnesses. Every stack push retains its own physical event
and logical byte identity. A protected partial pull matches that byte's examined
push, current address and known bits independently of the reused RAM value
witness. Thus PHP/PLP or partial register saves around RAM calls can converge
without merging saved-byte identities. An ordinary same-pattern alias still
retires affected frame ownership, even when its value witness is reused.
Opaque emulation pulls continue to require their owned logical segment without
invented physical writes. Unqualified address/device
writes and unresolved DMA spans invalidate prior WRAM facts. Unknown-width stores
retain a definite low byte and a possible unknown high byte. Opaque emulation
pushes invalidate their possible page-01 positions without erasing disjoint pointer bytes.

For a numeric/native entry, provide known `initial_direct_page` (D) and
`initial_data_bank` (DBR) when its code relies on them. These assumptions are
preserved in Evidence parameters. Only reset with omitted `initial_cpu` defaults
both registers to zero; explicit null overrides a default with unknown. Code
can also establish D through TCD/PLD and DBR through PLB. For example:

```bash
rea discover-snes-code '{"path":"/absolute/path/game.sfc","roots":[{"address":32768,"initial_cpu":{"e":false,"m":false,"x":true},"initial_stack_pointer":8176,"initial_direct_page":0,"initial_data_bank":0}]}' --json
```

Instruction fetch uses the incoming path's RAM version. Known RAM instruction
bytes retain `source: "ram"`, `ram_offset`, `write_index` and `value`, with no
fabricated `file_offset`; ROM instruction bytes keep their existing CPU/file
coordinates. A fetch can prove a complete byte from the current write witness
and a surviving register in the same actual value class. For example, storing
unknown A before a branch proves A=`$60` can supply a RAM RTS after an owned
save/restore across NMI or IRQ. Its instruction `value` is `$60` while the
original `ram_writes[].value` remains null. Partial bounds and lost or
independently overwritten carriers do not supply an opcode. This qualification
also applies to instruction operands and staged late fetches, using each phase's
current RAM and value classes; it grants no saved-byte or return-frame identity.
Instructions can span ROM and RAM at a program-counter wrap.
Unknown opcodes or operands retain the exact known prefix and an `unmapped-source`
frontier. Reaching the same CPU address after a code write produces a separate
state and refetches its bytes. RAM routines can branch, call ROM or RAM, consume
indirect tables and return with the same stack/context proofs as ROM routines.
JSL fetches its bank operand after its first stack push, and indexed JSR fetches
its high operand after both pushes. If those writes can change a RAM operand,
analysis stops before fetching it with an `instruction-write-alias` frontier;
no call or saved return frame is invented from stale operands.
The query considers only the pushes that precede that operand, using canonical
saved PC/PBR values. For WMDATA it checks the physical offset or the full
partial mask/translation/spread domain, including address-register writes
earlier in the same prefix. If the prefix is disjoint, the incoming RAM value
witness remains valid for the later operand. Later pushes can still replace
already fetched bytes or indirect-table bytes; their actual effects are
recorded, indirect tables use the resulting version, and resumed code refetches
the current RAM. True/possible aliases, unknown SP and unmodeled device effects
retain the boundary. This is a static value-preservation proof, not general
execution of protected calls with aliased late operands.

`MVN/MVP` are modeled one transferred byte per examined state. Bank operand order,
bus addresses and index width follow the [Ares 65C816 implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).
Their `data_reads`
retain each ROM/RAM source, and a RAM write's `source: {kind: "data", read_index: 0}`
names that read in its producing state. Each step decrements the full 16-bit A
counter even with M=1, advances or retreats X/Y at their selected width, and sets
DBR to the destination bank. A `block-repeat` edge returns to the instruction;
its opcode and bank operands are refetched from the new RAM version. This retains
overlapping copies and changes to the transfer's own code. The final byte falls
through. Repeat and completion successors retain separately qualified counter
facts: completion establishes the full physical A as `$FFFF`, including its
hidden high byte at M=1; repetition excludes a zero incoming counter. Retained
Fixed-width N/Z value relations can exclude an impossible completion or
refine the still-active flags. The decrement changes no CPU flags. Any more precise flags
on an edge come from its prior value relationship, rather than the decremented
counter. Each examined state's `facts_after` remains common to its alternatives.
These facts pass through MDMA/HDMA work and caller-qualified interrupts; handler
changes and actual register saves/restores still determine the resumed value.
An unknown counter can retain both successors, and bit masks may leave repeated
work unresolved at the caller's budget. Unknown source values
produce unknown destination bytes. With unknown Y, destination banks `$7E/$7F`
invalidate only physical WRAM offsets admitted by its current known bits. A
low-bank destination whose entire Y domain is below `$2000` uses the WRAM
mirror. Sparse masks exclude addresses their numeric interval would include;
no unknown address combinations are enumerated. Disjoint RAM bytes, WRAM-port
position, DMA configuration and protected return frames survive. A possible
stack-byte overlap retires its original frame even if SP later regains its
previous number; fresh calls can still establish their own frames. Other
unlocated destinations retain the conservative full invalidation.

An unknown X source only adds a possible WMDATA increment when its bank, index
bits and retained N/Z relation admit `$2180`. It does not invent a selected
address, read witness or value. Each transferred byte uses the current X/Y
facts; repetition refetches code after its own invalidation. NMI/IRQ handlers
use these same rules, preserving RTI and outer return proof only when the
actual possible write footprint excludes their saved bytes. Retained port and
channel facts can supply subsequent MDMA/HDMA RAM code and calls.
Work limits retain the pending transfer without reading its next
source byte. Automatic interrupt timing, initial RAM injection, SRAM,
hardware device timing remain unmodeled.

The WRAM data/address ports `$2180..$2183` are recognized only in the low-bank
CPU I/O windows. The graph's `wram_address_low`, `wram_address_mid` and
`wram_address_high` facts start unknown and track each path separately. Writes
to the address registers qualify their own bytes; only bit 0 of `$2183` selects
the high address bit. Data-port accesses increment the 17-bit address and wrap
across `$7FFFFF` to `$7E0000`, preserving independently known bits and correlated
stream positions. `wram_address_domain` retains additional facts beyond the
three nullable whole-byte fields. Its `{known_mask, offset, span}` describes
`(base + offset + delta) & $1FFFF`, where constrained base bits are zero and
`0 <= delta <= span`. The record is null when the whole-byte product already
describes the exact domain. Definite accesses shift the domain; possible
accesses join zero/one increments. Carries and repeated accesses preserve their
correlation instead of turning an uncertain low byte into an unknown bank.
Partial source bits qualify address-register writes, including bit 0 of an
otherwise unknown `$2183` value. Explicit register replacement keeps the common
bits of the other fields; it can conservatively lose their correlations.
`io_writes` retain the original CPU bus address, value, source, definite/possible
status and a nullable `ram_write_index`. When the port address is qualified,
that index identifies the actual physical RAM write. An unlocated data-port
write invalidates only compatible physical offsets, using a range, sparse mask,
or translated/spread `domain` in `ram_invalidations`; it creates no physical
write witness. Disjoint RAM code, pointers, DMA configuration and complete
saved frames survive. Possible saved-byte overlaps retire that byte and every
older identity. A fully unknown cursor still admits every WRAM byte. These
rules share the CPU, MDMA, HDMA and proof-replay owner. A physical RAM access such as `$7E2180`
does not select an I/O port.

Data-port reads use `source: "wram-port"` with a nullable `ram_offset`, current
`write_index`, `value` and `reason`. Reads advance the address even when the
selected byte's value is unknown. Memory operands of arithmetic, logical,
compare and BIT instructions retain their read sources and port side effects;
ADC/SBC retain derived partial results and carry; untracked flags remain unknown.
Unknown-width reads retain possible second-byte side effects. A bounded unknown
read span that can select WMDATA at most once retains its zero/one cursor
domain, including uncertainty from carries and 17-bit wrap. Repeated possible
reads retain a contiguous spread of increment counts. Stack-relative operands,
stack-relative indirect pointer bytes, and width-qualified native pulls use
the complete SP candidate domain to exclude the data port. The inverse physical
word-address query preserves translations and word wrap, even when common
bits alone admit `$2180`. For example, SP `$20FF/$2100` and `LDA $82,S` can only
read `$2181/$2182`; the WRAM cursor remains unchanged. A later port read or
ROM-to-port MDMA/HDMA copy can then establish RAM code and fresh calls.
When every compatible SP hits WMDATA in a mandatory byte position, the span
advances the cursor exactly once. For native SP `$217E/$217F`, PLD reads either
`$217F,$2180` or `$2180,$2181`: the data-port value has an uncertain word position,
but its single cursor increment is certain. The same rule covers word
stack-relative operands and their mandatory two-byte indirect pointers.
Optional high bytes count toward a possible hit, never toward an unconditional
hit. Possible accesses still join zero/one increments. No missing operand,
pointer or return byte is selected from a definite cursor effect. No missing data/pointer byte, physical SP or saved frame is selected;
RTI after an unproven pivot may follow surviving raw bytes with null frame
identity. Indexed control tables use X bits and their branch predicates to
check both possible pointer-byte addresses. A disjoint span leaves the cursor
unchanged.
These checks select no missing stack bytes or table entry and cannot restore a
retired return frame. Preserved cursor bytes can let later address-register
writes requalify an actual port read, feeding fresh RAM code and call proofs,
including inside an interrupt handler. Unqualified device writes and unbounded
DMA spans still invalidate affected proofs. Domain membership, common-bit
projection and stack-range queries use bounded 17-bit arithmetic; clearing RAM
visits only retained byte witnesses and shares disjoint tree branches. Unknown
address combinations are never enumerated. Indirect control tables
retain the address after their examined/possible reads. Read-modify-write uses
the same port owner: a data-port read advances the address before its resulting
write, while a word operation writes the high address-register byte first.
Missing source/address facts keep the affected RAM or port value unknown.

MDMA follows examined writes to `$4300..$437F`, `$420B` (MDMAEN) and `$420C`
(HDMAEN). Channel-register byte witnesses live in `dma_register_writes`, with
path-local `dma_versions` preserving sibling configurations. Defined registers
can be read back as `source: "dma-register"`; slot F aliases B and C/D/E remain
undefined. Initial channel-register contents remain unknown. A root may supply
`initial_hdma_enable` (0–255 or null) as a caller assumption about HDMAEN;
omission and explicit null preserve unknown, including at reset. Zero establishes
disabled HDMA until a later software write. A nonzero mask supplies no channel
configuration, frame progress or event timing. Software or this explicit initial
condition can establish HDMAEN=0 before uninterrupted MDMA can be proved.
Alternatively, a complete `hdma_events` sequence assumes all events occur at
its listed boundaries outside MDMA, excluding unlisted HDMA inside MDMA.
This is a caller assumption; preemption inside MDMA is not modeled.

A qualified nonzero enable write starts a `dma-start` edge. An ordinary final
write leaves `dma_pending_trigger` until a `dma-prefetch` state reads the next
CPU boundary byte. That read consumes one work item and can update a port;
`prefetch_states` counts it separately from decoded instructions. The following
edge starts transfer. MVN/MVP consume the pending step with their trailing idle
phases, so their next opcode is fetched after MDMA. Each
`dma-transfer` state retains the channel cursor, A/B bus addresses, mode,
direction, validity, count and source update, plus its actual `data_reads` and
bus effects. Channels run from 0 through 7; all eight B-bus patterns and their
8-bit address wrap are modeled. DMAP bit 3 fixes the source, bit 4 selects
decrementing, and source offsets wrap within their original bank. A zero
16-bit count means 65,536 transfers. `dma-step` edges retain subsequent bytes;
`dma-resume` returns to the suspended CPU address after the selected channels
complete. DMA writes through WMDATA can supply executable RAM bytes. A byte
already read before transfer keeps its historical value; later instruction
bytes use the resulting RAM version.

A known native stack write to `$00420B` with a possible nonzero value uses
`stack-step` states. `stack_bus_cursors` retain the operation, parent cursor,
next phase, pushed-byte count, queued enable and latched source bytes; they are separate
from protected stack/frame ownership. Hardware admission consumes its qualified
input once, then the suspended-PC dummy read, each push and the final vector
read follow in bus order. BRK/COP keep their opcode and signature before pushes.
Each push advances SP once. A nonzero/unknown enable suspends the next stack
phase through the ordinary MDMA engine after its pending CPU step; the resulting
RAM, port and channel facts feed the remaining phases. A known zero enable uses normal execution.
IRQ masking remains its own path condition before this admission.

A pending enable admits one further CPU bus or idle step before MDMA runs.
JSL's idle after saving PBR consumes that step, so a first-push enable can run
before its bank fetch. Otherwise the next push, indexed-JSR high-operand read,
vector-low read or successor-opcode read occurs first. The queued trigger and
latched byte survive budget stops and transfer states; SP advances only for
pushes that actually occurred. Entry I/D changes follow the saved-status push.
Vector low/high reads can therefore straddle MDMA without rereading the low byte.

Early bytes retain their original witnesses even if DMA replaces their RAM
locations. Every later operand or table read uses its own phase's RAM/port facts.
CPU boundary bytes read before MDMA are retained in `prefetches`, with their
producer state and actual source witness. `prefetch_index` carries that byte
through DMA, HDMA and mode/IRQ alternatives until it is consumed. A known
ROM/WRAM opcode executes even when DMA later replaces its address; operands,
indirect pointers and return pulls use their own later RAM/port facts. An
opcode whose value cannot be fully proved at that original read, or whose
source is unsupported, retains `prefetch-source`, even if transfer later supplies
a known byte. A raw unknown RAM read can supply a known opcode when the incoming
current-value class proves its complete byte at capture. That derived value is
frozen with the original read; later writes or register changes do not requalify
it, and the raw prefetch/write witnesses remain unchanged. For example, an already read STP
remains STP after DMA writes JSL, while an already read JSL can use new operands.
An admitted NMI/IRQ consumes the retained byte as its dummy read, without a
second port read; a masked IRQ leaves it for the instruction. RTI resumption
fetches afresh from the then-current RAM instead of restoring a discarded byte.
PEI captures its pointer
before pushes. An unavailable late byte produces `stack-source` with the actual
missing byte address in `stack_result` and the historical fetched prefix in the
frontier; no target is selected. An unresolved transfer invalidates affected
proofs before the stack operation continues. Unknown push/pull widths use `mode-condition`, cause `stack-width`,
before stack effects, including native pushes that can change an MDMA write.
Their selected-width children retain the existing ordered transfer phases.

These I/O-backed pushes allocate no protected original frame. An unresolved
original interrupt/caller continuation remains explicit, even if a constructed
RTI target or a fresh call after an SP pivot can be derived. Hardware admissions
count in `interrupt_states`; other staged admissions and bus phases count in
`stack_states`. Atomic instructions alone count in `decoded_states`. Each phase
and DMA byte consumes one work item; budget exhaustion keeps the precise
pending stack/DMA cursors and partial effects. Source buffers hold at most four
instruction bytes, one latched vector byte and one successor-opcode byte; each
examined phase produces at most one compact cursor.
This follows logical bus order, with no cycle timing or interrupt hijacking claim.

Invalid A-bus register reads yield an explicit `source: "dma-blocked"` zero;
invalid writes are suppressed. WRAM-to-WMDATA bus conflicts suppress the
forward destination access, while a reverse conflict supplies zero without
advancing the WRAM port. Other reverse WMDATA reads retain normal port effects.
`other_writes` preserves original bus addresses and distinguishes `rom-ignored`
from `unmodeled` destinations using the admitted cartridge mapping. Conventional
PPU writes in low-bank `$2100..$213F` retain `ppu-register`: their WRAM footprint
is known empty, so they preserve RAM code, port facts and protected return bytes.
Physical `$7E2100` remains ordinary RAM. PPU rendering/register values remain
unmodeled. APU communication writes at `$2140..$217F` in banks
`$00..$3F/$80..$BF` retain `apu-register`, preserving those same WRAM, port,
stack and DMA facts even when the written byte is unknown. The range mirrors
the four CPU-to-SMP ports. CPU reads receive the separate SMP-to-CPU values;
they remain unknown and do not echo prior CPU writes. SPC700 execution,
handshake completion and sound generation are not derived. A word write across
`$217F/$2180` still performs its high-byte WMDATA access, including changed RAM
code and protected-stack aliases. Physical `$7E2140/$7F217F` remain RAM, and
addresses outside the I/O banks follow cartridge mapping.
Low-bank CPU control writes at `$4200..$420A` and `$420D` retain
`cpu-register`, also with an empty direct WRAM footprint. This covers NMITIMEN,
WRIO, multiply/divide operands, H/V IRQ timers and MEMSEL. Known or unknown byte
values preserve RAM code, the WRAM port address, protected return bytes and DMA
configuration. The original address, value uncertainty and writer remain in
`other_writes`. Physical `$7E4200` and `$7F420D` stay ordinary RAM; the same
offsets outside the CPU I/O banks follow cartridge mapping.

This classifies direct write effects without assigning peripheral readback
values or deriving arithmetic completion, interrupt generation, counter timing
or controller behavior. Reads remain unknown where no read model exists;
interrupt checkpoints retain their caller assumptions. `$420B/$420C` still belong
to MDMA/HDMA, including a word write spanning `$420A/$420B`. DMA A-bus exclusions
still suppress transfers targeting these CPU registers. Unmodeled destinations
invalidate prior WRAM/stack/port proofs.
Source/count register updates remain separate from CPU registers and carry transfer provenance.

An unknown mask/configuration or unqualified HDMA context retains a
`dma-unresolved` span with its missing registers or scheduling reason. It clears
prior RAM/stack/port proof and possibly changed source/count registers before
resuming CPU discovery; an unqualified HDMA schedule also invalidates channel
configuration proofs. No copied byte or call target is invented.

An ordinary scalar store/RMW can write one more byte after a nonzero/unknown
enable. That actual write consumes the pending CPU step and completes before
MDMA; `dma_triggers.grace_write` retains its address, value, provenance and
position. Its bus effects, including HDMAEN changes, belong to the decoded instruction,
and `facts_after.dma_cursor` starts transfer without an opcode prefetch. A word
STA to `$420B/$420C` therefore applies HDMAEN before DMA planning; a word RMW
whose high write enables `$420B` completes its low write to `$420A` first. The
next opcode uses the resulting RAM. A zero enable has no pending step and
retains `grace_write: null`.

All scalar memory operations use the same `operand-width` checkpoint when M/X
is unknown, including operations confined to WRAM and operations that may
enable MDMA. Its complete instruction source has at most four bytes. Unknown
or device-backed pointer values select no destination. Each alternative
performs its own actual pointer reads once. An
unknown channel mask or unqualified HDMA context remains unresolved after the
actual later write, rather than bypassing it or inventing a copied target.
`max_work_items` bounds actual transfer bytes, and pending work does not read
its next source or fetch the suspended CPU instruction. These are conditional
static MDMA derivations; unqualified HDMA scheduling and cycle timing remain
unmodeled.

An optional root `hdma_events` list qualifies HDMA effects without inferring PPU
clock timing. Each item has `before_address` and `kind: "frame-start"` or
`"scanline"`. Events are consumed in list order when discovery reaches the
matching CPU instruction address, outside an active MDMA. Consecutive events
at the same address all precede its fetch; the caller assumes no additional
intervening CPU effects. An omitted list keeps scheduling unqualified and the
conservative HDMA invalidations above. An explicit empty list assumes no HDMA
events during that root's analysis. Evidence preserves these different choices.
These checkpoints are assumptions, not captured hardware events.

For example, if software has configured and enabled HDMA before `$008100`, a
caller can inspect the effect of frame initialization and two scanlines before
fetching that checkpoint:

```bash
rea discover-snes-code '{"path":"/absolute/path/game.sfc","roots":[{"address":32768,"initial_cpu":{"e":false,"m":true,"x":true},"initial_stack_pointer":8176,"hdma_events":[{"before_address":33024,"kind":"frame-start"},{"before_address":33024,"kind":"scanline"},{"before_address":33024,"kind":"scanline"}]}]}' --json
```

HDMA uses the shared channel-register witnesses and RAM/port owner. Frame setup
initializes A2A and the raw line counter, then reads the descriptor and any
indirect pointer bytes in channel order. A scanline transfers all active channels
before advancing/reloading any channel. Modes 0–7 transfer 1/2/2/4/4/4/2/4 bytes
with their B-bus patterns; A2A or indirect DAS increments within its fixed bank,
independently of the MDMA fixed/decrement bits. Direct and indirect tables can
come from ROM or proved WRAM writes. Reloads retain dummy A-bus reads even when
their value is ignored; line counters follow raw 8-bit decrement and reload
rules, including `$80`. A zero descriptor completes the channel. The last
terminating indirect channel can omit the second pointer read; the partially
latched low byte remains unknown until both bytes are read. No unverified zero
low byte is supplied to a later CPU load or MDMA count.

`hdma_schedules` retain root assumptions; `hdma_versions` retain path-local
initialized/completed/transfer masks; `hdma_cursors` retain the current event,
channel and byte/control phase. Each `hdma-step` state's `hdma_step` distinguishes
setup, descriptor, indirect-low/high, transfer, advance and dummy operations.
Its `hdma_outcome` reports continuing, complete or unresolved work. `data_reads`,
`dma_register_writes`, physical `ram_writes`, port `io_writes` and `other_writes`
keep the same provenance as CPU/MDMA effects. HDMA register updates use
`source.kind: "hdma"` with the register part and nullable `read_index`.

An HDMA write can supply or replace executable WRAM code and indirect tables.
CPU resumption refetches under the resulting RAM version, follows RAM/ROM calls
and returns through intact frames. Saved-return aliases invalidate the frame;
disjoint copies preserve it. HDMA and MDMA share DAS and other channel registers,
so an examined transfer changes the later operation's inputs. The event list
qualifies boundaries outside MDMA; HDMA preemption inside MDMA remains unknown.

Unknown masks, missing registers or descriptors, a scanline without established
frame progress, or a newly enabled channel that has not been initialized in the
frame retain an `hdma-context` frontier. The unresolved event conservatively
clears prior RAM/stack/port and channel-configuration proof before CPU resumption;
examined partial table bytes remain evidence. A work limit retains the exact
pending control or byte operation without performing its next bus access. Frame
initialization and scanline steps count toward `max_work_items`; no upfront
expansion of all rows or transfers occurs. CPU stop/failed-fetch paths may leave
unreached event assumptions in their retained schedule; queue exhaustion still
means only the admitted worklist is empty.

An optional root `interrupt_events` list qualifies NMI edges and IRQ assertions
at CPU instruction boundaries. Each entry is
`{before_address, kind: "nmi" | "irq"}`. This is a complete caller assumption of
CPU inputs after device gating, before I masking. It does not derive NMITIMEN,
H/V timers, persistent IRQ levels, interrupt priority arbitration or pipeline
timing. Omission leaves delivery unqualified; an explicit empty list assumes no
interrupts. The next event applies before its matching CPU address is fetched.
MDMA completes first, followed by all qualified HDMA at that address, then the
interrupt. No interrupt preemption inside MDMA/HDMA is assumed. Repeated events
at the same suspended address can apply after RTI returns there; a checkpoint
inside a handler can establish nested input.

For example, assume an NMI before `$008100` and a later IRQ assertion before
`$008200`, with a known native stack and I initially clear:

```bash
rea discover-snes-code '{"path":"/absolute/path/game.sfc","roots":[{"address":32768,"initial_cpu":{"e":false,"m":true,"x":true},"initial_stack_pointer":8176,"initial_interrupt_disable":false,"interrupt_events":[{"before_address":33024,"kind":"nmi"},{"before_address":33280,"kind":"irq"}]}]}' --json
```

`initial_interrupt_disable` preserves an explicit boolean or null. Omission
defaults to true only for reset with omitted `initial_cpu`, otherwise unknown.
`interrupt_disable` follows CLI/SEI, REP/SEP bit 2, PHP/PLP and RTI. NMI ignores
I; an IRQ with I set produces `interrupt-resume` without a stack frame.
An IRQ with unknown I produces `interrupt_outcome: "conditional"` and two
followed edges, `interrupt-i-clear` and `interrupt-i-set`. This checkpoint keeps
its event position, RAM/configuration facts and existing caller/interrupt frames;
it performs no bus reads, pushes, I/D changes or device effects. Each child
qualifies only I and rechecks the same input. The clear child enters when E/vector
facts allow it; the set child resumes without entry. If E is also unknown,
the clear child reaches the E checkpoint before entry, while the set child
needs no E choice for masking. Unavailable vectors retain `interrupt-target`
on their affected path. All reachable paths continue with their own RAM code
and caller relationships. An assertion is consumed when that
qualified child checks it; a held IRQ after CLI requires a new
explicit event. WAI resumes only when the next event matches its next PC. A
masked IRQ can wake WAI without entering a handler. Unknown I preserves both
wake paths. An unqualified wake retains one unresolved `wait` edge with no
target and a `wait-resume` boundary containing the original WAI byte. A qualified
wake follows the next PC without consuming its event until the input is checked;
a work limit can leave that checkpoint or its handler pending. Wait edges carry
no saved-frame or pointer identity. An intact interrupt frame is matched only
by the handler's actual RTI stack reads.

`interrupt_schedules` retain root assumptions and `interrupt_event_index` retains
path progress. An `interrupt-entry` state retains its kind, outcome, selected
vector, handler and frame. `data_reads` preserve the suspended-PC dummy read
before stack writes and both vector bytes afterward. Native vectors are
`$00FFEA/B` for NMI and `$00FFEE/F` for IRQ; emulation uses `$00FFFA/B` and
`$00FFFE/F`. The handler starts in bank zero. Native entry pushes PBR, PC high,
PC low and P; emulation omits PBR. Saved PC is the exact interrupted
address. Entry sets I and clears the decimal flag after encoding the saved P
from its prior values. Unknown bits retain partial status metadata. Ordinary
emulation entry can use opaque page-01 positions. Native entry can use
partial word-SP domains when every pushed byte is proven bank-zero WRAM.
These `opaque-native` frames retain the exact logical PBR/PC/P byte chain
with null physical byte addresses and before/after SP values. Compatible RTI
can prove the original continuation after nested RAM calls and register saves.
Every pull must also remain in WRAM; possible I/O, native word underflow and
unqualified effects keep their boundaries. Restoring a numeric SP after
ownership was lost can support a constructed RTI from surviving raw bytes;
it cannot restore the retired frame identity.

`call_frames` with `kind: "rti"` share the byte chain with ordinary calls and
nested interrupts. RTI pulls P, PC and (in native mode) PBR without adding one
to PC. Emulation retains the RTI instruction's current program bank. Only
intact compatible frames identify completed interrupt returns; a frame-free
RTI target remains an explicit constructed control transfer. RTI restores
modeled M/X/C/I, N/Z/V and decimal mode from its actual pulled P, keeps
E, and clears X/Y high bytes when restored X is set. A, direct-page D and DBR
keep the handler's effects unless software saves/restores them. Saved P retains
both the modeled status provenance and a complete byte when all bits qualify it.

Handler CPU stores, MDMA and qualified HDMA feed the same WRAM versions used by
resumed code fetch and indirect targets. Code copied or modified by a handler
is discovered after RTI; calls in ROM and WRAM retain their actual parents.
The independent [RAM control-transfer reference](testing.md#sfc-ram-control-transfer-reference)
also checks copied transfer opcodes, cross-bank and wrapped pointers, physical
emulation call stacks and discarded original continuations against the original
public CPU-suite source. Its explicitly empty hardware-input schedules keep
that coverage separate from NMI/IRQ admission and matched RTI checks.
Stack aliases retain only the intact top segment described above. Changed or
unproven stack positions invalidate its ownership. Mode changes preserve it only under the pointer and
physical-byte ownership rules above. Pulling any protected byte retires its
active frame; trampolines above it preserve it. Unproven interrupt
resumptions retain `interrupt-continuation` and `return-target`, including work
still pending at the budget. `interrupt_states` counts examined NMI/IRQ input
states, including I-conditional checks, masked/unresolved inputs and entries.
E and immediate-width checkpoints count together in `mode_states`; they do not advance
`interrupt_event_index`. A pending handler has not been fetched. Unreached event assumptions remain in the
schedule without establishing interrupt execution.

An `interrupt-target` boundary belongs only to an unresolved entry. An unproven
original interrupt continuation keeps its `return-target` boundary at the
originating entry, including when the handler is pending or its actual RTI
follows a constructed target. The diagnostic distinguishes an unqualified
stack from an intact frame whose return has not been proven. Known handler
targets, masked IRQ and conditional inputs cannot acquire invented entry
failure boundaries.

Hardware-entry boundaries have no fetched instruction bytes; their dummy and
vector reads stay in `data_reads`. BRK/COP boundaries retain their exact opcode
and signature. An unresolved RTS/RTL/RTI target retains its own instruction
bytes and pulled-byte failure reason; a known return target owns no such
boundary. This does not prove an original caller or interrupt continuation
unless its actual frame was matched. Deleted, duplicated, orphaned or
unrelated-byte boundaries fail semantic validation. Boundary lookup uses
per-source indices rather than rescanning the graph for every nested input.

BRK and COP are followed directly from authenticated ROM or proven WRAM code.
They need no `interrupt_events` assertion and do not consume that schedule. The
decoder retains both opcode and signature byte in `instruction.source_bytes`
before any stack write. `software_interrupt` on the decoded state records its
`vector_address`, `handler_address`, `interrupt_frame` and failure `message`;
every other decoded opcode retains null. The signature is evidence rather than
an assumed host-service number.

Native BRK uses `$00FFE6/7`, COP `$00FFE4/5`; emulation uses `$00FFFE/F` and
`$00FFF4/5`. Both ignore I masking and set I on qualified entry. The saved
continuation is `instruction.next_address`: PC plus two, wrapping within the
original program bank. Native saves PBR/PC/P and emulation PC/P, using the same
partial-status and byte-chain proof as hardware interrupts. `data_reads` retain
both vector bytes after the pushes; software entry adds no suspended-PC dummy
read. A matching RTI restores that exact saved address using the existing
native/emulation bank rules.

Software frames can nest calls, BRK/COP and qualified NMI/IRQ. Handlers may run
in RAM, modify copied code or indirect pointers, and invoke MDMA/HDMA. Their
latest RAM/configuration effects feed RTI resumption. Already fetched signature
bytes retain their original witnesses even when entry pushes overwrite them;
subsequent instruction fetch uses the new RAM version. Aliases of a saved
status or parent return byte retire that byte and older ownership, retaining
complete frames in the intact segment above it. Unknown E follows
both mode alternatives before entry; unavailable vector bytes retain their own
entry boundaries. An unqualified native stack can still
admit a known handler while its return remains unresolved. A missing signature
stays a partial fetch before any software stack/vector work.

BRK/COP count as examined CPU instructions in `decoded_states`, including
their bounded entry effects. `interrupt_states` counts the hardware NMI/IRQ input
states described above; `mode_states` counts E and all M/X width checkpoints.
A budget ending after BRK/COP leaves its handler pending and unfetched. A
budget ending after RTI can retain the resumed PC pending. Host-service
semantics, bus-cycle timing and hardware interruption
during an entry sequence remain unmodeled.

These workflows do not establish complete function recovery, decompilation,
observed execution, PPU graphics, SPC700 audio, gameplay or whole-game
compatibility. The built-in decoder does not establish a Ghidra/IDA/Hopper
65816 language or decompiler capability.
See the [discovery verification scope](testing.md#sfc-snes-rooted-code-discovery-verification-scope),
the [register width checks](testing.md#sfc-snes-register-width-verification),
the [decimal bit-dataflow checks](testing.md#sfc-snes-decimal-bit-dataflow-verification-scope),
the [incoming carry checks](testing.md#sfc-snes-incoming-carry-verification),
the [known-bit dataflow checks](testing.md#sfc-snes-known-bit-dataflow-verification-scope),
the [branch value checks](testing.md#sfc-snes-register-predicate-verification-scope),
the [live width checks](testing.md#sfc-snes-live-width-verification-scope),
the [mode and stack checks](testing.md#sfc-snes-mode-and-common-stack-verification-scope),
the [E condition checks](testing.md#sfc-snes-e-condition-verification-scope),
the [XCE exchange checks](testing.md#sfc-snes-xce-mode-exchange-verification),
the [immediate width checks](testing.md#sfc-snes-immediate-width-condition-verification-scope),
the [partial stack pointer checks](testing.md#sfc-snes-partial-stack-pointer-verification-scope),
the [correlated stack-pointer checks](testing.md#sfc-snes-correlated-stack-pointer-verification),
the [correlated stack-read checks](testing.md#sfc-snes-correlated-stack-read-verification),
the [mandatory stack-port read checks](testing.md#sfc-snes-mandatory-stack-port-read-verification),
the [native partial-SP return checks](testing.md#sfc-snes-native-partial-sp-return-verification),
the [stack-width condition checks](testing.md#sfc-snes-stack-width-condition-verification),
the [E-mode stack checks](testing.md#sfc-snes-compatible-e-mode-stack-verification),
the [uncertain stack-count checks](testing.md#sfc-snes-uncertain-stack-count-verification-scope),
the [block-move counter checks](testing.md#sfc-snes-block-move-counter-verification-scope),
the [return-bank checks](testing.md#sfc-snes-raw-return-bank-verification-scope),
the [owned stack-segment checks](testing.md#sfc-snes-owned-stack-segment-verification-scope),
the [block-move footprint checks](testing.md#sfc-snes-block-move-footprint-verification-scope),
the [complete indirect-read checks](testing.md#sfc-snes-complete-indirect-control-read-verification-scope),
the [control-outcome and WAI checks](testing.md#sfc-snes-control-outcome-and-wai-verification-scope),
the [interrupt boundary checks](testing.md#sfc-snes-interrupt-boundary-verification-scope),
the [physical stack-bus checks](testing.md#sfc-snes-physical-stack-bus-verification-scope),
the [data-read footprint checks](testing.md#sfc-snes-data-read-footprint-verification-scope),
the [binary flag checks](testing.md#sfc-snes-binary-flag-verification-scope),
the [register status transport checks](testing.md#sfc-snes-register-status-transport-verification-scope),
the [partial-status dataflow checks](testing.md#sfc-snes-partial-status-dataflow-verification-scope),
the [RAM stack checks](testing.md#sfc-snes-ram-stack-verification-scope),
the [stack-constructed return checks](testing.md#sfc-snes-stack-constructed-return-verification-scope),
the [saved-status byte checks](testing.md#sfc-snes-saved-status-byte-verification-scope),
the [condition-flag checks](testing.md#sfc-snes-condition-flag-verification-scope),
the [arithmetic and status checks](testing.md#sfc-snes-arithmetic-verification-scope),
the [arithmetic input and RTI checks](testing.md#sfc-arithmetic-input-tests-across-interrupt-restoration),
the [bit-operation checks](testing.md#sfc-snes-bit-operation-verification-scope),
the [current-value logical checks](testing.md#sfc-current-value-logical-operands),
the [source-evidence checks](testing.md#sfc-snes-source-evidence-verification-scope),
the [NMI/IRQ/RTI checks](testing.md#sfc-snes-interrupt-verification-scope),
the [dynamic SP-copy checks](testing.md#sfc-snes-dynamic-stack-pointer-copy-verification),
the [saved SP-copy checks](testing.md#sfc-snes-saved-sp-copy-restoration-verification),
the [conditional SP-copy checks](testing.md#sfc-snes-conditional-stack-pointer-copy-verification),
the [bidirectional SP-copy value checks](testing.md#sfc-snes-bidirectional-sp-copy-value-verification),
the [live stack-unwind checks](testing.md#sfc-snes-live-stack-unwind-verification),
the [local stack allocation checks](testing.md#sfc-snes-local-stack-allocation-verification),
the [arithmetic SP-copy checks](testing.md#sfc-snes-arithmetic-stack-pointer-copy-verification),
the [partial-SP stack footprint checks](testing.md#sfc-snes-partial-sp-stack-footprint-verification),
the [interleaved RAM call checks](testing.md#sfc-snes-interleaved-ram-call-verification),
the [page-01 stack ring checks](testing.md#sfc-snes-page-01-stack-ring-verification),
the [partial-SP native-style stack checks](testing.md#sfc-snes-partial-sp-native-style-stack-verification),
the [APU communication write checks](testing.md#sfc-snes-apu-communication-write-verification-scope),
the [BRK/COP checks](testing.md#sfc-snes-software-interrupt-verification-scope),
the [HDMA checks](testing.md#sfc-snes-hdma-verification-scope),
the [correlated WRAM-port checks](testing.md#sfc-snes-correlated-wram-port-verification-scope),
the [ordered RAM-write checks](testing.md#sfc-snes-ordered-ram-write-verification-scope),
the [MDMA checks](testing.md#sfc-snes-mdma-verification-scope),
the [WRAM code checks](testing.md#sfc-snes-wram-code-discovery-verification-scope),
[indirect data-access checks](testing.md#sfc-snes-indirect-data-access-verification-scope),
and [cartridge/decoder checks](testing.md#sfc-snes-cartridge-verification-scope)
for the maintained public checks and their execution status.

Header and conventional mapping interpretations are cross-checked against the
original implementations in
[ares](https://github.com/ares-emulator/ares/blob/master/mia/medium/super-famicom.cpp)
and [Snes9x](https://github.com/snes9xgit/snes9x/blob/master/memmap.cpp).
Instruction encodings and decode status effects follow the
[WDC W65C816S data sheet](https://www.westerndesigncenter.com/wdc/documentation/w65c816s.pdf).
Stack and indirect transfer semantics are also checked against the
[ares 65C816 implementation](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-pc.cpp)
and its [stack instructions](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp).
NMI/IRQ entry, saved status and RTI also follow its
[hardware interrupt sequence](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instruction.cpp)
and [SFC vector selection](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/cpu.cpp).
IRQ masking and WAI wake conditions follow its
[IRQ input test](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/irq.cpp).
REA derives the two unknown-I path conditions from that one-bit mask test;
these conditions do not establish measured delivery or cycle timing.
BRK/COP use its [software entry sequence](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-other.cpp)
and [opcode/vector selection](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instruction.hpp).
Data loads/stores and wrapping follow its
[data-access helpers](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/memory.cpp),
[store instructions](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-write.cpp)
and [SFC WRAM mapping](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/cpu.cpp).
Port value forwarding and auto-increment also follow its
[WMDATA read/write implementation](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/io.cpp).
Arithmetic/bit/compare results and RMW byte order are checked against its
[ALU algorithms](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/algorithms.cpp)
and [modify instructions](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/instructions-modify.cpp).
Reset decimal state follows its [processor initialization](https://github.com/ares-emulator/ares/blob/master/ares/component/processor/wdc65816/wdc65816.cpp),
and saved/restored decimal state follows the interrupt and status instruction
sequences linked above.
WRAM port register and auto-increment behavior is checked against its
[CPU I/O implementation](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/io.cpp).
MDMA patterns, channel order, register updates and bus exclusions are checked
against its [DMA implementation](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/dma.cpp)
and [CPU register definitions](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/cpu.hpp).
The PPU write footprint follows its [PPU I/O owner](https://github.com/ares-emulator/ares/blob/master/ares/sfc/ppu/io.cpp).
The APU communication footprint follows its
[CPU bus mapping](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/cpu.cpp),
[CPU APU accesses](https://github.com/ares-emulator/ares/blob/master/ares/sfc/cpu/io.cpp)
and [separate SMP latches](https://github.com/ares-emulator/ares/blob/master/ares/sfc/smp/io.cpp).
HDMA tables, transfer/advance ordering and indirect termination are cross-checked
against those implementations and [Snes9x HDMA](https://github.com/snes9xgit/snes9x/blob/master/dma.cpp).
The non-aligned emulation `(dp,X)` page rule is also described by the
[authored 65C816 test ROM](https://raw.githubusercontent.com/gilyon/snes-tests/main/cputest/README.md).

### Finite BIT-family validation matrix

The independent `SnesBitTestDomains` source and `snesBitTestDomains` acceptance
lane covers eight fixed ROMs in sixteen workflows, including eight capacity
cuts. It checks byte and word immediate BIT, memory BIT, TSB and TRB after an
unrelated LDX replaces the old flag owner. Every original A domain, operand read
and RMW write is checked against independent integer expectations; the full
inputs retain their 256-work budgets and the acceptance watchdog is 160 seconds.

| Producer      | Byte operand           | Word operand           | Expected behavior                                                                              |
| ------------- | ---------------------- | ---------------------- | ---------------------------------------------------------------------------------------------- |
| Immediate BIT | `0x0f`                 | `0x7fff`               | Finite nonzero A makes Z false; C/N/V survive.                                                 |
| Memory BIT    | `0x0f/0x4f/0x8f/0xcf`  | `0x7fff/0xffff`        | Z is false; N/V come from the same actual RAM operand and C survives.                          |
| TSB           | Same partial RAM bytes | Same partial RAM words | Z is false; the write remains the bitwise OR of B and A, independently of preserved C/N/V.     |
| TRB           | Same partial RAM bytes | `0x0000/0x8000`        | Byte Z is false; word control Z is true while its payload may be negative and P.N stays false. |

All eight cases preserve the physical saved P and matched NMI/IRQ RTI after the
handler destroys every original value carrier. Seven impossible RAM calls must
be excluded; the word TRB control keeps its real child RTS and outer RTL.
Sixteen native semantic edits check incorrect Z or RMW/status-read facts; eight
acceptance rich edits check incorrect Z and four SDK-converted probes check
structural support errors. The paired CLI/default SDK lane compares complete
Evidence; synthetic ROMs do not establish measured interrupt timing.

```bash
npm run test:local -- src/application/binaryDiagnostics/SnesBitTestDomains.test.ts
npm run test:focused -- tests/acceptance/applications/snesBitTestDomains.test.ts
```

### Hidden A.high BIT-family validation matrix

The `SnesHiddenAhBit` source and `snesHiddenAhBit` acceptance lane uses six fixed
ROMs in twelve workflows, including six capacity cuts. Each full input keeps its
256-work budget; the paired CLI/default SDK watchdog is 120 seconds. The word A
domain `0x0001..0x0100` survives the actual swap/store/swap sequence that copies
physical A.high to RAM. Byte BIT, TSB and TRB must therefore prove Z true even
though the individual AL and RAM bit cubes permit a nonzero result.

| Scenario                                         | Expected behavior                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Byte BIT, TSB and TRB with actual hidden A.high  | Exclude the impossible BNE RAM call after original NMI/IRQ RTI.                                        |
| BIT through WMDATA                               | Read physical RAM `0x0900` once, then advance the cursor to `0x0901`; keep the original read identity. |
| Independent overwrite with the same partial mask | Keep the legitimate call: equal numeric witnesses do not establish current byte identity.              |
| Original A domain extended through `0x0101`      | Keep the legitimate `AL=1, AH=1` nonzero witness and its child RTS and outer RTL.                      |

The RMW checks distinguish the tested AND from the actual TSB bitwise OR payload
and TRB clear payload. All six cases check the physical saved P and matched RTI
after the handler overwrites every original register carrier. Twelve native
semantic mutations reject impossible flag rows, wrong RMW values, an incorrect
port read offset or a counterfeit current byte bridge. Six acceptance rich
mutations check those source relationships; four SDK-converted probes check
strict register-to-RAM alias structure. Complete Evidence is compared across
CLI and default SDK; these synthetic inputs do not measure interrupt timing.

```bash
npm run test:local -- src/application/binaryDiagnostics/SnesHiddenAhBit.test.ts
npm run test:focused -- tests/acceptance/applications/snesHiddenAhBit.test.ts
```

### Historical byte BIT coordinate validation matrix

The `SnesBitHistoryCoordinates` source and `snesBitHistoryCoordinates` acceptance
lane covers six fixed ROMs in twelve workflows, including six capacity cuts.
Each full input keeps its 256-work budget and the paired CLI/default SDK
watchdog is 120 seconds. Actual byte BIT, TSB and TRB retain their original
physical A.low/A.high expression coordinates when RAM contains the same A.high.
The report distinguishes `operation_width: 8` from `width: false`: the latter
identifies the historical word coordinates and their original 16-bit snapshot.

| Scenario                                             | Expected behavior                                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| BIT and original word PHA/PLA through NMI            | BNE selects A=`0x0101`; its derived pointer reaches RAM `0x0c00`.                                             |
| TSB and original word PHA/PLA through IRQ            | BNE selects AL=1; the derived RAM opcode becomes RTS and returns through its real frames.                     |
| TRB through NMI, and a noninterrupt BEQ complement   | Exclude the two impossible follow-up comparisons and their RAM calls.                                         |
| Independent RAM overwrite with the same partial mask | Preserve the genuine comparison branch and RAM return.                                                        |
| Restore only original AL and replace AH with `0x40`  | Preserve AL's conservative odd-bit constraint; BYTE AND1 then constructs the correct pointer from current AH. |

The partial control checks its exact current value after AND1, without inventing
an owner for the lost original nonproduct word domain. Raw operand reads,
physical data pushes/pulls, original saved P, matched RTI, derived pointer/code
writes, child RTS and outer RTL remain separate proofs. Twelve native semantic
mutations and six acceptance rich mutations reject counterfeit operation
metadata, derived writes, zero expressions or saved-P reads. Four SDK-converted
probes check the advertised metadata structure. The lane compares complete
Evidence across CLI and default SDK; it does not measure interrupt timing.

```bash
npm run test:local -- src/application/binaryDiagnostics/SnesBitHistoryCoordinates.test.ts
npm run test:focused -- tests/acceptance/applications/snesBitHistoryCoordinates.test.ts
```

### Qualified RAM instruction fetch validation matrix

The `SnesQualifiedFetch` source and `snesQualifiedFetch` acceptance lane uses five
fixed ROMs in ten workflows, including five capacity cuts. The original NMI
case keeps its 192-work budget; the other full inputs keep 256. The paired
CLI/default SDK watchdog is 120 seconds.

| Scenario                                                 | Expected behavior                                                                                                |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Original byte PHA/PLA through NMI                        | A selected unknown RAM opcode is proved to be RTS; keep its original writer and recover child RTS and outer RTL. |
| Original byte PHA/PLA through IRQ                        | Fetch both RAM LDA and its qualified immediate operand, then recover the actual returns.                         |
| Independent overwrite with the same unknown mask         | Keep the RAM fetch unknown despite current A being `0x60`.                                                       |
| Handler destroys the only current carrier                | Keep the original unknown RAM writer and refuse an unsupported instruction value.                                |
| Original PHX/PLX, CPU boundary read, then MDMA overwrite | Execute the captured RTS `0x60` with its original writer even after DMA writes NOP `0xea` to the same address.   |

Each case checks its actual saved P, physical data push/pull and matched RTI
independently of instruction value knowledge. The cuts stop after RTI before a
selected fetch, or after the real CPU boundary read while MDMA remains pending;
they grant no early RTS or outer return. Ten native semantic mutations and five
acceptance rich mutations reject counterfeit instruction, current-class, writer
or prefetch evidence. Four SDK-converted probes reject added fields under the
unchanged strict schemas. Complete Evidence is compared across CLI and default
SDK; synthetic programs do not establish measured CPU/DMA timing.

```bash
npm run test:local -- src/application/binaryDiagnostics/SnesQualifiedFetch.test.ts
npm run test:focused -- tests/acceptance/applications/snesQualifiedFetch.test.ts
```
