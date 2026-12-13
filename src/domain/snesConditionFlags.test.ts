import { expect, it } from "vitest";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { ok, err } from "./result.js";

const run = async (
  program: readonly number[],
  root: Partial<SnesDiscoveryRoot> = {},
  pieces: readonly (readonly [number, readonly number[]])[] = [],
) => {
  const bytes = new Map<number, number>();
  for (const [address, code] of [[0x8000, program] as const, ...pieces])
    code.forEach((value, offset) => bytes.set(address + offset, value));
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = bytes.get(address);
        return value === undefined
          ? err("Outside authored ROM")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x8000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: null },
          stack_pointer: 0x1ff0,
          direct_page: 0,
          data_bank: 0,
          ...root,
        },
      ],
      { maxWorkItems: 100 },
    ),
  );
};
const at = (graph: SnesCodeDiscovery, mnemonic: string) => {
  const state = graph.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === mnemonic,
  );
  if (state?.status !== "decoded") throw new Error(`Missing ${mnemonic}`);
  return state;
};
const setZero = (
  graph: SnesCodeDiscovery,
  mnemonic: string,
  value: boolean,
) => {
  const state = at(graph, mnemonic);
  state.facts.condition_flags = { ...state.facts.condition_flags, zero: value };
  state.facts_after.condition_flags = {
    ...state.facts_after.condition_flags,
    zero: value,
  };
};

it("uses the live M relationship to decode byte and word immediate RAM programs", async () => {
  for (const narrow of [true, false]) {
    const graph = await run(
      [
        0x7b,
        0x0f,
        0,
        0x90,
        0,
        narrow ? 0x10 : 0x30,
        1,
        0xdb,
        0xa9,
        0x6b,
        ...(narrow ? [] : [0]),
        0x8f,
        0,
        4,
        0x7e,
        0x22,
        0,
        4,
        0x7e,
        0xdb,
      ],
      {
        direct_page: 0x8000,
        context: { e: false, m: null, x: true, c: false },
      },
      [[0x9000, [0]]],
    );
    expect(at(graph, "LDA").instruction.source_bytes.length).toBe(
      narrow ? 2 : 3,
    );
    expect(at(graph, "LDA").context.m).toBe(narrow);
    expect(at(graph, "RTL")).toBeDefined();
  }
});

it("uses the live X relationship to decode immediate indices and call their table", async () => {
  for (const narrow of [true, false]) {
    const graph = await run(
      [
        0x7b,
        0xaa,
        0x30,
        1,
        0xdb,
        0xa2,
        0,
        ...(narrow ? [] : [0]),
        0xfc,
        0,
        0x90,
        0xdb,
      ],
      {
        direct_page: narrow ? 0x80 : 0x8000,
        context: { e: false, m: false, x: null, c: false },
      },
      [
        [0x9000, [0, 0x81]],
        [0x8100, [0x60]],
      ],
    );
    expect(at(graph, "LDX").instruction.source_bytes.length).toBe(
      narrow ? 2 : 3,
    );
    expect(at(graph, "LDX").context.x).toBe(narrow);
    expect(graph.indirect_pointers[0]?.target_address).toBe(0x8100);
    expect(at(graph, "RTS")).toBeDefined();
  }
});

it("retires M associations on REP/SEP without losing the old value predicate", async () => {
  for (const [modeWrite, branch, currentM] of [
    [0xe2, 0x30, true],
    [0xc2, 0x10, false],
  ] as const) {
    const graph = await run(
      [
        0x7b,
        0x0f,
        0,
        0x90,
        0,
        modeWrite,
        0x20,
        branch,
        1,
        0xdb,
        0xa9,
        0x6b,
        ...(currentM ? [] : [0]),
        0x8f,
        0,
        4,
        0x7e,
        0x22,
        0,
        4,
        0x7e,
        0xdb,
      ],
      {
        direct_page: 0x8000,
        context: { e: false, m: null, x: true, c: false },
      },
      [[0x9000, [0]]],
    );
    expect(at(graph, "LDA").context.m).toBe(currentM);
    expect(at(graph, "LDA").instruction.source_bytes.length).toBe(
      currentM ? 2 : 3,
    );
    expect(at(graph, "RTL")).toBeDefined();
  }
});

