import { expect, it } from "vitest";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  discoverSnesCodeInputSchema,
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";
import { decodeSnesInstruction } from "./snesCpu.js";
import { resolveSnesIndirectPointer } from "./snesDiscoveryPointer.js";
import {
  initialSnesFlowFacts,
  snesFlowFactsKey,
  snesFlowValueProvenanceKey,
} from "./snesControlFlow.js";
import {
  normalizeSnesRegisterBits,
  setSnesRegisterBits,
  setSnesWordRegisterBits,
} from "./snesRegisterBits.js";

it("keeps an old segment's coordinate identity separate from its source-state witness", () => {
  const facts = {
    ...initialSnesFlowFacts(0xfffd),
    stack_index: 1,
    stack_height: 2,
    stack_anchor: {
      sp_value: 0xffff,
      e: false,
      stack_index: 1,
      stack_height: 2,
      origin_state: 4,
    },
  };
  const alternate = {
    ...facts,
    stack_anchor: { ...facts.stack_anchor, origin_state: 7 },
  };
  expect(snesFlowFactsKey(facts)).toBe(snesFlowFactsKey(alternate));
  expect(snesFlowValueProvenanceKey(facts)).not.toBe(
    snesFlowValueProvenanceKey(alternate),
  );
  for (const anchor of [
    null,
    { ...facts.stack_anchor, sp_value: 1 },
    { ...facts.stack_anchor, e: true },
    { ...facts.stack_anchor, stack_index: 0 },
    { ...facts.stack_anchor, stack_height: 1 },
  ])
    expect(snesFlowFactsKey({ ...facts, stack_anchor: anchor })).not.toBe(
      snesFlowFactsKey(facts),
    );
});

it("keys every retained source span while keeping its examined birth in provenance", () => {
  const older = {
    sp_value: 0x1fea,
    e: false,
    stack_index: 5,
    stack_height: 6,
    origin_state: 4,
  };
  const facts = {
    ...initialSnesFlowFacts(),
    stack_index: 8,
    stack_height: 9,
    stack_anchor: {
      sp_value: 0x10ed,
      e: false,
      stack_index: 8,
      stack_height: 3,
      origin_state: 8,
      opaque_tail_index: 6,
      older_positions: [older],
    },
  };
  const alternate = structuredClone(facts);
  alternate.stack_anchor.origin_state++;
  alternate.stack_anchor.older_positions[0]!.origin_state++;
  expect(snesFlowFactsKey(alternate)).toBe(snesFlowFactsKey(facts));
  expect(snesFlowValueProvenanceKey(alternate)).not.toBe(
    snesFlowValueProvenanceKey(facts),
  );
  for (const changed of [
    { ...older, sp_value: 0x1feb },
    { ...older, e: true },
    { ...older, stack_index: 4 },
    { ...older, stack_height: 5 },
    { ...older, head_gap: 1 },
  ])
    expect(
      snesFlowFactsKey({
        ...facts,
        stack_anchor: { ...facts.stack_anchor, older_positions: [changed] },
      }),
    ).not.toBe(snesFlowFactsKey(facts));
  const { older_positions, ...single } = facts.stack_anchor;
  expect(older_positions).toEqual([older]);
  expect(snesFlowFactsKey({ ...facts, stack_anchor: single })).not.toBe(
    snesFlowFactsKey(facts),
  );
});

it("keeps partial D/DBR values distinct while excluding producer annotations from convergence", () => {
  const context = { e: false, m: true, x: true, c: true };
  const facts = (d: number, b: number, origin: number) => {
    const value = initialSnesFlowFacts();
    setSnesWordRegisterBits(
      value,
      "d",
      [
        { known_mask: 0xfe, value: d },
        { known_mask: 0, value: 0 },
      ],
      context,
      origin,
    );
    setSnesRegisterBits(
      value,
      "dbr",
      { known_mask: 0xfe, value: b },
      context,
      origin,
      0,
    );
    normalizeSnesRegisterBits(value, context);
    return value;
  };
  const initial = facts(0x6a, 0x7e, 1),
    same = facts(0x6a, 0x7e, 9);
  expect(snesFlowFactsKey(initial)).toBe(snesFlowFactsKey(same));
  expect(snesFlowValueProvenanceKey(initial)).not.toBe(
    snesFlowValueProvenanceKey(same),
  );
  expect(snesFlowFactsKey(initial)).not.toBe(
    snesFlowFactsKey(facts(0x68, 0x7e, 1)),
  );
  expect(snesFlowFactsKey(initial)).not.toBe(
    snesFlowFactsKey(facts(0x6a, 0x7c, 1)),
  );
});

