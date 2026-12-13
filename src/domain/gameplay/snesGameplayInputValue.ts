import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import type { GameplayValueByte } from "./gameplayValueProvenance.js";

export type SnesGameplayInputState = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
export type SnesGameplayInputLeaf = {
  access_ref: string;
  state: number;
  bit: number;
};
export type SnesGameplayInputProof = {
  refs: readonly string[];
  parents: readonly SnesGameplayInputProof[];
};
export type SnesGameplayCopyOrigin = {
  read: { state: SnesGameplayInputState; index: number } | null;
  parent: SnesGameplayCopyOrigin | null;
  local: boolean;
};
export type SnesGameplayInputBit = {
  expression: number;
  transformed: boolean;
  proof: SnesGameplayInputProof;
  copy: SnesGameplayCopyOrigin | null;
};
export type SnesGameplayInputByte = {
  bits: readonly SnesGameplayInputBit[];
  proof: SnesGameplayInputProof;
  value_source?: GameplayValueByte;
};
export type SnesGameplayRegisterRequest = {
  kind: "register";
  state: SnesGameplayInputState;
  field: SnesRegisterByte;
  after: boolean;
};
export type SnesGameplayInputRequest =
  | SnesGameplayRegisterRequest
  | {
      kind: "read";
      state: SnesGameplayInputState;
      index: number;
    };
export const snesGameplayInputRequestKey = (query: SnesGameplayInputRequest) =>
  query.kind === "read"
    ? `read:${query.state.index}:${query.index}`
    : `register:${query.state.index}:${query.field}:${query.after ? "after" : "before"}`;
export type SnesGameplayInputPlan = {
  dependencies: readonly SnesGameplayInputRequest[];
  build: (values: readonly SnesGameplayInputByte[]) => SnesGameplayInputByte;
};
export const snesGameplayStateRef = (index: number) =>
  `/discovery/states/${index}`;
export const snesGameplayFactsRefs = (
  state: SnesGameplayInputState,
): string[] => [
  `${snesGameplayStateRef(state.index)}/instruction`,
  `${snesGameplayStateRef(state.index)}/facts/ram_version`,
  `${snesGameplayStateRef(state.index)}/facts_after/ram_version`,
];
export function snesGameplayInputProof(
  allocation: GameplayAllocation | undefined,
  refs: readonly string[],
  ...parents: SnesGameplayInputProof[]
): SnesGameplayInputProof {
  allocation?.reserve(
    256 + refs.length * 64 + parents.length * 64,
    "snes-input-proof-node",
  );
  return { refs, parents };
}
export function snesGameplayInputWithRefs(
  allocation: GameplayAllocation | undefined,
  value: SnesGameplayInputByte,
  refs: readonly string[],
  local: boolean,
): SnesGameplayInputByte {
  allocation?.reserve(128 + 8 * 320, "snes-input-byte-copy");
  return {
    ...(value.value_source === undefined
      ? {}
      : { value_source: value.value_source }),
    proof: snesGameplayInputProof(allocation, refs, value.proof),
    bits: value.bits.map((bit) => ({
      ...bit,
      proof: snesGameplayInputProof(allocation, refs, bit.proof),
      copy:
        bit.copy === null || !local
          ? bit.copy
          : { parent: bit.copy, read: null, local: true },
    })),
  };
}
export function* snesGameplayInputReferenceValues(
  allocation: GameplayAllocation | undefined,
  ...roots: SnesGameplayInputProof[]
): Generator<string> {
  allocation?.reserve(256 + roots.length * 64, "snes-input-proof-worklist");
  const seen = new Set<SnesGameplayInputProof>(),
    pending = [...roots];
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (seen.has(current)) continue;
    allocation?.reserve(64, "snes-input-proof-visited");
    seen.add(current);
    yield* current.refs;
    for (const parent of current.parents) {
      allocation?.reserve(64, "snes-input-proof-pending");
      pending.push(parent);
    }
  }
}
