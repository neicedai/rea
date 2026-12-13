import { expect, it } from "vitest";
import { err, ok } from "./result.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import {
  advanceSnesStackPointer,
  advanceSnesUnknownCountPointer,
  projectSnesStackPointerBits,
} from "./snesStackPointer.js";
import { planSnesStackMovement } from "./snesDiscoveryStack.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";

it("matches common pull prefixes and resulting SP bits against concrete mode/count movements", () => {
  for (const [mask, value] of [
    [65535, 0x1f0],
    [65535, 0x1fe],
    [65535, 0x1ff],
    [65535, 0x217f],
    [65535, 65535],
    [65534, 0x1f0],
    [65280, 256],
    [255, 0xf0],
    [0, 0],
  ])
    for (const e of [false, true, null] as const)
      for (const count of [1, 2, 3, 4, "pull"] as const)
        for (const native of [false, true]) {
          const context = {
            e,
            m: e === true ? true : null,
            x: e === true ? true : null,
            c: false,
          };
          const facts = {
            ...initialSnesFlowFacts(),
            sp_value: mask === 65535 ? value! : null,
            sp_bits:
              mask === 0 || mask === 65535
                ? null
                : { known_mask: mask!, value: value!, origin_state: 0 },
          };
          let prefix: number[] | undefined;
          let first: number | undefined;
          let known_mask = 65535;
          for (let candidate = 0; candidate <= 65535; candidate++) {
            if ((candidate & mask!) !== value) continue;
            for (const emulation of e === null ? [false, true] : [e]) {
              const counts =
                typeof count === "number" ? [count] : emulation ? [1] : [1, 2];
              for (const length of counts) {
                let sp = emulation ? 256 | (candidate & 255) : candidate;
                const addresses: number[] = [];
                for (let position = 0; position < length; position++) {
                  sp =
                    emulation && !native
                      ? 256 | ((sp + 1) & 255)
                      : (sp + 1) & 65535;
                  addresses.push(sp);
                }
                if (emulation && native) sp = 256 | (sp & 255);
                if (first === undefined) first = sp;
                else known_mask &= ~(first ^ sp);
                if (prefix === undefined) prefix = addresses;
                else {
                  let common = 0;
                  while (
                    common < prefix.length &&
                    prefix[common] === addresses[common]
                  )
                    common++;
                  prefix.length = common;
                }
              }
            }
          }
          const plan = planSnesStackMovement(
            facts,
            context,
            count,
            true,
            native,
          );
          expect(plan.addresses.filter((address) => address !== null)).toEqual(
            prefix,
          );
          expect(plan.bits).toEqual({ known_mask, value: first! & known_mask });
        }
});

const run = async (
  main: readonly number[],
  extra: Partial<SnesDiscoveryRoot> = {},
  pieces: readonly (readonly [number, readonly number[]])[] = [],
) => {
  const rom = new Map<number, number>();
  for (const [address, code] of [[0x808000, main] as const, ...pieces])
    code.forEach((value, offset) => rom.set(address + offset, value));
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = rom.get(address);
        return value === undefined
          ? err("Outside authored ROM")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { e: null, m: true, x: true, c: false },
          direct_page: 0,
          data_bank: 0,
          ...extra,
        },
      ],
      { maxWorkItems: 100 },
    ),
  );
};
const named = (g: SnesCodeDiscovery, mnemonic: string) => {
  const state = g.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === mnemonic,
  );
  if (state?.status !== "decoded") throw new Error(`Missing ${mnemonic}`);
  return state;
};
const ramCall = [0xa9, 0x6b, 0x8f, 0, 6, 0x7e, 0x22, 0, 6, 0x7e, 0xdb];
const matched = (g: SnesCodeDiscovery, mnemonic: string) =>
  expect(g.edges).toContainEqual(
    expect.objectContaining({
      from_state: named(g, mnemonic).index,
      kind: "return",
      admission: "followed",
      frame_index: expect.any(Number),
    }),
  );