const derive = (
  pieces: [number, number[]][],
  root: Partial<SnesDiscoveryRoot> = {},
  maxWorkItems = 1000,
) => {
  const bytes = new Map<number, number>();
  for (const [address, source] of pieces)
    source.forEach((value, offset) =>
      bytes.set((address & 0xff0000) | ((address + offset) & 65535), value),
    );
  return discoverSnesCode(
    (address) => {
      const value = bytes.get(address);
      return value === undefined
        ? err("Not admitted ROM")
        : ok({ file_offset: address, value });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        stack_pointer: 0x1ff0,
        ...root,
      },
    ],
    { maxWorkItems },
  );
};

it("examines every fixed control-pointer byte even when an earlier value is unknown", () => {
  for (const opcode of [0x6c, 0xdc, 0x7c, 0xfc])
    for (const base of [0x217f, 0xffff]) {
      const indexed = opcode === 0x7c || opcode === 0xfc;
      const count = opcode === 0xdc ? 3 : 2;
      const operand = (base - (indexed ? 1 : 0)) & 65535;
      const code = [opcode, operand & 255, operand >>> 8];
      const decoded = decodeSnesInstruction(
        (address) =>
          ok({ value: code[address - 0x808000]!, file_offset: address }),
        0x808000,
        { e: false, m: true, x: true, c: null },
      );
      if (!decoded.ok) throw new Error("Missing literal instruction");
      const addresses = Array.from(
        { length: count },
        (_, position) => (indexed ? 0x800000 : 0) | ((base + position) & 65535),
      );
      for (let missing = 0; missing < 1 << count; missing++) {
        const reads: number[] = [];
        const possible: (number | null)[] = [];
        const pointer = resolveSnesIndirectPointer(
          (address) => {
            const position = reads.length;
            reads.push(address);
            return (missing & (1 << position)) === 0
              ? {
                  source: "rom",
                  cpu_address: address,
                  file_offset: position,
                  value: [0, 0x82, 0x7e][position]!,
                }
              : {
                  source: "unavailable",
                  cpu_address: address,
                  value: null,
                  reason: `literal-unknown-${position}`,
                };
          },
          decoded.value,
          { ...initialSnesFlowFacts(), x_value: 1 },
          { index: 0, state_index: 0, ram_version: null },
          (address) => possible.push(address),
        );
        expect(reads).toEqual(addresses);
        expect(pointer.source_bytes.map((byte) => byte.cpu_address)).toEqual(
          addresses,
        );
        expect(possible).toEqual([]);
        expect(pointer.target_address).toBe(
          missing === 0 ? (opcode === 0xdc ? 0x7e8200 : 0x808200) : null,
        );
        if (missing !== 0) {
          const first = [0, 1, 2].find(
            (position) => (missing & (1 << position)) !== 0,
          )!;
          expect(pointer.reason).toContain(`literal-unknown-${first}`);
        } else expect(pointer.reason).toBe(null);
      }
    }
});

