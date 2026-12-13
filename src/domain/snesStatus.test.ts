import { expect, it } from "vitest";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";
import {
  restoreSnesStatusPredicates,
  type SnesStatusPredicates,
} from "./snesStatus.js";

const identity = (
  register_byte: "a_low" | "x_low" | "y_low" | "d_low" | "d_high",
  save_index = 8,
) => ({ save_index, register_byte });

it("restores original comparison owners only from matching saved register-byte identities", () => {
  const compare = {
    register: "x" as const,
    width: true,
    origin_state: 3,
    operand: { known_mask: 255, value: 0x20 },
    active_flags: { negative: true, zero: true, carry: true },
  };
  const saved = { condition_compare: compare, condition_value: null };
  const current = {
    register_continuity: { head: 8, floor: 8, x_low: identity("x_low") },
  };
  expect(restoreSnesStatusPredicates(saved, current, 8)).toEqual(saved);
  for (const source of [undefined, identity("y_low"), identity("x_low", 7)]) {
    const register_continuity = {
      head: 8,
      floor: 8,
      ...(source === undefined ? {} : { x_low: source }),
    };
    expect(
      restoreSnesStatusPredicates(saved, { register_continuity }, 8),
    ).toEqual({ condition_compare: null, condition_value: null });
  }
  expect(restoreSnesStatusPredicates(undefined, current, 8)).toEqual({
    condition_compare: null,
    condition_value: null,
  });
  expect(restoreSnesStatusPredicates(saved, current, undefined)).toEqual({
    condition_compare: null,
    condition_value: null,
  });
});

it("restores independent N/Z parts only when every source byte keeps its captured identity", () => {
  const mixed: SnesStatusPredicates = {
    condition_compare: null,
    condition_value: {
      register: "y",
      width: true,
      origin_state: 6,
      negative: false,
      zero: { known_mask: 65535, value: 0 },
      negative_source: { register: "d", width: false, origin_state: 4 },
    },
  };
  const d: SnesStatusPredicates = {
    condition_compare: null,
    condition_value: {
      register: "d",
      width: false,
      origin_state: 4,
      negative: true,
      zero: null,
    },
  };
  const register_continuity = {
    head: 8,
    floor: 8,
    d_low: identity("d_low"),
    d_high: identity("d_high"),
  };
  expect(
    restoreSnesStatusPredicates(mixed, { register_continuity }, 8),
  ).toEqual(d);
  const missing = { ...register_continuity };
  delete (missing as Partial<typeof missing>).d_high;
  expect(
    restoreSnesStatusPredicates(mixed, { register_continuity: missing }, 8),
  ).toEqual({ condition_compare: null, condition_value: null });
});

it("restores a word sign from its original high byte without borrowing a changed low byte", () => {
  const saved: SnesStatusPredicates = {
    condition_compare: null,
    condition_value: {
      register: "d",
      width: false,
      origin_state: 4,
      negative: true,
      zero: null,
    },
  };
  const register_continuity = { head: 8, floor: 8, d_high: identity("d_high") };
  expect(
    restoreSnesStatusPredicates(saved, { register_continuity }, 8),
  ).toEqual(saved);
  expect(
    restoreSnesStatusPredicates(
      saved,
      {
        register_continuity: {
          ...register_continuity,
          d_high: identity("d_low"),
        },
      },
      8,
    ).condition_value,
  ).toBeNull();
});

it("restores joint ordinary N/Z on their intact Z carrier while retaining the actual producer", () => {
  const saved: SnesStatusPredicates = {
    condition_compare: null,
    condition_value: {
      register: "d",
      width: false,
      origin_state: 4,
      negative: true,
      zero: { known_mask: 65535, value: 0 },
    },
  };
  const register_continuity = {
    head: 8,
    floor: 8,
    d_high: identity("d_high"),
    y_low: identity("d_low"),
    y_high: identity("d_high"),
  };
  expect(
    restoreSnesStatusPredicates(saved, { register_continuity }, 8)
      .condition_value,
  ).toEqual({
    register: "y",
    width: false,
    origin_state: 4,
    negative: true,
    zero: { known_mask: 65535, value: 0 },
  });
});