it("preserves a byte producer value view when REP selects word X", async () => {
  const graph = await run(
    [0x7b, 0xaa, 0xc2, 0x10, 0x30, 1, 0xdb, 0xa2, 0, 0, 0xfc, 0, 0x90, 0xdb],
    { direct_page: 0x80, context: { e: false, m: false, x: null, c: false } },
    [
      [0x9000, [0, 0x81]],
      [0x8100, [0x60]],
    ],
  );
  expect(at(graph, "REP").facts_after.condition_value?.width ?? true).toBe(
    true,
  );
  expect(at(graph, "LDX").context.x).toBe(false);
  expect(at(graph, "LDX").instruction.source_bytes.length).toBe(3);
  expect(at(graph, "RTS")).toBeDefined();
});

it("keeps historical flags separate from the width selected by XCE", async () => {
  for (const c of [false, true, null]) {
    const graph = await run(
      [
        0x7b,
        0x0f,
        0,
        0x90,
        0,
        0xfb,
        0x30,
        1,
        0xdb,
        0xa9,
        0x6b,
        ...(c === false ? [0] : []),
        0x8f,
        0,
        4,
        0x7e,
        0xdb,
      ],
      { direct_page: 0x8000, context: { e: false, m: null, x: true, c } },
      [[0x9000, [0]]],
    );
    if (c === null) {
      const loads = graph.states.filter(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "LDA",
      );
      expect(loads.map((s) => s.context.m).sort()).toEqual([false, true]);
      for (const s of loads) {
        if (s.status !== "decoded") throw new Error("Missing qualified load");
        expect(s.facts.condition_flags.negative).toBe(true);
        expect(s.instruction.source_bytes.length).toBe(s.context.m ? 2 : 3);
      }
      expect(
        graph.states.some(
          (s) =>
            s.status === "mode-condition" &&
            s.cause === "xce" &&
            s.flag === "c",
        ),
      ).toBe(true);
    } else {
      expect(at(graph, "LDA").instruction.source_bytes.length).toBe(c ? 2 : 3);
      expect(at(graph, "LDA").context.m).toBe(c);
      expect(
        graph.ram_writes.find((write) => write.ram_offset === 0x400)?.value,
      ).toBe(0x6b);
    }
  }
});

it("does not recover M from TCD/TDC/TSC/XBA fixed-width flags", async () => {
  for (const [prefix, branch] of [
    [[0x7b, 0x5b], 0x30],
    [[0x7b], 0x30],
    [[0x3b], 0x10],
    [[0x7b, 0xeb], 0x30],
  ] as const) {
    const graph = await run([...prefix, branch, 1, 0xdb, 0xa9, 0x6b, 0xdb], {
      direct_page: 0x8000,
      context: { e: false, m: null, x: true, c: false },
    });
    expect(
      graph.states.some(
        (state) =>
          state.status === "mode-condition" &&
          state.cause === "instruction-width" &&
          state.flag === "m" &&
          state.context.m === null,
      ),
    ).toBe(true);
  }
});

it("establishes native E from a discovered word mode before protecting RAM call frames", async () => {
  const graph = await run(
    [
      0x7b, 0x0f, 0, 0x90, 0, 0x30, 1, 0xdb, 0xa9, 0x6b, 0, 0x8f, 0, 4, 0x7e,
      0x22, 0, 4, 0x7e, 0xdb,
    ],
    {
      direct_page: 0x8000,
      stack_pointer: 0x1f0,
      context: { e: null, m: null, x: true, c: false },
    },
    [[0x9000, [0]]],
  );
  expect(at(graph, "TDC").context.e).toBe(null);
  expect(at(graph, "LDA").context.e).toBe(false);
  expect(at(graph, "LDA").context.m).toBe(false);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from_state: at(graph, "RTL").index,
      frame_index: expect.any(Number),
      admission: "followed",
    }),
  );
});

it("applies an inferred byte X view to both physical index high bytes", async () => {
  const graph = await run(
    [
      0x7b, 0xa8, 0xa9, 0x80, 0, 0xaa, 0x30, 1, 0xdb, 0xa2, 0, 0xfc, 0, 0x90,
      0xdb,
    ],
    { direct_page: 0x8006, context: { e: false, m: false, x: null, c: false } },
    [
      [0x9000, [0, 0x81]],
      [0x8100, [0x60]],
    ],
  );
  expect(at(graph, "LDX").context.x).toBe(true);
  expect(at(graph, "LDX").facts.y_value).toBe(6);
  expect(at(graph, "RTS")).toBeDefined();
});

