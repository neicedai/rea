import type {
  GameplayAccess,
  GameplayEffect,
  GameplayInputBitLink,
  GameplayInputPairLink,
  GameplayInputResultLink,
  GameplayInputStateLink,
  GameplayRegisterInput,
} from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideIndex,
  GameplayPlayGuideQuery,
} from "./gameplayPlayGuideTypes.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { Labels } from "./gameplayDraftLabels.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayPhysicalWrite } from "./gameplayComparisonMemoryBindings.js";

type Common = {
  input_ref: string;
  mask: number | null;
  read: GameplayAccess;
  source_refs: readonly string[];
};
type Written = Common & {
  write: GameplayAccess;
  effect: GameplayEffect | null;
};
/** Original data certificates remain distinct from control, history and influence. */
export type GameplayInputDataClue =
  | (Written &
      (
        | { kind: "copy"; link: GameplayInputStateLink }
        | {
            kind: "result";
            link: GameplayInputResultLink;
            operand: GameplayAccess;
          }
        | { kind: "bit"; link: GameplayInputBitLink }
        | {
            kind: "pair";
            link: GameplayInputPairLink;
            position: "earlier" | "later";
            other_read: GameplayAccess;
          }
      ))
  | (Common & {
      kind: "register";
      effect: GameplayEffect;
      register_input: GameplayRegisterInput;
    });
export type GameplayInputDataQuery = {
  clues: GameplayPlayGuideQuery["clues"];
  index: GameplayPlayGuideIndex;
  scope: ReadonlySet<string>;
  labels: Labels;
  allocation?: GameplayAllocation | undefined;
};
type Anchor = {
  write_ref: string;
  write_point_id: string;
  source_refs: readonly string[];
};

class InputDataProjection {
  readonly result: GameplayInputDataClue[];
  readonly effects: ReadonlySet<GameplayEffect>;
  readonly allocation: GameplayAllocation | undefined;
  constructor(readonly query: GameplayInputDataQuery) {
    this.allocation = query.allocation ?? query.labels.allocation;
    this.allocation?.reserve(
      512 + query.clues.state_changes.length * 128,
      "input-data-clues",
    );
    this.result = [];
    this.effects = new Set(query.clues.state_changes);
  }
  input(reference: string, point: string) {
    const read = this.query.index.accesses.get(reference),
      candidate = this.query.index.inputs.get(reference);
    return read?.kind === "read" &&
      read.purpose === "data" &&
      read.source_ref === reference &&
      read.point_id === point &&
      candidate?.access_ref === reference &&
      candidate.point_id === point &&
      this.query.scope.has(point)
      ? read
      : null;
  }
  effect(point: string) {
    if (!this.query.scope.has(point)) return null;
    this.allocation?.reserve(64 + point.length * 2, "input-data-effect-key");
    const effect = this.query.index.effects.get(gameplayEffectId(point));
    return effect !== undefined &&
      effect.point.id === point &&
      this.effects.has(effect)
      ? effect
      : null;
  }
  anchor(link: Anchor, position?: 0 | 1) {
    const effect = this.effect(link.write_point_id),
      write = this.query.index.accesses.get(link.write_ref);
    return write !== undefined &&
      (write.space === "nes-ram" || write.space === "snes-wram") &&
      write.address !== null &&
      write.source_ref === link.write_ref &&
      effect !== null &&
      gameplayPhysicalWrite(effect, write, position)
      ? { write, effect }
      : null;
  }
  common(
    link: Anchor,
    read: GameplayAccess,
    mask: number | null,
    anchor: { write: GameplayAccess; effect: GameplayEffect },
  ): Written {
    this.allocation?.reserve(384, "input-data-clue");
    return {
      input_ref: read.source_ref,
      mask,
      read,
      ...anchor,
      source_refs: link.source_refs,
    };
  }
  registers() {
    for (const effect of this.query.clues.state_changes) {
      if (this.effect(effect.point.id) !== effect) continue;
      for (const input of effect.register_inputs) {
        const read = this.input(input.input_ref, input.input_point_id);
        if (read === null) continue;
        this.allocation?.reserve(384, "input-data-register-clue");
        this.result.push({
          kind: "register",
          input_ref: input.input_ref,
          mask: input.mask,
          read,
          effect,
          register_input: input,
          source_refs: input.source_refs,
        });
      }
    }
  }
  copies() {
    for (const link of this.query.clues.input_state_links ?? []) {
      const read = this.input(link.input_ref, link.input_point_id),
        anchor = this.anchor(link);
      if (
        read === null ||
        anchor === null ||
        anchor.write.space !== link.space ||
        anchor.write.address !== link.address
      )
        continue;
      this.result.push({
        ...this.common(link, read, link.mask, anchor),
        kind: "copy",
        link,
      });
    }
  }
  results() {
    for (const link of this.query.clues.input_result_links ?? []) {
      const read = this.input(link.input_ref, link.input_point_id),
        anchor = this.anchor(link, link.byte_position),
        operand = this.query.index.accesses.get(link.operand_read_ref);
      if (
        read === null ||
        anchor === null ||
        anchor.write.space !== "snes-wram" ||
        anchor.effect.write_facts.find(
          (fact) => fact.write_ref === link.write_ref,
        )?.phase !== "rmw-result" ||
        operand?.kind !== "read" ||
        operand.purpose !== "data" ||
        operand.source_ref !== link.operand_read_ref ||
        operand.point_id !== link.write_point_id ||
        !this.query.scope.has(operand.point_id) ||
        !anchor.effect.operand_reads?.some(
          (item) =>
            item.read_ref === operand.source_ref &&
            item.byte_position === link.byte_position,
        )
      )
        continue;
      this.result.push({
        ...this.common(link, read, link.mask, anchor),
        kind: "result",
        link,
        operand,
      });
    }
  }
  bits() {
    for (const link of this.query.clues.input_bit_links ?? []) {
      const read = this.input(link.input_ref, link.input_point_id),
        anchor = this.anchor(
          link,
          "byte_position" in link ? link.byte_position : 0,
        );
      if (
        read === null ||
        anchor === null ||
        anchor.write.space !== link.space ||
        anchor.write.address !== link.address
      )
        continue;
      this.result.push({
        ...this.common(link, read, 1 << link.source_bit, anchor),
        kind: "bit",
        link,
      });
    }
  }
  pairs() {
    for (const link of this.query.clues.input_pair_links ?? []) {
      const earlier = this.input(
          link.earlier_input_ref,
          link.earlier_input_point_id,
        ),
        later = this.input(link.later_input_ref, link.later_input_point_id),
        anchor = this.anchor(
          link,
          "byte_position" in link ? link.byte_position : 0,
        );
      if (
        earlier === null ||
        later === null ||
        earlier === later ||
        anchor === null ||
        anchor.write.space !== link.space ||
        anchor.write.address !== link.address
      )
        continue;
      this.result.push(
        {
          ...this.common(link, earlier, 1 << link.earlier_source_bit, anchor),
          kind: "pair",
          link,
          position: "earlier",
          other_read: later,
        },
        {
          ...this.common(link, later, 1 << link.later_source_bit, anchor),
          kind: "pair",
          link,
          position: "later",
          other_read: earlier,
        },
      );
    }
  }
}

/** Project admitted original packets only; absent inventories provide no new relation. */
export function projectGameplayInputDataClues(
  query: GameplayInputDataQuery,
): readonly GameplayInputDataClue[] {
  const projection = new InputDataProjection(query);
  projection.copies();
  projection.results();
  projection.bits();
  projection.pairs();
  projection.registers();
  return projection.result;
}
