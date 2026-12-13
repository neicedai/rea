import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { planSnesStackMovement } from "./snesDiscoveryStack.js";

it("qualifies opaque native-style emulation movement only when every physical access stays on page 01", () => {
  const context = { e: true, m: true, x: true, c: false } as const;
  for (let mask = 0; mask < 255; mask++)
    for (let value = 0; value < 256; value++) {
      if ((value & ~mask) !== 0) continue;
      const candidates: number[] = [];
      for (let sp = 0; sp < 256; sp++)
        if ((sp & mask) === value) candidates.push(0x100 | sp);
      const facts = {
        ...initialSnesFlowFacts(),
        sp_bits:
          mask === 0
            ? null
            : {
                known_mask: mask,
                value,
                origin_state: 0,
              },
      };
      for (const count of [1, 2, 3, 4])
        for (const pull of [false, true])
          for (const native of [false, true]) {
            let page01 = true,
              common = 65535,
              ones = 65535;
            for (let sp of candidates) {
              for (let byte = 0; byte < count; byte++) {
                if (pull)
                  sp = native ? (sp + 1) & 65535 : 0x100 | ((sp + 1) & 255);
                if (sp < 0x100 || sp > 0x1ff) page01 = false;
                if (!pull)
                  sp = native ? (sp - 1) & 65535 : 0x100 | ((sp - 1) & 255);
              }
              sp = 0x100 | (sp & 255);
              common &= ~(
                sp ^
                (0x100 | ((value + (pull ? count : -count)) & 255))
              );
              ones &= sp;
            }
            const plan = planSnesStackMovement(
              facts,
              context,
              count,
              pull,
              native,
            );
            if (
              (plan.reason === null) !== page01 ||
              plan.sp !== null ||
              plan.addresses.length !== (page01 ? count : 0) ||
              plan.addresses.some((address) => address !== null) ||
              plan.bits.known_mask !== common ||
              plan.bits.value !== ones
            )
              throw new Error(
                `Wrong opaque movement: mask=${mask}, value=${value}, count=${count}, pull=${pull}, native=${native}`,
              );
          }
    }
});

it("captures a late JSL/indexed-JSR prefix without reading or writing beyond a one-item stack admission", async () => {
  for (const [code, prefix, operationOffset = 0, budget = 1] of [
    [[0x22, 0, 0xa0, 0x80], 3],
    [[0xfc, 0, 0xa1], 2],
    [[0xa2, 0, 0xfc, 0, 0xa1], 4, 2, 2],
  ] as const) {
    const reads: number[] = [];
    const graph = snesCodeDiscoverySchema.parse(
      await discoverSnesCode(
        (address) => {
          reads.push(address);
          if (address >= 0x808000 + prefix)
            throw new Error("Fetched beyond the MDMA stack boundary");
          const value = code[address - 0x808000];
          return value === undefined
            ? err("Outside literal ROM")
            : ok({ value, file_offset: address });
        },
        [
          {
            address: 0x808000,
            entry_source: "caller",
            context: { e: false, m: true, x: true, c: false },
            stack_pointer: 0x420b,
            interrupt_events: [],
            hdma_events: [],
          },
        ],
        { maxWorkItems: budget },
      ),
    );
    const state = graph.states.find(
      (s) => s.address === 0x808000 + operationOffset,
    )!;
    const numeric = code[0] === 0xfc;
    if (numeric) {
      expect(state).toMatchObject({
        status: "index-value-condition",
        register: "x",
        bit_index: 0,
      });
      if (state.status !== "index-value-condition")
        throw new Error("Missing numeric checkpoint");
      expect(state.source_bytes.map((byte) => byte.value)).toEqual([0xfc]);
      expect(state.facts_after).toEqual(state.facts);
      expect(state.effects).toEqual([]);
      expect(graph.stack_bus_cursors).toEqual([]);
    } else {
      expect(state).toMatchObject({
        status: "stack-step",
        stack_action: "start-instruction",
      });
      expect(
        graph.stack_bus_cursors[0]!.source_bytes.map((byte) => byte.value),
      ).toEqual(code.slice(operationOffset, prefix));
    }
    expect(reads).toEqual(
      Array.from(
        { length: numeric ? 1 : prefix },
        (_, index) => 0x808000 + index,
      ),
    );
    expect(graph.coverage).toMatchObject({
      examined_states: budget,
      decoded_states: budget - 1,
      stack_states: numeric ? 0 : 1,
      pending_states: numeric ? 2 : 1,
      frontier_states: 0,
      ...(numeric ? { index_states: 1 } : {}),
    });
    expect(graph.ram_writes).toEqual([]);
    expect(graph.dma_triggers).toEqual([]);
    expect(graph.call_frames).toEqual([]);
    expect(
      graph.edges.filter((edge) => edge.from_state === state.index),
    ).toMatchObject(
      numeric
        ? [
            { kind: "index-bit-clear", admission: "followed" },
            { kind: "index-bit-set", admission: "followed" },
          ]
        : [{ kind: "stack-step", admission: "followed" }],
    );
  }
});