it("retains surviving possibly tested BIT bytes without inventing missing or untested sources", () => {
  const saved = (known_mask: number, value: number): SnesStatusPredicates => ({
    condition_compare: null,
    condition_value: {
      register: "d",
      width: false,
      origin_state: 6,
      negative: false,
      zero: { kind: "bit-test", known_mask, value },
    },
  });
  const high = { head: 8, floor: 8, d_high: identity("d_high") },
    low = { head: 8, floor: 8, d_low: identity("d_low") };
  expect(
    restoreSnesStatusPredicates(
      saved(65535, 0x8000),
      { register_continuity: high },
      8,
    ),
  ).toEqual(saved(65535, 0x8000));
  expect(
    restoreSnesStatusPredicates(
      saved(65535, 0x80),
      { register_continuity: low },
      8,
    ),
  ).toEqual(saved(65535, 0x80));
  expect(
    restoreSnesStatusPredicates(
      saved(0xff00, 0x8000),
      { register_continuity: high },
      8,
    ).condition_value,
  ).toEqual({
    register: null,
    byte_sources: { low: null, high: "d_high" },
    width: false,
    origin_state: 6,
    negative: false,
    zero: { kind: "bit-test", known_mask: 0xff00, value: 0x8000 },
  });
  expect(
    restoreSnesStatusPredicates(
      saved(65535, 0x80),
      { register_continuity: high },
      8,
    ).condition_value,
  ).toBeNull();
});

const run = async (
  program: readonly number[],
  extra: Partial<SnesDiscoveryRoot> = {},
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
          context: { e: false, m: true, x: false, c: true },
          stack_pointer: 0x1ff0,
          direct_page: 0,
          data_bank: 0,
          interrupt_disable: false,
          decimal_mode: true,
          condition_flags: { negative: false, zero: true, overflow: true },
          ...extra,
        },
      ],
      { maxWorkItems: 50 },
    ),
  );
};

it("converges across balanced register-save loops while an older original P remains owned", async () => {
  const graph = await run(
    [0xe0, 0x20, 0x08, 0xda, 0xa2, 0x40, 0xfa, 0x80, 0xfa],
    { context: { e: false, m: true, x: true, c: false } },
  );
  expect(graph.termination).toBe("queue-exhausted");
  expect(graph.coverage.examined_states).toBeLessThan(30);
  const headers = graph.states.filter(
    (s) => s.status === "decoded" && s.address === 0x8003,
  );
  expect(headers.length).toBeGreaterThan(0);
  for (const state of headers)
    expect(state.facts.register_continuity?.x_low).toEqual({
      save_index: 0,
      register_byte: "x_low",
    });
});

/** Keep physical writes consistent too: producer semantics must still reject the forged byte. */
const changeStatusValue = (graph: SnesCodeDiscovery, value: number | null) => {
  const byte = graph.stack_bytes.find((item) => item.status_context !== null)!;
  byte.value = value;
  for (const write of graph.ram_writes)
    if (
      write.source.kind === "stack" &&
      write.source.stack_index === byte.index
    )
      write.value = value;
};

it("requires PHP's complete value and rejects mutually consistent forged stack/RAM values", async () => {
  const graph = await run([0x08, 0xdb]);
  expect(graph.stack_bytes[0]!.value).toBe(0x6b);
  for (const value of [null, 0x7b, 0x6f]) {
    const forged = structuredClone(graph);
    changeStatusValue(forged, value);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("does not complete a partial P by filling its unknown carry or condition bits", async () => {
  for (const extra of [
    { context: { e: false, m: true, x: false, c: null } },
    { condition_flags: { negative: false, zero: null, overflow: true } },
  ]) {
    const graph = await run([0x08, 0xdb], extra);
    expect(graph.stack_bytes[0]!.value).toBeNull();
    const forged = structuredClone(graph);
    changeStatusValue(forged, 0x6b);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("binds emulation B to hardware versus software entry rather than the forced X flag", async () => {
  for (const hardware of [false, true]) {
    const graph = await run(
      hardware ? [0xdb] : [0, 0xa5, 0xdb],
      {
        context: { e: true, m: true, x: true, c: true },
        stack_pointer: 0x1f0,
        interrupt_events: hardware
          ? [{ before_address: 0x8000, kind: "nmi" }]
          : [],
      },
      [
        [hardware ? 0xfffa : 0xfffe, [0, 0x90]],
        [0x9000, [0xdb]],
      ],
    );
    expect(graph.stack_bytes.at(-1)!.value).toBe(hardware ? 0x6b : 0x7b);
    expect(graph.stack_bytes.at(-1)!.status_context?.x).toBe(true);
    const forged = structuredClone(graph);
    changeStatusValue(forged, hardware ? 0x7b : 0x6b);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("saves P before entry sets I and clears D, preserving independently proven raw bytes", async () => {
  const graph = await run([2, 0xa5, 0xdb], {}, [
    [0xffe4, [0, 0x90]],
    [0x9000, [0x40]],
  ]);
  expect(graph.stack_bytes.at(-1)!.value).toBe(0x6b);
  const entry = graph.states[0]!;
  if (entry.status !== "decoded") throw new Error("Missing COP");
  expect(entry.facts_after.interrupt_disable).toBe(true);
  expect(entry.facts_after.decimal_mode).toBe(false);
  const forged = structuredClone(graph);
  changeStatusValue(forged, 0x67);
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});
