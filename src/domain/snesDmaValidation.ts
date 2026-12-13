import { isDeepStrictEqual } from "node:util";
import type { SnesExaminedState } from "./snesCodeDiscovery.js";
import type { SnesCodeDiscovery } from "./snesCodeDiscovery.js";
import { snesBlockMoveStep } from "./snesBlockMove.js";
import { clearSnesStackFacts } from "./snesControlFlow.js";
import { planSnesDmaTransfer, runSnesDmaTransfer } from "./snesDma.js";
import type { SnesMemoryProofTransaction } from "./snesMemoryProofTransaction.js";

export const validateSnesDmaStart = (
  state: Extract<SnesExaminedState, { status: "decoded" }>,
  proof: SnesMemoryProofTransaction,
): void => {
  const dma = proof.memory.dma;
  const trigger = dma.trigger_indices
    .map((index) => dma.owner.triggers[index]!)
    .find((item) => item.write.value !== 0);
  const delayed =
    trigger !== undefined &&
    trigger.grace_write === null &&
    snesBlockMoveStep(state.instruction, state.facts) === null;
  const cursor =
    trigger === undefined || delayed
      ? null
      : dma.owner.cursor(
          state.index,
          trigger.index,
          null,
          trigger.write.definite ? trigger.write.value : null,
        );
  if (
    state.facts_after.dma_cursor !== cursor ||
    state.facts_after.dma_pending_trigger !== (delayed ? trigger.index : null)
  )
    proof.owner.issue(
      ["states", state.index, "facts_after", "dma_cursor"],
      "An enable with no later CPU step waits for its boundary read; an actual trailing write or block-move idle starts DMA directly after its complete effects.",
    );
};

export const validateSnesDmaPrefetch = (
  state: Extract<SnesExaminedState, { status: "dma-prefetch" }>,
  proof: SnesMemoryProofTransaction,
): void => {
  const trigger =
    state.facts.dma_pending_trigger === null
      ? undefined
      : proof.memory.dma.owner.triggers[state.facts.dma_pending_trigger];
  if (
    trigger === undefined ||
    trigger.index !== state.trigger_index ||
    trigger.grace_write !== null ||
    state.facts.dma_cursor !== null ||
    state.facts.stack_bus_cursor !== null ||
    state.facts.prefetch_index !== null
  ) {
    proof.owner.issue(
      ["states", state.index],
      "A pre-MDMA CPU read requires its earlier pending ordinary enable and no prior unconsumed byte or active transfer.",
    );
    return;
  }
  const byte = proof.read(state.address);
  const after = proof.finish({
    ...state.facts,
    dma_pending_trigger: null,
    prefetch_index: proof.owner.prefetch.capture(
      state.index,
      byte,
      proof.knownByte(byte),
    ),
    dma_cursor: proof.memory.dma.owner.cursor(
      state.index,
      trigger.index,
      null,
      trigger.write.definite ? trigger.write.value : null,
    ),
  });
  if (
    !isDeepStrictEqual(after, state.facts_after) ||
    state.effects.length !== 0 ||
    !isDeepStrictEqual(state.data_reads, [byte])
  )
    proof.owner.issue(
      ["states", state.index],
      "The grace CPU read occurs once before MDMA, retaining its byte, port effect and exact newly active cursor without CPU instruction effects.",
    );
};

export const validateSnesDmaState = (
  state: Extract<
    SnesExaminedState,
    { status: "dma-transfer" | "dma-unresolved" }
  >,
  proof: SnesMemoryProofTransaction,
): void => {
  const issue = (field: string, message: string) =>
    proof.owner.issue(["states", state.index, field], message);
  const dma = proof.memory.dma;
  const cursor =
    state.facts.dma_cursor === null
      ? undefined
      : dma.owner.cursors[state.facts.dma_cursor];
  if (cursor === undefined) {
    issue("facts", "DMA work must identify an earlier admitted cursor.");
    return;
  }
  const plan = planSnesDmaTransfer(
    cursor,
    state.facts.hdma_enable,
    (offset) => dma.value(offset),
    state.facts.hdma_schedule !== null,
  );
  if (plan.ok) {
    const reads = runSnesDmaTransfer(
      plan.value,
      cursor.channel!,
      proof,
      (offset, value, source) => dma.record(offset, value, source),
    );
    if (
      state.status !== "dma-transfer" ||
      !isDeepStrictEqual(state.transfer, plan.value) ||
      !isDeepStrictEqual(state.data_reads, reads)
    )
      issue(
        "transfer",
        "Each DMA byte must derive from the current channel configuration, phase and bus validity rules.",
      );
    const after = proof.finish(proof.memory.stackAfter(state.facts));
    after.dma_cursor = dma.owner.advance(
      state.index,
      cursor,
      plan.value.count_after,
    );
    if (!isDeepStrictEqual(state.facts_after, after))
      issue(
        "facts_after",
        "DMA changes only its bus effects, stack alias proofs and channel cursor; CPU register facts remain suspended.",
      );
    const effects = proof.memory.clobbersStack
      ? ["DMA writes may overwrite protected stack bytes."]
      : [];
    if (!isDeepStrictEqual(state.effects, effects))
      issue("effects", "DMA effects must preserve stack alias uncertainty.");
  } else {
    proof.memory.unknownWrite(plan.error.reason, {
      dmaConfiguration: "preserved",
    });
    dma.unresolved(cursor);
    const after = {
      ...proof.finish(clearSnesStackFacts(state.facts)),
      dma_cursor: null,
    };
    if (
      state.status !== "dma-unresolved" ||
      state.message !== plan.error.reason ||
      !isDeepStrictEqual(state.missing_registers, plan.error.missing_registers)
    )
      issue(
        "message",
        "An unresolved DMA span must retain its actual missing configuration or scheduling context.",
      );
    if (
      !isDeepStrictEqual(state.facts_after, after) ||
      !isDeepStrictEqual(state.effects, [plan.error.reason])
    )
      issue(
        "facts_after",
        "Unresolved DMA must clear prior WRAM/stack/port proof and uncertain source/count registers before resuming.",
      );
  }
};