it("rejects a forged fixed producer width despite matching successor witnesses", async () => {
  const graph = await run([0x8a, 0xea, 0xdb], {
    context: { e: false, m: null, x: false, c: false },
  });
  const forged = structuredClone(graph);
  let changed = 0;
  for (const state of forged.states)
    for (const facts of [
      state.facts,
      ...("facts_after" in state ? [state.facts_after] : []),
    ])
      if (facts.condition_value !== null) {
        facts.condition_value.width = !facts.condition_value.width;
        changed++;
      }
  expect(changed).toBeGreaterThan(0);
  const parsed = snesCodeDiscoverySchema.safeParse(forged);
  expect(parsed.success).toBe(false);
  if (!parsed.success)
    expect(parsed.error.issues.every((issue) => issue.code === "custom")).toBe(
      true,
    );
});

it("uses a zero branch on loaded X to resolve its ROM jump table", async () => {
  const graph = await run([0xae, 0, 9, 0xf0, 0x0b, 0xdb], {}, [
    [0x8010, [0x7c, 0, 0x90]],
    [0x9000, [0, 0x81]],
    [0x8100, [0xdb]],
  ]);
  expect(graph.indirect_pointers[0]!.target_address).toBe(0x8100);
  expect(at(graph, "JMP").facts.x_value).toBe(0);
  expect(at(graph, "STP").facts.x_value).toBe(null);
});

it("uses a negative branch on A to derive callable RAM code", async () => {
  const graph = await run([
    0xad, 0, 9, 0x30, 1, 0xdb, 0x29, 0x80, 0x49, 0xeb, 0x8f, 0, 4, 0x7e, 0x22,
    0, 4, 0x7e, 0xdb,
  ]);
  expect(
    graph.ram_writes.find((write) => write.ram_offset === 0x400)?.value,
  ).toBe(0x6b);
  const rtl = at(graph, "RTL");
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from_state: rtl.index,
      kind: "return",
      admission: "followed",
      frame_index: expect.any(Number),
    }),
  );
});

it("retains a proven sign bit after REP replaces N", async () => {
  const graph = await run([
    0xad, 0, 9, 0x30, 1, 0xdb, 0xc2, 0x80, 0x29, 0x80, 0x49, 0xeb, 0x8f, 0, 4,
    0x7e, 0x22, 0, 4, 0x7e, 0xdb,
  ]);
  expect(at(graph, "REP").facts_after.condition_flags.negative).toBe(false);
  expect(at(graph, "REP").facts_after.register_byte_facts?.a_low).toMatchObject(
    { known_mask: 128, value: 128 },
  );
  expect(
    graph.ram_writes.find((write) => write.ram_offset === 0x400)?.value,
  ).toBe(0x6b);
  expect(at(graph, "RTL")).toBeDefined();
});

it("keeps branch-derived bits through a partial ordinary push and pull", async () => {
  const graph = await run([
    0xad, 0, 9, 0x30, 1, 0xdb, 0x48, 0x68, 0x29, 0x80, 0x49, 0xeb, 0x8f, 0, 4,
    0x7e, 0x22, 0, 4, 0x7e, 0xdb,
  ]);
  const pushed = graph.stack_bytes.find(
    (byte) => byte.origin_state === at(graph, "PHA").index,
  );
  expect(pushed?.byte_facts).toMatchObject({
    known_mask: 128,
    value: 128,
    origin_state: at(graph, "PHA").index,
  });
  expect(
    graph.ram_writes.find((write) => write.ram_offset === 0x400)?.value,
  ).toBe(0x6b);
  expect(at(graph, "RTL")).toBeDefined();
});

it("excludes zero after a negative register branch without constraining its sibling", async () => {
  const graph = await run([
    0xad, 0, 9, 0x30, 1, 0xdb, 0xf0, 2, 0xdb, 0xea, 0xdb,
  ]);
  expect(at(graph, "BEQ").facts.condition_flags.zero).toBe(false);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from_state: at(graph, "BEQ").index,
      kind: "branch-taken",
      admission: "excluded",
    }),
  );
  expect(graph.states.some((state) => state.address === 0x800a)).toBe(false);
  expect(at(graph, "STP").facts.condition_flags.zero).toBe(null);
});

