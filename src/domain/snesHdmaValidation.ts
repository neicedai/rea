import { isDeepStrictEqual } from "node:util";
import type {
  SnesCodeDiscovery,
  SnesExaminedState,
} from "./snesCodeDiscovery.js";
import { runSnesHdmaStep } from "./snesHdmaExecution.js";
import type { SnesMemoryProofTransaction } from "./snesMemoryProofTransaction.js";

type Issue = (path: (string | number)[], message: string) => void;
export const validateSnesHdmaState = (
  state: Extract<SnesExaminedState, { status: "hdma-step" }>,
  proof: SnesMemoryProofTransaction,
): void => {
  const schedule =
    state.facts.hdma_schedule === null
      ? undefined
      : proof.memory.owner.hdma.schedules[state.facts.hdma_schedule];
  const event = schedule?.events[state.facts.hdma_event_index];
  if (
    event === undefined ||
    event.before_address !== state.address ||
    state.facts.dma_cursor !== null
  ) {
    proof.owner.issue(
      ["states", state.index],
      "HDMA work requires its own caller-qualified event at a CPU boundary outside MDMA.",
    );
    return;
  }
  const expected = runSnesHdmaStep(
    state.index,
    state.facts,
    event,
    proof.memory,
    (address) => proof.read(address),
  );
  const after = proof.finish(expected.facts);
  if (
    !isDeepStrictEqual(state.facts_after, after) ||
    !isDeepStrictEqual(state.hdma_step, expected.step) ||
    state.hdma_outcome !== expected.outcome ||
    state.message !== expected.message ||
    !isDeepStrictEqual(state.missing_registers, expected.missing_registers) ||
    !isDeepStrictEqual(state.effects, expected.effects) ||
    !isDeepStrictEqual(state.data_reads, expected.reads)
  )
    proof.owner.issue(
      ["states", state.index],
      "HDMA steps must retain ordered table/data reads, channel progress, bus effects and the resulting RAM/stack/CPU context.",
    );
};

export const validateSnesHdmaFlow = (
  graph: SnesCodeDiscovery,
  issue: Issue,
): void => {
  const rootSchedules = new Map<number, number>();
  for (const [position, schedule] of graph.hdma_schedules.entries()) {
    if (
      schedule.index !== position ||
      graph.roots[schedule.root_input_index] === undefined ||
      rootSchedules.has(schedule.root_input_index)
    )
      issue(
        ["hdma_schedules", position],
        "Each retained HDMA schedule must preserve its position and unique caller root.",
      );
    rootSchedules.set(schedule.root_input_index, position);
  }
  for (const root of graph.roots) {
    const facts = graph.states[root.state_index]?.facts;
    if (
      facts?.hdma_schedule !== (rootSchedules.get(root.input_index) ?? null) ||
      facts.hdma_event_index !== 0 ||
      facts.hdma_version !== null ||
      facts.hdma_cursor !== null
    )
      issue(
        ["roots", root.input_index],
        "HDMA roots preserve schedule omission, explicit assumptions and initially unknown channel progress.",
      );
  }
  const byState = new Map<number, SnesCodeDiscovery["edges"]>();
  for (const edge of graph.edges) {
    const edges = byState.get(edge.from_state) ?? [];
    edges.push(edge);
    byState.set(edge.from_state, edges);
  }
  for (const state of graph.states) {
    const facts = state.facts;
    const schedule =
      facts.hdma_schedule === null
        ? undefined
        : graph.hdma_schedules[facts.hdma_schedule];
    const event = schedule?.events[facts.hdma_event_index];
    if (
      (facts.hdma_schedule !== null &&
        (schedule === undefined ||
          facts.hdma_event_index > schedule.events.length)) ||
      (facts.hdma_schedule === null &&
        (facts.hdma_event_index !== 0 ||
          facts.hdma_version !== null ||
          facts.hdma_cursor !== null))
    )
      issue(
        ["states", state.index, "facts"],
        "HDMA progress must identify its retained event assumptions and a valid position.",
      );
    for (const [field, pool] of [
      ["hdma_version", graph.hdma_versions],
      ["hdma_cursor", graph.hdma_cursors],
    ] as const) {
      const index = facts[field];
      if (
        index !== null &&
        (pool[index] === undefined || pool[index]!.origin_state >= state.index)
      )
        issue(
          ["states", state.index, "facts", field],
          "HDMA facts must identify earlier examined internal state and cursors.",
        );
    }
    const due =
      facts.dma_cursor === null &&
      facts.stack_bus_cursor === null &&
      (facts.hdma_cursor !== null || event?.before_address === state.address);
    if (
      (state.status === "decoded" ||
        state.status === "frontier" ||
        state.status === "interrupt-entry") &&
      due
    )
      issue(
        ["states", state.index],
        "CPU fetch cannot precede a caller-qualified pending HDMA event.",
      );
    if (state.status === "pending" || state.status === "frontier") continue;
    const edges = byState.get(state.index) ?? [];
    if (state.status !== "hdma-step") {
      if (edges.some((edge) => edge.kind.startsWith("hdma-")))
        issue(
          ["states", state.index],
          "Only HDMA work may produce HDMA transitions.",
        );
      if (
        state.status === "decoded" &&
        [
          "hdma_schedule",
          "hdma_event_index",
          "hdma_version",
          "hdma_cursor",
        ].some(
          (field) =>
            state.facts_after[field as keyof typeof facts] !==
            facts[field as keyof typeof facts],
        )
      )
        issue(
          ["states", state.index, "facts_after"],
          "CPU instructions preserve the assumed event position and internal HDMA flags.",
        );
      continue;
    }
    if (
      !due ||
      event === undefined ||
      event.before_address !== state.address ||
      facts.dma_cursor !== null
    )
      issue(
        ["states", state.index],
        "HDMA work must belong to the next event at its suspended CPU address.",
      );
    const expected =
      state.hdma_outcome === "unresolved"
        ? [
            {
              kind: "hdma-unresolved",
              admission: "unresolved",
              target_address: state.address,
            },
            {
              kind: "hdma-resume",
              admission: "followed",
              target_address: state.address,
            },
          ]
        : [
            {
              kind:
                state.hdma_outcome === "continue" ? "hdma-step" : "hdma-resume",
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
          (edge.admission === "followed"
            ? edge.reason !== null
            : edge.reason !== state.message),
      )
    )
      issue(
        ["states", state.index],
        "HDMA edges must retain complete ordered work, uncertainty and CPU resumption without invented call/return proofs.",
      );
    if (state.hdma_outcome === "unresolved") {
      const frontiers = graph.frontiers.filter(
        (frontier) => frontier.state_index === state.index,
      );
      if (
        frontiers.length !== 1 ||
        frontiers[0]!.reason !== "hdma-context" ||
        frontiers[0]!.message !== state.message ||
        frontiers[0]!.address !== state.address
      )
        issue(
          ["states", state.index],
          "Unresolved HDMA effects must retain their actual frontier and missing context.",
        );
    }
  }
};
