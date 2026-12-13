<div align="center">

**English** · [简体中文](README_zh.md) · [繁體中文](README_zh-TW.md) · [日本語](README_ja.md) · [한국어](README_ko.md) · [Türkçe](README_tr.md) · [Русский](README_ru.md) · [Tiếng Việt](README_vi.md) · [ไทย](README_th.md) · [Deutsch](README_de.md) · [Español](README_es.md) · [Français](README_fr.md) · [Українська](README_uk.md) · [Polski](README_pl.md) · [Português (Brasil)](README_pt-BR.md) · [العربية](README_ar.md) · [فارسی](README_fa.md) · [Bahasa Indonesia](README_id.md) · [Italiano](README_it.md)

# REA: Reverse Engineer Anything

### One MCP for reverse engineering across binaries, applications, and runtime behavior.

**See a feature you like. Understand how it works, down to the binary level.**

[![npm version](https://img.shields.io/npm/v/rea-agents?style=flat-square&color=cb3837)](https://www.npmjs.com/package/rea-agents)
[![CI](https://img.shields.io/github/actions/workflow/status/morluto/rea/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/morluto/rea/actions/workflows/ci.yml)
[![MCP tool catalog](https://img.shields.io/badge/MCP-tool_catalog-5c4ee5?style=flat-square)](docs/mcp-contracts.md#generated-catalog)
[![Node.js requirements](https://img.shields.io/badge/Node.js-requirements-339933?style=flat-square&logo=nodedotjs&logoColor=white)](#what-you-can-analyze)
[![skills.sh](https://skills.sh/b/morluto/rea?style=flat-square)](https://skills.sh/morluto/rea/reverse-engineer-anything)
[![MIT license](https://img.shields.io/badge/license-MIT-f4c430?style=flat-square)](LICENSE)
[![Discord](https://img.shields.io/discord/1556595354999332884?logo=discord&logoColor=white&label=Discord&color=5865F2)](https://discord.gg/GkcryMnJDM)

<a href="https://trendshift.io/repositories/82054?utm_source=repository-badge&amp;utm_medium=badge&amp;utm_campaign=badge-repository-82054" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/repositories/82054" alt="morluto%2Frea | Trendshift" width="250" height="55"/></a>

**[Website](https://rea.tools/) · [Guides](https://rea.tools/guides/) · [Showcases](https://rea.tools/showcase/)**

[Quick start](#quick-start) · [How REA works](#how-rea-works) · [What you can analyze](#what-you-can-analyze) · [Showcases](#showcases) · [FAQ](#faq) · [Documentation](#documentation)

<code>npx rea-agents setup</code>

<br />

<img src="docs/assets/rea-hopper-analysis.png" alt="REA launching its analysis bridge inside Hopper while inspecting a native binary" width="1200" />

<br /><br />

<table aria-label="REA community">
<tr>
<td align="center" width="360">
  <a href="https://discord.gg/GkcryMnJDM">
    <img src="docs/assets/discord.svg" height="42" alt="Discord" /><br />
    <strong>Join the Reverse Engineering Community</strong>
  </a><br />
  <sub>Discord · Q&amp;A · Show and Tell</sub>
</td>
</tr>
</table>

<br />

</div>

---

See a feature in an app that you want in your own product? Ask your agent to investigate it with REA. It can inspect the app without its source code, explain how the feature works, show the evidence, and build a version for your project.

REA connects your agent to tools for inspecting native binaries, JavaScript and Electron apps, .NET assemblies, and websites. You can also use the same tools from your terminal. Analysis runs locally, and results include the evidence and limitations behind each conclusion.

Setup registers REA with your agent and installs matching workflow instructions. Native analysis can use an existing Hopper, Ghidra, or IDA installation; setup can optionally install Hopper with approval. Static JavaScript analysis needs no native analysis engine.

> **[Visit the REA website](https://rea.tools/)** for setup instructions, illustrated guides, and real case studies.

## Quick start

### Set up your agent

With Node.js and npm installed, run:

```bash
npx rea-agents setup
```

Choose your agents, review the proposed changes, and approve them. Setup adds
REA's MCP server and matching workflow instructions, with backups of existing
configuration. Restart your agent afterward.

Setup supports Claude Code, Codex, Cursor, Gemini CLI, Grok Build and
[other agents](docs/installation.md#supported-agents). See
[installation and setup](docs/installation.md) for provider configuration and
manual MCP registration.

### Ask your agent

```text
Understand how search works in the Notes app, show me the evidence, and build a
similar feature for my project.
```

Replace Notes with your target app and the feature you want to understand.

### Use the terminal

Inspect an extracted JavaScript/Electron app directory or ASAR:

```bash
npx -y rea-agents@latest analyze-javascript-application /absolute/path/to/app --json
```

The result includes modules, imports, Electron boundaries and their evidence.
Replace the path with your target, such as `"D:/apps/example"` on Windows.

To install the `rea` command for regular use:

```bash
npm install --global rea-agents
rea --help
```

For native analysis, configure a provider first. See the
[CLI and Evidence guide](docs/cli.md) for native commands, provider selection,
snapshots and scripting.

### Update REA

REA changes quickly, and new releases include frequent bug fixes. Keep your
installation up to date.

For a CLI installed with `npm install --global` or `bun add --global`:

```bash
rea update
```

Bun global updates require Bun 1.2.17 or later. With an older Bun release,
upgrade Bun manually before running `rea update`.

To refresh your agent registrations and skill, run the setup command printed
by the update.

If you use `npx`, update your agent setup with:

```bash
npx rea-agents@latest setup
```

Review the setup changes and restart your agent. For one-off CLI commands,
use `npx rea-agents@latest` followed by the command.

## How REA works

Your agent calls REA through MCP to inspect the target and trace relevant code.
REA returns findings with their evidence. The agent uses them to ask follow-up
questions, explain the behavior, or write and test an implementation.
CLI commands use the same workflows.

![REA investigation flow: your agent asks about a local target, REA inspects and traces it using analysis tools, and the agent uses the returned code, references and unknowns to explain, implement and test.](website/public/assets/figures/rea-investigation-flow.svg)

[Open the full-size figure](website/public/assets/figures/rea-investigation-flow.svg).

<a id="current-status"></a>

## What you can analyze

REA requires Node.js 22.x (>=22.19), 24.x (>=24.11), or 26+, plus npm.
Additional tools and host support depend on the target:

| Target                 | What REA returns                                                                     | Requirements and guide                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Native binaries        | Pseudocode, assembly, strings, symbols, calls and references                         | Hopper, Ghidra or IDA; [native analysis](https://rea.tools/guides/native/)                                                            |
| Offline ELF layout     | Sections, segments, original symbols/relocations and static mitigation candidates    | Caller-supplied pwntools on Linux x64; [binary diagnostics](docs/binary-diagnostics.md)                                               |
| EVM bytecode           | Dispatch selectors, byte offsets, inferred arguments and mutability                  | Local raw/hex carrier on Linux x64; [offline EVM guide](docs/evm-bytecode.md)                                                         |
| Recorded Linux crashes | Raw notes, every recorded thread's registers/signals and optional mapping candidates | Caller-supplied pwntools on Linux x64; optional GDB/pwndbg; [recorded crashes](docs/recorded-crashes.md)                              |
| JavaScript / Electron  | Modules, imports, source maps, routes, IPC and native add-on relationships           | Node.js and npm; [application analysis](https://rea.tools/guides/javascript/)                                                         |
| Websites               | Page structure, scripts, network observations and requested screenshots              | A Chrome-family browser; [browser analysis](https://rea.tools/guides/browser/)                                                        |
| Saved network captures | Requests, responses, exposed payloads and source locations                           | HAR; mitmdump on Linux for native mitmproxy captures; [capture guide](docs/web-network-captures.md)                                   |
| .NET assemblies        | Metadata, CIL instructions, declared native dependencies and build comparisons       | None (static only); [managed-code guide](docs/managed-code-analysis.md)                                                               |
| Android APKs           | Manifest declarations, classes, decompiled methods and references                    | Headless JADX and a full JDK on Linux/macOS/Windows x64; [Android guide](docs/android-analysis.md)                                    |
| Android devices        | Devices, packages, processes, logs, dumps, screen captures, and APK/file transfers   | Caller-supplied adb (emulator or hardware); [ADB guide](docs/adb-device-analysis.md)                                                  |
| JEB projects           | Engine-backed project units, artifact digests and type/method pseudo-code            | A caller-started JEB client serving MCP, selected with REA_JEB_MCP_URL; [JEB guide](docs/jeb-analysis.md)                             |
| Android resources      | Decoded manifest, string tables, locales and version facts                           | Caller-supplied Apktool launcher; [resource guide](docs/apktool-resource-analysis.md)                                                 |
| Firmware               | Regions, extraction results and native-analysis handoffs                             | Binwalk / Unblob on Linux; [firmware guide](docs/firmware-analysis.md)                                                                |
| Packages and resources | File inventories, digests, plists, Apple bundle anatomy and extracted resources      | [Artifact and JavaScript guide](docs/javascript-artifact-reconstruction.md), [Apple applications](docs/apple-application-analysis.md) |
| Process behavior       | Terminal output, interactions, exit and filesystem observations, and run comparisons | Linux/macOS with a native PTY; [process capture](docs/process-capture.md)                                                             |

Static JavaScript and .NET inspection read the supplied files without running
the application. Runtime capture runs or interacts with the selected target
using your user permissions; each runtime guide describes its effects.

<a id="choosing-a-deep-analysis-provider"></a>

Native formats and host support vary by provider. See
[Hopper and Ghidra setup](docs/installation.md#hopper), the
[IDA guide](docs/ida-provider.md), and
[experimental Windows Ghidra support](docs/windows-ghidra-p0.md).
Ghidra also supports [16-bit DOS analysis](docs/ghidra-dos.md).
[SFC/SNES cartridges](docs/snes.md) have independent LoROM/HiROM/ExHiROM
header, vector and CPU/file mapping inspection, plus context-qualified 65C816
static disassembly and rooted control-flow discovery with byte-proven call returns
and ROM/WRAM-backed indirect jumps/calls. Code copied into WRAM by direct
loads/stores, WRAM port accesses, bounded MVN/MVP, qualified MDMA or caller-qualified HDMA effects is discovered with
RAM/ROM calls and returns. Caller-qualified NMI/IRQ checkpoints and stack-proven
RTI resumption preserve interrupted calls and handler changes to RAM code.
Decoded BRK/COP follow their software vectors and return past the retained signature byte.
RAM stores, mirrors and self-modifying code retain writer provenance and separate branch versions. Each state retains decode and stack facts,
original byte locations, pending work and unresolved boundaries. These built-in tools require
no analysis engine; unknown instruction widths and special boards stay explicit.
[FC/NES iNES and NES 2.0 cartridges](docs/ghidra-nes.md) support Mapper
0/1/2/3/4/5/7/9/10/11/16/19/21/22/23/24/25/26/32/33/34/65/66/67/68/69/71/73/75/76/78/87/159/180/206/232 static analysis with verified PRG mappings and separate address
spaces for switchable banks. MMC1/MMC2/MMC3/MMC4 accept complete register states through
`--nes-prg-views` for calls and instructions spanning multiple windows.
Optional standard-controller input facts support D0 serial reads, partial button
proofs, input-selected branches/banks and replay without claiming observed gameplay.
Two completed conditional NES traces of the same ROM can be compared with
`compare_cartridge_gameplay`,
retaining exact assumption differences, paired input-bit and branch facts, and
separate state-effect tails. This models conditional scenarios without executing
a ROM or confirming physical actions or gameplay meanings.
Caller-selected game pairs can add scoped explanations to that comparison,
keeping each side's rules, state meanings and candidate outcomes separate and
unverified, with exact links to the retained comparison events.
Gameplay reports can retain committed serial D0 → carry → RAM rotate packing as
explicit input-bit links, then identify which packed bit a later condition reads;
button names remain qualified by that trace's controller and path assumptions.
Two retained input reads can also form exact Boolean bit functions, distinguishing
conditional press/release patterns from two reads in the same active state, without
claiming frames, uninterrupted holding or observed input.
SFC gameplay reports can retain local AND/ORA/EOR input-bit functions through
WRAM copies and XBA, preserving actual read/write events and logical byte
positions before connecting them to later conditions. Button layouts and
candidate gameplay outcomes remain separately qualified.
Per-game drafts include a concise rule overview separating input clues, state
changes, later conditions and caller-proposed outcomes, with exact links to the
full supporting statements and their original evidence.
Leading gameplay cards also follow a qualified RAM write through its actual
later read into a condition, or retain an official memory update's native N/Z/C
flag condition directly. Exact events, logical word bytes and source limits stay
separate; these clues do not establish input influence or a game's rules.
Original update descriptions retain actual RMW operand/result bytes and the
complete retained register-source recipe for stores, with width, carry, decimal
mode and unknowns. A store's source is kept separate from its target's old value.
Original decision descriptions distinguish the exact comparison, register
operation, load/transfer or memory-update flag producer from caller branch
choices and outcome meanings. Eligible comparison substitutions show how the
retained before/result bytes satisfy that same condition; they are calculations,
not two observed executions or proof of a game result.
Exit follow-up clues keep original region writes separate from independently
certified local gate candidates. Shared joins, unknown stops and qualified call
prefixes retain their limits; navigation to the next original condition is one
hop, without claiming a game action, guaranteed update or outcome.
Direct original exits with retained updates can also appear in the leading
flow draft without a later RAM comparison. Input attribution may be unknown;
each original event, regional boundary and independent gate stays separate.
Stored-condition reading also distinguishes structural use from mathematical
source-bit sensitivity. Formal examples preserve exact aliases and unknowns;
they do not establish actual button effects, reachable input changes or outcomes.

The per-input view groups only the original actual `input_ref` and exact source
mask. It separates data, condition, local-gate, region, history and address roles,
including unknowns; win/loss meanings remain supported original-exit caller
interpretations awaiting verification.

`原输入条件筛选分析` follows original actual reads, using qualified RAM
suppliers where retained, into comparison, value-operation, register-result or
memory-update flags. Mathematical sensitivity, insensitivity and unknowns retain
their formula domain: samples are not literals, missing/conflicting sources stay
unknown, and fixed operation parameters do not establish real input changes.

SFC STZ can retain its original literal-zero source for each definite write;
qualified later RAM reads may consume that exact source. It is not a saved
register value or proof of reset. Unretained register bits still remain unknown.
SFC TSB/TRB can also retain the complete original before-A expression, separately
from the memory operand and result write. Qualified writeback/reload conditions
can then use literal and transformed A bits that a selected input mask alone
cannot describe. Missing sources stay unknown; this does not add a direct
TSB/TRB Z explanation or verify button or outcome meanings.

A separate SFC `memory_tests` record can connect direct TSB/TRB Z exits to
`old memory AND before-A`, with original actual-read and native-flag evidence.
It works for qualified RAM, ROM or IO reads without requiring a RAM write;
writeback remains a separate fact. Missing sources and native Z unknowns stay
unknown, and caller outcome meanings remain unverified.

Official NES zero-page/absolute BIT and SFC memory/immediate BIT can also retain
the complete original A-and-operand zero test. Memory operands keep their actual
read identities; an immediate operand keeps its original code literal. Existing
N/V evidence, unknown sources and caller outcome qualifications remain separate;
formal input sensitivity does not prove real button actions or victory.

`状态行为路线` follows qualified earlier suppliers into each exact update and
its retained conditions or caller-proposed outcomes. Separate `store_before_reads`
certificates can preserve an actual target read until an ordinary store, even
when its initial value is unknown. NES committed traces and SFC discovery keep
their own path, call and join qualifications; intervening writes and phase cuts
retire earlier reads. Saved-value recipes, logical word bytes and target-before
proof remain independent. These routes do not name a game's variables, infer
initialization/reset, or prove input influence or victory.

`核查路线` organizes each existing verification task into original condition
checkpoints. Control questions start from an exact input read and mask; outcome
questions trace retained continuations back from their exact candidate exit.
Only original continuation certificates connect checkpoints. Supplier evidence
is listed separately, and state/layout questions retain navigation without
creating an input effect. Missing paths, scope cuts and cycles remain explicit;
all questions and caller outcome meanings remain unverified.

`状态写值分析` examines the historical value of each qualified final RAM write,
independently of a later condition. Each retained output bit has its own input
sensitivity masks and paired formal witness; byte summaries cover only structurally associated,
retained qualified outputs. Sample values are not constants, missing sources
remain unknown, and examples for different output bits are not one execution.
This preserves the original writes and flags and does not prove a real button
counterfactual, current RAM value or gameplay outcome.

Qualified SFC C/D checkpoints can preserve an earlier A byte's numeric source
into each original arithmetic child. The checkpoint performs no operation or
bus effect; its selected carry/decimal values remain explicit formula assumptions.
Boolean copy and control qualification stay separate. Missing paths, phases and
merged children still keep unknown sources, and equal results never merge
formula identities or establish a real input action.

`输入数据关联路线` gives a compact leading view from an exact input read through
qualified historical write bytes and later actual reads to a specific condition.
It keeps data dependencies separate from condition continuations, and write-value
sensitivity separate from condition-truth sensitivity. Each original write,
logical slot and mode assumption retains its own identity; overwritten or merged
sources remain bounded or unknown. The summary links existing formulas and
witnesses, without turning a caller's button name or candidate outcome into fact.

`本次目标前值更新关系` compares an event's authenticated target-before and final
RAM bytes in their retained formula domain. It can certify identities, constants,
fixed modular differences and bit relations where the formulas prove them.
Independent original reads remain formal parameters; a before-value derived from
prior suppliers remains restricted to that source domain. Missing bytes, sources
and scope stay unknown. These equations do not rename stores as RMW, identify a
counter, score or life value, or verify a gameplay result.

`玩法说明条目` gives each original update a short reading entry: associated
inputs and context, the retained update, where its value is used, and candidate
meaning or remaining gaps. Data sources, independent gates and exit-region
records keep their different qualifications and directions. A condition leading
to an update is not a later use of its written value. Entries link the existing
details without repeating formulas or witnesses; names and game outcomes remain
unverified interpretations.

Optional `hardware_uses` connect a retained RAM write version to an actual DMA
read and its hardware consumer. NES records can identify an OAM entry and its
Y, tile, attribute or X byte; SFC records name the original B-bus port, without
inferring sprite coordinates. Both writer and consumer context must belong to
the current game scope. Partial destinations and unverified transfers remain
explicit; this does not identify a player, score, rendered object or game result.

NES controlled comparisons can follow an original paired input condition into
each side’s own update, later judgment and unverified candidate meaning. The
paths keep separate evidence, byte versions and scope; they do not pair suffixes
again at a common address. Supplied branch choices remain assumptions, and a
changed input sample does not by itself prove a changed action or game result.

Routes can also start from an authenticated source input read and its original
condition or gate without caller control annotations. They retain the exact byte
mask, update, later read and judgment; missing candidate meanings remain unknown.
An automatic source route does not invent a button name, variable purpose or
verified gameplay effect.

`自动用途线索` derives candidates for each exact RAM write version from its
qualified consumers and update proofs, without caller variable names. A hardware
field supply, a modular step followed by an actual-read literal comparison, or
certified saved-bit relations tested by a later read keep their own evidence and
scope. Derived
source domains, byte slots and unknowns remain explicit; these candidates do not
identify a player, score, life count or verified objective.

`输入用途作用` keeps numerical input effects specific to one retained use. It
selects the original written bits consumed by that use, then summarizes their
existing per-bit mathematics; OAM attribute mask `$E3` can discard a RAM bit that
still depends on input. Gate and region links remain backgrounds without a
numerical conclusion. A later condition keeps its own formula and evidence;
none of these formal relationships verifies a real press or game outcome.

`输入组合条件` distinguishes input-bit requirements from sufficient choices for
one original Boolean condition. ALL or ANY is reported only when its complete
input-literal expression equals that condition; other RAM sources or unknowns
can leave partial requirements. Constants and nonliteral functions retain their
own qualification. These formal patterns do not prove simultaneous presses,
frame boundaries, executable input sequences or a verified game result.

`状态判定转换` applies the same original RAM predicate to one update's certified
target-before and saved-value vectors in their shared formula domain. It
distinguishes the four false/true combinations, with a complete shared parameter
assignment for each certified numerical example. This is a mathematical
substitution, not evidence that the branch executed before and after the write;
derived domains, unknown sources and unverified game meanings remain explicit.

The nested old-value conditions distinguish values for which a conversion is
possible from values whose every original parameter assignment gives that
conversion. Both stay inside the attainable original domain; unknown sets are
not empty sets. Paired examples can share one old comparison value and differ
in other original reads. They do not establish feasible play or a game result.

Input explanations retain exact source-byte masks and roles; rule-specific SFC
button-layout candidates stay separate from machine facts and caller meanings.
Rule state changes display retained operand/write values and uncertainty;
point-qualified source and target meanings remain separate from machine facts.
Per-draft `verification_tasks` turn exact caller meanings, controller-layout
assumptions and retained rule associations into evidence-linked questions and
suggested checks; every task remains explicitly unverified.
Each draft also groups scoped RAM reads, writes, operation roles and tested
conditions by physical state cell, with links to its retained rules. Point-specific
caller labels remain separate; the grouping does not infer scores, lives or
cross-rule causality from a shared address.
VRC2/VRC4 use explicit NES 2.0 board submappers or a caller-selected `wiring`
assumption for unchanged legacy/submapper-0 images; VRC4 state and views require
`variant: "vrc4"` to distinguish their address wiring and banking features.
VRC6 (Mapper 24/26) adds 16/8 KiB PRG switching, CHR/CIRAM versus ROM nametable
sources, declared RAM gating, explicit IRQ calculations and raw audio registers.
Bandai Mapper 16/159 adds chip-specific register ports, 16 KiB PRG and 1 KiB CHR
switching, mirroring and explicit IRQ calculations. Optional Xicor EEPROM models
trace serial reads, page buffers and explicit write completion from supplied byte assumptions.
Sunsoft Mapper 69 adds a ROM/RAM window at `$6000`, three selected PRG banks,
explicit FME-7/5A/5B profiles, banked RAM provenance and conditional IRQ calculations.
VRC6 (Mapper 24/26) retains compatible CHR-ROM/CIRAM byte sources under all qualified B003 modes, with optional two-page CIRAM backing, CPU2007 buffer history and frozen pattern/nametable/sprite/viewport queries. Unprovided backing remains explicit unknown; these queries do not execute PPU fetches or infer rendering timing.
Namco 163 (Mapper 19) adds three PRG selectors, CHR-ROM/CIRAM pattern and
nametable sources, four external RAM protection regions and explicit saturating
IRQ calculations. Optional 2 KiB CIRAM backing shares physical bytes between
pattern and nametable windows, including conditional writes, CPU2007 buffer
history and frozen graphics queries. Missing backing and possible audio-debug
graphics retain explicit unknown sources. An explicit chip RAM profile adds
indexed read/write and pointer analysis; sound execution remains unmodeled.
MMC5 (Mapper 5) adds four PRG modes, explicit external RAM wiring and protection,
ROM/RAM window changes and source provenance. Static contexts import ROM windows
only. Its multiplier and ExRAM CPU modes 2/3 retain partial values and sources;
CHR A/B windows preserve write-time mode and upper-bit latches. Qualified PPU
events locate CHR sources and derive nametable ExRAM, fill and zero-page values,
including PPU ExRAM writes. An explicit MMC5 scanline event model adds delayed
PPU-read detection, supplied M2 idle cycles, pending/enable/status analysis and
frame-qualified ExRAM CPU writes. An optional MMC5 background model interprets
caller-qualified fetch sequences for extended attributes and vertical split,
retaining captured ExRAM bytes, palette indices and compatible CHR offsets.
CIRAM/CHR RAM byte backing, automatic frame/fetch recognition, PCM/audio/timer
IRQs, transient pulse timing and sound remain unmodeled.
For large binaries, raise its startup deadline with
`REA_GHIDRA_STARTUP_TIMEOUT_MS`.
For provider selection, see the [CLI guide](docs/cli.md#choose-a-provider).
Check [release availability](docs/installation.md#released-package-and-main)
for features added since the latest npm release.

## Showcases

[![Illustrations of the DX-Ball sound-pan, Notion clipboard-bridge, and TH04 bullet-ring showcases](docs/assets/rea-showcases.png)](https://rea.tools/showcase/)

### DX-Ball: reconstruct a sound-pan calculation

Follow a sound call into its position-to-pan helper, inspect the instructions,
and turn incomplete pseudocode into C. The reconstruction passes 3,205
original-x86 cases and reproduces all 63 compiled function bytes.

[Read the case study](https://rea.tools/showcase/dx-ball/) ·
[Reconstruction repository](https://github.com/N0zoM1z0/dx-ball)

### Notion: trace the Electron clipboard bridge

Find the renderer's clipboard API, follow it through preload and IPC into the
main process, and inspect the rich clipboard format.

[Read the case study](https://rea.tools/showcase/notion/)

### TH04: recover a DOS bullet-ring calculation

Inspect the original PC-98 game's 16-bit instructions, recover the fixed and
aimed angle calculations, and compare the reconstructed C++ with the
historical compiler output.

[Read the case study](https://rea.tools/showcase/th04/) ·
[Reconstruction repository](https://github.com/N0zoM1z0/th04)

If you've used REA on something interesting, we'd love to see it. Share your
case in an [issue](https://github.com/morluto/rea/issues) or a
[pull request](https://github.com/morluto/rea/pulls), including the target,
your question, how REA helped, and what you found.

## FAQ

<details>
<summary><strong>Which agents can use REA?</strong></summary>

Any agent that supports local MCP servers. Setup configures the
[supported agents](docs/installation.md#supported-agents); other clients can use
[manual MCP registration](docs/installation.md#mcp-registry).

</details>

<details>
<summary><strong>Do I need Hopper, Ghidra or IDA?</strong></summary>

Deep native analysis uses one of them. Static JavaScript and .NET inspection
work without a native analysis engine. Setup can install Hopper after approval;
Ghidra and IDA use your existing installations. See [provider setup](docs/installation.md#hopper).

</details>

<details>
<summary><strong>Do I need to start Hopper first?</strong></summary>

REA starts Hopper when an operation needs it. On macOS, a first-run dialog may
ask you to choose demo mode or activate your license. See
[Hopper startup and troubleshooting](docs/installation.md#launcher-paths-and-troubleshooting).

</details>

<details>
<summary><strong>What does installing the skill from skills.sh do?</strong></summary>

The skill supplies investigation instructions for your agent. Use `npx rea-agents setup`
to register REA's MCP server and install the matching instructions, then restart
your agent. See [skill-only installation](docs/installation.md#skill-only-installation).

</details>

<details>
<summary><strong>What code does REA return?</strong></summary>

Native analysis returns pseudocode and assembly. JavaScript/Electron analysis
recovers modules and their relationships. Your agent uses these findings to
write and test an implementation; the [showcases](#showcases) give worked examples.

</details>

<details>
<summary><strong>Does REA upload my app?</strong></summary>

REA analyzes targets locally. Your agent receives the tool results, and its
model provider has its own data policy.

</details>

<details>
<summary><strong>What should I do if I hit a bug?</strong></summary>

Update first; a recent release may already fix it.

For a CLI installed with `npm install --global` or `bun add --global`:

```bash
rea update
```

For agent setup through `npx`:

```bash
npx rea-agents@latest setup
```

If you're using an agent, complete the [setup refresh](#update-rea) and restart
it. Retry the same task. If the problem persists, [open an issue](https://github.com/morluto/rea/issues)
with your REA version, target type, steps to reproduce and error output.

</details>

## Documentation

Start with the website's [worked guides](https://rea.tools/guides/).
For exact options, prerequisites and result contracts:

- [Installation and setup](docs/installation.md): agent registration, provider configuration, updates and uninstall.
- [Readiness and troubleshooting](docs/installation.md#check-readiness-for-your-task): diagnose one agent or analysis engine.
- [CLI and Evidence](docs/cli.md): commands, provider selection, snapshots, import/export and exit statuses.
- [MCP contracts](docs/mcp-contracts.md) and [agent prompts](docs/mcp-prompts.md): tool results, sessions and guided investigations.
- [Tool catalog](docs/mcp-contracts.md#generated-catalog): generated inventory of tools, providers and CLI commands.
- [Roadmap](docs/roadmap.md): planned work and capability trackers.

Report vulnerabilities through [SECURITY.md](SECURITY.md).

## Star history

🎉 **80,000 GitHub stars — thank you!**

Thanks to everyone using REA, reporting bugs, requesting features, testing builds, and contributing fixes.

<a href="https://www.star-history.com/?repos=morluto%2Frea&amp;type=date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=morluto/rea&amp;type=date&amp;theme=dark&amp;legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=morluto/rea&amp;type=date" />
    <img alt="REA GitHub star history" src="https://api.star-history.com/chart?repos=morluto/rea&amp;type=date" />
  </picture>
</a>

## Disclaimer

REA provides tools for lawful reverse-engineering research, analysis, and reconstruction. You are responsible for obtaining any required authorization and complying with applicable laws. The project does not endorse illegal or unauthorized use.

REA is an open-source software project. We have not issued or endorsed any cryptocurrency or token. Tokens using the REA name are not affiliated with the project.

## Contributing

We'd love your help with REA! [Open an issue](https://github.com/morluto/rea/issues) to
report a bug or suggest a feature, or [send a pull request](https://github.com/morluto/rea/pulls)
to improve the code or docs.

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup and checks,
[testing](docs/testing.md) for verification lanes, and the
[architecture map](docs/architecture.mermaid) for the project structure.

## License

[MIT](LICENSE)
