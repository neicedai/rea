import type { GameplayConditionSubject } from "./cartridgeGameplay.js";
import { snesGameplayInputAddress } from "./snesGameplayAccesses.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import { SnesGameplayInputResolver } from "./snesGameplayInputResolver.js";
import {
  snesGameplayStateRef,
  snesGameplayFactsRefs,
  snesGameplayInputReferenceValues,
  type SnesGameplayInputState as State,
  type SnesGameplayCopyOrigin,
} from "./snesGameplayInputValue.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";

type Role = GameplayConditionSubject["role"];
export function snesGameplayReadSubject(query: {
  state: State;
  index: number;
  role: Role;
  byte_position: 0 | 1;
  mask: number;
  refs?: readonly string[];
  local?: boolean;
  allocation?: GameplayAllocation | undefined;
}): GameplayConditionSubject[] {
  const byte = query.state.data_reads[query.index];
  if (byte === undefined || query.mask === 0) return [];
  const access_ref = `${snesGameplayStateRef(query.state.index)}/data_reads/${query.index}`,
    common = {
      mask: query.mask === 255 ? null : query.mask,
      role: query.role,
      byte_position: query.byte_position,
      at_point_id: `snes-state:${query.state.index}`,
      source_refs: gameplayReferences(
        query.allocation,
        "snes-input-read-proof",
        [access_ref],
        snesGameplayFactsRefs(query.state),
        query.refs ?? [],
      ),
    };
  if (byte.source !== "rom" && snesGameplayInputAddress(byte.cpu_address))
    return [
      {
        ...common,
        kind: "input-read",
        access_ref,
        relation: query.local ? "local-dataflow" : "actual-read",
      },
    ];
  if (
    (byte.source === "ram" || byte.source === "wram-port") &&
    byte.ram_offset !== null
  )
    return [
      {
        ...common,
        kind: "state-variable",
        space: "snes-wram",
        address: byte.ram_offset,
        access_ref,
        relation: "actual-read",
      },
    ];
  return [];
}

/** Legacy subjects are a projection of the same byte expressions used by the new
 * bit functions. Only original copies and immediate AND retain copy identity. */
export class SnesGameplayInputTrace extends SnesGameplayInputResolver {
  valueProvenance() {
    return this.finishValues();
  }
  register(query: {
    state: State;
    field: SnesRegisterByte;
    role: Role;
    byte_position: 0 | 1;
    mask: number;
    after: boolean;
    require_value_continuity?: true;
  }): GameplayConditionSubject[] {
    const value = this.byte(query);
    this.allocation?.reserve(256, "snes-input-copy-projection");
    const reads = new Map<
        string,
        { state: State; index: number; mask: number; local: boolean }
      >(),
      roots = [];
    for (const [bit, source] of value.bits.entries()) {
      if ((query.mask & (1 << bit)) === 0 || source.copy === null) continue;
      this.allocation?.reserve(64, "snes-input-copy-proof-root");
      roots.push(source.proof);
      let cursor: SnesGameplayCopyOrigin | null = source.copy,
        local = false;
      while (cursor !== null) {
        local ||= cursor.local;
        if (cursor.read !== null) {
          const { state, index } = cursor.read,
            key = `${state.index}:${index}`,
            previous = reads.get(key);
          if (previous === undefined) {
            this.allocation?.reserve(384, "snes-input-copy-read");
            reads.set(key, { state, index, mask: 1 << bit, local });
          } else {
            previous.mask |= 1 << bit;
            previous.local ||= local;
          }
        }
        cursor = cursor.parent;
      }
    }
    const refs = gameplayReferences(
      this.allocation,
      "snes-input-copy-proof",
      snesGameplayInputReferenceValues(this.allocation, ...roots),
    );
    this.allocation?.reserve(128, "snes-input-copy-subject-output");
    const subjects: GameplayConditionSubject[] = [];
    for (const read of reads.values()) {
      if (
        query.require_value_continuity === true &&
        !this.path.preservesValues(read.state.index, query.state.index)
      )
        continue;
      const found = snesGameplayReadSubject({
        ...read,
        role: query.role,
        byte_position: query.byte_position,
        refs,
        allocation: this.allocation,
      });
      this.allocation?.reserve(
        found.length * 64,
        "snes-input-copy-subject-output",
      );
      subjects.push(...found);
    }
    return subjects;
  }
}