it("sets emulation SP from a known A low byte without requiring its hidden high byte", async () => {
  const g = await run([0xa9, 0xf0, 0x1b, ...ramCall], {
    context: { e: true, m: true, x: true, c: false },
  });
  expect(named(g, "TCS").facts.a_high).toBe(null);
  expect(named(g, "TCS").facts_after.sp_value).toBe(0x1f0);
  matched(g, "RTL");
});

it("establishes page-01 SP independently in both E hypotheses from TDC/TCS without a caller SP", async () => {
  const g = await run([0x7b, 0x1b, ...ramCall], { direct_page: 0x1f0 });
  const transfers = g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "TCS",
  );
  expect(
    transfers.map((s) => {
      if (s.status !== "decoded") throw new Error("Missing TCS");
      return [s.context.e, s.facts_after.sp_value];
    }),
  ).toEqual([
    [false, 0x1f0],
    [true, 0x1f0],
  ]);
  expect(g.states).toContainEqual(
    expect.objectContaining({
      status: "mode-condition",
      cause: "stack-mode",
      flag: "e",
    }),
  );
  expect(g.call_frames).toHaveLength(2);
  for (const f of g.call_frames)
    expect(g.edges).toContainEqual(
      expect.objectContaining({
        kind: "return",
        admission: "followed",
        frame_index: f.index,
        target_address: f.return_address,
      }),
    );
});

it("retains partial SP through a byte push and recovers its physical position on emulation entry", async () => {
  const g = await run([0xa9, 0xf0, 0x1b, 0x48, 0x38, 0xfb, ...ramCall]);
  expect(named(g, "TCS").facts_after.sp_value).toBe(null);
  expect(named(g, "XCE").facts_after.sp_value).toBe(0x1ef);
  matched(g, "RTL");
});

it("preserves a physical short-call frame when XCE changes E without changing SP", async () => {
  const g = await run(
    [0x20, 0, 0x81, 0xdb],
    {
      context: { e: false, m: true, x: true, c: false },
      stack_pointer: 0x1f0,
    },
    [[0x808100, [0x38, 0xfb, 0x60]]],
  );
  expect(named(g, "XCE").facts_after.sp_value).toBe(0x1ee);
  matched(g, "RTS");
});

it("preserves a physical frame when TCS proves the same SP at unknown E", async () => {
  const g = await run(
    [0x20, 0, 0x81, 0xdb],
    {
      stack_pointer: 0x1f0,
      direct_page: 0x1ee,
    },
    [[0x808100, [0x7b, 0x1b, 0x60]]],
  );
  expect(named(g, "TCS").facts_after.sp_value).toBe(0x1ee);
  matched(g, "RTS");
});

it("retains known SP low bits through TSC and TSX at unknown E", async () => {
  const g = await run([0xa9, 0x80, 0x1b, 0xba, 0x3b, 0xdb]);
  expect(named(g, "TSX").facts_after.x_value).toBe(0x80);
  expect(named(g, "TSC").facts_after.a_low).toBe(0x80);
  expect(named(g, "TSC").facts_after.a_high).toBe(null);
});

it("retires an opaque emulation frame when entering native mode with unknown SP", async () => {
  const g = await run(
    [0x20, 0, 0x81, 0xdb],
    {
      context: { e: true, m: true, x: true, c: true },
    },
    [[0x808100, [0x18, 0xfb, 0x60]]],
  );
  expect(named(g, "XCE").facts_after.frame_index).toBe(null);
  expect(g.edges).toContainEqual(
    expect.objectContaining({
      from_state: named(g, "RTS").index,
      kind: "return",
      admission: "unresolved",
    }),
  );
});

it("retains physical bytes when emulation entry changes SP without proving an unreturned frame", async () => {
  const g = await run(
    [0x20, 0, 0x81, 0xdb],
    {
      context: { e: false, m: true, x: true, c: false },
      stack_pointer: 0x1ff0,
    },
    [[0x808100, [0x38, 0xfb, 0x60]]],
  );
  expect(named(g, "XCE").facts_after.sp_value).toBe(0x1ee);
  expect(named(g, "XCE").facts_after.frame_index).toBe(0);
  expect(named(g, "XCE").facts_after.stack_height).toBe(2);
  expect(g.edges).toContainEqual(
    expect.objectContaining({
      from_state: named(g, "RTS").index,
      kind: "return",
      admission: "unresolved",
      frame_index: null,
    }),
  );
});

