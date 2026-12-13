import { z } from "zod";

import { cartridgeGameplayReportSchema } from "../domain/gameplay/cartridgeGameplay.js";
import { cartridgeGameplayComparisonReportSchema } from "../domain/gameplay/gameplayComparison.js";
import { gameplayComparisonGameInputSchema } from "../domain/gameplay/gameplayComparisonGames.js";
import { gameplayGameInputSchema } from "../domain/gameplay/gameplayExplanation.js";
import { evidenceInputSchema } from "./evidenceInputContracts.js";
import { toolContractMetadata } from "./toolEffects.js";
import { evidenceResultOf } from "./toolOutputSchemaPrimitives.js";
import type { ToolContract } from "./toolContractTypes.js";

/** Reuse one completed cartridge analysis without acquiring or executing another ROM. */
export const analyzeCartridgeGameplayInputSchema = z.strictObject({
  source: evidenceInputSchema,
  games: z.array(gameplayGameInputSchema).optional(),
});
export type AnalyzeCartridgeGameplayInput = z.output<
  typeof analyzeCartridgeGameplayInputSchema
>;

/** Explicitly pair original conditional traces without choosing or executing another ROM. */
export const compareCartridgeGameplayInputSchema = z.strictObject({
  left: evidenceInputSchema,
  right: evidenceInputSchema,
  games: z.array(gameplayComparisonGameInputSchema).optional(),
});
export type CompareCartridgeGameplayInput = z.output<
  typeof compareCartridgeGameplayInputSchema
>;