it("rejects omitted late pointer reads, erased port effects and fabricated targets or reasons", async () => {
  const store = (address: number, value: number) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const prefix = [
    ...store(0x7e0600, 0x82),
    ...store(0x2181, 0),
    ...store(0x2182, 6),
    ...store(0x2183, 0),
  ];
  const graph = snesCodeDiscoverySchema.parse(
    await derive([[0x8000, [...prefix, 0x6c, 0x7f, 0x21]]]),
  );
  const pointer = graph.indirect_pointers[0]!;
  const source = graph.states[pointer.state_index]!;
  if (source.status !== "decoded") throw new Error("Missing indirect jump");
  expect(pointer.source_bytes.map((byte) => byte.cpu_address)).toEqual([
    0x217f, 0x2180,
  ]);
  expect(source.facts_after.wram_address_low).toBe(1);
  const edits: ((graph: SnesCodeDiscovery) => void)[] = [
    (changed) => {
      const state = changed.states[pointer.state_index]!;
      if (state.status === "decoded")
        state.instruction.addressing_mode = "absolute";
    },
    (changed) => {
      changed.indirect_pointers.push({
        ...structuredClone(pointer),
        index: changed.indirect_pointers.length,
      });
    },
    (changed) => {
      changed.indirect_pointers = [];
      for (const edge of changed.edges) edge.pointer_index = null;
    },
    (changed) => {
      changed.indirect_pointers[0]!.source_bytes.pop();
    },
    (changed) => {
      changed.indirect_pointers[0]!.source_bytes.reverse();
    },
    (changed) => {
      changed.indirect_pointers[0]!.target_address = 0x8200;
    },
    (changed) => {
      changed.indirect_pointers[0]!.reason =
        "A later unrelated byte is unknown.";
    },
    (changed) => {
      const state = changed.states[pointer.state_index]!;
      if (state.status === "decoded") state.facts_after.wram_address_low = null;
    },
  ];
  for (const edit of edits) {
    const changed = structuredClone(graph);
    edit(changed);
    expect(snesCodeDiscoverySchema.safeParse(changed).success).toBe(false);
  }
  const unknownX = snesCodeDiscoverySchema.parse(
    await derive([[0x8000, [...prefix, 0x7c, 0x7f, 0x21]]]),
  );
  const checkpoint = unknownX.states.find(
    (state) => state.status === "index-value-condition",
  );
  if (checkpoint?.status !== "index-value-condition")
    throw new Error("Missing numeric index checkpoint");
  expect(checkpoint.data_reads).toEqual([]);
  expect(checkpoint.facts_after).toEqual(checkpoint.facts);
  const guessedRead = structuredClone(unknownX);
  const guessedCheckpoint = guessedRead.states[checkpoint.index];
  if (guessedCheckpoint?.status !== "index-value-condition")
    throw new Error("Missing copied numeric index checkpoint");
  guessedCheckpoint.bit_index ^= 1;
  expect(snesCodeDiscoverySchema.safeParse(guessedRead).success).toBe(false);
});

it("rejects forged stack, frame, return and pointer evidence without dereferencing missing records", async () => {
  const graph = await derive([
    [0x8000, [0x20, 0, 0x81, 0x6c, 0, 0x90]],
    [0x8100, [0x60]],
    [0x9000, [0, 0x82]],
    [0x8200, [0xdb]],
  ]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const returned = graph.edges.findIndex((edge) => edge.kind === "return");
  const mutate: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      graph.call_frames[0]!.parent_frame = 0;
    },
    (graph) => {
      graph.stack_bytes[0]!.parent_index = 1;
    },
    (graph) => {
      graph.stack_bytes[0]!.value = 0;
    },
    (graph) => {
      graph.stack_bytes[0]!.physical_address = 0x2000;
    },
    (graph) => {
      graph.edges[returned]!.stack_reads[0] = 9000;
    },
    (graph) => {
      graph.edges[returned]!.stack_reads.reverse();
    },
    (graph) => {
      graph.edges[returned]!.frame_index = null;
    },
    (graph) => {
      graph.edges[returned]!.target_address = 0x018003;
    },
    (graph) => {
      graph.indirect_pointers[0]!.source_bytes[1]!.cpu_address = 0x9101;
    },
    (graph) => {
      graph.indirect_pointers[0]!.source_bytes.pop();
    },
    (graph) => {
      graph.indirect_pointers[0]!.target_address = 0x018200;
    },
    (graph) => {
      graph.indirect_pointers[0]!.state_index = 0;
    },
    (graph) => {
      graph.states[1]!.facts.stack_height = 200;
    },
    (graph) => {
      graph.states[0]!.facts.x_value = 0x100;
    },
    (graph) => {
      graph.edges[0]!.pointer_index = 0;
    },
  ];
  for (const edit of mutate) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
  const missingOperand = structuredClone(graph),
    state = missingOperand.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "JMP",
    );
  if (state?.status !== "decoded")
    throw new Error("Missing pointer instruction");
  state.instruction.source_bytes.length = 1;
  expect(snesCodeDiscoverySchema.safeParse(missingOperand).success).toBe(false);
});

it("retires overwritten opaque ancestors while bounding recursive calls by the original work limit", async () => {
  const graph = await derive([[0x8000, [0x20, 0, 0x80]]], {
    context: { e: true, m: true, x: true, c: null },
    stack_pointer: undefined,
  });
  expect(graph.termination).toBe("work-limit");
  expect(graph.coverage.examined_states).toBe(1000);
  expect(graph.states).toHaveLength(1001);
  expect(graph.call_frames).toHaveLength(1000);
  expect(graph.stack_bytes).toHaveLength(2000);
  expect(graph.call_frames[128]).toMatchObject({
    parent_frame: 127,
    caller_stack_height: 254,
  });
  expect(
    graph.states.slice(128).every((s) => s.facts.stack_height === 256),
  ).toBe(true);
  expect(
    graph.edges.some(
      (edge) => edge.kind === "return" && edge.admission === "followed",
    ),
  ).toBe(false);
  expect(graph.states.at(-1)?.status).toBe("pending");
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
});