it("keeps a bank-zero JSL's known-zero MDMA enable and fetches its late bank operand", async () => {
  const code = new Map([
    [0x8000, 0x22],
    [0x8001, 0],
    [0x8002, 0xa0],
    [0x8003, 0x80],
    [0x80a000, 0xdb],
  ]);
  const reads: number[] = [];
  const graph = snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        reads.push(address);
        const value = code.get(address);
        return value === undefined
          ? err("Outside literal ROM")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x8000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: false },
          stack_pointer: 0x420b,
          interrupt_events: [],
          hdma_events: [],
        },
      ],
      { maxWorkItems: 8 },
    ),
  );
  expect(reads).toContain(0x8003);
  expect(
    graph.states.some(
      (state) => state.status === "decoded" && state.address === 0x80a000,
    ),
  ).toBe(true);
  expect(graph.dma_triggers[0]!.write).toMatchObject({
    cpu_address: 0x420b,
    value: 0,
    source: { kind: "unowned-stack" },
  });
  expect(graph.coverage.dma_states).toBe(0);
  expect(graph.call_frames).toEqual([]);
});

it("admits a hardware input once and preserves its pending WMDATA dummy read when the work budget ends", async () => {
  const program = [
    0xa9, 0, 0x8f, 0x81, 0x21, 0, 0xa9, 0, 0x8f, 0x82, 0x21, 0, 0xa9, 0, 0x8f,
    0x83, 0x21, 0, 0x5c, 0x80, 0x21, 0,
  ];
  const graph = snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        if (address === 0x2180 || address === 0xffea || address === 0xffeb)
          throw new Error("Read beyond the pre-entry stack/DMA boundary");
        const value = program[address - 0x808000];
        return value === undefined
          ? err("Outside literal ROM")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: false },
          stack_pointer: 0x420c,
          interrupt_events: [{ before_address: 0x2180, kind: "nmi" }],
          hdma_events: [],
        },
      ],
      { maxWorkItems: 8 },
    ),
  );
  expect(graph.states.at(-1)).toMatchObject({
    address: 0x2180,
    status: "pending",
    facts: {
      interrupt_event_index: 1,
      stack_bus_cursor: 0,
      sp_value: 0x420c,
      wram_address_low: 0,
      wram_address_mid: 0,
      wram_address_high: 0,
    },
  });
  expect(graph.coverage.interrupt_states).toBe(1);
  expect(graph.coverage.pending_states).toBe(1);
  expect(graph.dma_triggers).toEqual([]);
  expect(graph.ram_writes).toEqual([]);
  expect(graph.call_frames).toEqual([]);
});

it("observes cancellation after a stack trigger starts reading MDMA source bytes", async () => {
  const setup = [
    [0x420c, 0],
    [0x2181, 0],
    [0x2182, 4],
    [0x2183, 0],
    [0x4370, 0],
    [0x4371, 0x80],
    [0x4372, 0],
    [0x4373, 0x92],
    [0x4374, 0x80],
    [0x4375, 0],
    [0x4376, 0],
  ].flatMap(([address, value]) => [
    0xa9,
    value!,
    0x8f,
    address! & 255,
    address! >>> 8,
    0,
  ]);
  const controller = new AbortController();
  let sourceReads = 0;
  await expect(
    discoverSnesCode(
      (address) => {
        if (address >= 0x809200 && address < 0x80a000) {
          sourceReads++;
          controller.abort();
          return ok({ value: 0x6b, file_offset: address });
        }
        const value = setup[address - 0x808000];
        return value === undefined
          ? err("Outside literal source")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: false },
          stack_pointer: 0x420b,
          hdma_events: [],
          interrupt_events: [
            { before_address: 0x808000 + setup.length, kind: "nmi" },
          ],
        },
      ],
      { maxWorkItems: 4096, signal: controller.signal },
    ),
  ).rejects.toThrow();
  expect(sourceReads).toBe(1);
});