it("retains partial SP through a pull whose physical address is unknown", async () => {
  const g = await run([0xa9, 0xef, 0x1b, 0x68, 0x38, 0xfb, ...ramCall]);
  expect(named(g, "PLA").facts_after.a_low).toBe(null);
  expect(named(g, "PLA").data_reads).toEqual([]);
  expect(named(g, "XCE").facts_after.sp_value).toBe(0x1f0);
  matched(g, "RTL");
});

it("rejects omitted RTI reads, wrong PBR addresses and invented status or E facts", async () => {
  const graph = await run([0xa9, 0x3c, 0x8f, 0xff, 1, 0, 0x40], {
    stack_pointer: 0x1fe,
    context: { e: false, m: true, x: true, c: false },
  });
  const rti = named(graph, "RTI");
  expect(rti.data_reads.map((byte) => byte.cpu_address)).toEqual([
    0x1ff, 0x200, 0x201, 0x202,
  ]);
  for (const kind of ["omitted", "suffix", "status", "mode"]) {
    const changed = structuredClone(graph);
    const state = changed.states[rti.index]!;
    if (state.status !== "decoded") throw new Error("Missing authored RTI");
    if (kind === "omitted") state.data_reads = [];
    else if (kind === "suffix")
      state.data_reads[3] = {
        source: "ram",
        cpu_address: 0x203,
        ram_offset: 0x203,
        value: null,
        write_index: null,
      };
    else if (kind === "status") state.facts_after.interrupt_disable = false;
    else state.instruction.context_after.e = true;
    expect(snesCodeDiscoverySchema.safeParse(changed).success).toBe(false);
  }
});

it("rejects forged width-qualified pointer positions and revived caller identities", async () => {
  const g = await run(
    [0x20, 0, 0x81, 0xdb],
    {
      context: { e: false, m: null, x: true, c: false },
      stack_pointer: 0x1f2,
    },
    [[0x808100, [0x48, 0x60]]],
  );
  const pha = named(g, "PHA");
  expect(pha.facts.frame_index).toBe(0);
  expect(pha.facts_after.sp_value).toBe(0x1ef);
  expect(pha.facts_after.sp_bits).toBe(null);
  expect(pha.facts_after.frame_index).toBe(0);
  expect(pha.facts_after.stack_height).toBe(3);
  expect(g.edges).toContainEqual(
    expect.objectContaining({
      from_state: named(g, "RTS").index,
      kind: "return",
      admission: "unresolved",
      frame_index: null,
    }),
  );
  const wrongBits = structuredClone(g);
  const altered = wrongBits.states[pha.index]!;
  if (!("facts_after" in altered)) throw new Error("Missing qualified push");
  altered.facts_after.sp_value! ^= 0x10;
  expect(snesCodeDiscoverySchema.safeParse(wrongBits).success).toBe(false);
  const wrongProducer = structuredClone(g);
  wrongProducer.stack_bytes.find(
    (b) => b.origin_state === pha.index,
  )!.origin_state = 0;
  expect(snesCodeDiscoverySchema.safeParse(wrongProducer).success).toBe(false);
  const revived = structuredClone(g);
  for (const state of revived.states)
    for (const facts of [
      ...(state.index > pha.index ? [state.facts] : []),
      ...("facts_after" in state && state.index === pha.index
        ? [state.facts_after]
        : []),
    ]) {
      facts.frame_index = pha.facts.frame_index;
      facts.stack_index = pha.facts.stack_index;
      facts.stack_height = pha.facts.stack_height;
    }
  expect(snesCodeDiscoverySchema.safeParse(revived).success).toBe(false);
});