it("uses a concrete non-page-01 stack assumption to establish native mode and preserves caller input", async () => {
  const input = {
    path: "/game.sfc",
    roots: [
      {
        address: 0x8000,
        initial_cpu: { m: true, x: true },
        initial_stack_pointer: 0x1ff0,
      },
    ],
  };
  expect(discoverSnesCodeInputSchema.parse(input).roots).toEqual(input.roots);
  const graph = await derive(
    [
      [0x8000, [0x20, 0, 0x81, 0xdb]],
      [0x8100, [0x60]],
    ],
    { context: { e: null, m: true, x: true, c: null } },
  );
  expect(graph.states[0]!.context.e).toBe(false);
  expect(graph.edges.find((edge) => edge.kind === "return")).toMatchObject({
    admission: "followed",
    target_address: 0x8003,
  });
  for (const root of [
    { address: "reset" },
    { address: 0x8000, initial_cpu: { e: true } },
  ])
    for (const sp of [0xff, 0x200, -1, 1.5, 65536])
      expect(
        discoverSnesCodeInputSchema.safeParse({
          path: "/game.sfc",
          roots: [{ ...root, initial_stack_pointer: sp }],
        }).success,
      ).toBe(false);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
});

it("does not reuse a known X after an unmodeled register write or memory load", async () => {
  for (const write of [[0xaa], [0xbe, 0, 0x90]]) {
    const graph = await derive([
      [0x8000, [0xa2, 2, ...write, 0x7c, 0, 0x90]],
      [0x9002, [0, 0x81]],
      [0x8100, [0xdb]],
    ]);
    const address = 0x8002 + write.length;
    const checkpoint = graph.states.find(
      (state) =>
        state.address === address && state.status === "index-value-condition",
    );
    expect(checkpoint).toMatchObject({
      status: "index-value-condition",
      bit_index: 0,
      facts: { x_value: null },
      data_reads: [],
    });
    expect(
      new Set(graph.indirect_pointers.map((pointer) => pointer.x_value)).size,
    ).toBeGreaterThan(1);
    expect(
      graph.indirect_pointers.every((pointer) => pointer.x_value !== null),
    ).toBe(true);
    expect(
      graph.indirect_pointers.find((pointer) => pointer.x_value === 2),
    ).toMatchObject({
      base_address: 0x9002,
      target_address: 0x8100,
    });
    expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  }
});

it("defers indexed call ownership until numeric X is qualified, and clears unmatched return frames", async () => {
  const graph = await derive([[0x8000, [0xfc, 0, 0x90]]]);
  expect(graph.states[0]).toMatchObject({
    status: "index-value-condition",
    bit_index: 0,
    facts_after: { frame_index: null, sp_value: 0x1ff0, stack_height: 0 },
    data_reads: [],
    ram_writes: [],
  });
  expect(graph.call_frames.length).toBeGreaterThan(0);
  for (const frame of graph.call_frames) {
    const call = graph.states[frame.call_state]!;
    expect(call.status).toBe("decoded");
    expect(call.facts.x_value).not.toBeNull();
    expect(
      frame.stack_indices.map((index) => {
        const byte = graph.stack_bytes[index]!;
        return [byte.value, byte.physical_address];
      }),
    ).toEqual([
      [0x80, 0x1ff0],
      [2, 0x1fef],
    ]);
  }
  expect(
    graph.edges
      .filter((edge) => edge.from_state === 0)
      .map((edge) => edge.kind),
  ).toEqual(["index-bit-clear", "index-bit-set"]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const mismatch = await derive([
    [0x8000, [0x20, 0, 0x81]],
    [0x8100, [0x6b]],
  ]);
  expect(mismatch.states[1]).toMatchObject({
    facts_after: {
      frame_index: null,
      stack_index: null,
      stack_height: 0,
      sp_value: 0x1ff1,
    },
  });
  expect(snesCodeDiscoverySchema.parse(mismatch)).toEqual(mismatch);
});