/** Evidence-backed gameplay clues from existing cartridge discovery or conditional traces. */
export const CARTRIDGE_GAMEPLAY_TOOL_CONTRACTS = [
  {
    name: "analyze_cartridge_gameplay",
    ...toolContractMetadata("analyze_cartridge_gameplay"),
    kind: "application",
    description:
      "Analyze gameplay clues in completed discover_nes_code, discover_snes_code or trace_nes_code Evidence. Accepts portable inline Evidence or an exact same-session retained evidence_id, without rereading or executing the ROM. Returns entry points, input-read candidates, RAM state variables, instruction-owned concrete state changes, conditional changes, direct or masked input-to-RAM write links, qualified RAM write-to-read flows, a mechanic graph and Chinese gameplay drafts. State changes include unconditional assignments and preserve actual operand reads, write certainty, physical phases and logical byte positions; values remain in original memory accesses. Before-to-after numbers require matching target-byte evidence, while partial, unknown and possible writes stay explicit. One word operation and NES dummy/final writes are not separate increments, and a zero assignment is not automatically a reset. Typed predicates retain comparison widths, operand bit facts and zero/bit tests; Chinese rules are generated from those producer facts, never parsed from the raw summary. Partial operand facts remain partial rather than becoming exact numeric thresholds. Supported SFC local comparisons follow the actual per-flag producer and its original inputs even after the core active predicate retires; unsupported flag writers leave value provenance unknown. Input-to-state links preserve the actual input read, each physical data-write byte and local copy or AND mask; an input-qualified counter increment is not a copied input byte. These links alone do not identify a controller button or gameplay role. Each condition preserves whether its outcome follows the source relation or an explicit caller branch choice. A conditional trace last-writer flow requires the actual physical latest write and the later read's original RAM provenance to agree; sharing a RAM address alone establishes no causal link. SFC discovery qualifies local-path-last-writer flows along proved local CPU paths, and local-join-last-writer flows when every retained original incoming path at each crossed acyclic join preserves the exact same physical WRAM write event. Both use the corresponding actual-read position; numeric write indices, register origins and RAM versions alone are insufficient. Physical WRAM continuity may cross each followed child of an original source-qualified conditional branch, preserving both original edge admissions, branch/fact proof, exact targets and RAM-version continuity. When both alternatives are followed, their conditional physical histories remain separate. Direct BRA, BRL, JMP and JML continuations may also preserve physical WRAM history when the original direct encoding, single target and sole followed edge agree, with unchanged RAM version and no pointer, frame or stack-transfer owner. Their exact instruction, target and source/destination facts remain in the proof. Decoded direct JSR/JSL calls and exact matched nominal RTS/RTL returns can preserve physical WRAM history through original physical-WRAM frames, protected saved bytes and actual push/pull events. Same-value saved-slot overwrites do not preserve frame ownership. Stack writes retire overlapping data writers and never seed gameplay data flows. Indirect transfers remain boundaries. A join requires every original followed incoming edge to have a qualified continuation and all histories to retain the same exact writer. Any unsupported incoming edge, unknown writer or different same-value physical writes stop inheritance for that byte. Unresolved or incomplete branch packets, cyclic incoming history, independent roots, frontiers, unproved calls or returns, opaque/staged stack and device phases end physical continuity. A fresh physical write resets its own history; an update-chain qualification retains local-join-last-writer when any accepted upstream flow crosses a join, while conditional NES trace qualifications remain separate. Original incoming edges, branch facts and RAM versions remain in the shared proof without enumerating path combinations. A retained constraint can exclude an outcome with a null scalar flag; followed admission alone does not prove it. This can retain several updates and their original input guards into a later actual-read threshold without changing direct effect ownership. Physical memory continuity remains separate from fallthrough-only register, symbolic input/Boolean and flag-origin identity; original local_paths retain their narrower meaning. Chinese chains retain whether the source is a conditional trace or a local discovery path. State-update drafts can follow exact reaching-write, actual-operand and result-write links across several memory updates into an actual-read condition, preserving their source references and graph nodes. Conditional NES regions may enter nested JSR/RTS calls only when both actual return-byte origins and an independent physical latest-writer scan prove the original call stack writes, with an actual committed continuation. The region retains call_contexts containing the original call, return, continuation and low/high write/read/origin references. Same-value return-slot overwrite, missing return or continuation, interrupt/DMA phases and unmatched returns grant no call ownership. SFC discovery can separately qualify local-discovery-call-return contexts for decoded direct physical-WRAM JSR/JSL and matched nominal RTS/RTL. Each call owns its original frame, distinct instruction and transfer references, and complete returns inventory with exact 24-bit continuation, ordered low/high or low/high/bank stack pairs and per-exit proof. Entry closure witnesses do not claim return traversal. Only the region walk can mark traversed_return_edge_ref after its own active frame crosses that exact original return; later effects use that exit proof, and future calls do not support earlier effects. A helper-local condition cannot borrow its caller frame. Ordinary complete decoded sequential stack saves/restores retain their stack purpose. Roots, original frontiers, joins, cycles and execution phases stop conditional attribution; physical memory or symbolic register identity alone grants no call ownership. Regions still stop at the next branch. Optional guard_continuations separately retain adjacent followed condition order, original endpoints, exact corridor points, ordered transfers and call proof. Conditional-trace-path-order and local-discovery-path-order remain distinct. Scoped canonical statements, summary excerpts and guard-continuation graph links preserve the same typed guard_path identity. This can retain an earlier state test beside a later input-qualified RAM update without expanding direct effects. Historical path order does not establish simultaneous truth, current state values or exclusive action availability; independent roots, joins, cycles, unproved calls and phase boundaries supply no continuation. Both endpoints and the full corridor must remain in the game scope, and candidate outcomes retain their exact conditional owner. Guard excerpts retain the frame proof, and each conditional-effect graph link retains only calls entered before that actual effect. This control attribution can connect a guarded callee update to a later exact RAM chain; it does not propagate register/input identities across calls or establish gameplay meaning. Supported SFC TSB/TRB effects also retain local register_inputs when an original input read reaches A without an intervening input-copy write. Their input-effect/local-register-input graph edge preserves the input mask and logical operation byte position, separately from RAM operands and result writes. This proves input consumption, including when the result is constant; it alone does not prove changed output bits. Separate input_result_links retain local-bit-copy for TSB where original RAM operand bits are proved zero, or local-bit-inversion for TRB where they are proved one, intersected with the retained register-input byte mask. Each link preserves the original operand read, definite result write, logical byte position and an 8-bit mask. Unknown or saturated constant bits, equal numeric results and input consumption alone do not establish a result-bit equation. A later exact actual-read condition can consume those proved bits under the retained source facts; this does not prove an entire flag difference, physical button intervention, observed press or victory. The slice retains memory operands and explicit local register inputs rather than every arithmetic or register dependency: other A/carry sources can remain outside it; source masks need a separate qualified result-bit proof, and button identities keep their original source qualification. It does not establish counterfactual button effects or verify a caller outcome. Committed NES controller-read, shift/carry and RAM-rotate paths may retain input_bit_links with exact source and target bit positions at physical result writes. Repeated ordinary branches already committed in that trace can preserve this bit state along the selected path, including retained caller branch-choice assumptions; calls, interrupts and unsupported phase boundaries do not acquire an unproved crossing. Later condition binding requires the exact latest-write/actual-read relationship and intersects its mask in target-bit coordinates, so AND80 of an eight-read packet selects only the relevant original sample. Same-value overwrite breaks that later binding while preserving prior standalone packing facts. Separate input_pair_links preserve a two-source Boolean bit function at an actual definite RAM result write, with ordered original input reads, source and target bit positions, a four-entry truth table and original references. Supported AND/ORA/EOR relations must depend on both source atoms; equal numeric outputs or overwritten RAM do not establish them. A condition uses the pair only through the exact latest-write/actual-read proof and target-bit mask. Same-port, same-button D0 samples under the standard-controller model can conditionally distinguish released-to-pressed, pressed-to-released and two reads in the pressed state. Different ports or unknown identity/polarity remain bit relations; caller names do not supply physical polarity. Earlier/later refers to CPU read order, never assumed frames or fresh hardware sample times, and two active reads do not prove uninterrupted holding. Source traces may supply explicit controller_updates at instruction/address anchors. Only committed instruction reads contribute gameplay facts; attempted or pending updates remain separate source coverage. A supplied released-to-pressed-to-released sequence can support separate bit functions and exact update chains, while action, duration, score and victory meanings remain unverified. Standard-controller button names from trace_nes_code describe only that conditional trace sample and its supplied controller assumptions, never observed gameplay or a universal mapping for that code location; discovery button mappings remain unknown. SFC automatic-register reads may additionally retain per-read standard-controller layout hypotheses, with byte, channel, connector and data line kept separate. Those hypotheses assume standard-controller data, a completed automatic read and a valid serial protocol; they do not prove a connected device, a fresh sample, a pressed button or gameplay meaning. SFC button_mapping remains null; layout statements are hardware-layout-hypothesis and unverified-meaning, separate from factual machine chains. Evidence containing any layout hypothesis is inferred while its original source Evidence is preserved. Optional games supplies caller-selected point scopes and descriptions of controls, variables, outcomes and objectives; each reference is validated against the same source and followed graph, while all caller meanings remain unverified. Game identity is never inferred from roots or ROM banks. Each draft organizes canonical statements and questions into six indexed chapters without duplicating facts or changing their machine, caller or hardware-hypothesis qualifications. Each draft also returns unverified verification_tasks linking concrete questions and suggested checks to its canonical statement, rule and state indices. Exact read/mask, point-qualified state meanings, original outcome edges and explicit layout identities retain their owners; these tasks never execute a ROM or establish observed game behavior. Draft coverage keeps scope-owned gaps separate from gaps with unknown ownership; another game's owned frontier does not become a local gap, and empty chapters or clean local coverage do not establish whole-game rules. Drafts link input, state and outcome candidates without promoting nearby effects to proven game rules. Original source references, uncertainty and coverage remain inline; static discovery or one conditional trace does not establish whole-game behavior.",
    inputSchema: analyzeCartridgeGameplayInputSchema,
    outputSchema: evidenceResultOf(cartridgeGameplayReportSchema),
    examples: [
      {
        title: "Extract gameplay clues from retained cartridge analysis",
        input: {
          source: {
            kind: "retained-evidence",
            evidence_id: `ev_${"a".repeat(64)}`,
          },
        },
      },
    ],
  },
  {
    name: "compare_cartridge_gameplay",
    ...toolContractMetadata("compare_cartridge_gameplay"),
    kind: "application",
    description:
      "Compare two completed trace_nes_code Evidence records for the same full NES ROM SHA-256, supplied inline or by exact same-session retained references. Does not reread, execute or automatically trace a ROM. Returns both original paths, providers, parameters and stop coverage; exact assumption differences; paired input/memory bit facts and branch outcomes along an identical original-ROM instruction prefix; and separate unpaired suffix effects, inputs and branches. Alignment requires original ROM byte offsets and instruction identity, ends at a changed continuation, unavailable source, interrupt or unsupported code source, and never rejoins by CPU address, bank name, display text or trace index. Unknown and partial values remain explicit; a missing suffix item is not proof of absence from another path or the whole game. Controller-only parameter differences identify a modeled conditional contrast; caller branch choices, changed CPU/RAM/device assumptions and source model differences remain qualified. This does not establish physical presses, a game's action, a final RAM state, observed gameplay or victory. SFC discovery and NES discovery are not comparison sources. Both original Evidence records and their source references remain separate and linked inline. Each scenario retains optional original controller_updates coverage inline. Button-value differences in explicit sequences qualify as controller-buttons-only only when their instruction/address/port anchors are identical; changed anchors, ports, row presence or length remain mixed assumptions. Original request rows, instruction event ranges, exact committed controller-buttons events and unapplied frontier ownership must agree, otherwise model context is unknown. No source CPU feasibility or physical input timing is replayed. Optional games explicitly pairs caller-selected game scopes as {id,title,left,right}; each side reuses existing entry_point_ids, controls, variables, outcomes and objective fields, validated only against that side. Nonempty games returns one canonical scoped draft per side and exact selectors into existing paired events and separate suffixes, without duplicating raw mechanic graphs or merging trace-local IDs. Candidate outcomes remain unverified caller meanings on their exact original followed edges; a missing opposite-side record is unknown, never a loss or proof of no effect. Optional per-game rule_contrasts connects each original paired branch to the exact side-local condition and canonical rule, related physical-state inventory and rule-owned verification-task indices. The Chinese rule overview places existing qualified input/guard, state-change, condition and candidate-result parts together. Both scoped original conditions are required for selected-branch outcome_comparison; missing sides or comparisons remain unknown. Original source-condition versus caller-choice and overall assumption qualifications remain visible. This never pairs suffix effects, rejoins by address, infers ownership from aggregate proof references or imports a later condition's outcome. Empty contrast inventories are omitted without a default. Omitted games leaves game_drafts absent; an explicit empty array retains an empty game_drafts list and the caller option.",
    inputSchema: compareCartridgeGameplayInputSchema,
    outputSchema: evidenceResultOf(cartridgeGameplayComparisonReportSchema),
    examples: [
      {
        title: "Compare two retained conditional NES controller scenarios",
        input: {
          left: {
            kind: "retained-evidence",
            evidence_id: `ev_${"a".repeat(64)}`,
          },
          right: {
            kind: "retained-evidence",
            evidence_id: `ev_${"b".repeat(64)}`,
          },
        },
      },
      {
        title:
          "Add one explicitly paired game scope to a conditional comparison",
        input: {
          left: {
            kind: "retained-evidence",
            evidence_id: `ev_${"a".repeat(64)}`,
          },
          right: {
            kind: "retained-evidence",
            evidence_id: `ev_${"b".repeat(64)}`,
          },
          games: [
            {
              id: "caller-selected-mode",
              title: "Caller-selected game or mode",
              left: {
                entry_point_ids: ["nes-trace:0"],
                controls: [],
                variables: [],
                outcomes: [],
                objective: null,
              },
              right: {
                entry_point_ids: ["nes-trace:0"],
                controls: [],
                variables: [],
                outcomes: [],
                objective: null,
              },
            },
          ],
        },
      },
    ],
  },
] as const satisfies readonly ToolContract[];