it("invalidates a wrapped emulation frame aliased during a temporary native interval", async () => {
  const g = await run(
    [0x20, 0, 0x81, 0xdb],
    {
      context: { e: true, m: true, x: true, c: false },
      stack_pointer: 0x100,
    },
    [[0x808100, [0x18, 0xfb, 0xa9, 0x80, 0x8f, 0, 1, 0x7e, 0x38, 0xfb, 0x60]]],
  );
  const store = named(g, "STA");
  expect(store.facts_after.frame_index).toBe(null);
  expect(g.edges).toContainEqual(
    expect.objectContaining({
      from_state: named(g, "RTS").index,
      kind: "return",
      admission: "followed",
      target_address: 0x808003,
      frame_index: null,
    }),
  );
});

it("keeps physical interrupt bytes across XCE but cannot match an incompatible RTI frame count", async () => {
  const native = await run(
    [0xdb],
    {
      context: { e: false, m: true, x: true, c: false },
      stack_pointer: 0x1f0,
      interrupt_events: [{ before_address: 0x808000, kind: "nmi" }],
    },
    [
      [0xffea, [0, 0x81]],
      [0x8100, [0x38, 0xfb, 0x40]],
      [0x8000, [0xdb]],
    ],
  );
  expect(named(native, "XCE").facts_after.frame_index).toBe(0);
  expect(native.edges).toContainEqual(
    expect.objectContaining({
      from_state: named(native, "RTI").index,
      kind: "return",
      admission: "followed",
      frame_index: null,
      target_address: 0x8000,
    }),
  );
  expect(named(native, "RTI").facts_after.stack_height).toBe(1);
  const emulation = await run(
    [0xa9, 0x80, 0x8f, 0xf1, 1, 0x7e, 0xdb],
    {
      context: { e: true, m: true, x: true, c: false },
      stack_pointer: 0x1f0,
      interrupt_events: [{ before_address: 0x808006, kind: "nmi" }],
    },
    [
      [0xfffa, [0, 0x81]],
      [0x8100, [0x18, 0xfb, 0x40]],
    ],
  );
  expect(named(emulation, "XCE").facts_after.frame_index).toBe(0);
  expect(emulation.edges).toContainEqual(
    expect.objectContaining({
      from_state: named(emulation, "RTI").index,
      kind: "return",
      admission: "followed",
      frame_index: null,
      target_address: 0x808006,
    }),
  );
  expect(named(emulation, "RTI").data_reads).toHaveLength(4);
});

it("matches partial pointer projection and stack arithmetic against concrete 16-bit positions", () => {
  const joined = (values: readonly number[]) => {
    const first = values[0]!;
    const known_mask = values.reduce(
      (mask, value) => mask & ~(first ^ value),
      65535,
    );
    return { known_mask, value: first & known_mask };
  };
  for (const mask of [0, 15, 0xf0, 255, 0xff00, 0xf0ff, 0xfff0, 65535])
    for (const value of new Set(
      [0, 1, 255, 256, 0x1f0, 0x1ff, 65535].map((v) => v & mask),
    )) {
      const source: number[] = [];
      for (let pointer = 0; pointer < 65536; pointer++)
        if ((pointer & mask) === value) source.push(pointer);
      for (const e of [null, false, true] as const) {
        const modes = e === null ? [false, true] : [e];
        const projected = joined(
          source.flatMap((pointer) =>
            modes.map((mode) => (mode ? 0x100 | (pointer & 255) : pointer)),
          ),
        );
        expect(
          projectSnesStackPointerBits({ known_mask: mask, value }, e),
        ).toEqual(projected);
        const states: { pointer: number; mode: boolean }[] = [];
        for (let pointer = 0; pointer < 65536; pointer++)
          if ((pointer & projected.known_mask) === projected.value)
            for (const mode of modes)
              if (!mode || pointer >>> 8 === 1) states.push({ pointer, mode });
        for (const offset of [-4, -3, -2, -1, 1, 2, 3, 4]) {
          const expected = joined(
            states.map(({ pointer, mode }) =>
              mode
                ? 0x100 | ((pointer + offset) & 255)
                : (pointer + offset) & 65535,
            ),
          );
          expect(
            advanceSnesStackPointer(
              {
                sp_value:
                  projected.known_mask === 65535 ? projected.value : null,
                sp_bits:
                  projected.known_mask === 0 || projected.known_mask === 65535
                    ? null
                    : { ...projected, origin_state: 0 },
                sp_domain: null,
              },
              { e, m: true, x: true, c: false },
              offset,
            ).bits,
          ).toEqual(expected);
        }
      }
    }
});