it("uses equal and one-bit-unequal comparison branches to generate RAM RTL", async () => {
  for (const [preparation, compared, branch] of [
    [[], 0x6b, 0xf0],
    [[0x29, 1, 0x09, 0x6a], 0x6a, 0xd0],
  ] as const) {
    const graph = await run([
      0xad,
      0,
      9,
      ...preparation,
      0xc9,
      compared,
      branch,
      1,
      0xdb,
      0x8f,
      0,
      4,
      0x7e,
      0x22,
      0,
      4,
      0x7e,
      0xdb,
    ]);
    expect(
      graph.ram_writes.find((write) => write.ram_offset === 0x400)?.value,
    ).toBe(0x6b);
    expect(at(graph, "RTL")).toBeDefined();
  }
});

it("does not bind caller or restored flags to an unrelated current accumulator", async () => {
  for (const program of [
    [0x30, 1, 0xdb],
    [0x08, 0xad, 0, 9, 0x28, 0x30, 1, 0xdb],
  ]) {
    const graph = await run(
      [...program, 0x29, 0x80, 0x49, 0xeb, 0x8f, 0, 4, 0x7e, 0xdb],
      { condition_flags: { negative: true } },
    );
    expect(
      graph.ram_writes.find((write) => write.ram_offset === 0x400)?.value,
    ).toBe(null);
    expect(at(graph, "BMI").facts.condition_value).toBe(null);
  }
});

it("retains joint original word N/Z without borrowing a truncated replacement high byte", async () => {
  const graph = await run([0xae, 0, 9, 0xe2, 0x10, 0x30, 1, 0xdb, 0xdb], {
    context: { e: false, m: true, x: false, c: null },
  });
  expect(at(graph, "SEP").facts_after.condition_value).toEqual({
    register: null,
    width: false,
    byte_sources: { low: "x_low", high: null },
    origin_state: at(graph, "LDX").index,
    negative: true,
    zero: { known_mask: 65535, value: 0 },
  });
  expect(at(graph, "SEP").facts_after.condition_flags.negative).toBe(null);
  expect(
    graph.edges
      .filter((edge) => edge.from_state === at(graph, "BMI").index)
      .map((edge) => edge.admission),
  ).toEqual(["followed", "followed"]);
});

it("preserves an index predicate when widening or clearing an already zero high byte", async () => {
  for (const [prefix, m, x] of [
    [[0xae, 0, 9, 0xc2, 0x10], true, true],
    [[0xad, 0, 9, 0x29, 255, 0, 0xaa, 0xe2, 0x10], false, false],
  ] as const) {
    const graph = await run(
      [...prefix, 0xf0, 0x20 - prefix.length - 2, 0xdb],
      { context: { e: false, m, x, c: null } },
      [
        [0x8020, [0x7c, 0, 0x90]],
        [0x9000, [0, 0x81]],
        [0x8100, [0xdb]],
      ],
    );
    expect(graph.indirect_pointers[0]?.target_address).toBe(0x8100);
  }
});

it("reaches a fixed point without treating predicate witness indices as value identity", async () => {
  const graph = await run([0xad, 0, 9, 0x80, 0xfb]);
  expect(graph.termination).toBe("queue-exhausted");
  expect(graph.coverage.examined_states).toBe(3);
});