export const validateSnesDmaEdges = (
  graph: SnesCodeDiscovery,
  issue: (path: (string | number)[], message: string) => void,
): void => {
  const byState = new Map<number, SnesCodeDiscovery["edges"]>();
  for (const edge of graph.edges) {
    const edges = byState.get(edge.from_state) ?? [];
    edges.push(edge);
    byState.set(edge.from_state, edges);
  }
  for (const state of graph.states) {
    const cursor = state.facts.dma_cursor;
    if (
      (cursor !== null &&
        (graph.dma_cursors[cursor] === undefined ||
          graph.dma_cursors[cursor]!.origin_state >= state.index)) ||
      ((state.status === "decoded" ||
        state.status === "frontier" ||
        state.status === "stack-step") &&
        cursor !== null) ||
      ((state.status === "dma-transfer" || state.status === "dma-unresolved") &&
        cursor === null)
    )
      issue(
        ["states", state.index, "facts", "dma_cursor"],
        "Only an earlier admitted DMA cursor may suspend instruction fetch.",
      );
    const pending = state.facts.dma_pending_trigger;
    if (
      pending !== null &&
      (graph.dma_triggers[pending] === undefined ||
        graph.dma_triggers[pending]!.state_index >= state.index ||
        !["pending", "dma-prefetch"].includes(state.status))
    )
      issue(
        ["states", state.index, "facts", "dma_pending_trigger"],
        "Only pending CPU boundary work may carry an earlier MDMA enable awaiting its grace read.",
      );
    if (state.status === "pending" || state.status === "frontier") continue;
    // The stack phase proof owns its exact enable write and suspended continuation.
    if (state.status === "stack-step") continue;
    if (
      state.status !== "decoded" &&
      state.status !== "dma-prefetch" &&
      state.status !== "dma-transfer" &&
      state.status !== "dma-unresolved"
    ) {
      if (cursor !== null)
        issue(
          ["states", state.index],
          "Only DMA work may retain an active MDMA cursor.",
        );
      if (
        (byState.get(state.index) ?? []).some((edge) =>
          edge.kind.startsWith("dma-"),
        )
      )
        issue(
          ["states", state.index],
          "Only DMA work or its decoded trigger may own DMA transitions.",
        );
      continue;
    }
    const edges = byState.get(state.index) ?? [];
    let expected: {
      kind: string;
      admission: string;
      target_address: number;
    }[] = [];
    if (state.status === "decoded") {
      const trigger = state.dma_triggers
        .map((index) => graph.dma_triggers[index])
        .find((item) => item !== undefined && item.write.value !== 0);
      if (trigger === undefined) {
        if (edges.some((edge) => edge.kind.startsWith("dma-")))
          issue(
            ["states", state.index],
            "DMA edges require an examined enable write.",
          );
        continue;
      }
      expected = (
        snesBlockMoveStep(state.instruction, state.facts)?.continuations.map(
          (item) => item.target_address,
        ) ?? [state.instruction.next_address]
      ).map((target_address) => ({
        kind: "dma-start",
        admission: "followed",
        target_address,
      }));
    } else if (state.status === "dma-prefetch")
      expected = [
        {
          kind: "dma-step",
          admission: "followed",
          target_address: state.address,
        },
      ];
    else if (state.status === "dma-transfer")
      expected = [
        {
          kind:
            state.facts_after.dma_cursor === null ? "dma-resume" : "dma-step",
          admission: "followed",
          target_address: state.address,
        },
      ];
    else
      expected = [
        {
          kind: "dma-unresolved",
          admission: "unresolved",
          target_address: state.address,
        },
        {
          kind: "dma-resume",
          admission: "followed",
          target_address: state.address,
        },
      ];
    if (
      !isDeepStrictEqual(
        edges.map(({ kind, admission, target_address }) => ({
          kind,
          admission,
          target_address,
        })),
        expected,
      ) ||
      edges.some(
        (edge) =>
          edge.frame_index !== null ||
          edge.pointer_index !== null ||
          edge.stack_reads.length !== 0 ||
          (edge.admission === "followed" && edge.reason !== null),
      )
    )
      issue(
        ["states", state.index],
        "DMA edges must retain the complete ordered suspension, transfer and CPU-resume transitions.",
      );
    for (const edge of edges.filter(
      (edge) => edge.admission === "unresolved",
    )) {
      const reason = "dma-context";
      const frontiers = graph.frontiers.filter(
        (frontier) =>
          frontier.state_index === state.index && frontier.reason === reason,
      );
      if (
        frontiers.length !== 1 ||
        frontiers[0]!.address !== edge.target_address ||
        frontiers[0]!.message !== edge.reason
      )
        issue(
          ["states", state.index],
          "Every unresolved DMA transition must retain its corresponding reason and frontier.",
        );
    }
  }
};