it("matches uncertain stack counts against every compatible concrete SP and E mode", () => {
  for (const mask of [0, 255, 0xff00, 0xfff0, 0xfffe, 65535])
    for (const value of new Set(
      [0, 0x100, 0x1f0, 0x1ff, 0x7fff, 65535].map((v) => v & mask),
    ))
      for (const e of [false, true, null] as const) {
        if (e !== false && ((value ^ 0x100) & mask & 0xff00) !== 0) continue;
        const owner = {
          sp_domain: null,
          sp_value: mask === 65535 ? value : null,
          sp_bits:
            mask === 0 || mask === 65535
              ? null
              : { known_mask: mask, value, origin_state: 0 },
        };
        for (const movement of ["push", "pull"] as const) {
          let first: number | undefined,
            common = 65535;
          for (let pointer = 0; pointer < 65536; pointer++) {
            if ((pointer & mask) !== value) continue;
            for (const emulation of e === null ? [false, true] : [e]) {
              if (emulation && pointer >>> 8 !== 1) continue;
              const counts = emulation ? [1] : [1, 2];
              for (const count of counts) {
                const adjusted =
                  pointer + (movement === "push" ? -count : count);
                const result = emulation
                  ? 0x100 | (adjusted & 255)
                  : adjusted & 65535;
                first ??= result;
                common &= ~(first ^ result);
              }
            }
          }
          expect(
            advanceSnesUnknownCountPointer(
              owner,
              { e, m: e === true ? true : null, x: true, c: null },
              movement,
            ).bits,
          ).toEqual({ known_mask: common, value: first! & common });
        }
      }
});

it("rejects forged pointer values and producer annotations despite matching successor copies", async () => {
  const g = await run([0xa9, 0xf0, 0x1b, 0xea, 0x38, 0xfb, 0xdb]);
  const tcs = named(g, "TCS"),
    nop = named(g, "NOP");
  expect(tcs.facts_after.sp_bits).toMatchObject({
    known_mask: 255,
    value: 0xf0,
    origin_state: tcs.index,
  });
  const wrongValue = structuredClone(g);
  for (const state of wrongValue.states)
    for (const facts of [
      state.facts,
      ...("facts_after" in state ? [state.facts_after] : []),
    ]) {
      if (facts.sp_bits !== null)
        facts.sp_bits.value = (facts.sp_bits.value & 0xff00) | 0xe0;
      if (facts.sp_value === 0x1f0) facts.sp_value = 0x1e0;
    }
  expect(snesCodeDiscoverySchema.safeParse(wrongValue).success).toBe(false);
  const wrongProducer = structuredClone(g);
  for (const state of wrongProducer.states)
    for (const facts of [
      ...(state.index > nop.index ? [state.facts] : []),
      ...("facts_after" in state && state.index >= nop.index
        ? [state.facts_after]
        : []),
    ])
      if (facts.sp_bits?.origin_state === tcs.index)
        facts.sp_bits.origin_state = nop.index;
  expect(snesCodeDiscoverySchema.safeParse(wrongProducer).success).toBe(false);
});

it("converges equal partial pointer patterns without treating their witnesses as resource identity", async () => {
  const g = await run([0xad, 0, 9, 0x09, 0xf0, 0x1b, 0xea, 0x80, 0xfc], {
    context: { e: false, m: true, x: true, c: false },
  });
  expect(g.termination).toBe("queue-exhausted");
  expect(g.coverage.examined_states).toBe(6);
  const setters = g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "TCS",
  );
  expect(setters).toHaveLength(2);
  for (const state of setters)
    if (state.status === "decoded")
      expect(state.facts_after.sp_bits?.origin_state).toBe(state.index);
});