it("recomputes predicate producers despite a forged matching successor chain", async () => {
  const graph = await run([0xad, 0, 9, 0xea, 0xdb]);
  const forged = structuredClone(graph);
  for (const state of forged.states) {
    for (const facts of [
      state.facts,
      ...("facts_after" in state ? [state.facts_after] : []),
    ]) {
      if (facts.condition_value) facts.condition_value.register = "x";
    }
  }
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("recomputes N/Z despite matching forged successor facts", async () => {
  const graph = await run([0xa9, 0, 0xea, 0xdb]);
  expect(at(graph, "LDA").facts_after.condition_flags.zero).toBe(true);
  const forged = structuredClone(graph);
  at(forged, "LDA").facts_after.condition_flags = {
    negative: false,
    zero: false,
    overflow: null,
  };
  setZero(forged, "NOP", false);
  setZero(forged, "STP", false);
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("keeps predicate-distinct joins and rejects forged admission, missing alternatives and malformed mnemonics without throwing", async () => {
  const graph = await run([0xf0, 1, 0xea, 0xdb]);
  const stopped = graph.states.filter((state) => state.address === 0x8003);
  expect(stopped).toHaveLength(2);
  expect(
    new Set(stopped.map((state) => state.facts.condition_flags.zero)),
  ).toEqual(new Set([true, false]));
  const excluded = structuredClone(graph);
  const edge = excluded.edges[0]!;
  edge.admission = "excluded";
  edge.to_state = null;
  edge.reason = "Invented predicate";
  excluded.coverage.excluded_edges++;
  expect(snesCodeDiscoverySchema.safeParse(excluded).success).toBe(false);
  const missing = structuredClone(graph);
  missing.edges.splice(0, 1);
  missing.edges.forEach((edge, index) => {
    edge.index = index;
  });
  expect(snesCodeDiscoverySchema.safeParse(missing).success).toBe(false);
  const refined = structuredClone(graph);
  const target = refined.states[refined.edges[0]!.to_state!]!;
  if (target.status !== "decoded") throw new Error("Missing branch target");
  target.facts.condition_flags = {
    ...target.facts.condition_flags,
    zero: false,
  };
  target.facts_after.condition_flags = {
    ...target.facts_after.condition_flags,
    zero: false,
  };
  expect(snesCodeDiscoverySchema.safeParse(refined).success).toBe(false);
  const malformed = structuredClone(graph);
  at(malformed, "BEQ").instruction.mnemonic = "toString";
  expect(snesCodeDiscoverySchema.safeParse(malformed).success).toBe(false);
});

it("derives decimal V before final correction and preserves only common unknown-mode flags", async () => {
  for (const program of [
    [0xf8, 0x18, 0xa9, 0x45, 0x69, 0x55, 0xdb],
    [0x18, 0xa9, 0x50, 0x69, 0x50, 0xdb],
  ]) {
    const graph = await run(program);
    expect(at(graph, "ADC").facts_after.condition_flags.overflow).toBe(true);
    const forged = structuredClone(graph);
    at(forged, "ADC").facts_after.condition_flags = {
      ...at(forged, "ADC").facts_after.condition_flags,
      overflow: false,
    };
    const stopped = at(forged, "STP");
    stopped.facts.condition_flags = {
      ...stopped.facts.condition_flags,
      overflow: false,
    };
    stopped.facts_after.condition_flags = {
      ...stopped.facts_after.condition_flags,
      overflow: false,
    };
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("binds PHP/PLP conditions to the saved producer and actual raw P byte", async () => {
  const graph = await run([0xe2, 0xc2, 8, 0xb8, 0xc2, 0x82, 0x28, 0xdb]);
  expect(at(graph, "PLP").facts_after.condition_flags).toEqual({
    negative: true,
    zero: true,
    overflow: true,
  });
  const saved = structuredClone(graph);
  saved.stack_bytes[0]!.status_condition_flags = {
    negative: true,
    zero: false,
    overflow: true,
  };
  at(saved, "PLP").facts_after.condition_flags = {
    ...at(saved, "PLP").facts_after.condition_flags,
    zero: false,
  };
  setZero(saved, "STP", false);
  expect(snesCodeDiscoverySchema.safeParse(saved).success).toBe(false);
  const raw = await run([0xa9, 0xc2, 0x48, 0x28, 0xdb]);
  expect(at(raw, "PLP").facts_after.condition_flags.zero).toBe(true);
  const forged = structuredClone(raw);
  at(forged, "PLP").facts_after.condition_flags = {
    ...at(forged, "PLP").facts_after.condition_flags,
    zero: false,
  };
  setZero(forged, "STP", false);
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("requires intact RTI conditions and clears unproven status instead of keeping handler flags", async () => {
  const graph = await run([0xe2, 0xc2, 0, 0xaa, 0xdb], {}, [
    [0xffe6, [0, 0x90]],
    [0x9000, [0xa9, 1, 0xb8, 0x40]],
  ]);
  expect(at(graph, "RTI").facts_after.condition_flags).toEqual({
    negative: true,
    zero: true,
    overflow: true,
  });
  const forged = structuredClone(graph);
  at(forged, "RTI").facts_after.condition_flags = {
    negative: false,
    zero: false,
    overflow: false,
  };
  const stopped = at(forged, "STP");
  stopped.facts.condition_flags = {
    negative: false,
    zero: false,
    overflow: false,
  };
  stopped.facts_after.condition_flags = {
    negative: false,
    zero: false,
    overflow: false,
  };
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  const unmatched = await run([0x40], {
    condition_flags: { negative: true, zero: true, overflow: true },
  });
  expect(at(unmatched, "RTI").facts_after.condition_flags).toEqual({
    negative: null,
    zero: null,
    overflow: null,
  });
});
