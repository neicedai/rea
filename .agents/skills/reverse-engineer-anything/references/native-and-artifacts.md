# Native, managed, and packaged artifacts

## Recorded Linux crashes

Use `inspect_recorded_crash` with an explicit Linux x86-64 ELF core path to
inspect historical thread registers, signals, raw notes and original file
ranges. It is independent of the active disassembler target. Source-bound
register values and note bytes are observations; missing notes, signal-thread
association and current executable/library identity remain unknown. PIDs are
historical metadata and never authorize live attach or control.

The optional `include_debugger_context` facet adds mapping candidates through
caller-supplied GDB/pwndbg in an owned core-only session. Display names do not
establish current file identity; zero reported flags leave permissions unknown.
Requested unavailable context fails with setup guidance. See
[recorded crashes](https://github.com/morluto/rea/blob/main/docs/recorded-crashes.md)
for exact upstream profiles, bounds and verification coverage.

## Offline ELF layout

Use `inspect_binary_layout` with an explicit local ELF path for file-backed
sections, symbols, relocations, linkage names, and static mitigation inferences
without opening a disassembler target. When that complete record is already
retained, call `inspect_analysis_view` for a summary, mitigations or linkage
facet, one section or symbol, or a stable page. Do not re-run the decoder to
read a single object.

## Native targets

After `open_binary`, use focused search, procedure, or function tools directly.
Use `binary_overview` when target metadata or inventory context helps answer the
question. Prefer literal search, names, decompilation, callers, callees, and
cross-references. Addresses and recovered pseudocode are analysis observations,
not original source. Provider unavailability and unsupported metadata remain
unknown rather than false.

For a completed `analyze_function` dossier, use `inspect_analysis_view` with
`view: {kind: "native", facet: "value_flow_operations", offset: 0, limit: 32}`
and the exact retained Evidence ID to read selected facts without reanalysis.
Native facets also include procedure, pseudocode, assembly, basic blocks,
comments, callers/callees, references, unresolved calls, referenced strings and
names, the native API record, and value-flow summaries. Pseudocode offsets and limits count UTF-16
code units; use the returned `next_offset` for continuation. Provider limitations
and unavailable facts remain explicit; the complete parent Evidence is retained.

To see which functions or Objective-C methods a Mach-O actually calls in one
run, use `observe_native_calls` with explicit breakpoints and a bounded
`duration_ms`/`max_events`. It launches a new process under LLDB, so the target
runs and may change files or use the network. Hardened-runtime targets need the
`get-task-allow` entitlement.

Use `binary_session` with no arguments to check the open target, selected
provider, and alignment. Its default `result.tool_availability` includes the
complete tool inventory with availability reasons and remediation. When choosing
a tool, use its entry in that result; `tools/list` retains the complete catalog
when the target or provider state changes.

## DOS MZ with Ghidra

For an admitted DOS MZ target, use `inspect_native_load_image` to check measured
loaded bytes, file mappings, relocations and the entry against the immutable
snapshot. Keep `mismatch` and `unsupported` explicit. Verified import covers the
reported static image, not runtime DOS or PC-98 hardware behavior.

## SFC / SNES cartridge and code analysis

For a goal of understanding how each game plays, start with the
[gameplay workflow](cartridge-gameplay.md). Use the mechanisms below to answer
specific questions about controls, state changes and rules.

Use `inspect_snes_cartridge` (CLI `inspect-snes-cartridge`) for an explicit local
ROM's original header candidates, checksum declarations, interrupt vectors and
conventional LoROM/HiROM/ExHiROM CPU/file mappings. Preserve any copier prefix
in file coordinates and identity. Ambiguous headers, special boards and RAM/I/O
addresses do not establish ROM bytes.

Code workflows admit one privately owned byte snapshot against its complete
SHA-256 and header observations before analysis. Report contracts check ROM
CPU/file coordinates, actual extent and consistent physical byte values across
mirrors, reads and retained raw headers. Preserve these source witnesses for
interrupt vectors, pointers and RAM copies. Sparse report consistency alone
does not independently authenticate all cartridge contents; keep the captured
source identity and do not substitute mutable provider storage across yields.

Use `disassemble_snes_code` (CLI `disassemble-snes-code`) for a sequential
65C816 slice with every source byte and original file offset. An omitted start
selects the reset vector; only an omitted CPU context there defaults E/M/X to
emulation. Explicit entries and unspecified caller flags remain unknown. The
decoder propagates width/status facts and stops at unknown immediate widths or
control-flow boundaries, retaining direct targets without following them.
Use `discover_snes_code` (CLI `discover-snes-code`) to follow rooted
branches, jumps, calls, byte-proven JSR/RTS and JSL/RTL returns, and proved ROM/RAM indirect tables. Supply `roots` with per-entry `initial_cpu` facts;
omission selects reset. The state graph preserves CPU aliases and different
E/M/X/carry and N/Z/V contexts, condition-qualified exclusions, original byte offsets and pending
work at `max_work_items`. A known `initial_stack_pointer` supplies physical
stack proofs. Instruction-derived native SP domains also qualify
`opaque-native` frames when every accessed byte is bank-zero WRAM; saved
positions and SP values remain null. Emulation permits opaque page-01 frames. Partial SP bits can
also qualify native-style PHD/PEA/PER/PEI/JSL/indexed-JSR pushes and PLB/PLD/RTL
pulls when every bus access stays on page 01: the minimum SP low byte is at
least `n-1` for `n` pushes, and the maximum is at most `255-n` for `n` pulls.
Final page adjustment alone proves no read or identity. Possible page crossings,
SP replacement and missing ownership remain unresolved; unknown E needs
the separately proved common movement. Native
word wrapping precedes WRAM projection; possible device/ROM positions or
each selected width must still prove writable stack backing. CPU/port/MDMA/HDMA writes
compare exact slot domains and preserve only the intact top segment before
the first possible alias. Same-value overwrites still retire original frames.
Stack pushes retire an actually overwritten old byte and its older tail before
appending new saves. Fresh calls and NMI/IRQ entries can prove their new frame
while an overwritten caller remains unresolved; frame caller fields identify
the retained prefix. Opaque ordinary saves use correlated ring offsets without
inventing addresses. Emulation SP stays in page 01, but retained physical bytes
can be outside it after native-style writes or a mode transition. More than
256 distinct proven saved positions is therefore valid. Actual collisions,
rather than a blanket height limit, retire older ownership. Pending pushes
allocate no incomplete frame, and unproved WRAM backing remains unresolved.
Late RAM call operands still need disjoint prefix footprints; indirect tables
use the RAM version after pushes. RAM handlers can save D/DBR, call a child,
restore registers and RTI without a selected physical SP. Blocked states own
one exact frontier projection, retaining the actual reason and source bytes.
RTS/RTL/RTI also follow targets constructed with PEA/PER/PEI or ordinary
pushes, using actual `stack_reads` and current stack positions. RTS keeps PBR;
RTL pulls PBR; both increment the word PC without bank carry. RTI does not
increment PC and pulls PBR only in native mode, restoring raw or partial saved
P. A return's non-null `frame_index` proves a fully matched call/interrupt
frame's saved bytes. Its nominal continuation is proven only when the actual
target equals the full raw 24-bit `call_frames[frame_index].return_address`.
RTS and emulation RTI can retain a different PBR: keep their matched frame and
actual target, while the original continuation remains unresolved. ROM mirrors
with equal source offsets keep distinct CPU addresses. Any exact matched path
can prove the nominal continuation; redirected sibling paths retain their
actual targets. A constructed target retains null even at the same numeric
address. Trampolines preserve untouched underlying frames. Ordinary and
return pulls retire any frame whose protected byte they consume while keeping
untouched ancestors and remaining bytes. Unknown address bytes preserve the
examined pulls and resulting stack position with an unresolved target.
`call_frames`, `stack_bytes` and return `stack_reads` preserve provenance.
Every examined JSR/JSL retains one callee outcome and, until its intact frame
returns to the original CPU address, one unresolved nominal continuation with
a matching frontier. A known target does not require a qualified frame, and
an intact frame does not establish an unknown indirect target. Unframed calls
retain null frame identities and their own pointer witnesses; pending opcodes
and ordinary instructions own no call uncertainty. Validation anchors saved
frames, callee outcomes and continuation completeness to actual decoded calls
and completed staged calls with their stack movement, including when an entire
frame/write record is omitted from a report. Concrete WRAM call-prefix aliases
use ordered `stack-step` pushes and a late operand fetch. Earlier source bytes
keep their original witnesses; indexed tables use resulting RAM. A qualified
complete call derives its new frame from those real `unowned-stack` events:
`call_state` is completed control, while saved `origin_state` values are the
individual earlier pushes. Pending prefixes retain actual writes/cursors and
allocate no saved bytes or frame. Untouched outer calls and interrupt frames
can survive the child and RTI. Emulation native-style pushes keep full physical
SP until the final page-01 adjustment; equal numeric return addresses cannot
replace actual saved-byte identity. Possible unlocated aliases stay bounded
by the existing unresolved frontier.
`sp_bits` retains partial 16-bit SP masks and their producing instruction or
interrupt-entry witness; full values use `sp_value`, and emulation's implicit
high byte is not duplicated. TCS/TXS project register bits through possible E
modes; TCS in emulation can use A.low without knowing its hidden high byte.
TSC/TSX copy SP bits. `sp_domain` adds canonical modular candidate correlations:
`width` 8 means physical page 01, 16 means bank-zero word SP; candidates are
`(base+offset+delta)` modulo the ring with `base&known_mask=0` and
`0<=delta<=span`. `origin_state` is a pointer witness. Common bits remain in
`sp_bits`, singletons in `sp_value`; redundant domains are omitted. Known-mode
pushes/pulls and interrupt entry retain translations. Unknown-width stack
operations qualify their M/X alternatives before movement. Repeated JSL/RTL
and RAM NMI/IRQ prologues can retain RTI/call proofs without a selected SP.
Distinct candidate geometry remains distinct at convergence even with equal
common bits. Mode/count unions that cannot fit widen conservatively. TCS/TXS
rebuild candidates from register bits unless a dynamic copy proves the pointer
unchanged and preserves its exact geometry; a narrowed SP never revives stale RAM
writers or saved-byte/frame identity. XCE can recover a page-01 position from a
known low byte. Unknown-width PHA/PHX/PHY and PLA/PLX/PLY retain a
`mode-condition`, cause `stack-width`, with their exact M/X flag and one
complete authenticated opcode. The parent preserves all facts, byte/frame
identity, memory and event progress without stack reads or writes. Byte/word
children refetch at the same address and perform their own one/two-byte
movements; word width establishes native E and byte X requires compatible
zero index high bytes. Stable widths remain correlated across repeated saves
and loops. Balanced register saves can preserve callers and NMI/IRQ/BRK/COP
frames, including opaque native stacks. Consumed or overwritten bytes retire
original identity while untouched top segments remain useful. Child-specific
port reads retain their actual increment: word PLA may reach `$2180` when
byte PLA stops at `$217F`, changing later RAM-code copies. Known-width
fixed-count movement at unknown E can retain a qualified opaque-common
chain, or only genuine common physical prefixes when modes disagree. Complete fixed-count RTL bytes can establish a
constructed target despite ambiguous final SP; unknown-E RTI uses separate
three/four-byte paths. Work limits retain unexamined alternatives and all
examined effects without inventing a selected width.
Partial-SP pushes invalidate only their selected-width possible positions
when all alternatives stay in WRAM. Ranges or sparse mask/translated domains
preserve disjoint code, pointers and port/DMA/HDMA configuration; known common
prefix writes retain their bus position before uncertain suffixes. No selected
physical byte or native frame is invented. Possible I/O/native underflow stays
a full clobber. Ordinary emulation wraps retain exact page-01 ranges or a
`page_01_domain` low-byte mask/translation/spread clipped to `$0100..01FF`
with span up to 255, including retained count spread and bus positions;
sparse holes and matching low-byte patterns in other physical pages survive.
Simple product/nonwrapping domains keep existing forms. This domain selects
no SP or physical push byte and cannot revive frame identity. Fully unknown
low bits still cover the whole page. RAM JSL/indexed-JSR
late operands survive disjoint partial-SP prefix footprints. NMI/IRQ/BRK/COP
entry uses the same footprint rule. With known native E and wholly WRAM
accesses, intact opaque-native frames can prove RTI through nested RAM calls.
Unqualified positions do not grant a frame. A later known SP can read
surviving raw return bytes, while retired original identity stays retired.
TSC/TSX can use the remaining pointer facts in later RAM-code calculations.
Stack-relative data/pointer reads and each width-qualified native pull query
the complete canonical SP domain before possible WMDATA effects. SP
`$20FF/$2100` plus stack-relative `$82` only admits `$2181/$2182`, even though
common bits admit `$2180`. Disjoint reads preserve the cursor for later CPU
or ROM-to-WMDATA MDMA/HDMA code copies; possible accesses retain zero/one
increments. A span whose mandatory positions hit WMDATA for every compatible
SP retains a definite single increment. Native PLD with SP `$217E/$217F` always
reads `$2180`, although the port byte can occupy either word position. Word
stack-relative data and indirect pointers use the same proof. Optional high
bytes cannot justify an unconditional increment. A definite cursor effect
selects no operand/pointer/return byte and restores no retired frame. These
queries select no missing bytes or physical SP. A later
restored pointer can support a raw RTI target while its retired frame stays
null.
`stack_pointer_copies` separately retains examined A/X/Y/D relationships:
register equals current SP plus `offset` modulo `2^width`, with its copy
`origin_state`. TSC/TSX and pure register transfers establish these proofs;
known stack movements translate them. Byte copies constrain only low bits.
`byte_swapped: true` retains source byte order. A complete word is the byte
exchange of `SP + offset`. On a main width-8 copy it means Register.low comes
from high(SP + offset), with a word offset; on an optional high slice it means
Register.high comes from low(SP + offset), with a canonical byte offset.
XBA exchanges actual slices. Partial writes and index truncation retire only
the written destination; transfers and owned push/pull bytes preserve the
surviving source. Only compatible order/offset pairs reconstruct a full word.
Arithmetic retains proved byte contributions and leaves ambiguous written
carries unknown. Source-high restoration checks the producer and consumer's
actual word-coordinate difference at their ordinary/native page wraps;
source-low restoration needs only their shared low difference. These value
proofs qualify SP and RAM pointers without granting affine TCS/TXS movement
or frame identity. A pull consuming interrupt status retires that frame;
later RTI may have a constructed target while its original continuation stays
unproven. Equal constants and damaged source bytes cannot revive old ownership.
INC/DEC, index and block-move counter/index steps, qualified binary ADC/SBC,
and independently proved logical byte differences translate existing copies.
ALU results keep value and high-byte differences separately. AND/ORA/EOR check
all admitted per-bit input/operand pairs, retaining neutral highs with changed
lows, already clear/set bits and modulo-byte EOR top-bit changes. Partial
operands stay independent; equal output masks or constants create no source.
A common carry over every admitted low input combines independently proved
byte differences into a complete word difference. Byte operations use zero for
their unwritten high without changing its source. An existing complete ordinary
SP expression can consequently support TCS/TXS discarding actual saved locals
while preserving the original interrupt/caller frames. Unknown carries or high
differences remain partial; exchanged sources and unproved reservations create
no original return credit.
ADC/SBC require known
incoming carry and a constant operand at the retained width. Byte operations
preserve A.high; a known internal carry or concrete input/output low bytes can
prove the word difference across byte wrapping. INC/DEC do not change C/V.
Decimal operations use proved concrete differences within each qualified
width/decimal path. Other writes and independent
equal masks grant no copy. Exact target SP values override wider geometry;
late narrowing creates no missing physical writer for an earlier opaque push.
With `byte_swapped` omitted, optional `stack_pointer_copies.a_high` retains
only the high byte of `(SP + offset) mod 65536` across actual A.low writes. An independently restored
or transferred low-byte copy joins it only when offsets agree modulo 256.
Exact stack movement translates both halves atomically; word identities and
whole-page translations can retain high-only proofs. Word arithmetic also keeps
a high slice when its actual low-byte mask proves one carry or borrow: the high
offset changes by whole pages, independently of the raw full-word difference.
Word MVN/MVP counter/index steps share that rule. Ambiguous low carries and
unproved decimal differences retire written high slices. Byte A operations
preserve their unwritten high byte with its previous source. Unknown carry, high-byte
or unknown-width writes and incompatible page projection retire them.
Omission means unknown, and constants, equal masks or a different root cannot
establish a witness. Byte-wide RAM interrupt saves can therefore preserve a
word-SP copy across RTI without guessing physical SP or restoring retired frames.
Branch-qualified copied values can constrain SP by the inverse retained offset
without TCS/TXS. Byte/word widths and native/emulation alternatives keep their
actual semantics. A unique position can locate still-owned RAM pointer and
RTI bytes; later pushes record physical writers. Unrepresentable partial
intersections preserve the existing correlated domain. No branch refinement
restores retired ownership or changes another branch's stack.
High-only `a_high`, `x_high`, `y_high` and `d_high` join this closure: observations
constrain only the selected register's high byte of `SP + offset`, while its
actual low value stays independent. All live high slices intersect jointly.
A different byte copy can
resolve the offset's carry/borrow through SP.low. Partial high masks intersect
the original translated geometry and can locate a unique SP even without a low
copy; native/emulation alternatives retain their own page rules. Empty proved
intersections exclude only their path. Nonunique unrepresentable intersections
keep the correlated domain and live value witnesses. SP projects only copied
high bits with their provenance, without executing TCS/TXS or granting ownership.
Qualified SP knowledge also refines still-live copied registers at control-flow
continuation. A condition on one register can therefore resolve a RAM pointer
stored from another copy. Partial bits retain their establishing state and
survive later copy retirement; byte copies preserve hidden high-byte unknowns.
Word copies use physical page 01 before addition. Finite register/mode/SP
constraints close without executing CPU effects or allocating frame identity.
Owned PHA/PHX/PHY/PHD bytes can restore an SP-copy relation through
PLA/PLX/PLY/PLD, using each half's earlier examined push source and actual byte
position. A word PLA can restore only A.high, including an independently owned
saved high byte after an unowned low bus read. The raw low value gains no copy
or frame identity. Compatible low/high proofs can
form a word even across distinct pushes; mismatched offsets retain only their
separate facts. PLD/TDC shares these value proofs without restoring frame
identity. Cross-width pulls retain a translated low
relation. PLD's forced emulation page can add `$0100` or leave only common low
bits. A saved high byte pulled into the low position cannot grant a low-SP
relation; independent constants and retired bytes cannot grant a copy.
Restoring a saved value never restores a retired call/interrupt frame.
Word transfers and PHA/PHX/PHY/PHD save/restore sequences also retain partial
high slices for X/Y/D. Actual word replacements and index-width truncation
retire the affected witness; a byte accumulator write preserves its unwritten
high slice with its own origin. These value proofs can survive unknown SP until
a later branch qualifies a RAM pointer and original NMI/IRQ RTI continuation.
When SP becomes concrete, a still-owned opaque byte can supply a `source: stack`
read with its `stack_index`, physical `ram_offset` and actual `access` route
(`ram` or `wram-port`). Its historical coordinates stay null. Data/pointer reads,
status/RTS/RTL/RTI pulls, block moves, DMA/HDMA and known instruction fetches
share this path-local proof. Copies establish ordinary physical RAM writers
without copying frame identity. Pending staged pushes keep the old owned
segment anchored to the operation-start SP until completion. Prefetched
opcodes retain their actual earlier read through later aliases; fresh fetches
need current ownership or a RAM writer. Unknown positions, retired bytes,
sibling paths and same-value overwrites cannot supply that stack proof.
An unknown SP can still support `d,S` or `(d,S),Y` value reads through
`source: stack-relative`, with the original `stack_index`, `displacement` and
null physical coordinates. Word addition must agree with the owned slot for
every E/SP alternative; possible emulation crossings retain unknowns. A complete
emulation ring can prove offset zero; a native high byte may use displacement 256. Both pointer bytes are considered independently: a lone known high byte
keeps its displacement and bounds later writes, while a complete pointer can
resolve an indexed operand with null `base_address`. Data/ALU consumers preserve
partial status producers, copies can discover RAM code, and NMI/IRQ/RTI keeps
existing call ancestry. Aliases, overflow and retired bytes grant no value.
Emulation wrapping can narrow word copies to bytes. Balanced pushes/pulls,
RAM calls and interrupt/RTI can
restore offset zero; DMA/HDMA preserve the CPU relationship. TCS/TXS derive
physical movement from a dynamic copy or concrete old/target pointers. Byte
copies outside emulation need matching target high bytes; unknown E needs a
common physical endpoint. A forward move releases CPU positions, including
unowned gaps, and discards only the saved bytes it crosses. It retires consumed frames and retains complete remaining
ancestors. It performs no skipped-byte reads or status restoration. Local
saves may be removed before RTI, and nested calls/interrupts may be abandoned;
their continuations remain unresolved. An interrupt escape retains handler
I/D effects. Proven backward transfers reserve local space only within writable
stack backing and the mode's ring capacity. Optional `stack_gap` and saved-byte
`parent_gap` retain the separations without creating values or identities in
the holes; older concrete anchors retain their source `head_gap`. Nested RAM
calls and interrupt returns preserve these distances. Same-SP `d,S` writes
retain `stack_relative_displacement` with the physical invalidation footprint,
so local writes preserve disjoint frames and actual saved-byte aliases retire
them. Gap pulls produce unknown raw values unless the bus supplies them; only
the original frame's exact complete pulls prove its return. Inadmissible moves,
aliases and independent equal masks cannot revive retired identities. Rewinding may yield a raw constructed
RAM return with null frame. Emulation byte-ring and native word wrapping keep
their distinct semantics. An independent TCS/TXS replacement preserves the
currently owned prefix with fixed physical or anchored coordinates; newly exact
opaque saves can freeze their source E/SP/head/gap/bound. No return is granted
until actual pulls match. Disjoint partial stacks can own fresh RAM callees,
whose newer opaque saves retain their own current-SP correlation for nested
pushes and `d,S` reads above the old anchor. Still-unlocated old saves gain no
guessed position, and possible aliases still retire identity. Repeated pivots
can retain flat `stack_anchor.older_positions`, each with its own examined
SP/E/head/gap/prefix. New spans locate only the newer opaque saves; source
`opaque_tail_index` lets consumed spans retire so balanced returns restore the
previous source. Addressed reads use each span's coordinates while newer
`d,S` saves keep current-SP correlation. No source creates a RAM writer or
revives aliased or consumed bytes. Staged sources keep operation-start
coordinates in `origin_state` and their actual push birth in `created_state`.
XCE preserves fixed physical saved coordinates,
including segments larger than the emulation ring. A newly selected exact SP
can freeze earlier opaque saves in their source E/SP/head/gap/bound through
`stack_anchor` when mode projection would change their derived positions. It
creates no physical writer or selected address on the original saved byte.
RAM children can return in the temporary mode, then the handler can restore SP
and prove its original RTI/caller pulls. Unrestored pointers, incompatible byte
counts and same-value aliases grant no original return credit. Writes only to
the new page preserve disjoint old coordinates. Still-unlocated bytes require
compatible old/new geometry; their first incompatible byte and older tail
retire. An existing anchor preserves its own bounded segment while newer
unanchored saves require their own position proof.
An original owned PHP/interrupt P actually pulled by PLP or as RTI's first byte
can restore a saved comparison or N/Z source whose original register bytes
remain continuous before the pull. This source is independent of the later
PC/PBR bytes. Redirected or unresolved RTI targets retain proved P conditions
without receiving original frame or nominal continuation credit. Flag-only comparisons and REP/SEP may
replace every current flag owner; the original P still restores its source.
Fixed-size `register_continuity` captures byte identities from original
register/P saves, with `register_source` tags and sparse
`register_parent_index` retirement links. Actual register pulls and explicit
transfers can recover those identities after handler writes. The identity's
source byte tag distinguishes registers at the same save index; equal unknown
masks grant no identity. Narrow pulls retain only their actual bytes. Repeated
unknown register saves can reuse a proven equal RAM value witness while every
physical write and protected byte remains distinct. Balanced loops under an
older P can converge. Finite `register_aliases` keeps explicit current-byte
copy classes before the first save and after the last resource retires. Original
register saves retain their actual `register_source` and captured
`register_identity`. PLP/RTI can bind a saved condition to an intact copy,
including TCD-before-save with only D restored. The current relation register
can change while the actual producer, comparison operand and width remain
unchanged. Ordinary N/Z produced together stay joint on the complete or
partial Z carrier. While that original Z survives, N may constrain a missing
logical sign: Z=true implies N=false, and N=true implies Z=false. Original
bounds plus joint branches can qualify a surviving byte or exclude a
contradictory RAM path after RTI/PLP. N-only, independent N and BIT N still need
a real original sign byte. No missing sign maps to another or replacement byte.
Replacing or retiring joint Z retires a missing-sign N; losing all tested
carriers retires the relation. Independent sources never join merely by equal
origins or snapshots. Ordinary Z and BIT Z retain their original width and
missing logical positions. Z=false cannot select a survivor if other possible
tested bits can supply nonzero. Unknown BIT operand bits remain possible ones;
an empty mask retains only the known scalar flag. Explicit byte aliases can
project constraints to other intact copies. Comparison borrows retain the
original arithmetic width.
Optional `byte_swap: true` maps current bytes to original producer positions
without changing historical width, origin or operand snapshots. Byte values
can occupy current high bytes; N-only and independent word signs use a real original sign byte in DBR.
Ordinary Z, BIT Z and comparisons can retain one current original byte while
the other logical byte stays unknown. A comparison's immutable `input_snapshot`
bounds its original input; an N/Z owner's `value_snapshot` bounds its original
tested value. Neither grants current byte or frame identity. The N/Z
`value_snapshot` preserves the actual tested value: ordinary results,
BIT/TSB/TRB A, or real pulled output, at the historical width. Independent N
retains its own snapshot. Only owner-relevant bits constrain current carriers;
missing original bytes can supply bounds while unrelated replacements keep
their own values. These immutable snapshots grant no identity and never rewrite
older bus witnesses.
Independent optional `condition_support` retains current-P C/Z/N/V compatibility
without surviving value carriers. Its `allowed_mask` uses row `C+2*Z+4*N+8*V`
across sixteen combinations. Binary/decimal arithmetic collect actual joint
outcomes; comparisons use wrapped subtraction C/Z/N and preserve V. Ordinary
results and pulls retain their supported N/Z pairs. Writes project only the
replaced flags, preserving untouched relationships such as C/V across N/Z-only
loads or C/N across CLV. A producer-owned transition joins old and fresh rows
before applying the complete write set once. Logical operations and shifts use
actual input bits, current C and proved historical N/Z tests to retain sign
inversion, sign-to-carry, compound zero constraints and identical retests. N keeps
its real sign position; Z keeps its whole or masked test and historical width.
Lost bytes remain independent historical contributions; unknown BIT operand
bits remain optional. Word XBA can keep N while changing Z, and full-mask BIT
can keep Z. Explicit transfers and original owned register pulls use actual
byte identity; equal masks, origins or snapshots do not connect unrelated
current bytes. Actual current equal-byte input classes share corresponding
physical bits for word logical operations, shifts and BIT, even after an
independent instruction replaces old N/Z. Repeated-byte ASL/LSR and C=0
rotates exclude C=1/Z=1; EOR #$0080 excludes zero and AND #$8080 excludes
N=0/Z=0. Byte operations keep their width; independent operand bytes, historical
aliases and memory operands do not borrow the input proof. Bit-level propagation
uses bounded flag states without expanding complete unknown byte/word products.
Binary/decimal word arithmetic, comparisons and register steps also retain
their actual left-register byte class through bounded digit/carry propagation.
Unknown D joins both modes, retaining legal decimal overflow; V uses the
pre-correction sign computation while N/Z use the adjusted result. Memory left
operands and derived expressions never borrow a register class.
Current register/RAM byte classes also qualify arithmetic operands at their
actual read positions. Stores, selected physical loads and definite copies
retain equality independently of known-bit witnesses; independent overwrites
and possible overlap retire affected members. RAM-only copies can survive
register replacement and reconnect through a later load. Same-mask witnesses,
saved P, stack slots and frame metadata do not create current equality.
Separate writes and BIT can legally produce N=Z=1.
Common closure derives every scalar flag and removes exactly redundant support.
`origin_state` witnesses the last actual producer or transformation, without
claiming one producer for every flag or granting current values, modes or identity.
PLP and RTI restore saved support through their actual first original owned
PHP/interrupt P independently of register continuity or later PC/PBR ownership,
including another owned resave after all carriers are gone. A constructed RTI
can recover its own genuine PHP P, and unavailable later return bytes keep
the target unresolved. Unowned data P, overwritten P and arbitrary initial
flags supply only actual known bits.
Dependencies outside the represented operand products and support remain unknown.
Explicit permutations retain live comparison C across XBA, and saved P views
compose across repeated exchanges. Equal masks and missing bytes grant no
projection proof.
Reloads invalidate continuity even with equal unknown masks; index truncation
invalidates changed high bytes while preserving untouched lows. Flag owners
may be recovered separately while handler-only sources retire. This can qualify
later branches and indirect RAM calls across nested interrupts. Replaced
registers, lost P ownership and overwritten status gain no borrowed relation;
constructed RTI targets gain no original frame credit. Equal masks alone do not
establish continuity.
PLP consuming interrupt P retires that frame, even when fresh RAM calls and
an untouched outer caller can subsequently return. Raw repushes and ordinary
data bytes supply no original status identity. Actual pulls own restoration;
PLP's restored D bit controls subsequent binary/decimal arithmetic.
A null condition-source `register` with `byte_sources` retains original word
low/high bytes in separate current physical registers. Joint constraints preserve
carry/borrow and original producer/operand semantics; exact copy identity is
required for every non-null byte. Null positions name lost original inputs,
never unrelated replacements. A complete rejoined register replaces the pair.
Reloads, missing bytes and overwritten P/frame identity remain unproven.
Actual selected data reads retain incoming current-class known bits independently
of raw read/writer values. Branch-qualified loads and data/control pointers use
that knowledge. PEI keeps its actual low/high read values through high-first
pushes and overlapping RAM destinations; those copies grant no saved-register,
P or original-frame identity. Staged I/O reads retain numeric observations,
without later address-based value inference. Roots cannot declare
instruction-derived register equalities. Instruction opcode/operand fetches use
that same actual-read qualification when it proves a complete byte with a current
RAM write or live located-stack witness. Instruction values can be derived while
raw read/writer values remain unknown. Ordinary and staged late fetches use their
own current phase. MDMA prefetch freezes the qualified value at its original
capture, never from later register or RAM facts. Partial bounds, independent
replacements and lost carriers retain unknown fetches. These facts grant no
saved-byte or return-frame identity or persistent RAM-only bit bounds.

Unknown E needs shared SP geometry so lost E/SP correlations cannot revive
bytes. CPU/port/MDMA/HDMA aliases use the same per-slot position owner. A return must consume exactly its original frame, including
the complete byte count: a three-byte emulation frame plus an extra native
RTI pull cannot match even when its target is numerically the same.
Alias checks follow retained physical locations across E changes, including
noncontiguous wrapped frames; same-value aliases still retire frame identity.
`stack_index` and `stack_height` delimit the owned ordered top segment.
The first possible overwritten byte and all older bytes lose ownership;
complete RTI/call frames and ordinary status bytes above it survive. Historical
parent links beyond the count remain provenance without granting ownership.
Pulls stop claiming `stack_reads` there and retain a parent frame only when it
still fits completely. CPU, port, MDMA/HDMA and qualified block writes share
this rule. Numeric values may yield constructed targets but cannot revive
the retired original continuation. Historical parents beyond the live bound
remain unavailable. Intact opaque bytes use the current SP candidate domain
plus their depth above SP to exclude disjoint writes: emulation uses page-01
eight-bit wrap; native uses word wrap and requires bank-zero WRAM backing.
Range, sparse and translated footprints share that intersection rule for CPU,
WRAM-port, MDMA and qualified HDMA writes. No physical address or SP is selected;
fully unknown low bits still admit the entire page.
An unqualified new save allocates no frame but preserves unchanged older
ownership when its writes are ignored ROM or provably disjoint. TCS/TXS restore
only currently live positions; CPU movement across ignored-write gaps is not
an owned-byte count. Nullable `stack_anchor` retains an examined concrete SP,
E mode and old opaque head/bound before that gap. Alias checks and addressed
reads use it without fabricating physical RAM writes or restoring retired
parent links. A RAM handler can unwind an unqualified new NMI/IRQ entry and
still return an older caller; only that matched caller receives return credit.
An older intact interrupt frame can likewise survive an ignored nested save
and complete RTI. Same-value overwrites still lose the old identity, and an
opaque sibling without a surviving witness remains an unknown return byte.
Qualified pulls through proved disjoint unowned positions consume no saved
identity. A raw RTS/RTL can cross an ignored save, keep its old caller and
let a later matched RTS/RTI prove that caller's original continuation. The
unowned return itself remains frameless even at its nominal numeric target.
Each actually consumed owned byte still retires its frame. `stack_reads`
omits unowned bus positions; `data_reads` retains their real values and routes.
Register-copy restoration keeps each low/high bus slot, including nulls, so
an owned high-position byte cannot be borrowed as a low-byte copy. Disjoint
native-style emulation pulls may retain older opaque page slots through a
source-owned `stack_anchor`, including when the new raw values are unknown.
`indirect_pointers` retains ROM source offsets or RAM byte writers.
All addressed control-pointer bytes are read and retained even after an unknown
value, with actual WRAM-port increments in `facts_after`. The first unknown
reason remains explicit and the target stays unknown. Unknown X selects no
entry and records no guessed reads. Each examined transfer owns one pointer
record, checked against its complete ordered bus-read replay.
Indexed tables require proven X and use PBR, while other tables use bank zero.
PLA/PLX/PLY/PLB/PLD also read the current addressed CPU stack; an 8-bit PLA
preserves A's hidden high byte. TXS/TCS may select stacks built by CPU stores,
MVN/MVP, MDMA or qualified HDMA. All addressed pulls retain ordered `data_reads`
with RAM writers, original ROM offsets or modeled port/register witnesses;
WRAM-port reads increment exactly once. Opaque pulls retain logical byte
identities without guessed addresses. Known current bytes may establish a
target after a pivot/alias, while the lost original frame remains unmatched.
Unknown bytes retain partial register/target facts rather than a default value.
WRAM starts unknown. STA/STX/STY/STZ, stack writes and copied ROM/RAM loads retain
byte writer provenance through physical WRAM mirrors and separate `ram_versions`
for sibling paths. `data_reads` and tagged pointer bytes identify ROM offsets or
RAM `write_index` witnesses. Equal concrete writes and writes with the
same nonempty known-bit mask/value reuse the prior value proof while retaining
every physical event. Unknown bits may differ; this proves common bits, not
concrete equality or the latest writer. Stable partial store/copy/RMW and
save/restore loops can converge. Changed patterns and fully unknown writes stay
distinct. Each qualified stack push keeps its own physical event and logical byte identity;
protected partial pulls match that actual push, address and known bits separately
from the RAM value witness. Ordinary aliases
still retire frame ownership even when the earlier value proof survives;
unknown/address/device writes and unresolved DMA spans invalidate affected facts.
Known-address pushes without protected ownership retain bus events as
`source.kind: "unowned-stack"` and never allocate saved-byte/frame identities.
Opcode/status values and partial bits still feed WRAM, WMDATA or DMA-register
witnesses; ignored ROM and CPU/PPU/APU control writes preserve disjoint RAM.
Unknown destinations remain conservative. Fresh calls after a pivot can use
surviving or newly written RAM code without proving the original continuation.
Known native stack writes that can enable nonzero/unknown MDMA use budgeted
`stack-step` phases and `stack_bus_cursors`, separate from protected frame
ownership. The accepted hardware input is consumed once; dummy read, individual
pushes, late operand and vector/table reads retain their actual bus order around
MDMA. The pending enable allows one further CPU bus/idle step first: JSL's
post-PBR idle can absorb it, while another push, an indexed high operand,
vector low or successor opcode can precede transfer. Captured bytes and queued
triggers survive budgets; vector reads can straddle MDMA. PEI captures its
pointer before pushes. Each read uses its phase's RAM/port facts without
refetching historical bytes. Ordinary final MDMAEN writes also retain the next
CPU boundary read in a budgeted `dma-prefetch` state; MVN/MVP use their trailing
idle phases instead. `prefetches` binds each retained byte to its producer and
actual source. `prefetch_index` survives DMA, HDMA and mode/IRQ alternatives.
A known ROM/WRAM opcode executes its original value, using later RAM facts for
operands, pointers and return pulls even if its own address was overwritten.
An earlier byte whose value is unproven at capture, or whose source is
unsupported, retains `prefetch-source`; later known RAM does not repair it.
A complete value proved by the incoming current class is frozen at capture,
independently of the retained raw bus byte and later code writes. An admitted NMI/IRQ consumes the byte as its dummy read
without another port access, while a masked IRQ leaves it for the instruction.
RTI fetches afresh on resumption. Unknown width near MDMAEN retains `stack-width` byte/word
conditions. Unknown transfers invalidate affected proofs; an unavailable late
byte retains `stack-source` and its historical prefix without a guessed target.
Known-zero enable proceeds and IRQ masking stays path qualified. Budget limits
preserve pending cursors and prior effects. These pushes cannot prove their
original caller/interrupt return; fresh calls after an SP pivot and independently
constructed RTI targets remain analyzable. No cycle timing is inferred.
Indirect LDA/STA modes `(dp)`, `(dp,X)`, `(dp),Y`, `[dp]`, `[dp],Y` and `(offset,S),Y`
retain pointer bytes separately in `data_pointer`, using the incoming RAM version
before any write. A word store cannot retarget itself after overwriting its own
pointer. PEI pushes the pointer word, preserving independently known bytes;
unknown pointer/register facts remain unresolved. Supply known
`initial_direct_page` and `initial_data_bank` for numeric entries; only reset with
omitted CPU assumptions defaults D/DBR to zero. Discovery also fetches known
current-path WRAM code, retaining `source: "ram"`, `ram_offset` and `write_index`
instead of invented ROM offsets. Calls/returns and indirect control work in RAM;
changed code is refetched under its RAM version. `MVN/MVP` transfer one byte per
work item, with explicit source reads, `source.kind: "data"` write witnesses and
`block-repeat` edges; overlap and self-modified transfer operands use the resulting
version. Counter-qualified completion establishes the full physical A as FFFF,
including its hidden byte; repetition excludes a zero incoming counter. Prior
Fixed-width N/Z relationships may exclude completion or refine flags while
the decrement preserves CPU flags. DMA/HDMA keep these facts, and actual interrupt-handler
register effects and saves/restores still determine resumed values. Unknown
counters can retain both alternatives and partial work at the caller's budget. Unknown
fetch bytes stop at their authenticated prefix. A RAM call operand potentially
changed by an earlier interleaved stack push retains `instruction-write-alias`.
Before declaring that boundary, discovery queries exactly one JSL or two
indexed-JSR prefix pushes. Shared bus rules admit disjoint WRAM, ignored ROM,
known PPU/APU/CPU and DMA-register writes, known-zero MDMAEN and zero or
caller-qualified HDMAEN. WRAM-port address writes and concrete/partial-domain
WMDATA footprints share the normal port owner. The query allocates no RAM
witness or bus event and preserves incoming facts; actual pushes execute once.
A disjoint prefix keeps the incoming operand value witness valid. Later pushes
can still change early code or indirect tables; table reads and resumed code
use their resulting RAM version. I/O-backed calls retain no original frame,
even when raw return bytes yield a target. Fresh owned calls after an SP pivot
and frame-free RTI remain separate. True/possible aliases and unknown effects
keep their explicit boundary before the late byte.
The WRAM data/address ports `$2180..$2183` retain partial 17-bit address facts,
including correlated `wram_address_domain` mask/translation/spread records when
whole-byte facts are insufficient. Repeated definite/possible increments retain
their carry and wrap correlations. Partial source bits qualify address-register
writes. Unlocated CPU/MDMA/HDMA data-port writes invalidate only compatible RAM
offsets through ranges, sparse masks or translated/spread domains, without a
selected physical write witness. Disjoint code, DMA facts and complete RTI/call
frames survive; possible saved-byte overlap retires original ownership. Explicit
address-register replacement may lose correlations outside its common bits.
Ordered `io_writes` link original CPU bus writes to
physical RAM write indices. Port reads use `source: "wram-port"` with the selected
RAM witness or an explicit unknown reason. Bounded unknown reads retain exact
zero/one increment domains, including repeated accesses and carries/wrap.
Complete SP candidate domains and indexed control-table X bits/branch predicates can exclude
the port without selecting missing stack bytes or a table entry. Preserved
bytes may support a later requalified port read and fresh RAM calls, including
in an interrupt handler; retired return-frame identity remains retired.
Unqualified device writes and unbounded DMA spans invalidate affected proofs.
Immediate/memory AND/ORA/EOR,
accumulator/memory ASL/LSR/ROL/ROR/INC/DEC and memory TSB/TRB retain derived byte
values, including partial unknowns and A's hidden high byte. Logical and
bit-test operations consume the same actual register/RAM byte equality as
arithmetic. EOR with the unchanged stored A proves zero; AND/ORA preserve
the original A copy. A logical result proved equal to actual RAM operand bytes
rejoins those current classes before fresh N/Z tests. This includes AND with
A=`$FF` and ORA/EOR with A=0, per byte, using the captured read rather than a
later WRAM-port address. Partial copies and hidden high bytes keep their actual
widths; later writes detach affected memberships. This grants no saved-status
or return-frame identity. TSB/TRB derive Z from the original A and memory, separately
from their writeback: same-value TRB writes zero but retains Z=false for a
nonzero original input. A proved unchanged TSB value keeps its current RAM copy
class through its new physical write, without restoring any protected frame.
The producer retains a normalized masked-zero expression separately from raw
operand reads. A same-value zero branch qualifies the original A before a
later CMP; partial shared bytes and exchanged inputs retain their distinct
constraints. A derived test mask is not a replacement observed RAM value.
When cross-byte AND terms cannot be reduced to a mask, `zero.kind: "bit-joint"`
retains finite original bit-pair tables and memory BIT's original N/V guards.
Later branches and arithmetic use the same admitted inputs through owned
NMI/IRQ P saves and RTI. Replacing a guard flag unions its alternatives;
replacing Z retires the expression. Lost original bytes do not bind current
replacements, and this expression grants no RAM, saved-P or frame ownership.
Comparisons and shifts can prove carry for BCC/BCS or saved status. Memory RMW reads low then
high and writes high then low; source kind `read-modify-write` links the operand
indices in `data_reads`. Its port reads advance before resulting writes, and
word address-register writes precede the low data-port write. These effects
share RAM, stack and DMA ownership, including return-stack invalidation.
RAM invalidations retain `write_position`, the count of preceding entries in
that state's physical `ram_writes`. Replay them at that position before the next
write, retaining invalidation order at equal positions. A definite write after
an unknown clobber establishes a fresh value or partial-bit witness; a later
clobber removes earlier writes. New RAM code and new call frames can use that
fresh evidence, while retired original frame identity stays retired.
An unlocated high operand keeps its uncertainty and invalidation without
suppressing a later qualified low write. LDX/LDY/STX/STY/CPX/CPY scalar data
width follows X; other scalar data operations follow M. A possible high data
byte qualifies native E and its own word width only for address/footprint
queries, preserving the original instruction mode and optional write certainty.
Absent byte-mode highs have no read, write or WMDATA effect. Pointer reads keep
the original mode and common examined sources; PEI's fixed two-byte native
direct-page pointer reads remain independent of scalar data width.
PHP/PLP with unknown E first retain `mode-condition`, cause `stack-mode`,
flag `e` and their exact opcode before any status, stack or bus effects.
TCS/TXS use the same boundary unless a full zero-offset SP copy or equal
fully known source/SP proves the physical pointer unchanged. Byte-only copies
and independent equal partial masks do not prove this. Native/emulation paths
retain actual P encodings, correlated restored M/X and actual word/page-01 SP
movement. A compatible original caller can survive a RAM handler's NMI/IRQ,
child call and RTI; a sibling's retired frame is never revived by equal values.
RTI restores saved P without restoring E. The checkpoint also preserves the
original writer of an MDMA-held opcode until its actual child consumes it.
Other known-count stack saves, pulls, JSR/JSL and RTS/RTL qualify E when the
movement planner cannot prove complete common bus positions and final SP.
Unknown stack widths qualify M/X first. Proven common physical/opaque geometry
still retains one shared path. JSL's E check keeps only its opcode and two early
operands; indexed JSR keeps its opcode and low table operand. Their late operand
is fetched after the actual qualified pushes. Earlier equal-valued latched RAM
bytes keep their original writers; current late bytes and tables use new writers.
Mode checks allocate no stack bytes or frames and preserve held MDMA ownership.

REP clearing M/X with unknown E first retains `mode-condition`, cause
`status-mask`, flag `e` and its exact two-byte encoding. Native and emulation
children keep the actual correlated width bits before later fetches, stack
counts, RAM code and frame checks. REP #$30 cannot independently select mixed
M/X widths; a one-bit mask retains its actual unequal native widths. Known E,
SEP and masks leaving both width bits untouched skip this boundary. Repeated
REP keeps its selected E. Qualification changes no instruction, register,
status, stack, RAM or event facts. A held MDMA opcode keeps its original writer
while the mask operand uses current RAM. NMI/IRQ saves actual P, and RTI restores
that older status independently of handler REP/SEP without restoring E.
Pending children perform no effects; linear disassembly keeps its common context.

XCE with unknown original E/C uses `mode-condition`, cause `xce`, its complete
$FB opcode and E alternatives before C alternatives at the same address.
Qualification executes no exchange and preserves frames, saved P, RAM, events
and a held MDMA opcode. Each actual XCE then swaps its selected E/C and applies
its own SP projection, forced widths and index-high clearing. A.high and N/Z/V
survive. Two exchanges restore E without recovering SP/index high bytes lost
on an emulation detour. Preserve compatible returns and report incompatible
original frames as unresolved; equal numeric SP or bytes do not revive identity.
RAM handlers may recover a child/RTI/outer chain, while RTI restores saved
C/M/X/D/I/N/Z/V independently and keeps current E. Known inputs skip the check;
pending work limits execute no child effects. Linear disassembly retains its
common context; rooted discovery keeps the explicit alternatives.
ADC/SBC derive binary/WDC decimal results and carry from retained operands;
invalid BCD digits are not coerced into decimal integers. `initial_decimal_mode`
is an optional nullable root P.D assumption, separate from direct-page D.
Only reset with omitted CPU context defaults it to false. Path `decimal_mode`
follows CLD/SED, REP/SEP bit 3 and saved/restored status. ADC/SBC with unknown
P.D retain `mode-condition`, cause `decimal-mode`, flag `d` and their complete
authenticated encoding after width/address qualification and before operand
reads or ALU/RAM/port effects. Same-address `mode-binary`/`mode-decimal` paths
keep their own results, flags, translations and stable D until a real status
change. Known D and comparisons skip the check. ADC/SBC and ROL/ROR then
qualify unknown incoming C through `carry-input`, flag `c` and same-address
`carry-clear`/`carry-set` edges before operand/ALU effects. Complete encoding,
RAM, events, saved P and held MDMA opcode ownership remain retained. Existing
comparison predicates refine only compatible register/SP inputs; missing
operand bits remain unknown. The operation's `context.c` is its input;
`instruction.context_after.c` is its produced carry. Later operations consume
that produced C. Known C and non-carry operations skip the checkpoint.
Word/byte RMW, WMDATA increments, generated RAM pointers and device enable
writes retain their actual effects. MDMA-held opcodes survive; fresh operands use current RAM.
Generated RAM callees and pointers can return through NMI/IRQ RTI, which
restores the original saved C/D/M/X independently of the handler's selected
inputs and resulting flags. No CLC/SEC/CLD/SED, event consumption or prior
saved-frame qualification is invented.
`condition_flags` retains nullable negative/zero/overflow;
root `initial_condition_flags` is a partial caller assumption with omitted
fields unknown even at reset. Loads, transfers, ALU results and intact pulls
derive N/Z at their active destination width; BIT immediate changes only Z,
memory BIT supplies N/V, and TSB/TRB test the original value. CLV and REP/SEP
retain explicit flag effects. Decimal N/Z use the adjusted result while V is
derived before the final correction. Known predicates exclude contradictory
edges; unknown predicates follow both and refine only their own child flags.
Flag-distinct paths at one PC keep separate identities. Unlocated or possible
accesses preserve only proven common port facts and cannot invent operand bits.
Ordinary data and data-pointer reads exclude WMDATA using known bank/index
facts, N/Z relationships, direct-page rules, partial SP and pointer-byte bounds.
Each contiguous pointer or operand span joins at most one unselected port
increment within its qualified byte/word span; separate phases can each access it.
Unknown addresses and values remain unknown. Partial pointer intervals are
conservative envelopes. Actual handler changes and saves/restores determine
the post-RTI footprint, and a restored SP does not revive a retired frame.
Unlocated ordinary stores and memory RMW also retain physical WRAM ranges
when their index/SP/pointer interval envelopes prove every possible address
is WRAM or its mirror. Direct-page E alternatives and bank carry/wrap can
produce two ranges per byte; two operand bytes bound the state to four records.
Optional high bytes participate and word RMW keeps high-first order. No address
is selected or physical writer invented, and sparse holes can remain in the
conservative envelope. Disjoint RAM code, pointer/port/channel facts and intact
RTI frames survive. A possible saved-byte overlap retires that byte and every
older identity, preserving the intact top segment and its complete frames;
opaque emulation/native aliases retain their qualified current-SP-relative
possible positions.
Possible pointer-read effects remain
separate. An envelope that can leave WRAM, or missing required D/DBR facts,
retains the full invalidation.
MVN/MVP with unknown Y bound writes by the literal destination bank and current
index bits. Banks 7E/7F and a proven low-bank WRAM mirror retain disjoint RAM,
port/channel facts and return frames. `ram_invalidations` uses physical
half-open ranges or sparse 17-bit `{known_mask,value}` patterns; contiguous
patterns use ranges. An unresolved write has no selected RAM write witness.
Unknown X only permits a WMDATA increment when bank/index/N/Z facts admit it;
values and unselected reads stay unknown. Each repeat updates its footprint
before code refetch. Possible saved-byte overlap retires original RTI/caller
ownership; subsequent fresh calls remain independent. Other unlocated
destinations retain the conservative full invalidation.
MDMA tracks channel-register writes and separate path-local `dma_versions`.
Roots may assume `initial_hdma_enable` (0–255 or null). Omission and null keep
HDMAEN unknown, including at reset; zero qualifies disabled HDMA until a later
write. Nonzero supplies neither channel configuration nor timing. A complete
`hdma_events` list assumes only its listed boundaries outside MDMA occur,
excluding unlisted preemption inside MDMA; this is not observed timing.
With established HDMAEN=0 and known channel configuration, `dma-transfer` states
move one byte per work item before CPU fetch resumes, including ROM-to-WRAM code
copies, all B-bus patterns, channel ordering, fixed/decrementing source wrap,
zero count and bus restrictions. `dma_cursors` retain progress; pending DMA does
not fetch its next source or CPU instruction. Register reads use `dma-register`
witnesses; hardware-blocked reads retain `dma-blocked` zero values. Unknown
configuration or HDMA context retains `dma-unresolved`, clears prior RAM/stack/
port proof and uncertain source/count registers, then resumes conservatively.
An ordinary scalar store/RMW's later write consumes the pending CPU step before
MDMA and reaches its normal bus owner. `dma_triggers.grace_write` retains that
actual byte and its provenance; its bus effects, including HDMAEN, precede planning.
Transfer starts without a boundary opcode read, and CPU resumes with fresh RAM.
Zero enable or no later write retains null. After any required index check, a
scalar memory operation with still-unknown operand M/X uses an `operand-width`
checkpoint before pointer/operand reads or
writes, keeping both widths and up to four authenticated instruction bytes.
Index loads/stores/comparisons use X; other scalar accesses use M. Byte and
word children retain their actual reads and definite writes in separate RAM
versions, including ordinary WRAM, RMW high-first writes and WRAM-port effects.
The checkpoint retains any held MDMA opcode without consuming it or repeating
the boundary bus read. Unknown/device pointer values select no address.
Unqualified HDMA or unknown
DMA configuration still retains uncertainty after the actual later write.
`other_writes` distinguishes ignored ROM writes, known PPU-register writes
(`ppu-register`, empty CPU-WRAM footprint) and unmodeled destinations. Known PPU
writes preserve RAM code and return proofs without modeling graphics values.
APU writes at low-bank 2140-217F retain `apu-register`; the four mirrored
CPU-to-SMP ports have an empty CPU-WRAM footprint. Known and unknown writes
preserve RAM code, port/stack proofs and DMA configuration, including within
NMI/IRQ, MDMA and qualified HDMA. A word crossing 217F/2180 still accesses
WMDATA for its high byte. APU reads remain unknown and do not echo CPU writes;
SPC700 execution, handshake completion and sound generation are unmodeled.
Low-bank control writes at 4200-420A and 420D retain `cpu-register`, preserving
their original addresses, nullable byte values and empty direct WRAM footprint.
NMITIMEN, WRIO, ALU operands, IRQ timers and MEMSEL preserve RAM code, port,
stack and DMA configuration facts. Device readback, generated interrupts and
timing remain unknown; continue qualifying interrupt checkpoints explicitly.
420B/420C still use MDMA/HDMA ownership and hardware DMA bus restrictions.
Physical 7E4200/7F420D remain WRAM, and other banks follow cartridge mapping;
unmodeled devices and save memory retain invalidation boundaries.
HDMA timing can be qualified with an optional root `hdma_events` list of
`{before_address, kind: "frame-start" | "scanline"}` checkpoints. Omission leaves
scheduling unknown; an explicit empty list assumes no events. This is a complete
caller assumption outside MDMA, with no additional CPU effects between adjacent
events at the same address. `hdma-step` states preserve setup, direct/indirect
table reads, data bytes, raw counters, dummy reads and ordered multi-channel
advances. `hdma_versions` retain initialized/completed/transfer masks and
`hdma_cursors` retain pending operations. Resulting RAM versions feed code,
pointers and return proofs; aliases invalidate protected frames. Unknown frame
progress, descriptors or registers retain `hdma-context` and clear prior proof.
Partially latched indirect low bytes remain unknown until a full pointer is
read. Shared DMA registers preserve HDMA/MDMA alias effects. Measured device
scheduling and HDMA preemption inside MDMA remain unmodeled.
For caller-qualified NMI/IRQ, supply root `interrupt_events` with
`{before_address, kind: "nmi" | "irq"}` and optional
`initial_interrupt_disable`. Omission defaults I to true only for reset with
omitted `initial_cpu`; other roots default unknown and explicit null stays
unknown. The complete event list assumes CPU inputs after device gating,
before I masking, outside MDMA/HDMA; it does not infer NMITIMEN, timers, persistent
IRQ levels or measured delivery. Omission leaves delivery unqualified; [] assumes
none. Qualified HDMA at a shared checkpoint completes first. CLI/SEI, REP/SEP,
PHP/PLP and RTI track I. Masked IRQ resumes without entry. Unknown I produces a
`conditional` checkpoint with `interrupt-i-clear` and `interrupt-i-set` edges,
preserving all other facts and the unconsumed event without reads or pushes.
Each child qualifies only I, then rechecks that input. Unknown E follows an
E checkpoint before entry; unavailable vectors retain `interrupt-target` on
their affected path. The masked path can continue
through RAM code and calls, including after WAI. Conditional input checks count
in `interrupt_states` and preserve both pending children at the work limit.
Actual `interrupt-entry` retains the dummy read,
vector reads and shared stack/RAM effects. Native saves PBR/PC/P and emulation
saves PC/P. `call_frames` kind `rti` can nest calls and interrupts. Intact RTI
restores exact PC without increment, native PBR and modeled M/X/C/I/decimal mode/N/Z/V; E and
handler A/D/DBR effects persist. Emulation RTI retains current PBR. Saved status
retains `status_decimal_mode`, `status_condition_flags` and the original CPU context.
Its `value` is concrete only when all eight bits are proven: native N/V/M/X/D/I/Z/C,
or emulation with bit 5 set and B in bit 4. PHP and BRK/COP set B; NMI/IRQ clear B
without changing the forced X mode. Concrete bytes feed PLA, RAM copies, indirect
pointers and instruction fetch with their original stack/write witnesses; partial
status stays null. `status_emulation_break` retains the saved B bit separately
from the source X mode (null for native status/data without status provenance). A current RAM writer that
is a saved status can restore its partial bits even after a pivot or E change;
native X then follows stored B and native M follows the forced emulation bit 5.
E is not restored. WRAM-port reads and exact direct MVN/MVP copies retain this
partial status through their current read/write witnesses, including port
source/destination and chained or overlapping copies. Null byte values do not
merge distinct flag sources. `register_byte_facts` retains known masks,
values and producing state/byte witnesses for A/X/Y/D/DBR. RAM writes and ordinary
partial stack data use `byte_facts`; genuine saved status keeps its original
CPU metadata. Loads, pulls, transfers, XBA, stores, PEI and block/port copies
preserve known bits. Logical/shift/RMW operations, binary ADC/SBC and comparisons
produce new masks and flags. Binary arithmetic carries at most four
carry/zero-prefix states per CPU bit, so Z may prove nonzero even when no result
bit is always one. Accumulator/memory INC/DEC and index steps preserve C/V;
comparisons preserve V. Saved status retains the stronger Z through PHP/PLP
and RTI, while a result-mask-only store/reload does not retain that relation.
Concrete results can feed RAM code and pointers.
`d_low`, `d_high` and `dbr` retain address-register bits. A complete D byte can
survive while its other byte is unknown; complete D/DBR values use their numeric
fields without duplicate masks. TCD/TDC, PHD/PLD and PHB/PLB retain source bits.
PLD/PLB bind fixed word/byte N/Z relations without inferring M/X, and the
advertised register-discriminated Schema enforces those widths. TCD keeps its
existing A relation; copies grant no dynamic value identity. Unknown register
writes clear old bits. MVN/MVP preserves D and replaces DBR with its destination
bank. RTI preserves handler D/DBR changes while retiring current-value flag
relations. Partial values bound conservative WRAM writes and possible port
reads across direct-page E rules and eight-bit bank carry/wrap; unknown CPU
addresses and operand witnesses remain unselected. Producer annotations remain
separate from convergence identity.
`condition_value` retains non-comparison A/X/Y/D/DBR relationships to N/Z and their
producer widths. The primary source owns Z and optionally N; `negative_source`
retains a distinct older N producer across immediate BIT or TSB/TRB. One producer
shares one fixed width selected before execution; two producers can retain
different historical widths across mode changes. Zero/sign
branches refine loaded or computed registers through ordinary zero/sign tests.
BIT/TSB/TRB use a tagged `zero.kind: "bit-test"` operand
snapshot instead: Z clears A at known operand ones, while non-Z needs an A one
at some possible operand one and can resolve a bit only when one candidate
remains. Older N retains its own register, width and origin. These constraints
also qualify SP copies, addressed saved-byte reads and copied RAM calls through
NMI/IRQ and RTI without changing old stack coordinates or operand witnesses.
Memory BIT's N/V come from its operand, not A. Register/flag changes retire only
the affected relationships.
`condition_compare` replaces nonzero comparison operands in `condition_value`.
It retains one CMP/CPX/CPY operand snapshot, producer register/width/origin and
still-active C/N/Z flags. Carry tests unsigned no-borrow, N tests the wrapped
subtraction sign, and Z tests equality using the same operand and width.
Partial operands cannot let different flags choose incompatible values.
Optional `operand_partition` preserves the actual producer's canonical original
`[AL, AH, BL, BH]` byte-value classes. Byte comparisons prune inactive high
endpoints; independent classes are omitted. Branches solve the original binary
subtraction, including cross-byte carry/borrow and original known-bit bounds,
before projecting surviving real input bytes. This historical expression
survives carrier transfers and owned P restoration through NMI/IRQ and RTI.
Later RAM writes cannot reinterpret it. Lost original bytes remain historical
unknowns rather than replacement carriers. It grants no current RAM equality,
saved-status ownership or original return-frame credit.
Branches qualify current bits for RAM code, indexed footprints, indirect
address checks, SP copies and MVN/MVP counters. A later N/Z write can preserve
an unrelated comparison's C; BIT immediate can retain its N/C while replacing
Z. C overwrites retire C independently. PLP/RTI retire handler-only owners and
restore original relations only through owned P/frame bytes and surviving
original value identities. Restored flags cannot bind unrelated registers. Comparison widths are fixed by
the pre-access immediate or memory checkpoint; an old comparison width cannot
qualify current M/X after a mode change. A RAM handler's word access may create
a child RTL that its byte sibling does not. RTI restores the saved interrupted
status, including unknown M/X, separately from current handler values and RAM
changes. Common acquired bits survive flag replacement; arbitrary historical
ranges and live aliases to overwritten operands are not retained.
Caller and PLP/RTI flags do not bind an unrelated current register. Previously
acquired bits survive flag replacement, RAM/port copies and ordinary stack data;
the current push can own derived partial bits. Handler value effects survive
RTI separately from restored status. Every N/Z producer has a fixed boolean
width selected before execution; nullable producer widths and live `width_flag`
links are removed. Later REP/SEP, XCE and RTI do not reinterpret historical
flags using the new M/X. Current word M/X establishes native E and byte X
supplies both index high-byte zeros. Fixed TCD/TDC/TSC/XBA do not qualify M.
No arbitrary historical register-state or optional bus-effect replay is
performed. Source reads remain unchanged; no RAM writeback or ADC/SBC
carry/overflow back-propagation is claimed. Finite explicit register aliases
share only proven current byte copies. Relation witness indices do not define value
identity or loop contexts.
Every decode context applies E/M/X constraints: E=true forces both byte widths,
and either known word width establishes native E before decode or interrupt
entry. Caller parameters retain their original omissions and nulls. At unknown
E, concrete stack movement requires both modes to agree on every address and
final SP. Unlocated pushes/pulls and JSR/JSL can qualify `opaque-common` chains
and frames when all accesses are WRAM and both initial/native-final SP domains
are wholly page 01. These bounds prove pointwise mode agreement; null address
lists alone do not. Disjoint writes preserve the resulting byte chains.
Frame model describes its entry proof and is not rewritten for current E.
Different wrapping or unqualified candidate domains retain a boundary.
Unknown E before RTI or NMI/IRQ/BRK/COP instead produces `mode-condition` with
`flag: "e"`, its `cause`, and same-address `mode-native`/`mode-emulation` edges.
The checkpoint preserves all facts, existing frame identity and RAM versions;
it consumes no event, stack byte, bus read or CPU/device effect. It qualifies
knowledge without executing XCE. CPU causes retain the complete authenticated
opcode/signature; hardware causes retain no instruction bytes. Children recheck
the same input or CPU instruction with native widths preserved or emulation
M/X byte and page-01 SP constraints. Each performs its selected vector reads or
three/four-byte RTI pulls. Raw return banks and path-local RAM versions stay
separate; qualification cannot revive a retired frame. `mode_states` counts
examined checks separately, and work limits retain pending children. IRQ with
unknown I splits I first; its masked path requires no E selection for masking.
Before operands, an indexed mode with unknown X and unproven physical X/Y
index whose high byte is not already zero uses `mode-condition`, cause `index-width`, flag `x` and one authentic
opcode. Byte X establishes zero index highs or bounds an unknown-low footprint;
word X retains unproven high bits. Proven full indices and already-zero high
bytes skip this check without changing current X. The same ISA table owns data and indexed control modes.
Data additions carry across banks, but indexed JMP/JSR tables wrap within PBR.
The check precedes indexed-JSR prefix pushes; any later alias follows the
ordered late-fetch bus with post-push witnesses. It preserves an MDMA-held
opcode and event/frame identity. RAM handlers can recover child/RTI/outer
returns without qualifying older saved status. Sequential disassembly still
uses encoding width alone.
After index and operand width, an unknown E direct-page scalar access retains
`cause: "direct-page"`, flag `e` and its complete two-byte encoding when
retained D/index bits admit distinct native/emulation page rules. It precedes
pointer/data/port effects. Common addresses and known E skip it; long DP
pointers and PEI keep native arithmetic. Partial D/index values stay unknown,
with conservative write ranges rather than invented addresses. `(dp,X)`
emulation wraps its high pointer byte within the first byte's page even for
non-aligned D. Qualified reads, WMDATA writes and MDMAEN/HDMAEN can supply RAM
code and calls only on their actual path. MDMA-held opcode ownership survives.
NMI/IRQ handlers can return from the generated child through RTI to the
original caller when current E matches the saved frame layout. RTI restores
saved status independently of the handler's selected E; emulation RTI keeps
current PBR, requiring the handler to transfer back to that bank first.
An immediate needing unknown M/X uses the same `mode-condition` with that
`flag`, `cause: "instruction-width"` and exactly one authenticated opcode.
`width-byte`/`width-word` keep the CPU address and RAM version, then fetch their
own two/three-byte instruction. The parent reads no operand, executes no
REP/SEP, consumes no event and preserves current stack/frame identity. A word
choice establishes native E; byte X supplies both index high-byte zeros where
compatible. Missing operands retain a partial fetch without CPU effects.
Conditional paths may reconverge only when their resulting facts agree.
PLP/RTI can therefore resume RAM code and callers under separate width choices
without recreating retired value links or stack frames. Fixed-length scalar
memory instructions use `operand-width` before pointer/data access. One-byte
accumulator ASL/LSR/ROL/ROR/INC/DEC use `accumulator-width` before register and
flag effects, preserving byte/word high bytes, carry, N/Z and SP translations.
The checkpoint retains exactly one authentic opcode, including a held MDMA
opcode whose RAM location was subsequently overwritten. Each child consumes
it once. Handler width selection never qualifies an older saved P; RTI restores
that status separately while handler register/RAM effects survive. This can
recover generated RAM RTL and the child/RTI/outer return chain. XBA/TCD/TDC/TSC
retain their fixed widths. TXA/TYA qualify M with `register-width`;
TAX/TAY/TXY/TYX/TSX and INX/DEX/INY/DEY qualify X before destination/N/Z/SP-copy
effects. These checkpoints retain one opcode and unchanged facts. MVN/MVP
qualify X with their complete three-byte encoding before the first copy,
retaining distinct byte/word source and destination page crossings while A
remains a 16-bit counter. These alternatives can reveal RAM child RTL and
child/RTI/outer returns; handler choices never qualify older saved status.
TCS/TXS retain their stack-pointer mode semantics. Stack saves/pulls qualify their byte counts separately. `mode_states`
counts E/M/X checks together. Discovery no longer emits `unknown-width` or a
frontier `required_flag`; the condition owns its flag. Sequential disassembly
keeps its separate unknown-width boundary.
Saved P retains the common encoding of both modes, including conditional
emulation B. PLP uses current E: a saved width one is byte in either mode, while
a zero stays unknown when emulation can force it to one. Source E is not
restored. No speculative alternative frame bytes are read.
A's hidden byte survives byte operations; restored X clears high index bytes,
and later word widths retain their actual zero. Equal known-bit contexts can
share continuations while every producer retains its own witness; the shared
state must select an admitted incoming witness. These are derivation facts,
not dynamic value or frame identities. Re-pushed copies and modified bytes
cannot recreate a consumed interrupt frame. Partial WDC BCD follows two/four
nibble stages, including A-F digits, with bounded carry/zero-prefix states
per stage. V precedes the final high-digit correction; N/Z follow adjusted
results. A nonzero result may be proven even when its joined mask has no stable
one bit. Arithmetic width, D and incoming C are selected before effects;
remaining input bits stay unknown without guessed flags or data. Proved current
left-register relationships to earlier N/Z and masked BIT tests qualify binary
and decimal arithmetic inputs before result bits and joint flags are joined.
Old tested-zero and produced-zero prefixes remain separate. ADC/SBC consume
supported old C; comparisons and register steps use their internal carry and
write only their architectural flags. Lost old bytes, optional BIT terms,
historical snapshots and independently replaced current bytes retain their own
roles. Memory INC/DEC and MVN/MVP internal updates gain no unrelated register
proof. Original owned P can carry these derived relationships through NMI/IRQ
and RTI after every old value carrier is replaced, excluding impossible RAM
calls without discarding compatible calls or the original interrupt return.
Other unknown-bit and input/carry correlations remain conservative.
Current `current_value_domains` register byte/pair facts retain exact INC/DEC,
index-step and accumulator ASL/LSR/ROL/ROR result sets, with actual
result/old-copy relationships. For shifts, each
qualified old-P row contributes its same-input C/N/Z; V and byte A.high remain
intact. ROL/ROR use the existing incoming-C checkpoint. The bounded image visits
only admitted physical scalar words, never independent operand products.
Neighboring carry/shift bits must be proved before transforming an external
pair; an unrepresented third-class dependency stays conservative. These value
sets grant no saved-status, RAM-writer or return-frame identity. Accumulator
AND/ORA/EOR retain finite result and actual old-copy sets for all admitted
partial operand bit choices, sharing proved current input/operand byte classes.
Their paired bit traversal expands no independent word product. Byte A.high is
preserved; active-width N/Z and unchanged C/V come from the same qualified
old-P inputs. External pair transforms require independent, same-byte or proved
constant cross-byte RHS dependencies. Owned register saves retain these facts
through NMI/IRQ and RTI without supplying frame authority. CMP/CPX/CPY derive
joint C/N/Z directly from each admitted current register domain and partial
operand, preserving that old-P row's V. Internal comparison carry is set and
independent of incoming C or decimal mode. This producer-owned support survives
losing every compared-value carrier and original owned P restoration through
NMI/IRQ and RTI, without restoring lost value or frame identity. ADC/SBC consume
current finite input domains in binary and WDC decimal byte/word modes, with
partial operands and actual endpoint classes. Each old-P row supplies incoming C;
common result bits and fresh C/N/Z/V share the same admitted paths. Paired word
cursors and reusable local decimal RHS transitions avoid whole-word products.
Original owned P can retain this support after all result carriers are replaced.
BIT/TSB/TRB derive original AND-zero from the current A domain and qualified
old P. Memory BIT takes N/V from the same admitted operand assignments;
immediate BIT and TSB/TRB preserve old N/V, and all preserve C. Original owned
P retains this support after every tested-value carrier is replaced. Captured
reads and TSB/TRB physical writeback keep their existing provenance and precision;
these flag proofs add no current-value or frame identity.
Byte tests capture physical A.high with the active operand only through its
actual RAM value class, including the WRAM port's original selected byte before
increment. The unread operand high byte stays independent. A retained zero
expression can use original physical AL/AH word coordinates (`width: false`)
while `operation_width: 8` records the actual byte BIT/TSB/TRB. Real copies and
owned register/P restoration retain this geometry through RTI; branches
intersect it with surviving current domains. Missing original bytes remain
existential at known snapshot bounds, never replacement carriers; losing a
nonproduct pair can leave conservative unary values. Z replacement retires this
metadata, and independent N retains its own source. An independent same-mask
overwrite retires the copy even if a numeric writer witness is reused.
Arithmetic output nonproduct sets and persistent RAM-only value domains remain
unrepresented; value or frame identity is never added by these proofs.
Unknown overwrites or unknown port addresses cannot select
old status; DMA-blocked bytes retain their own values without borrowing P.
Copying preserves value provenance and never creates a new protected frame.
Same-value stack overwrites still invalidate protected proof.
Entry saves the prior
decimal flag then clears it; masked IRQ preserves it. Stack aliases and
incompatible or unproven stack positions invalidate return proof.
Resulting WRAM code and indirect pointers use handler CPU/DMA/HDMA writes;
unproven/pending resumptions retain explicit continuations. WAI resumes only
with a next-PC event, including masked IRQ wake. Unknown I preserves both paths
and their own RAM code. Unqualified WAI retains an unresolved wait with no
target and its original-byte boundary. A qualified wake can leave the input or
handler pending at the work limit; the wait itself consumes no event or frame.
STP has no successor even when a future interrupt was supplied. Ordinary
fallthroughs and direct/indirect JMP outcomes are owned by their decoded
instruction and pointer witness; other roots cannot replace missing edges or
authorize invented ones. Repeated checkpoints can apply
after RTI; nesting needs a handler checkpoint. A handler may use a constructed
RTS/RTL trampoline above its interrupt frame, then complete it with matched RTI.
Retain schedule assumptions and
`interrupt_states` and `mode_states` coverage when reporting these conditional
static paths.
Unresolved entry/continuation boundaries belong to their own source and retain
the actual failure reason. Hardware boundaries have no fetched opcode bytes;
BRK/COP boundaries keep opcode and signature. An unresolved RTI target keeps
its own instruction bytes and actual pulled-byte failure. A known target owns
no return-target boundary, while the originating interrupt entry can still
retain its unproven original continuation. Matched RTI, masked IRQ and
conditional input checks cannot acquire invented failure boundaries. Missing,
duplicate or unrelated-byte boundaries are invalid retained reports.
Decoded BRK/COP follow software vectors without consuming `interrupt_events`.
Their `software_interrupt` metadata retains vector, handler, frame and failure;
other decoded opcodes retain null. The original signature remains in
`instruction.source_bytes`, fetched before any push. Native BRK/COP vectors are
00FFE6/00FFE4; emulation uses 00FFFE/00FFF4. Both ignore I masking, set I on
qualified entry and save PC+2 with bank-local wrap. They share saved P, nested
call/interrupt chains and RTI bank/status rules. `data_reads` retain the two
post-push vector bytes with no hardware dummy read. RAM handler/copy/pointer and
DMA/HDMA effects feed the resumed code version; stack aliases invalidate proof.
An unavailable signature remains a partial fetch before entry effects, and
unknown E follows both mode alternatives before entry; unavailable vectors or
native-stack facts retain their affected boundaries. Software entries count in
`decoded_states`; `interrupt_states` counts hardware input checks and
`mode_states` counts E and immediate-width checkpoints.
Pending handlers/resumed PCs have not been fetched. Host-service meaning,
entry hijacking and bus timing remain unmodeled.
Initial RAM injection and SRAM remain unmodeled.
Unproven calls/returns and pointers, missing bytes and unqualified interrupts/waits retain frontiers; an exhausted queue does not
establish whole-game coverage. Qualify additional roots when needed.
These tools do not establish execution, whole-game recovery or Ghidra/Hopper/IDA
65816 decompilation. See the
[SFC/SNES guide](https://github.com/morluto/rea/blob/main/docs/snes.md).

For indexed JMP/JSR with a still-unknown numeric X, rooted discovery follows
`index-value-condition` bit hypotheses after width qualification and before any
operand or indexed-JSR push. Its one authenticated opcode, `register: "x"`
and `bit_index` distinguish this from a P.X width check. Same-address
`index-bit-clear`/`index-bit-set` children preserve flag, alias, saved-value,
SP-copy, RAM, interrupt/HDMA progress and held-opcode ownership while qualifying
existing knowledge. Each numeric-X child then reads its own table entry with
actual provenance; an unknown sibling entry does not hide a known RAM callee.
Lazy binary choices use the existing work budget with no selector cap. Pending
children perform no pointer or stack effects. Positive `coverage.index_states`
is omitted when zero. This can recover RAM child/RTI/outer returns while keeping
staged late-operand and MDMA-prefetch rules; it does not infer table lengths or
hardware execution.

## FC / NES cartridge and code analysis

For a goal of understanding how each game plays, start with the
[gameplay workflow](cartridge-gameplay.md). Keep game selection, controls,
progression and win/loss conditions as the investigation's deliverables.

Use `inspect_nes_cartridge` (CLI `inspect-nes-cartridge`) to inspect the original
header and a 4 KiB source CHR page without Ghidra or an active binary. Follow
`chr.next_page`; preserve raw bytes, original offsets and the complete ROM digest.
Tiles contain 2-bit pixel indices, not observed palette colors or sprite usage.
Source page numbers do not select runtime PPU banks. `no-chr-rom` leaves CHR RAM
contents and graphics in PRG unknown. This inspection remains available when
`prg_layout` is unmodeled; that status is separate from header/CHR coverage.

Ghidra PRG imports are static contexts with uninitialized RAM; they do not
execute mapper/device timing or interrupt polling. The shared source/event
tools separately interpret qualified CPU bus, APU/DMC, OAM/DMC stalls and
interrupt profiles. Preserve their caller assumptions and frontiers rather
than treating imported overlays as runtime execution. Generated PPU/NMI timing,
physical rendering and audio waveforms remain outside those interpretations.

MMC3 submappers 3 (MC-ACC) and 4 (NEC) support PRG/CHR mapping, with separate caller-selected IRQ event models; MC-ACC PRG RAM remains unknown.
MMC3 submapper 2 retains header-selected hardwired mirroring even when raw mirroring-register writes are unknown; PRG/CHR switching remains active.
MMC1 submapper 5 has fixed 32 KiB PRG: omit `nes_prg_views`, retain CHR/mirroring writes, and do not infer PRG RAM.
Deprecated MMC1 submappers 1/2/4 are accepted only with consistent SUROM/SOROM/SXROM capacity declarations; source identity is retained.
For 512 KiB MMC1, complete PRG views also require `prg_outer_bank`; source tracing derives it from CHR bit 4 and keeps disagreeing possible PPU-selected outputs unknown. Fixed PRG windows stay within the selected 256 KiB half.
Use `discover_nes_code` (CLI `discover-nes-code`) for rooted static code/data
discovery directly from one immutable ROM snapshot. Supply `path`, explicit
`initial` mapper facts and optional `roots` (default reset/nmi/irq); numeric roots
are CPU addresses. `additional_roots` can select other writable bank/register
facts while preserving the global mapper, variant/wiring, bus conflicts,
physical RAM wiring, latch presence and fixed write-protection assumptions.
Conflicting immutable profiles are rejected before capture. No active target,
disassembler, gameplay execution or CHR capture is required.

Keep `code_discovery.contexts` raw-state identity: equal visible PRG windows do
not merge different serial-latch/selected-register histories. `invocations`
separates entry CPU/RAM value facts and return-frame qualifications; nodes belong
to an invocation, raw context and CPU address. Indexed nodes, edges and references
retain original bytes/offsets, contextual targets, abstract facts and RAM writer
evidence.
`mapper-bus` references retain ROM driver sources separately from CPU write
values for modeled or possible discrete conflicts; they are not observations.
Calls automatically subscribe to callee analysis through `continuations`.
Matched RTS `return_summaries` propagate the corresponding raw mapper, CPU and
RAM facts together to the caller's return address. Every resolved `return` edge
requires non-null `continuation_index` and `summary_index`; no manual callee summary or assumed
bank preservation is needed. Entry frame kind and target proof remain distinct.
An independent current-SP-relative ring retains up to 256 known/partial bytes
without choosing absolute SP: offset `d` means `stack[(SP+d)&255]`. Push writes
zero then shifts old offsets forward one; pop shifts back before reading zero.
PHA/PLA/PHP/PLP preserve their actual byte/status proofs, including wrap, and
calls/returns carry the same ring. `return_summaries.stack_target` is qualified
by `return_proof: physical-bytes | relative-bytes | opaque-token`; only the last
has a null byte-derived target. Opaque tokens do not invent stack contents.
If later instructions restore known SP, actual stack reads can establish a
physical proof while entry kind remains opaque. Unproven effects, missing bytes
and RTI remain explicit. A physical or relative byte-derived RTS target that does
not match the caller uses `stack-jump` within the current invocation, with both
matching IDs null. A dispatched handler can later match the original caller's
return.
Nested/recursive dependencies use the worklist, and a missing return summary
does not prove nonreturn. Relative byte values enter invocation identity;
writer-history growth and ancestor call strings do not. The real 256-slot ring
and explicit invocation/work budgets replace any guessed recursion-depth rule.
Data references do not seed code automatically.
Inspect every root's reason, unresolved frontier, `pending` instruction work and
`pending_returns` and `pending_refinements`, including calls or table alternatives
stopped before delivery.

Node `cpu_in`/`cpu_out` fields retain facts common to all executed analyses;
pending states and unexamined alternatives are outside that envelope. Follow each
edge/data reference's required `analysis_index` into `analyses` for the particular
source-node reanalysis and its CPU/frame facts; historical witnesses are retained even
after the node summary widens. Unknown store addresses can record a frontier,
invalidate RAM/writable mapper facts and continue conservative analysis.
Every branch edge requires `condition: {flag, value}`; nonbranch edges require
null. Use the specific analysis's input C/Z/N/V flag to assess feasibility:
known flags retain only the compatible successor, while unknown flags retain
two independently conditioned clones. The shared branch analysis keeps
`cpu_in` equal to unconditioned `cpu_out`; its node's merged CPU envelope cannot
replace that witness. Original signed displacements wrap at 16 bits. Unknown
zero-offset branches keep both kinds at the same target, whose incoming facts
may join back to unknown. Supported predicates can narrow current CPU/internal-RAM
values, without inventing equalities, RAM bytes or SP coordinates.
Runtime cross-pool guards check semantics; advertised
JSON Schema checks the local condition shape and branch/ordinary qualification.
`byte_domains` pools exact nonempty byte sets as 64-digit unsigned hexadecimal
bitmaps with population counts; bit `v`, counted from the least significant bit,
admits byte `v`.
Analysis `register_domains_in`/`register_domains_out` and invocation/summary
`register_domains` reference four A/X/Y/SP domains. CPU fields are their common
bit projections. Branch `register_domains`/`flag_predicates` retain conditioned
snapshots; nonbranch edges use null.
Independent C/Z/N `flag_predicates_in`/`flag_predicates_out` slots preserve
current carriers and source witnesses. Result predicates test zero/MSB;
CMP/CPX/CPY predicates with a known operand test >=, equality and wrapped
subtraction MSB. CPX #10/BCC therefore admits exactly 0..9. CPX #5/BMI admits
0..4 plus 133..255, not signed-less-than. LDA replaces N/Z but can preserve
an earlier comparison's C relation to X. Overwriting a variable detaches it from
its old group; a predicate survives while another CPU/RAM member retains its
subject value. Copies transfer groups; flag writes replace their own relations.
INX must not apply an old compare to new X.
Joins union exact sets and keep common predicate semantics; learned sets can
survive later flag writes. `flag_predicate_sources` binds node/register/kind/
operand to supporting analyses outside invocation value identity; predicates
carry `source_witness_indices`. Domain and predicate semantics enter call keys,
callee entries and return summaries without adding source-history chains.
Supported unary/constant images preserve holes; complex binary arithmetic uses
the executed ALU bit envelope. Local ROL/ROR/ARR use a live carry predicate
coupled to the same incoming A or proven equal carrier; unrelated carry remains
conservative. Current-value groups unify register variables 0..3 (A/X/Y/SP)
with variables `4 + ram_address` for 2048 internal-RAM bytes. CPU addresses below
`$2000` use `address & $07FF`, so physical mirrors share the same value. Actual
copy/store/load relationships preserve exact nonconvex domains; numeric
coincidence does not establish an alias. Joins intersect must-equal relationships
and union domains. ROM, I/O and cartridge PRG-RAM reads do not create these RAM
groups. A predicate's `carrier_variable` identifies the group; its CPU-member
`registers` list can be empty after a CPU overwrite. `LDA $20; CMP #10; LDA #$77;
BCC` can therefore restrict the surviving RAM subject and a later mirrored load
to 0..9. Conditional bounds do not change actual writer domains or invent initial
RAM contents. Unknown-address
RMW continuations invalidate affected CPU/flag facts, while ordinary stores
preserve them.
Finite indexed-read alternatives retain `partition_index` and `refinement`
with the index's original byte proof, `source_domain_index`, selected byte and
proven equal registers. Pending cursors preserve the exact source-domain reference.
`partitions` maps static node/register sites to choices; zero is empty and a
revisited site replaces its choice without an accumulating path history.
Keep low/high table bytes, selected bank and target in their corresponding
alternatives. TAX/TAY and other semantic copies establish must-equal relations;
their `register_relations_in`/`register_relations_out` facts do not arise merely
from equal numeric or unknown envelopes. An unconstrained index can admit all
256 bytes. Only supported live relations narrow that domain; a source-derived
table length does not. Unknown operands, arithmetic correlations and memory
relationships can lose precision. Actual reads remain data references and do not seed code.
`write_witnesses` binds stable node/physical-address/exact-domain identities to actual
`analysis_indices`; RAM origins use `writer_witness_indices` and derive the
legacy `writer_nodes` projection. Invocation `ram_in` and summary `ram_out` use
64 references into shared 32-byte `ram_pages`. Writer evidence growth does not
become a new abstract RAM value or invocation value identity. Writer `value`
projects its immutable `domain_index`; a later condition does not rewrite that
actual store. RAM origins separately retain current `domain_index`,
`condition_witness_indices`, `initial_unwritten_possible` and
`unknown_write_possible`. A known-address unknown-byte store retains an actual
writer; an unlocated store does not fabricate a physical writer. Initial bytes,
actual writes and possible unlocated writes remain separate alternatives.
`value_snapshots` has 65 sparse `value_pages` references for 2052 variables and
64 provenance `ram_pages` references. Missing entries mean independent all-byte
singletons; a group's least variable owns its exact domain and conditional
support. Analysis in/out, invocation/summary and conditioned branch snapshots
retain these relationships; nonbranch snapshot fields are null.
`condition_witnesses` distinguishes branch/index/stack-alias restrictions and
their source/result domains. Joined support IDs are contributing alternatives,
with incompatible contributors discarded by subsequent restriction. Independent
runtime guards check pool ownership, aliases, exact domains and actual/conditional
proofs; value keys exclude proof-only growth.
`relative_stack_write_witnesses` and `relative_stack_pages` are independent of
physical RAM pools. Invocation/analysis `relative_stack_in` and analysis/summary
`relative_stack_out` use eight current-relative page references.
`relative_stack_origins` retains read offsets and writer IDs; historical writer
offsets stay in their original SP-relative coordinates. Do not substitute physical
RAM IDs or fabricate addresses. Possible absolute stack aliases invalidate
relative facts when the coordinate cannot be proved; value keys exclude origins.
Relative cells retain exact domains, including unknown-SP PHA/PLA nonconvex
values. A branch that conditions SP does not move the relative ring. If a later
known-SP read intersects relative evidence with an unknown physical byte, a
`stack-alias` witness preserves that proof without inventing a physical writer
for a historical unknown-SP push.

Physical PRG coverage partitions decoded-only, referenced-only, overlapping and
unclassified intervals, counting mirrors/context aliases once. Aggregate decoded
and referenced counts both include overlap:
`prg_bytes = decoded_bytes + referenced_bytes - overlap_bytes + unclassified_bytes`.
Unclassified bytes are unknown rather than proven data. `max_nodes`,
`max_contexts`, `max_invocations`, `max_continuations` and `max_partitions`
(default 4096, including the empty partition) bound separate retained resources;
`max_work_items` charges instruction reanalysis, lazy index refinements and
return delivery. Callees start at local partition zero; matched returns combine
caller-binding choices with callee-exit selections.
`max_partition_selections` defaults to 65536 and bounds the total retained
selection records across partition maps. Existing canonical maps are reused
without charging again; a new map's full length must fit before retention.
This prevents long maps from expanding the pool despite a small partition
count, without reducing byte candidates. `partition-selection-budget` preserves
the pending refinement/return cursor.
`max_value_state_records` defaults to 2,097,152 and charges expanded retained
value/provenance records, including snapshot references, page entries, domains,
witness memberships and origins. Interned records are charged once. An instruction,
branch family or matched return commits atomically; `value-state-budget` preserves
pending work rather than a half-retained analysis. This bounds representation
growth without shrinking byte domains. Complete recursive, joined-loop and
full-RAM source profiles informed the default; other ROMs can still reach it.
Worklist exhaustion does not establish whole-ROM coverage or path feasibility.
Pass complete `code_discovery.nes_prg_views` to Ghidra with their assumptions.
Use conditional tracing/exploration when the question concerns a particular
instruction path. No hardware clocks or observed game frame are inferred.
Prior focused compiled/installed relative-stack checks and the original-author
Thwaite 0.04 golden passed: eight source-labelled handler correspondences and
35 level records, preserving the 128-even-index domain. The 4000-work-item
cutoff in that increment retained 1156 pending items. Source-to-binary bit identity remains unknown;
eight source table entries do not narrow that domain. Do not claim complete
game logic or observed gameplay from this focused correspondence.
The prior branch increment added a separate original-ROM `$E729` root with a two-work-item
budget: original CLC/BCC must retain only `$E72F` pending after three decoded
bytes. This local witness does not exclude another caller reaching the skipped
BIT. Branch compiled checks passed 10 files / 20 tests, and installed
checks passed 74 workflows, including both original-ROM queries. That
`$CDA5` query retained 907 pending items at the same 4000-work-item cutoff.
The exact-domain increment passed 23 distinct compiled tests across two runs
and 96 installed workflows. That increment's `$CDA5` retains 778 pending items at 4000
work items, preserving all 128 even selectors, eight handlers and 35 records.
The original joined loop now delivers completely inline with the unchanged
default 10 MiB SDK receive limit, fixtures and analysis budgets.
Current-value source checks additionally follow the original Thwaite `$DDEB`
comparison and `$DDF7` reread: `$00` keeps exactly 2..255 after A is overwritten
and `$02` is independently written, without a fabricated initial writer.
For current compiled and installed verification status, see
[the current-value scope](https://github.com/morluto/rea/blob/main/docs/testing.md#nes-current-value-and-internal-ram-alias-verification-scope).
Focused Nova v1.0.6a originals cover MMC1 bank-6 serial calls, initialization,
declared 32 KiB NVRAM bank-0/bank-3 isolation and permission qualification.
Its 2019 release binary and recorded 2023 README-only tag commit must remain
distinct; matching boot.s bytes do not prove a bit-identical whole build.
The separate LDA `$7FFF` query uses four explicit caller RAM markers, not
recovered game/save bytes. The nesdoug `33_MMC3` original is a teaching demo:
two-window initialization/known BNE and complete Alpha/Gears 8 KiB CHR blocks
total 1024 decoded tiles, with legacy RAM metadata unknown.
Use independent opt-in `REA_TEST_NES_NOVA_ROM` or `REA_TEST_NES_MMC3_DEMO_ROM`
absolute paths with `nesBankedSemantics.test.ts`; omission skips the respective
test, without download/build/patch/execution or a cached fallback. Preserve
these query assumptions and pinned digests. The focused package scope is
`full_package_gate: false`; whole-game semantics, gameplay, source-build bit
identity, hardware timing and new provider behavior remain unverified.

Use `trace_nes_code` to follow a conditional source-code path through supported
Mapper 0/1/2/3/4/5/7/9/10/11/16/19/21/22/23/24/25/26/32/33/34/65/66/67/68/69/71/73/75/76/87/159/180/206/232 mappings and bank switches. Preserve each instruction’s
source offsets and the explicit stop frontier. For RAM-resident instruction bytes,
`file_offsets` entries are null; follow `ram_origins` to the earlier instruction
and write index, or `initial_ram_index`/`initial_prg_ram_index` for caller-provided bytes,
rather than inventing ROM offsets. Preserve its `region` and
canonical CPU `ram_address`: internal RAM mirrors share path-local writes, while
NROM NES 2.0 single-chip 2/4/8 KiB RAM uses physical mirrors and requires an explicit `prg_ram_write_enabled` initial assumption to prove stores; omitted permission and initial save contents remain unknown.
conventional NINA-001/MMC4 and explicitly declared MMC1B/SNROM/MMC3 PRG RAM remain separate from internal RAM. SOROM/SXROM/SZROM also retain physical RAM `bank` identity; multiple origins for a byte prove agreement across all possible banks under unknown PPU selection. MMC6 submapper 1 instead has mirrored 1 KiB RAM with per-half permissions; constant-zero instruction bytes use `mapper_origins` rather than RAM writer proofs. MMC3 enable/write-protect state controls access; a blocked write leaves
the prior value proof intact. Uncertain stores and multiple possible RAM banks retain only common `known_bits`; a missing bank or entirely unknown store removes the proof. Earlier origins identify the surviving bit proof, without identifying a definite last writer. Register-address
RAM readback preserves the whole written byte, independently of masked mapper
selectors. SNROM additionally depends on CHR enable outputs; disagreement under
unobserved PPU A12 remains unknown. Unknown overwrites invalidate prior known bytes; omitted save/trainer
contents are never guessed. Preserve the
`encoding` label for supported unofficial instructions. Resolved RTI stack frames
and synthetic RTS dispatch targets can continue; they do not establish an
observed interrupt or a well-formed call stack. Unknown CPU/RAM/mapper values stay unknown; this does not explore every
branch or establish runtime execution. To inspect an unknown conditional branch,
use ordered `branch_choices` with its reported CPU address and a `taken` boolean;
retain the instruction’s `branch_assumption` and `branch_choices_used`. These are
caller assumptions, not observed decisions. A mismatched address stops the path;
known branches do not consume choices. Analyze alternatives separately. Pass complete
`code_trace.mapper_trace.nes_prg_views` to Ghidra.

Use `explore_nes_code` (CLI `explore-nes-code`) to expand unknown conditional
branches automatically. Each indexed path has a parent, explicit choices and an
independent trace; generated choices are exploration assumptions, not observed
outcomes. Inspect all stop reasons and `pending_paths`. `max_paths` includes
branching prefixes, and `max_total_instructions` includes replayed instructions;
`queue-exhausted` does not prove all code was covered. Pass the union
`code_exploration.nes_prg_views` to Ghidra while retaining path provenance.

For standard controller dataflow, opt into `initial_controllers.model:
"standard-controllers"`. Button bits 0..7 are held A/B/Select/Start/Up/Down/Left/
Right assumptions; event `controller-buttons` replaces live inputs. Strobe and
serial alignment default unknown. Exact 4016 D0 writes strobe both pads;
4017 writes do not. High strobe reads live A; low strobe shifts frozen reports
independently, followed by the official-pad one tail. Only CPU D0 is proven.
Partial controller origins can resolve LSR carry, ROL-packed RAM and mapper
choices; game bit packing depends on source code. Preserve raw input/report
origins, source-only frontier effects and absolute controller event indices.
`dma_reads: absent` is explicit. Without selected source DMC timing, possible
4015 D4 enable and unobserved internal DMA clocks retain monotonic position
alternatives for either pad. Explicit timing preserves positions across enable
and applies each retained repeated controller read instead. Shared OAM-DMA
request facts reconcile with PPU/Namco snapshots and contradictions are rejected.
Packet `halted_cpu_address` qualifies the held read address, not DMA timing.
Controller-only traces also use shared mapper snapshots. Replay committed events
and continue from `controller_trace.final`; do not infer upper/open-bus/expansion
bits, actual gameplay inputs, CPU region or peripheral timing.

For CPU PPU-port uploads/reads, opt into `initial_ppu.model: "ppu-memory"` on
source, exploration or mapper-event tools. Supply established warmup/access/DMA
qualifications; omitted facts are unknown. Explicit linear 8 KiB CHR RAM and
CIRAM/four-screen backing retain physical cells, partial facts and absolute
writer event indices. `mapper_origins.kind: "ppu-register"` preserves underlying
ROM/memory/register sources; CPU MMIO never receives a fake ROM offset. Keep
`ppu_trace.initial/final`, operation kinds (`cpu-port` register views versus
`ppu-bus` deltas), and source-only `frontier` accesses. Unapplied instructions
commit no events or PPU/mapper changes. Join absolute origins to relative
`mapper_event_range`/steps using the initial `next_event_index`; continuation
uses `ppu_trace.final`. Direct/buffered palette profiles, external nametable
underlays, mirrored ports and NMOS dummy/NOP/RMW reads are conditional models.
Optional `initial_ppu.oam.model: "oam-memory"` tracks physical OAM cells and
qualified DMA copies. Retention/readability/address-corruption and pending queue
facts remain explicit; defaults do not establish stable storage or an empty queue.
Source `oam_dma_reads` retains all 256 CPU byte origins separately from semantic
reads; supplied `oam-dma` packets are caller assumptions. Physical `dma-write`
origins resolve each compatible rotation from `start_address`. Attribute D2–D4
zero proofs have scoped wiring sources. `max_oam_dma_source_bytes` defaults to
2 MiB shared across exploration attempts; budget frontiers commit neither the
transfer nor its containing instruction. Preserve partial frontier reads and
pending requests when continuing. Ordered DMA timing additionally requires the
source profile below. Do not infer PPU cycles, generated NMI edges, timed sprite
evaluation, RGB/composition or audio. MMC5 retains ordinary CHR ROM and
CIRAM/ExRAM/fill/zero sources through the same PPU profile. Explicit `ciram-2k`
backing qualifies CIRAM bytes; null backing remains unknown. ExRAM has one
mapper-owned physical store with cell origins, shared by CPU/PPU reads and
writes; fill retains raw register proofs and zero has no fabricated RAM writer.
CPU 2007 buffers capture source history across later mapper/storage changes.
VRC6 and Namco 163 admit
authenticated ROM sources and optional 2 KiB CIRAM backing; null CIRAM wiring
preserves explicit unknown alternatives alongside compatible ROM. Namco 163
pattern and nametable windows share the same `final.nametable` physical store.
PPU event steps reference `mapper_snapshots` by `mapper_snapshot`. The snapshot
owns mapper `state`/`mapping` and, unless a CPU-clocked cartridge IRQ model is
selected, `irq`. With that model, each step owns its IRQ after-state instead;
join it with the referenced mapper snapshot. IRQ always has exactly one owner.
Controller/APU and CPU-clocked IRQ traces can use the same pool without a PPU
facet; never identify `ppu_trace` from `mapper_snapshots` alone. All original
events remain ordered even when mapper/mapping rows are reused.
For final physical sprites, select `ppu_sprites: true` with the OAM profile.
`ppu_trace.sprites` is null when unselected. All 64 entries retain raw/partial
OAM facts and separate compatible 8x8/8x16 modes. PPUCTRL D3 selects 8x8 tables;
8x16 uses raw tile D0 and an even adjacent pair. Flips transform whole sprites,
including swapping the 8x16 halves. Shared CHR pages retain all physical sources;
OAM/CHR RAM/CIRAM origins remain in final memory. Sprite palette pixel zero has a null
cell, meaning transparency. `scanline_selection` projects all 240 visible lines
under frozen entry-zero first-eight geometry, separately for each compatible
global height. Resolve each line through `mode.candidate_sets[line.candidate_set]`;
identical ordered lists are pooled, retaining all lines and count bounds.
Candidate `row_mask` bits reference already-flipped display rows;
admission and secondary-OAM `slots` retain partial Y uncertainty. Transparent
patterns, right-edge X, priority and disabled mask do not free nomination slots.
Possible candidates can compete for one slot; they cannot all be selected
independently. Count `excess` is not the buggy PPUSTATUS overflow flag. These
conditional facts do not establish observed visibility, actual evaluation timing,
OAMADDR/secondary-OAM effects, sprite-zero hits, clipping or screen composition.

For CPU audio-control analysis, select `initial_apu` model `apu-registers` with
`frame_clocks: "explicit"` on source, exploration or mapper-event requests.
Retain all twenty implemented write ports, four length counters, pulse/noise
envelopes, triangle linear state, effective pulse sweep periods and pre-read
`apu-status` sources. D5 stays internal open bus; `$4015` clears frame IRQ only
on a read, and clears DMC IRQ on a write. Raw register facts and effective
timer low/high proofs have separate owners. Qualified `apu-frame-clock` edges
advance units; `apu-frame-reset` completes a pending/unknown delayed `$4017`
reset and clocks mode-5 units there. Source instructions without an explicitly
selected CPU bus profile imply no frame edges.
Resume `apu_trace.final`, preserve absolute event origins, and retain unapplied
accesses only in `frontier`. Unknown DMC depletion/loop/IRQ and repeated-read
effects remain conservative. Other waveform clocks/phases, mixing, playback
and actual hardware audio remain outside this register/unit model. Source DMC
DMA requires the separate explicit timing profile below.

For supplied DMC reader/output analysis, select `initial_apu.dmc` model
`dmc-reader-output` with `dmc_reads: explicit`. Qualified `apu-dmc-read` grants
qualify an uncontended raw read from the current Mapper/address into the byte
buffer; internal-register DMA conflicts remain unmodeled. Each step's `dmc_read`
retains authentic ROM offset/bank/byte or an explicit unknown reason. RAM
sample storage remains unobserved. Reader address wraps FFFF to 8000; the last
fetch loops from current 4012/4013 or asserts enabled IRQ before playback ends.
4015 stop/IRQ acknowledgement preserves buffered output and DAC level. Explicit
`apu-dmc-clock` advances one output bit, LSB first, with +/-2 bounded DAC updates,
silence and eight-bit boundaries. Alternatively `clocks: cpu-ordered` uses
supplied apu-cpu-cycle edges and a matching APU region; preserve timer_remaining
and all 32 NTSC/PAL rates. Rate writes preserve the running divider. DAC partial
facts use canonical seven-bit masks. Unknown phase/data joins retain common
proofs; buffer/shift sample origins precede next_event_index. Continue from
apu_trace.final; dmc_read_ready is a dataflow condition, not scheduled DMA.
Contradictory grants, mixed DMC clocks and future origins are unsupported;
over-budget supplied event lists are rejected before replay. Grants imply no
halt, dummy, alignment or CPU edge. CPU-bus source tracing without the additional
cpu_timing model below returns named unsupported. Silicon stop bugs, 4011
within-edge races, mixing, hardware audio and real-game compatibility remain
unverified.

For source DMC DMA, select the CPU bus, matching NTSC CPU-ordered APU/DMC timing,
`dmc_reads: explicit` and `initial_apu.dmc.cpu_timing.model: "2a03-dmc-dma"`.
Its initial `request` is a caller fact: none, unknown (default), or pending with
load delay 0..4 / reload delay 0..1. A retained duplicate request has delay 0 and
the triggering `dmc-read` origin, including absolute APU event and CPU cycle
indices. Source restoration of a pending duplicate must begin immediately after
its triggering get; a known get phase is contradictory, while unknown phase
retains a frontier. Positive load delay and pending stop history constrain
get/put phase; reject contradictory APU/OAM parity. Caller-supplied reload delay
1 retains latency but establishes no phase. An output-boundary reload is
immediately eligible with delay 0, without waiting for a chosen get/put phase.
A zero-delay request remains latched through writes, including
both RMW writes, until a CPU read can halt. 4015 restart schedules load;
emptying the output buffer schedules reload. Halt/dummy/optional alignment/get
cycles can interrupt an instruction or accepted entry and advance selected
APU/cartridge clocks. OAM may share setup cycles; DMC gets take priority, and
OAM puts require a ready OAM byte. No cycle-index parity or power-on queue is
guessed.

`cpu_timing.stop` independently defaults to unknown. Use explicit none only when
the caller qualifies no pending earlier stop; raw 4015 D4 cannot prove it.
Pending stop delay 1..4 includes the current edge, expires on put and constrains
CPU phase. Retain origin initial-state or event-write with an absolute index
before next_event_index; reject contradictory request/stop/APU/OAM phases. A
D4-off write queues a delayed stop even for an empty reader. In the fixed Mesen
reference model, repeated off does not restart it and enable does not cancel it.
A qualified `ASL $4015` status read of `$88` writes `$88` then `$10`, so an
earlier stop may clear the new reader. Do not label this collision rule as hardware-verified. Reader stop
preserves buffered/shifted data and DAC while natural output clocks continue;
4015 writes still acknowledge DMC IRQ at the write. Source emits zero-edge
`apu-dmc-stop` before the due put-cycle read/write; preserve it in replay and
continuation, separately from the bus action and subsequent clocks.

Initial nonlooping one-byte loads additionally use an explicit NTSC
`cpu_timing.duplication` qualification: enabled, disabled or unknown (default).
Do not infer the silicon policy from the cartridge header or region. In the
aligned pre-boundary case, post-get bits_remaining 1 and timer_remaining 2
re-arm the reader, copy the newly delivered byte into shift and queue an implicit
stop. The next output boundary can request a reload whose halt is aborted for
one cycle; a CPU write at that sole halt opportunity cancels the request without
a halt or retry. With post-get timer_remaining 1, the next put output boundary
immediately schedules reload: the following get halts, the put dummy applies
the stop, and the next get is a real raw read discarded without delivery. A
write on that first get delays the halt to a sole aborted put; writes on both
edges cancel it entirely. Both windows require known post-get put phase;
unknown phase retains a dmc-dma-stop-window frontier.
At a proven output-byte boundary on the get itself,
enabled duplication copies the new byte into shift, empties the buffer and
immediately requests a second fetch at the restarted sample address. This same
held-read burst runs halt/dummy/alignment/get before the nominal CPU read resumes;
disabled duplication leaves the ordinary single fetch. Unknown policy at that
race retains a frontier. Normal reloads and the duplicate follow-up do not start
another initial-load glitch.

Implicit stops retain cause implicit and a triggering `dmc-read` origin with
absolute event/cycle indices; they preserve the first sample and its fetch-end
IRQ. The second duplicate fetch has its own fresh raw/delivered proof and
`request_origin`; shift retains the first delivery origin while buffer retains
the second. Replay `apu-dmc-cpu-read.output_boundary` as the qualified same-edge
fact, separately from the divider value, and preserve pending implicit-stop or
duplicate histories on continuation. OAM can share their setup and gives each
get priority. The late-discard path can share a get halt and put dummy, then
retain its discarded raw get even after the final OAM put. A new reload queued
by that final put is drained in the same held DMA burst before the CPU resumes.
A sole implicit-abort halt shared with the final OAM put retains a
dmc-dma-stop-window frontier, including that put, without committing the OAM
transfer; its extra-tail behavior has no established complete-source oracle.
These are conditional rules from the pinned
[Mesen2 reader](https://github.com/SourMesen/Mesen2/blob/b9fa69ddc6d0a331fb103fdb5eef6904305703c2/Core/NES/APU/DeltaModulationChannel.cpp)
and
[AccuracyCoin keys](https://github.com/100thCoin/AccuracyCoin/blob/6bee919529289c555803b612b8c9e4f7eaaeeabb/AccuracyCoin.asm#L13267),
with independent cycle/state oracles, not physical-console observations.
Timer-one and put-boundary cases use caller-supplied timer phases under the
fixed reference ordering; they establish neither normal reset reachability nor
hardware behavior.

Selected DMC timing prevents 4015 enable alone from demoting PPU/controller
`dma_reads` to unobserved or discarding proven PPUDATA buffer/controller-position
facts. Actual retained repeated port reads still apply buffer/address, status
acknowledgement and serial-clock effects. Source and event replay use the same
qualification. Never restore facts already lost under an initial unobserved
qualification or other unmodeled accesses. Without selected DMC timing, the
existing conservative enable demotion applies.

`cpu_bus.dmc.transfers` retains setup cycle identities/shared-OAM flags and
tagged outcomes. Sample has non-null sample_cycle_index/mapper_event_index.
Aborted has exactly one halt and stop_origin, with no sample/delivery fields.
Discarded has get_cycle_index/raw bus proof and stop_origin, but no buffer
delivery or delivery-event field; its real device/I/O effects still apply.
Stopped outcomes retain cause explicit-stop or implicit-stop. Their
stop_event_index identifies the effective apu-dmc-stop by absolute APU operation
event_index; stop_origin identifies the earlier disabling write, triggering
sample read or initial fact. A sample's mapper_event_index instead addresses
relative nested mapper steps.
Cycles remain inline in instruction,
interrupt or OAM records; `boundary_cycles` preserves independently committed
pre-opcode episodes. `apu-dmc-cpu-read` delivers the actual CPU bus byte to DMC,
with `dmc_read.source.kind: cpu-dma`. Selected 2A03 I/O conflicts can change it;
keep authentic raw `cycle.read` ROM/RAM/device proof and `cycle.dma_io`'s separate
CPU/external values. Never attach the raw ROM offset to a transformed byte.
Replay every committed read/clock/zero-edge apu-dmc-stop/delivery event;
supplied delivery values and
cycle identities are caller history, not new ROM observations. Changed DMC
operation fields use `dmc-fact`; complete state stays in APU finals. Continue
committed CPU/bus/mapper/device finals, including request/stop histories and
absolute origins. A complete boundary transfer survives an unsupported following opcode;
transfers inside unapplied instructions/entries remain hypothetical frontiers.

`max_dmc_dma_source_bytes` defaults to 2 MiB, counting setup/sample/OAM-shared
read proofs across exploration attempts and repeated prefixes. OAM and DMC
budgets are independent, so shared reads can charge both. Exhaustion retains a
budgeted unapplied prefix and leaves unexamined branches pending; no partial
clock, acknowledgement, latch, sample or OAM state commits. Unknown queue,
phase/address have named dmc-dma-request/phase/address frontiers. Unknown stop
history stops with dmc-dma-stop-timing; known explicit stops and qualified
initial-load windows use the reference outcomes above. Unknown silicon,
boundary or post-get phase facts and the sole-halt final-put OAM abort tail
retain dmc-dma-stop-window. PAL DMC source timing, within-edge audio races and
full-game/hardware compatibility remain unverified. Supplied PAL output-timer
analysis does not establish PAL source DMA timing.

For scheduled APU frame units, use `trace_nes_mapper_events` with
`initial_apu.frame_clocks: "cpu-ordered"` and a `frame_sequencer` containing
caller-selected NTSC/PAL region, position cover, active mode, get/put parity,
pending delay and pulse-block state. Each `apu-cpu-cycle` advances one subsequent
CPU edge; writes/reads alone imply no time. Three/four-edge delayed 4017 resets,
adjacent unit-pulse suppression and all three four-step IRQ requests are derived.
True/false/null `operation.frame_clock` signals retain certainty; idle edges
remain in mapper steps without repeated counter images. Resume final phase and
absolute origins. Manual unit clocks/resets cannot be mixed into this profile.
Source tracing/exploration require `initial_cpu_bus` model `nmos-6502-bus` to
generate one subsequent APU edge per retained bus cycle; otherwise they reject
the unqualified timing profile. Selected source DMC timing consumes these edges
and owns bus arbitration separately. Other waveform/PPU/cartridge clocks and
within-cycle races remain outside the sequencer model. Accepted IRQ/NMI source
entries independently own their committed `mapper_event_range` before handler instruction ranges; entry
stack writes consume event identity capacity even if no handler opcode applies.

For ordered source accesses, select `initial_cpu_bus` with `model:
"nmos-6502-bus"`, `dma_reads: "absent"` and an optional absolute
`next_cycle_index`. This is a caller qualification excluding unobserved RDY/DMA
pauses. Per-instruction `cpu_bus_cycles` retain fetch/pointer/data/dummy/stack/
vector read proofs and write indices. Cross-bank operands retain separate ROM
offsets; JSR reads its high operand after stack writes and may identify its own
preceding writer. `cpu_bus` separates original, initialized and committed final
state. Without selected timing owners, pending/unknown OAM requests or possible
4014/4015 D4 enable writes invalidate absence; stop before the next read with
`cpu-timing-dma`. Explicit OAM/DMC timing owns its corresponding pauses.
Unresolved optional page crossing stops with `cpu-timing-unresolved`. The
unapplied `cpu_bus_frontier` owns its cycles and hypothetical writes and advances
no committed CPU/device state. Even offset-zero unknown branches need choices
because their clock counts differ. The CPU profile alone derives nominal
source timing; DMA scheduling requires the explicit OAM/DMC models. Physical
observations remain unverified. Conditional interrupt polling requires the
additional profile below.

With source `initial_irq` and qualified `initial_cpu_bus`, VRC3/VRC4/VRC6, Bandai
FCG/LZ93D50, FME-7 and Namco 163 emit a separate subsequent cartridge edge per
bus action, before an optional APU edge. Writes enable/reload/acknowledge before
that edge. Replay the committed nested events; resume mapper `final`,
`final_irq`, bus and device finals together. Namco 5000–57FF reads the live low
counter; 5800–5FFF combines current high count bits with live enable D7. Reads
never acknowledge. `namco163-irq-counter` origins identify the pre-read snapshot
and relative `mapper_event_index`. A stopped instruction's
`cpu_bus_frontier.mapper_events` is a hypothetical suffix after committed steps;
it advances no committed IRQ/CPU/device state. Partial counter reads can keep
branches unresolved even when later clocks saturate the counter. MMC3/MMC5
source IRQ timing requires missing PPU inputs and returns named unsupported;
use qualified supplied-event workflows rather than assuming no PPU signals.

For automatic nominal boundary responses, additionally select
`initial_interrupts.model: "nmos-6502-interrupts"`, held `external_irq`,
`nmi_edges: "absent"`, and explicit `pending_irq`/`pending_nmi` decisions (false
for a known clear starting boundary). external_irq covers every source not
supplied by selected cartridge/APU models; unknown never means inactive.
Selected APU timing must be cpu-ordered. Normal instructions use the physical
sample preceding the final nominal action; branches use the sample preceding
their second nominal action and, on page crossing, their fourth. Without DMA
these are the usual penultimate/opcode/first-dummy samples. DMA advances line
history without creating another instruction poll. CLI/SEI/PLP use old I, RTI
restored I. `interrupts.polls` retains contributions, cycle identity and the
nested mapper-event prefix at each sample. `interrupts.entries` owns seven
nominal bus actions per B=0 entry, any selected DMC stalls and separate stack
origins `interrupt_index`/`interrupt_write_index`. Entries consume both pending
requests, prioritize NMI, and allow a handler instruction before polling again.
Continue `interrupts.final` with CPU/mapper/bus/device finals and retained RAM;
budget stops preserve pending requests. Unknown decisions stop with
`interrupt-uncertain`; failed entries own only `interrupts.frontier` and any
hypothetical `cpu_bus_frontier` actions. No PPU NMI edges, NMI hijacking,
MMC3/MMC5 source clocks or hardware observations are inferred. OAM/DMC stalls
require their explicit timing profiles.

For qualified source OAM stalls, select `initial_cpu_dma` model `oam-cpu-dma`
with `region: ntsc|pal`, current `cpu_phase: get|put` (not inferred from cycle
index parity) and a shared `oam_dma_pending` request. Requires nominal CPU bus,
PPU/OAM and absent unobserved DMA reads in every selected device profile. DMC
reads must be absent unless the explicit NTSC DMC CPU-timing owner is selected.
Selected APU timing must be CPU-ordered in the same region. Contradictory
request/phase facts are unsupported. One halt, optional alignment and 256
get/2004-put pairs produce 513/514 cycles before DMC contention and advance
selected APU/cartridge clocks while the CPU is paused. Physical IRQ samples
also advance, but DMA itself creates no instruction poll.
`cpu_dma.transfers` owns cycles, 256 writes, raw read proofs and event ranges.
Complete transfers commit before a following unsupported instruction. Budget
exhaustion preserves pending requests; `cpu_dma.frontier` owns only hypothetical
incomplete effects. `retained_source_bytes` charges halt/alignment/data proofs
to the shared OAM source budget, including repeated exploration prefixes.
Replay `oam-dma-start` plus every subsequent CPU read/write/clock event; start
only consumes the queue and never substitutes a guessed packet. Optional
`apu-cpu-phase` qualifies current unknown phase without an edge. Set replay
max_steps to the actual event count. Unknown request/page/phase and halted
4000–401F internal-decode hazards without selected 2A03 I/O are explicit stops.
DMC arbitration additionally requires the explicit timing model above; PPU
clocks remain unmodeled. MMC5 internal registers/palette/OAM and ordinary
CHR ROM/CIRAM/ExRAM/fill/zero sources share the retained PPU profile. CIRAM
requires explicit `ciram-2k` backing; unqualified alternatives stay unknown.
Resume both committed mapper and PPU finals to preserve ExRAM origins and
PPUDATA history. VRC6 and Namco 163 support
retained ROM/CIRAM byte sources under their conventional board profiles, without
adding PPU fetch or NMI timing.

Optional `initial_cpu_io` model `2a03-io` requires the nominal CPU bus and
explicit `controller_clocking: contiguous|per-cycle`; console wiring is a
caller qualification. CPU/external latches default unknown. `active_controller`
is 0 for inactive, 1/2 for a held port, null/omitted for unknown. Low/unknown
strobe plus unknown enable stops at `cpu-io-controller-uncertain`.
`cpu_bus.io` owns initial/initialized/final/frontier latches and disjoint
known-bit origins; retained cycle indices must precede the initial CPU index.
4015 preserves internal CPU D5 without driving the external latch. Held
controller reads reuse the frozen low report, while high strobe reads current
A and unknown strobe joins both proofs. Replay `controller-hold` as a supplied
read fact without an extra serial clock. Ordered NTSC OAM/DMC composite reads use
held CPU upper address bits and DMA low five bits; `cycle.read` retains the
authentic external source, `cycle.dma_io` owns raw internal/before-latch proofs
and separate CPU/external values. OAM puts and DMC buffers consume the CPU
value. Both proofs count toward the atomic DMA source budget. Continue from
committed CPU bus/I/O and device finals. The profile assumes conventional retained buses and excludes
PAL 2A07 decode, unmodeled expansion drivers/analog decay, PPU scheduling and
hardware observations. DMC arbitration requires its selected timing owner;
cycle identity alone does not prove target identity.

For a complete logical viewport, select `ppu_viewport` with model
`frozen-viewport` and explicit `origin_x: 0..511`, `origin_y: 0..479`.
It requires the standard PPU/OAM profiles and holds mapper/VRAM/OAM fixed;
scroll reloads, read-triggered latch changes, physical borders and RGB are not
executed. Each global-height mode retains all 256×240 pixel-state references.
States report palette-index masks, exact per-cell/conservative composed six-bit
code masks, output layers and first-opaque/visible OAM contributor masks. Hex
masks are 64-bit strings; preserve them with BigInt when interpreting.
Nomination, opacity, back priority and PPUMASK clipping are separate: a hidden
back-priority nominee still blocks later sprites. Forced blanking uses `v`
palette addresses and grayscale. Source pages retain raw CHR bytes/offsets and
final RAM origins; nametable tile/attribute alternatives share a physical page.
These are conservative frozen-state projections, not observed frames or
independently selectable correlated inputs. Replay and continuation preserve
committed facts; hypothetical DMA budget frontiers do not paint future OAM.

For decoded final CHR pixels, select `ppu_pattern_table: 0|1` on those same
requests. `ppu_trace.pattern_table` retains 256 tiles with full/partial two-bit
pixel facts and pooled physical source pages. Non-bit-constrained alternatives
use canonical sorted `choices`, such as `[1,2]` (opaque despite no common bit),
`[0,3]` or any three distinct indices. Other sets use a number, partial mask/value
or null/all-four form. Decode low/high planes within one physical source before
joining banks; sprite rows preserve these sets through table/tile/flip choices.
Per-pixel alternatives can be correlated and are not independently selectable.
Resolve each block's source indices to ROM bytes/offsets, physical CHR RAM cells
in `ppu_trace.final.chr_ram`, Namco 163 `{kind:"ciram",address:0|1024}` pages in
`final.nametable`, or `{kind:"unknown",reason}` branches. CIRAM pages share
nametable storage and origins; never copy them to CHR RAM or discard an unknown
branch because another source is known. Common pixels do not identify an
uncertain bank. This static query performs no PPU reads or
latch changes and establishes no palette colors, tile usage or rendered screen.
Select `ppu_nametable: 0..3` to decode a final 32×30 background map and its 64
attribute bytes. Keep all physical `source_pages`: a number is a 1 KiB base in
`ppu_trace.final.nametable` with its memory origins; a ROM record is
`{kind:"rom",file_offset,bytes_hex}` with 1,024 original bytes or a null snapshot;
`{kind:"unknown",reason}` retains unqualified backing. MMC5 adds
`{kind:"mmc5-exram"}` referring to the committed mapper's unique `exram` store,
`{kind:"mmc5-fill",tile,attribute}` with raw register proofs and
`{kind:"mmc5-zero"}` for generated zero. Add tile/attribute offsets to the numeric
base, original ROM offset or ExRAM cell and use the same candidate page for both
bytes. Fill attributes replicate the raw low two bits across all quadrants.
ROM/fill/zero sources are not fabricated final CIRAM cells. Frozen viewport
`nametables[].source_pages` uses the same representation. Quadrant `choices` retain
exact possible subpalettes even when their common bits are unknown. Join complete
tile IDs through PPUCTRL-qualified `pattern_tables`, then palette indices through
`palettes[].cells` and `palette_cells`; raw/grayscale code proofs refer to final
palette storage origins. Pixel zero is transparent and uses the conventional
backdrop. These queries establish no scrolling, sprites, EXT/emphasis/RGB or
observed rendering.

Use `trace_nes_mapper_writes` to derive supported mapper transitions from explicitly
supplied ordered bus writes and a partial initial state. Missing selectors stay
unknown. MMC1 requires `preceded_by_cpu_write` for definite serial acceptance;
unknown timing is joined conservatively and reset writes always apply. Preserve
partial `{mask,value}` MMC1 PRG/CHR register proofs through continuation. Connected
bits alone can establish a physical window: 8 KiB CHR ignores D0, conventional
512 KiB PRG uses CHR D4, and SOROM/SXROM RAM uses its separate selector bits.
If possible PPU-selected outputs disagree, retain every compatible RAM origin
and keep the outer ROM half unresolved. Preserve
raw writes and their order; never invent a sequence from disassembly addresses
alone. Initial/final maps and every write step's `mapping` report PRG/CHR source
windows and mirroring, including unresolved banks and original file offsets.
Use the ordered step maps to follow intermediate switches. Pass the
returned nonempty `trace.nes_prg_views` to Ghidra for complete conditional PRG
contexts. A source digest does not authenticate execution of the supplied trace.
IRQ commands do not establish counter timing or interrupt assertion.

For MMC2/Mapper 9 and MMC4/Mapper 10, select complete static PRG contexts with
`nes_prg_views: [{mapper: 9, prg_bank: 2}]` (or mapper 10). The raw four-bit
selector is retained; use qualified addresses such as `NES_M9_P02:0x8000`.
Each context includes its fixed windows and vectors. Default bank 0 is only an
analysis assumption. The mapper-write/code-trace/exploration tools also accept
these mappers. For interleaved CHR read sources (including MMC1 serial commits and MMC3 inversion)
and MMC2/MMC4 CHR latches, use `trace_nes_mapper_events` with ordered
`cpu-write` and `ppu-read` events. Supply actual PPU bus addresses, not CPU $2007
accesses or guessed rendering reads. Preserve each pre-update `read_source`
(bank/source offset) and post-update state: triggering reads use the old bank.
Missing latches/registers remain unknown. CPU-only traces cannot establish that
no PPU reads intervened; event sequences are assumptions, not observed gameplay.

REA recognizes iNES/NES 2.0 cartridges and admits Mapper 0/1/2/3/4/5/7/9/10/11/16/19/21/22/23/24/25/26/32/33/34/65/66/67/68/69/71/73/75/76/87/159/180/206/232 on Linux/macOS.
Mapper 19 source/event states require `variant: "namco163"`. Three selected
8 KiB PRG windows plus a fixed final window retain exact sources; exported views
preserve the conventional board choice. Tagged 1 KiB pattern/nametable windows
distinguish CHR-ROM, CIRAM and unknown sources. A known source kind can retain a
null bank; unknown nametable banks do not prove mirroring. Four external RAM
protection regions require an explicit single-chip 8 KiB declaration; F800's
high nibble must be 4 for writes. Explicit `initial_irq.model: "namco163"` and
`namco163-cpu-cycle` events calculate the saturating 15-bit counter; reads do not
acknowledge.

With `initial_ppu.model: "ppu-memory"`, captured CHR ROM and optional
`nametable_layout:"ciram-2k"` support bus/CPU2007 reads, conditional writes and
frozen pattern/nametable/sprite/viewport queries. Keep `chr_ram_size:null` and
`chr_ram` empty. Null nametable layout requires empty backing and retains an
explicit unknown CIRAM alternative. Raw selectors E0–FF substitute CIRAM page
D0; E800 D6/D7 independently disable substitution for lower/upper pattern
tables, while nametable substitution is always enabled. CIRAM pattern pages
`{kind:"ciram",address:0|1024}` and numeric nametable pages reference the same
`final.nametable` values and origins. ROM pages retain authenticated bytes and
original offsets; ROM writes are ignored. Uncertain ROM/CIRAM destinations join
possible writes with prior cells/origins. Decode each physical source's paired
pattern planes and tile/attribute bytes before joining alternatives. CPU2007
buffers retain captured history across later mapping and memory changes;
resume mapper/PPU finals together and replay every committed event. Sprites and
viewport additionally require explicit OAM backing.

Definite raw F000=3F audio-debug graphics return only
`{kind:"unknown",reason:"namco163-audio-debug"}`; a possible selection keeps
normal sources plus that unknown branch. An external PPU write that may access
debug mode is unverified and clears retained CIRAM with
`invalidated_spaces:["nametable"]`, without guessing the electrical target.
Proven CPU palette-only writes still use internal palette storage. At 256 KiB
CHR capacity, normal pattern windows retain up to 258 sources and nametables up
to 226; possible debug adds one unknown to each. These queries supply no PPU
fetches, generated NMI, audio execution, physical timing or observed game frames.

Without explicit `chip_ram`, audio RAM ports retain raw writes only; IRQ reads
use the separate `initial_irq` model. The optional 128-byte chip RAM model tracks
reads, writes and pointer advancement; `increment_model` saturate/wrap is an
immutable assumption, omission joins both. `dma_reads: absent` is explicit;
unobserved DMA and active audio phase cells remain conservative. Source
`mapper_trace` uses ordered events with `mapper_event_range` per applied
instruction; replay with `trace_nes_mapper_events`, including NMOS indexed/NOP
dummy reads. Visible 4014 OAM-DMA requests remain pending until a qualifying CPU
read; a replacement request supersedes the earlier page. Source opcode fetches
drain requests before the next applied instruction, and pages 48–4F advance the
port through 256 reads. Chip-RAM request tracking alone derives no sprite data
or implicit IRQ clocks. Attempted reads at unapplied frontiers commit no events.
IRQ port reads require `initial_irq.model: namco163`; sound execution remains
unknown, and mislabeled Namco 175/340 boards require another model. See the
[Namco 163 register reference](https://www.nesdev.org/wiki/INES_Mapper_019) for
the conventional bank/substitution and debug-mode rules.
Open the ROM with Ghidra, then use `inspect_native_load_image` to verify original
source identity, all static PRG bank views, mirrors and per-view vector entries.
Use the returned space-qualified addresses, such as `NES_PRG_B001:0x8000`,
throughout analysis, byte reads and file-offset lookup. Alternative views are
not simultaneous mappings or observed power-on state. UxROM's fixed bank may
reference an unresolved switchable window; never substitute bank 0. Add an
explicit qualified entry through `REA_GHIDRA_SEED_FILE` when needed. Keep CHR,
trainer and RAM declarations distinct from executable CPU bytes.
For MMC1/MMC3, pass `nes_prg_views` to `open_binary` or `--nes-prg-views` to the
native CLI with complete PRG mode/register states. Keep each returned context's
space-qualified address throughout analysis. All windows, including fixed banks,
belong to that same state; function addresses cannot be merged across states.
Omitted selections are labeled `default-assumption`, not observed reset state.
The array is an unordered set of alternatives, not an execution timeline.
Only selected contexts are analyzed; CHR switching, IRQ timing and mapper-write
transitions remain unknown. Nonstandard wiring and other mappers are rejected.
Generic 6502 pseudocode does not establish NES CPU quirks, hardware behavior or
complete recovery of a game's rules. Use original file offsets to anchor claims.

MMC5 uses `mapper: 5`, four `prg_mode` variants and mode-specific raw bank fields
(`bank_8000`, `bank_a000`, `bank_c000`, `bank_e000`). Ghidra maps only the selected
ROM windows; an upper RAM destination is not ROM merely because it is above
`$8000`. For source tracing, use five `prg_banks` bytes for `$5113–$5117` and an
explicit `ram_wiring` matching NES 2.0 capacity. RAM bytes use canonical
`$6000–$7FFF` coordinates and physical bank identities, even when accessed through
an upper CPU window. A `mmc5-window` origin preserves all possible ROM/RAM
sources; no open-bus byte is guessed. MMC5 multiplier reads at `$5205/$5206`
retain current factor values and earlier writers. Sparse `initial.exram` cells
use decimal offsets `0..1023`; CPU modes 2/3 support read/write versus readonly
storage. Modes 0/1 read open bus; their writes stay unknown without a proven
in-frame fact from the explicit event IRQ model. `mmc5-multiply` and `mmc5-exram` origins distinguish these sources
from PRG RAM. CPU `register_bits` preserves partial A/X/Y/SP values across loads,
operations, transfers, stores and snapshot continuation; unknown overwrites clear
the earlier proof. MMC5 CHR A/B windows retain `chr_bank_modes` and
`chr_bank_upper` per raw register write; changing `chr_mode` or `chr_upper` never
rescales previous writes. Missing write-time modes and undocumented latch bits
remain unknown. `ppu_control` and `ppu_mask` are the exact `$2000/$2001` MMC5 snoops, excluding mirrors. Rendering bank-set selection needs a proven `$2001` D3/D4 enable; an unknown or disabled gate joins possible shared sets.
Use `mmc5_fetch: sprite/background/ppudata` on PPU-read events only when the
rendering role or non-rendering PPUDATA access is supplied evidence; ordinary
addresses do not classify a fetch. Ordinary pattern event reads use a full authenticated
CHR ROM snapshot: retain every `mmc5.rom_sources.file_offsets` entry and any
common `value`/`known_bits`. Equal bytes across possible banks do not identify
the bank; an ambiguous mapping retains null `bank`/`file_offset` and counts in
`unknown_pattern_reads`. An unresolved rendering context or CHR RAM has an
explicit unresolved reason, not an empty proof of absence. Nametable sources include CIRAM, ExRAM,
fill and constant zero. Under `initial_ppu.model: "ppu-memory"`, explicit
`ciram-2k` backing retains actual CIRAM cells; selected ExRAM in modes 0/1 uses
the same mapper-owned cells as CPU access. Conditional external writes join
old/new bits while retaining the earlier source, and ROM writes are ignored.
Bare PPU events still leave CIRAM bytes unobserved. Select optional `initial.ppu.model:
mmc5-background` for qualified tile/attribute/low/high sequences. Supply
`pin92_high` and CL/SL `split_wiring` only as explicit assumptions; missing
facts join alternatives. Background nametable-data reads can carry `mmc5_tile`
screen `column` and `line: current/next`, including prefetches. `mmc5-render-frame`
loads held split Y from current 5201; `mmc5-render-line` advances it independently
of IRQ clocks. 5201 writes do not reload the held counter. Extended attributes
capture ExRAM at the attribute fetch and use live 5130 for pattern banks; split
takes priority, reads its own ExRAM tile/quadrant cells and uses live 5202.
Retain captured source facts and all ROM offsets (up to the format-derived
2816 union), including unresolved ordinary/override alternatives. Missing or
incompatible fetches report `mmc5.rendering.reason`; never reuse stale latches.
With the retained PPU profile, these qualified ordered extended/split events use
CIRAM/ExRAM byte sources through the existing pipeline. `ppu_pattern_table` leaves the role unspecified,
`ppu_sprites` qualifies a static sprite query, and nametable/viewport selections
qualify background. Query qualification does not establish observed fetch
recognition. MMC5 viewport `chr_blocks[].query_role` separates background/sprite
blocks and caches at the same PPU address. Pools retain all 1024 admitted ROM
pages plus one explicit unresolved rendering alternative. For per-row extended/split
projection, select `ppu_mmc5_background.nametable` and/or `.viewport` alongside
the corresponding facet. Supply `first_screen_column` for the first logical tile
intersecting the left edge and `split_y_at_origin` for the first query pixel row.
Viewport fine X places the first partial tile; atlas addresses do not establish
screen columns. The frozen row model advances the qualified counter coordinates
with the 239/255 wrap rule without advancing device state. Shared source pools
retain tile, attribute, CHR and palette correlation, including aliased ExRAM
cells and CL/SL fine-Y alternatives. Per-row facts own effective palettes;
ordinary 64-attribute quadrant summaries cannot describe every extended tile.
Omitted qualifications retain unresolved overrides. Never apply a historical
active tile or held split counter to an entire page or viewport.
Without the ordered model, rendering overrides stay unresolved. Automatic fetch/frame
classification, CHR RAM contents, PCM/audio/timer IRQs and sound remain unknown. For event analysis,
select `initial_irq.model: mmc5` explicitly; omitted counter/flag/filter facts stay
unknown. Three identical 2xxx reads arm the detector and the following PPU read
clocks it. Only explicit `mmc5-cpu-cycle` events advance the idle M2 phase. A
`cpu-read` at 5204 returns pre-acknowledgement D7/D6 and clears pending; lower
bits remain unknown. Exact FFFA/B and qualified 2002 D7 reset frame state. Use
`ppu_status` only at exact 2002 to supply the caller bus proof. `mmc5-reset`
disables enable and establishes documented PRG/protection/ExRAM/CHR-upper/split
reset bits while retaining captured CHR latches and storage. `exram_written`
becomes false and post-reset CPU access is unverified until an exact 5104 write;
initial mode-3 reads need a true prior-write fact. No power-on image
is invented; unconfirmed DMA reset joins
outcomes. Snapshot continuation needs both mapper state and IRQ state. This is a
conventional stable scanline contribution, not CPU delivery or transient timing.

## Native memory and source evidence

Use `read_bytes` for initialized analysis memory and `address_to_file_offset` to
anchor one observed address to original file bytes. Loader fixups can change a
word; a source offset does not imply byte equality. Complete function body ranges
use inclusive ends and can contain gaps. Do not treat the enclosing span as code.
For packed targets, retain the original and separately derived artifact identities;
decompiling an unpacking stub does not recover the unpacked program.

When reading Objective-C dispatch metadata, distinguish class implementation
methods from protocol requirements: class methods report null requirement
flags, while decoded protocol declarations retain required and optional facts.
Property attributes remain raw name/value tokens; use the property's
`atomicity` field for the decoded `N` marker or the default atomic behavior.
Null class/meta flags, ivar counts, atomicity, or read-only values mean the
selected provider did not establish that fact. Symbol names alone do not prove
that a class is a root class or has no ivars.

## Managed PE/CLI

Start with `inspect_managed_artifact`. REA's canonical managed inspection is
execution-free: do not claim it loaded, reflected, executed, or resolved the
assembly. Keep managed/native boundaries and unavailable reconstruction facts
explicit. A bring-your-own reconstruction oracle is separate from the canonical
parser and must not become an implicit setup dependency.

### .NET NativeAOT

NativeAOT binaries contain native machine code, so ordinary CIL decompilers
cannot recover the original method bodies. When managed metadata/CIL is absent,
classify that as a native-analysis route rather than claiming source recovery.
Open the native image with the selected deep provider and inspect functions,
strings, calls, and references; describe decompiler output as pseudocode and
inference.

NativeAOT images can be PE/COFF, ELF, or Mach-O executables and shared
libraries. Use file bytes and loader metadata rather than suffixes to identify
them. For packaged apps, inventory/extract with REA's artifact tools and retain
the exact contained image identity. PDB, ELF debug, or dSYM sidecars are
additional evidence only when the provider accepts and matches them.

For deeper type recovery, the optional third-party
[Ghidra NativeAOT analyzer](https://github.com/Washi1337/ghidra-nativeaot)
rehydrates ReadyToRun metadata and can recover method tables, type relationships,
frozen objects, and strings. This is a Ghidra extension with its own install and
interactive workflow; it is not currently part of REA's managed parser or
headless Ghidra bridge. Treat its annotations as analysis evidence, retain the
binary identity, and do not present recovered types as original source. Header
discovery may require a symbol or analyst identification of the ReadyToRun
header, depending on the binary and analyzer version.

## Packages and extraction

Use `inspect_artifact` for application bundles, archives, ZIP/APK/IPA/MSIX/AppX,
ASAR, or DMG inputs when the artifact graph and findings help answer the
question. It returns the complete artifact graph inline. Cite graph manifest
IDs when using them.

For an IPA or a macOS `.app`, ZIP, or DMG, pass the inventory Evidence to
`project_apple_application_graph`. It reports application roots and nested
bundles by path convention: app extensions, XPC services, frameworks, login
items, system and driver extensions, and plug-ins. It also lists privileged
helpers, launchd plists, symlinks, and each bundle's `info_plist_path` and
executable candidates. Roles are path conventions, not parsed plists; read the
listed plists with `inspect_plist`.

After `open_binary` on a `.app` or Mach-O, use `trace_dylib_resolution` to see
which file each `@rpath`, `@loader_path` and `@executable_path` load reaches for
every executable in the bundle. It also lists missing or weak loads and earlier
`@rpath` candidates that are absent. Narrow large bundles with `roots` or
`architecture`. System paths stay undetermined because the dyld shared cache
provides them.

Use `extract_artifact` when materialized files are needed. It takes no arguments
and materializes all regular files into a fresh temporary directory chosen by
REA. Symlinks and encrypted entries are inventory facts, not extractable files.
The result reports the materialized directory; callers do not choose the
destination. No separate permission grant is needed.

Native DMG traversal automatically uses a read-only mount on supported macOS
hosts, with an owned temporary mount directory and cleanup. It needs no approval
flag. Unsupported hosts or mount failures remain explicit limitations; do not
claim child inventory when only root identity is available. Extraction is a
separate filesystem-writing operation.

For headerless DOS COM, explicitly open with `format: "dos-com"` (CLI
`--target-format dos-com`). Inspect the load image before trusting function
analysis: the entry is `0x10100`, file offset zero, with imposed real-mode segment
context. PSP/stack/device state remains unmodeled. See [DOS guide](https://github.com/morluto/rea/blob/main/docs/ghidra-dos.md).

### Function annotations in Ghidra

Use `annotate_native_function` for one function name and/or entry comments, with at least one explicit change. Review its annotation readback and refreshed dossier inline. Changes are atomic and session-scoped; empty comments clear them, omitted fields preserve them. Later MCP calls observe edits until close. CLI `annotate-native-function` returns the updated analysis before discarding the session. Original executable bytes are unchanged; edits invalidate immutable snapshots. Windows P0 does not admit database mutations. For naming only, `set_address_name` / `set_addresses_names` also work with Ghidra: they name function entries or data addresses (primary labels) and return compact per-address success booleans instead of a dossier.

## Offline PE resource inventory

Use `inspect_pe_resources` with an absolute `path`, or
`rea inspect-pe-resources ./selected.exe --json`, for portable PE32/PE32+
resource inspection without opening a native target. Preserve returned Evidence:
type/name/language IDs and UTF-16 names, original directory/data/payload ranges,
code pages, payload hashes and static icon-group references. Same-language icon
resolution is explicit; missing references and size mismatch remain visible.
Other payloads are opaque, and this operation does not decode images or simulate
Windows resource loading. Consult the budgets and supported tree profile in
[offline binary diagnostics](https://github.com/morluto/rea/blob/main/docs/binary-diagnostics.md).

NROM (Mapper 0) also supports `trace_nes_code`, `explore_nes_code` and
`trace_nes_mapper_writes` with `initial: { "mapper": 0 }`. Its fixed windows
need no `nes_prg_views`; an empty view list does not mean unknown NROM mapping.

CNROM (Mapper 3) source tracing accepts `initial: { "mapper": 3 }`, resolves
AND bus conflicts using the ROM write-address byte when submapper 2 is declared,
and joins conflict/no-conflict possibilities when unspecified. Supplied-write
traces use the same authenticated ROM snapshot to resolve the bus byte; unknown
board wiring can still leave the CHR bank unknown.

UxROM (Mapper 2) supports source tracing, branch exploration and supplied writes
with `initial: { "mapper": 2 }`. Bus conflicts use the pre-write mapped byte.
The lower 16 KiB window switches; the last bank remains fixed. Complete UxROM states export `nes_prg_views` with `{ "mapper": 2, "prg_bank": n }`;
selected Ghidra contexts retain both switchable and fixed windows. Omitting
views preserves the existing independent candidate-bank layout.

AxROM (Mapper 7) traces 32 KiB PRG switching and bit-4 single-screen mirroring.
Use `initial: { "mapper": 7, "prg_bank": n }` and preserve unknown board wiring.
Complete states export `{ "mapper": 7, "prg_bank": n }` in `nes_prg_views`.

GxROM (Mapper 66) traces joint PRG/CHR writes with conventional AND bus conflicts.
Use `initial: { "mapper": 66, "prg_bank": n }`; complete states export matching
`nes_prg_views` for full 32 KiB Ghidra contexts. CHR offsets stay source-backed.

Mapper 180 (inverted UNROM) fixes bank 0 at `$8000` and switches `$C000` with
AND bus conflicts. Use `{mapper: 180, prg_bank: 0..7}` contexts, and do not assume
the reset-vector bank. Source tracing needs a known selector or explicit entry.

For conditional MMC3 IRQ analysis, `trace_nes_mapper_events` accepts
`initial_irq` (explicit `sharp`/`nec`/`mc-acc` model, unknown-by-default counter/flags)
and `mmc3-irq-clock` events qualified externally after A12 filtering. Retain both
mapper state and IRQ state when resuming. Alternatively supply ordered `ppu-a12` levels and `cpu-m2-fall` edges to derive
the conventional three-M2-low filter. `initial_irq.a12_filter` retains possible
phases; `irq_clock: null` means supplied history cannot decide. Ordinary PPU
reads never imply clocks;
The `mc-acc` model retains `mcacc_prescaler` phase/level possibilities and clocks
on falling A12 pulses 1, 9, 17 after C001 resets the phase. M2 edges do not
advance it. Silicon reload glitches and CPU IRQ delivery remain unsupported.

Use `entry: "nmi"` or `entry: "irq"` in `trace_nes_code`/`explore_nes_code`
to analyze a handler through its source-resolved vector. `entry_vector` preserves
both original vector bytes and file offsets. These are entry selectors, not
interrupt delivery: CPU flags and SP remain caller-selected, no frame is pushed,
and an RTI with an unknown saved address stops explicitly.

For NES routines requiring preexisting internal RAM or an RTI frame, provide
`initial_ram: [{address: 509, value: 36}, ...]` to `trace_nes_code` or
`explore_nes_code`. Use unique physical addresses 0..2047, not CPU mirror
aliases. Omitted bytes remain unknown. Treat these as caller assumptions;
initial RAM instruction origins use `initial_ram_index` instead of fabricated
instruction writers. Derived writes replace the earlier origin. This does not
initialize cartridge RAM or deliver an interrupt.

Use `initial_prg_ram: [{bank: 0, address: 24576, value: 85}, ...]` for assumed
physical cartridge storage on modeled boards. Pairs must be unique and canonical;
NROM mirrors and MMC6 aliases are not separate storage. Data can be supplied for
currently unselected banks, but reads still obey permissions and unknown-bank
agreement. Instruction origins use `initial_prg_ram_index` plus bank/address.
Unsupported wiring or out-of-layout locations stop as `unsupported`, never a
heuristic RAM layout. Save-file containers are not automatically decoded.

Inspect `data_reads` on NES instructions and stop frontiers to explain operand,
pointer and stack dependencies. Follow ROM offsets or RAM/mapper origins; each
single-byte read uses origin `byte_index: 0`. Null address differs from a known
address with unknown value. These are semantic source reads, not CPU bus cycles;
full bus timing and unmodeled I/O side effects remain unknown. Explicit Namco chip RAM includes relevant indexed/NOP device reads in ordered mapper events. Stopped
RTI/RTS can report unresolved reads without applying the frame.

For an explicitly assumed already-accepted interrupt, use
`entry: {accepted_interrupt: "nmi" | "irq", return_address: <exact resumed PC>}`.
Known SP/vector produce `entry_interrupt` with three stack writes and after-state;
frame byte origins use `entry_interrupt_write_index`, not an instruction writer.
Unknown SP/vector stops before applying entry. Current I is saved before setting
it, but does not establish acceptance: polling, signal timing and nested delivery
are not inferred. Plain string vector selectors retain their frame-free behavior.

Saved NES status bytes may have `value: null` plus `known_bits: {mask, value}`
on writes and data reads. Only masked bits are proven. PLP/RTI restore those
flags individually. BIT uses proven operand bits for N/V and combines them with
the accumulator to derive Z when possible; unresolved bits stay unknown. Do not
interpret the partial value as a complete byte.
Unknown overwrites invalidate this proof. Ordinary arithmetic and instruction
fetches still require complete bytes.

For MMC1, `prg_bank` can be a number, null or `{mask,value}` over four bits
(mask 1–15). Retain partial serial commits when unused ROM address bits are
unknown. Modes 0/1 ignore bit 0; modes 2/3 need all connected switchable-bank
bits. Follow the per-window mapping and original per-byte offsets, including
instructions across window boundaries. A partial selector does not establish
a complete static `nes_prg_views` state. Preserve it when replaying or resuming.

For VRC2b (Mapper 23, NES 2.0 submapper 3), a one-bit Microwire loopback is
modeled only under explicit `initial.latch_present: true` with no declared
PRG RAM/NVRAM. Use board evidence or a clearly stated caller assumption;
do not select the circuit merely to get past an unknown branch. Omitted wiring
and initial latch value remain unknown. Reads at 6000–6FFF prove only D0;
retain the null complete byte, `known_bits` and `vrc2-microwire-latch` mapper
origin with its initial-state or earlier instruction/write identity. Upper
open-bus bits, EEPROM protocols and 7000–7FFF contents are not inferred.

VRC2c (Mapper 25, NES 2.0 submapper 3) admits one explicitly declared 8 KiB
PRG RAM/NVRAM chip at 6000–7FFF. Preserve full-byte RAM writer or initial-input
origins and physical bank 0. PRG, CHR and mirroring writes leave this unbanked
storage intact. Other capacities, mixed chips, unwritten/save bytes and other
VRC2 board RAM wiring remain unknown; a persistence flag or trainer does not
provide initial contents.

VRC4 uses explicit NES 2.0 submapper 1/2 for Mapper 21/23/25 or a matching
legacy/submapper-0 `wiring` assumption, and requires
`variant: "vrc4"` in mapper state and complete PRG views. The header owns the
six possible register address-line arrangements. PRG mode swaps P0 between
8000/C000, P1 stays at A000, and the last bank stays at E000. Eight split CHR
selectors use nine bits. Retain partial raw bytes and conditional per-window
sources. Mapper 23/25 submapper 3 remains VRC2 without this variant; never apply
VRC4 one-screen mirroring, swap mode or IRQ semantics to it. IRQ register/enable
facts do not establish clocks, counters or CPU interrupt delivery; unselected PRG RAM wiring and
external-select hardware remain unmodeled.

For VRC4 IRQ calculations, select `initial_irq: {model: "vrc4"}` and supply
ordered `vrc-cpu-cycle` events separately from writes/PPU reads. Scanline mode
uses a 341/3 countdown (114/114/113 CPU-cycle intervals); cycle mode clocks each
enabled cycle. The conventional model resets counter/phase when control enables
counting, retains them for disabled control and acknowledge, and clears the
asserted line on control/acknowledge. Retain partial counter proofs and possible
prescaler phases; bypass-mode physical phase remains unknown. Resume both mapper
and IRQ snapshots. Mixed MMC3 clocks or VRC2 states are unsupported. An asserted
IRQ does not establish CPU acceptance or real-chip timing.

For VRC4 cartridge RAM, explicitly select `initial.prg_ram_wiring` from board
evidence or a stated assumption. `internal-2k` requires one declared 2 KiB RAM
or NVRAM chip and decodes 6000–6FFF with 6800–6FFF mirroring 6000–67FF.
`external-8k` requires one 8 KiB chip and assumes full 6000–7FFF decoding.
Both obey internal register 9002 D0 independently of PRG swap D1. Omitted wiring,
unsupported capacities and unprovided bytes do not establish contents. Seed only
canonical physical addresses and bank 0; retain per-byte RAM writer/input origins,
including across mirrors. Disabled reads are unknown, disabled writes preserve
prior storage, and re-enable restores those facts. Register-only/event traces do
not reconstruct RAM contents; use source tracing to follow copied RAM code.

For unchanged legacy iNES or NES 2.0 submapper-0 VRC images, select immutable
`initial.wiring` only from board evidence or an explicitly stated assumption:
Mapper 22 `vrc2a`, Mapper 23 `vrc2b/vrc4e/vrc4f`, Mapper 25
`vrc2c/vrc4b/vrc4d`, Mapper 21 `vrc4a/vrc4c`. VRC4 still requires
`variant: "vrc4"`; VRC2 omits it. A selection cannot override a conflicting
explicit mapper/submapper. Keep original header bytes, SHA-256 and offsets;
never patch a header to make admission succeed. Exported PRG views retain wiring
and can be supplied to Ghidra; all views must carry the same choice. Their address
spaces include the wiring suffix. Header-only cartridge inspection can remain
unmodeled while the conditional trace is derived. Wiring selection does not
initialize RAM or establish runtime/hardware compatibility.

VRC6/Mapper 24 and 26 use natural/swapped A0/A1 ports respectively, without
mixing VRC2/VRC4 wiring choices. PRG state `prg_bank_16k`/`prg_bank_8k` maps
[P*2,P*2+1,Q,last]; complete views preserve both selectors in one Ghidra context.
B003 `control` covers all CHR modes and D5 paired/duplicated pages, D4 CIRAM versus
ROM nametables, and independent D7 WRAM enable. Preserve `nametable_windows`
source/page/offset facts, including 3000–3EFF mirrors. Without `initial_ppu`,
these remain metadata and CIRAM bytes are unobserved. With `ppu-memory`, keep
`chr_ram_size:null` and empty CHR RAM, and select `nametable_layout:"ciram-2k"`
for retained CIRAM cells or null/empty backing for explicit unknown branches.
ROM pattern/nametable sources remain available with either choice. Do not drop
an unqualified CIRAM branch when another ROM alternative is known; joined
buffer facts must hold across all candidates. Do not invent palette contents or
infer CPU 2007 activity from supplied external PPU bus reads.

Mixed/unknown control bits retain full electrical source candidates after A10
forcing and physical-capacity masking; window summaries never choose a guessed
bank. ROM writes are ignored. Mixed ROM/CIRAM writes join the possible CIRAM
update with unchanged memory and preserve its prior origin; a unique proven
CIRAM destination is written normally. CPU 2007 returns its old buffer before
capturing the new ROM/memory/unknown sources. Later mapping or RAM changes do
not rewrite those captured values/origins. Resume mapper/PPU finals together
and retain ordered replay events. Palette overlays and external 3Fxx underlays
remain distinct.

Pattern, nametable, sprite and frozen viewport queries reuse these sources;
sprite/viewport still requires qualified OAM. Keep every compatible numeric
CIRAM page, original-offset ROM snapshot or explicit unknown source. One logical
nametable can retain 256 ROM+2 CIRAM pages at maximum admitted CHR capacity;
pair tile and attribute facts within the same page. Common byte/pixel proofs
do not identify a unique source, and selector histories can be correlated.
Frozen queries advance no reads, buffers, mapper/IRQ clocks or event indices;
fetch scheduling, generated NMI, physical frames and silicon timing stay unknown.
One explicit NES 2.0 single 8 KiB RAM/NVRAM chip supports path-local storage and
seeded/copied RAM code; legacy capacity remains unknown. Keep exact RAM origins
when code changes both PRG windows or crosses BFFF/C000. Explicit IRQ model vrc6
uses full-byte F000 latch and shared conventional VRC timing under separately
supplied vrc-cpu-cycle events. Raw audio register facts are not a waveform or
elapsed-time observation. Alternate 512 KiB CHR PCBs and extra nametable RAM
require separate profiles.

Bandai Mapper 16 requires explicit `variant: "fcg"` or `"lz93d50"` in mapper
state/views, matching NES 2.0 submapper 4/5. A choice can disambiguate an unchanged
legacy/submapper-0 header; it cannot override a conflicting declaration. Mapper
159 identifies LZ93D50/X24C01 separately. Preserve the switchable lower 16 KiB
and fixed final upper PRG window together, eight 1 KiB CHR ROM selectors, and
original per-byte offsets across BFFF/C000. FCG-1/2 decodes only 6000–7FFF writes
and writes IRQ counter bytes directly; LZ93D50 decodes only 8000–FFFF writes and
reloads counter bytes from latches on any control write. Explicit event IRQ
models `bandai-fcg`/`bandai-lz93d50` use separately supplied `bandai-cpu-cycle`
events; writes and instruction counts do not supply cycles. `counter_low` and
`counter_high` retain partial byte proofs. Old zero underflows to FFFF and latches
assertion until a control write. Raw `eeprom_control` values alone do not prove serial
transactions, EEPROM contents or completed writes. Optional `initial.eeprom`
selects Xicor `x24c01` (four-byte pages) or `x24c02` with required `page_size`
4/16. Treat initial control pins, phase, readiness and sparse byte values as
caller assumptions. D4 reads preserve a `bandai-eeprom` mapper origin, exact
control writer and initial EEPROM byte indices; other bus bits stay unknown.
STOP stages a busy write, and only a caller-supplied `eeprom-write-complete`
event commits its page buffer. No CPU/IRQ cycles or polling loop imply elapsed
write time. Continue with the full returned mapper state, including serial
phase, pointer, bit index and pending writes. EEPROM NVRAM is not CPU PRG
RAM and cannot be seeded through `initial_prg_ram`.

Mapper 69 uses explicit `variant: "fme7"`, `"5a"` or `"5b"` in source state
and exported views. FME-7 admits six bank bits, 5A/5B five; preserve chip choices
without rewriting the header. The lower 6000–7FFF ROM/RAM window has a separate
`lower_window` source/bank/offset/permission report. NES 2.0 single-chip capacity
and explicit `prg_ram_enable: "register-bit7"|"ungated"` are distinct assumptions;
standard 2/32/512 KiB SRAM has no positive-CE input. Unknown gate rules stay
unknown. Keep canonical 2 KiB mirrors, all possible physical bank origins and
mixed `fme7-window` ROM/RAM source candidates when common bytes prove a read.
Never substitute a RAM byte for an unresolved ROM/RAM mux. Complete native views
retain three PRG selectors and a tagged ROM-bank/RAM lower-window choice, while
RAM contents remain outside Ghidra import. IRQ model `fme7` uses explicit
`fme7-cpu-cycle` events, separate count/IRQ enables, direct low/high counter
writes and control acknowledgement; no instruction count or PPU read implies
clocks. Raw 5B audio register facts do not establish waveform playback.

Mapper 65/H3001 uses two PRG selectors and `$9000.D7` to swap the
`$8000/$C000` windows. `$C000` writes do not select a third bank. `$9001.D6`
has priority for one-screen A, otherwise D7 selects H/V. Preserve raw register
bytes, per-window source offsets and incomplete selector proofs. Eight 1 KiB
CHR windows and explicitly declared NES 2.0 single-chip 8 KiB PRG RAM/NVRAM
share source/write/event workflows. Static views retain mapper/prg_mode and
prg_bank_0/1. Optional IRQ model h3001 uses h3001-cpu-cycle events and separate
effective enable; terminal auto-disable does not rewrite raw irq_control.
zero_behavior wrap/pause/assert is a conditional reference choice, and omission
joins the unresolved zero-start cases. Do not label these choices as hardware
observations. See the H3001 section of docs/ghidra-nes.md for exact scope.

Mapper 67/Sunsoft 3 has one selected 16 KiB PRG window and a fixed final window,
four 2 KiB CHR ROM selectors, and E800 low-two-bit V/H/A/B mirroring. Preserve
raw F800 D4 as a separate output latch; it is not a fifth PRG bank bit. IRQ ACK
uses address&8800==8000; C800/D800 do not ACK. Raw irq_data/irq_control stay
separate from initial_irq model sunsoft3's live counter, next_write high/low,
effective enabled and asserted. Any D800 write resets the next write to high;
C800 alternates writes to the current high/low half. Qualified sunsoft3-cpu-cycle
edges trigger only on old-zero underflow and stop counting. Source/replay clocks
use the recorded subsequent-edge order with external IRQ input inactive; do not
claim observed physical IRQ timing. NES2 single declared 8 KiB RAM/NVRAM qualifies
fixed 6000–7FFF wiring, while legacy storage stays unknown. See docs/ghidra-nes.md.

Mapper 68/Sunsoft 4 requires immutable `variant:"normal"` in raw states and
complete PRG views. NES 2.0 submapper 0 qualifies normal wiring; submapper 1
Dual Cartridge System is unsupported even with that choice. Legacy PRG at or
below 128 KiB requires an explicit normal state/view, since size does not identify
the board. A legacy 256 KiB image defaults to normal only as a capacity-based
interpretation exceeding the documented Dual Cartridge System internal maximum;
preserve the original header and label the derivation, not physical observation.
See [NESdev's submapper definitions](https://www.nesdev.org/wiki/NES_2.0_submappers#068:_Sunsoft_4).

Normal PRG supports power-of-two 16–256 KiB: F000 D3:D0 selects lower 16 KiB,
and the upper window uses the final internal bank (bank 15 at maximum capacity).
One 16 KiB bank aliases both windows. A complete view
`{mapper:68,variant:"normal",prg_bank:9}` requires all four logical selector bits
even if smaller storage aliases them. Preserve raw `prg_bank`, four `chr_banks`,
two `nametable_banks` and `control`, including null/partial proofs and unused bits.
8000–B000 each selects a 2 KiB CHR bank through low seven bits (0–127); supported
CHR ROM is power-of-two 8–256 KiB. C000/D000 select 1 KiB ROM nametables by
forcing bit 7 above the low seven bits, then masking physical capacity. E000 D4
selects CIRAM/ROM; low two bits choose V/H/one-screen A/B in either source mode.
All ports have 4 KiB aliases. Follow the [Mapper 68 specification](https://www.nesdev.org/wiki/INES_Mapper_068)
and [Naruko's cartridge investigation](https://na6ko.hatenadiary.jp/entry/20130119/p1).

F000 D4 gates both read/write permission on one explicitly declared NES 2.0
8 KiB RAM/NVRAM chip at 6000–7FFF; unknown D4 keeps permission uncertain.
Legacy RAM remains unknown, including battery-bearing headers. ROM nametable
writes are ignored; uncertain CIRAM/ROM mux writes join possible CIRAM updates
with unchanged memory and retain prior origins. Keep an explicit unknown CIRAM
source when its backing is unqualified; a known ROM alternative alone cannot
prove a PPUDATA buffer byte. CPU 2007 returns the old buffer before filling it
from the selected ROM page, preserving original offsets through later reads.
With 256 KiB CHR and raw C000=5, logical page 0 in ROM/vertical mode begins at
`chrRom.offset + 133*1024`; tile and attribute data share that ROM page in
`ppu_nametable` and `ppu_viewport`. Continue with committed mapper/PPU finals.
No CHR RAM, four-screen, external option ROM, licensing timer, IRQ, reset state,
physical timing or game compatibility is inferred. See the Sunsoft 4 normal
section of docs/ghidra-nes.md for complete request examples and scope.

Mapper 73/VRC3 supports power-of-two PRG 16–128 KiB, fixed 8 KiB CHR RAM and
hardwired header H/V routing. F000 low three bits select lower 16 KiB PRG; the
upper window is the final bank (bank 7 at maximum capacity). One 16 KiB ROM
aliases both windows. Complete views `{mapper:73,prg_bank:6}` need all three
logical bits, independent of smaller physical capacity; no variant is accepted.
NES 2.0 submapper 0 requires no CHR ROM and one 8 KiB CHR RAM/NVRAM chip;
optional PRG storage is one fixed 8 KiB RAM/NVRAM chip at 6000–7FFF with
unconditional read/write permission. Other sizes, mixed chips, four-screen and
nonzero submappers need other profiles. Legacy RAM remains unknown; explicit
`initial_ppu.chr_ram_size: 8192` qualifies backing without rewriting header facts.
Without the PPU model, pattern reads retain fixed bank 0/null file offset with
`chr-ram-unobserved`, without byte contents. Explicit backing plus supplied
memory facts or traced uploads establishes values and origins.

Preserve raw `prg_bank`, `irq_latch_nibbles[4]` and `irq_control` byte proofs, including
unused high bits. 8000/9000/A000/B000 write low-to-high latch nibbles through
D3:D0 without loading the running counter. C000 M/E/A are D2/D1/D0; all ports
have 4 KiB aliases. D000 has no raw data latch; E000 is ignored. There are no
bus conflicts or expansion-audio registers. See the [NESdev VRC3 reference](https://www.nesdev.org/wiki/VRC3).

Optional `initial_irq` model `vrc3` separately owns `counter_low`/`counter_high`,
effective `enabled` and `asserted`; omitted facts stay unknown. Qualified
`vrc3-cpu-cycle` increments all 16 bits when M=0, or only the low 8 bits when
M=1. Overflow asserts/reloads and keeps enabled. Eight-bit overflow reloads only
low and preserves high; 16-bit overflow reloads both. Every C000 write ACKs and
applies E; E=1 reloads all 16 bits
even in 8-bit mode. D000 ACKs and copies retained A into effective enable with
no reload. Raw E=0 with effective `enabled: true` is valid after A=1 ACK; never reconstruct
that independent history from raw E on continuation. Unknown mode, enable and
nibbles retain common partial facts. VRC4/VRC6 scanline prescaling does not apply.
Supplied writes/reads do not imply clocks. Source `initial_cpu_bus` plus `initial_irq`
records the write before a separate subsequent cartridge edge, including selected
DMA stalls; physical phase and CPU interrupt acceptance are not established.
Replay committed events and resume mapper/IRQ/bus/device finals together, keeping
hypothetical frontiers separate. See the VRC3 section of docs/ghidra-nes.md for
CLI request examples. No reset, physical timing or commercial-ROM claim is
provided by this conditional profile.

Mapper 76 uses documented Namco 109/3446 wiring: raw bank_select plus eight raw
banks, even/odd 8000–9FFF selection/data ports, fixed PRG/CHR modes and hardwired
header H/V mirroring. R6/R7 low four bits select two 8 KiB PRG windows before
the fixed final pair; R2–R5 low six bits select four independent 2 KiB CHR
windows, while R0/R1 remain retained without windows. A 16 KiB PRG image may
physically alias selected/fixed banks, but a complete view `{mapper:76,r6,r7}`
still requires every low-four-bit logical selector fact. The same rule applies
to normal Mapper 206 views; never fill unknown logical bits from a smaller ROM's
physical mask. Preserve partial raw state across continuation. No RAM, IRQ,
four-screen, CHR RAM or nonzero-submapper profile is provided. The documented
Namco 109 erratum exemption does not qualify other Mapper 206 chips or clones.

Mapper 78 requires immutable `variant:"cosmo-carrier"` or `variant:"holy-diver"`
in raw states and complete PRG views. NES 2.0 submapper 1 selects Cosmo Carrier,
3 selects Holy Diver; conflicting choices, deprecated submapper 2 and other
submappers are rejected. Legacy/submapper-0 images need an explicit choice;
never infer it from filenames, hashes or the historical alternative-nametable
flag. Preserve that flag as source metadata without interpreting it as actual
four-screen RAM. NES 2.0 four-screen is unsupported. The selected board uses
2 KiB CIRAM, so retained backing is `initial_ppu.nametable_layout:"ciram-2k"`.
See the [Mapper 78 description](https://www.nesdev.org/wiki/INES_Mapper_078)
and [submapper definitions](https://www.nesdev.org/wiki/NES_2.0_submappers#078:_Cosmo_Carrier_/_Holy_Diver).

Supported power-of-two capacities are PRG 16–128 KiB and CHR ROM 8–128 KiB,
with no RAM/NVRAM or IRQ. Every 8000–FFFF write ANDs the CPU byte with ROM
driven by the pre-write PRG mapping, then replaces raw `latch`. Preserve original
CPU-write evidence separately from this effective full/null/partial latch.
Unknown PRG selectors require all compatible ROM sources and their common bits;
CPU-zero bits still prove latch zeros. Each consecutive/RMW write uses the
mapping left by the preceding write. A supplied initial latch is a retained
fact, not another write. D2:D0 selects lower 16 KiB PRG; upper 16 KiB is fixed
last. D7:D4 selects one 8 KiB CHR window. D3 chooses single-screen A/B for
Cosmo Carrier or H/V for Holy Diver, with zero selecting A/H respectively.

Complete views `{mapper:78,variant:"holy-diver",prg_bank:5}` name
`NES_M78_HOLY_DIVER_P05`; Cosmo Carrier uses `NES_M78_COSMO_CARRIER_P05`.
All three logical PRG bits are required even when a 16 KiB image aliases both
windows to bank 0. Smaller ROMs mask only physical address lines; never fill
unknown logical latch bits from those aliases. Qualified default contexts are
recorded bank-0 assumptions. Retain the full raw final state and variant through
source tracing, exploration, replay, CPU 2007 buffering, CHR graphics and CIRAM
nametable/viewport analysis. Reset defaults, electrical timing, clone wiring and
commercial-game compatibility remain unverified. See the detailed Mapper 78
guide for request examples.

Mapper 87 retains one raw chr_bank latch written at 6000–7FFF without PRG ROM
bus conflicts; those lower ports are not RAM. D0/D1 swap into CHR bank bits 1/0,
selecting a single 8 KiB window before physical-capacity masking. PRG is fixed
16/32 KiB, with the 16 KiB source mirrored; no PRG view, RAM or IRQ is modeled.
Preserve raw high bits and compatible ROM offsets/common byte and pixel proofs
through source, event replay, CPU 2007 buffering and graphics derivations.
Fixed H/V and submapper 0 are required; CHR RAM/four-screen need other wiring.
See the Mapper 76/87 sections of docs/ghidra-nes.md for scope and primary sources;
neither profile establishes reset state or commercial-game compatibility.
