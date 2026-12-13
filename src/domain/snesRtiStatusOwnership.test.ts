import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import {
  SnesDiscoveryStack,
  type SnesStackAccess,
} from "./snesDiscoveryStack.js";
import { snesInstructionPush } from "./snesStackInstruction.js";
import { decodeSnesInstruction, type SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesSavedStatusSource } from "./snesStatus.js";
import { snesRegisterBits } from "./snesRegisterBits.js";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

const context: SnesCpuDecodeContext = {
  e: false,
  m: true,
  x: true,
  c: null,
};
const compared = { origin_state: 7, allowed_mask: 26 };
const added = { origin_state: 8, allowed_mask: 0x0a10 };
const decode = (
  code: readonly number[],
  mode: SnesCpuDecodeContext = context,
) => {
  const result = decodeSnesInstruction(
    (address) => {
      const value = code[address - 0x808000];
      return value === undefined
        ? err("Outside authored instruction")
        : ok({ value, file_offset: address });
    },
    0x808000,
    mode,
  );
  if (!result.ok) throw result.error;
  return result.value;
};
const initial = (): SnesFlowFacts => ({
  ...initialSnesFlowFacts(),
  // Sixteen possible physical SPs, all safely backed by bank-zero WRAM.
  // No exact address is available; the real pushes establish opaque byte order.
  sp_bits: { known_mask: 0xfff0, value: 0x1f80, origin_state: 0 },
  decimal_mode: false,
  interrupt_disable: false,
  condition_flags: { negative: null, zero: null, overflow: false },
  condition_support: compared,
});
const authoredStack = () => {
  const stack = new SnesDiscoveryStack(),
    saved = new Map<number, SnesSavedStatusSource>(),
    queries: number[] = [];
  let facts = initial(),
    state = 10;
  const push = (
    code: readonly number[],
    mode: SnesCpuDecodeContext = context,
  ) => {
    const instruction = decode(code, mode),
      planned = snesInstructionPush(instruction, facts, null, {
        knownByte: () => ({ known_mask: 0, value: 0 }),
      });
    if (planned === null || planned.reason !== null)
      throw new Error("Authored push needs a complete byte width");
    if (instruction.mnemonic === "PHP")
      saved.set(state, structuredClone(facts));
    const pushed = stack.push(
      state++,
      facts,
      mode,
      planned.bytes,
      planned.native,
    );
    expect(pushed.plan.reason).toBe(null);
    expect(pushed.plan.addresses.every((address) => address === null)).toBe(
      true,
    );
    facts = pushed.facts;
    return pushed.indices;
  };
  const memory: SnesStackAccess = {
    statusSource: (origin) => {
      queries.push(origin);
      return saved.get(origin);
    },
    read: () => {
      throw new Error("An opaque push/pull has no concrete data address");
    },
    unlocatedRead: () => {},
    matchesStackByte: () => false,
    knownByte: () => ({ known_mask: 0, value: 0 }),
  };
  return {
    stack,
    queries,
    push,
    get facts() {
      return facts;
    },
    setFacts(next: SnesFlowFacts) {
      facts = next;
    },
    returned(mode: SnesCpuDecodeContext = context) {
      const before = {
        ...facts,
        a_low: 0x40,
        condition_value: null,
        condition_compare: null,
        condition_flags: { negative: false, zero: false, overflow: true },
      };
      delete before.condition_support;
      return stack.return(decode([0x40], mode), before, memory, state);
    },
  };
};
const pushControl = (
  authored: ReturnType<typeof authoredStack>,
  known: boolean,
) => {
  authored.push([0x4b]); // PHK: raw PBR=$80, without an interrupt frame.
  authored.push(
    known ? [0xf4, 0xa0, 0x81] : [0x48],
    known ? context : { ...context, m: false },
  );
};
const rawProduct = () => ({
  a_low: { known_mask: 0x7c, value: 0x30, origin_state: 1, origin_byte: 0 },
  a_high: null,
  x_low: null,
  x_high: null,
  y_low: null,
  y_high: null,
  d_low: null,
  d_high: null,
  dbr: null,
});

it("distinguishes the exact saved-P byte set from its ordinary scalar bit product", () => {
  // Independently enumerated CMP #$80 P values: C/Z/N are the only unknown
  // encoded bits. E is not encoded in P and the native M/X bits stay set.
  const savedP = [0x31, 0x33, 0xb0],
    rawP = Array.from({ length: 256 }, (_, value) => value).filter(
      (value) => (value & 0x7c) === 0x30,
    ),
    row = (value: number) =>
      (value % 2) +
      2 * (Math.floor(value / 2) % 2) +
      4 * (Math.floor(value / 128) % 2) +
      8 * (Math.floor(value / 64) % 2);
  expect(savedP.map(row)).toEqual([1, 3, 4]);
  expect([0x21, 0x23, 0xa0].map(row)).toEqual([1, 3, 4]);
  expect(savedP.reduce((mask, value) => mask + 2 ** row(value), 0)).toBe(26);
  expect(rawP).toEqual([0x30, 0x31, 0x32, 0x33, 0xb0, 0xb1, 0xb2, 0xb3]);
  expect(savedP.some((value) => (value & 0x81) === 0x81)).toBe(false);
  expect(rawP.some((value) => (value & 0x81) === 0x81)).toBe(true);
});

it("restores the selected original PHP status with opaque SP even when PC is unknown, without inventing a frame or value carrier", () => {
  for (const known of [false, true]) {
    const authored = authoredStack();
    pushControl(authored, known);
    const status = authored.push([0x08]);
    expect(status).toEqual([3]);
    const returned = authored.returned();
    expect(returned.reads).toEqual([3, 2, 1, 0]);
    expect(authored.queries).toEqual([12]);
    expect(returned.facts.condition_support).toEqual(compared);
    expect(returned.facts.condition_value).toBe(null);
    expect(returned.facts.condition_compare).toBe(null);
    expect(returned.facts.register_continuity).toBe(undefined);
    expect(returned.facts.register_aliases).toBe(undefined);
    expect(returned.facts.condition_flags).toEqual({
      negative: null,
      zero: null,
      overflow: false,
    });
    expect(returned.context.c).toBe(null);
    expect(returned.target).toBe(known ? 0x8081a0 : null);
    expect(returned.frame).toBe(null);
    expect(authored.stack.frames).toEqual([]);
  }
});

it("selects the P actually pulled instead of a different historical owned P below the raw return bytes", () => {
  const authored = authoredStack();
  authored.push([0x08]); // A different saved condition remains below this RTI.
  pushControl(authored, true);
  authored.setFacts({
    ...authored.facts,
    condition_support: added,
    condition_flags: { negative: null, zero: null, overflow: null },
  });
  authored.push([0x08]);
  const returned = authored.returned();
  expect(returned.reads).toEqual([4, 3, 2, 1]);
  expect(authored.queries).toEqual([13]);
  expect(returned.facts.condition_support).toEqual(added);
  expect(returned.facts.condition_flags.overflow).toBe(null);
  expect(returned.facts.stack_index).toBe(0);
  expect(returned.facts.stack_height).toBe(1);
  expect(returned.target).toBe(0x8081a0);
  expect(returned.frame).toBe(null);
});

it("does not borrow an owned P from another slot for matching raw P masks or a numerically equal legal byte", () => {
  for (const value of [null, 0x31]) {
    const authored = authoredStack();
    authored.push([0x08]);
    pushControl(authored, true);
    authored.setFacts({
      ...authored.facts,
      a_low: value,
      register_byte_facts: value === null ? rawProduct() : null,
    });
    authored.push([0x48]); // PHA is data, although its encoded flags look like P.
    expect(authored.stack.bytes[4]!.role).toBe("data");
    expect(authored.stack.bytes[0]!.role).toBe("status");
    const returned = authored.returned();
    expect(returned.reads).toEqual([4, 3, 2, 1]);
    expect(authored.queries).toEqual([]);
    expect(returned.facts.condition_support).toBe(undefined);
    expect(returned.facts.condition_flags).toEqual({
      negative: value === null ? null : false,
      zero: value === null ? null : false,
      overflow: false,
    });
    expect(returned.context.c).toBe(value === null ? null : true);
    expect(returned.facts.stack_index).toBe(0);
    expect(returned.target).toBe(0x8081a0);
    expect(returned.frame).toBe(null);
  }
});

it("restores a real first P before unknown opaque control bytes but grants nothing when no pull was examined", () => {
  const authored = authoredStack();
  authored.push([0x08]);
  const returned = authored.returned();
  expect(returned.reads).toEqual([0]);
  expect(authored.queries).toEqual([10]);
  expect(returned.facts.condition_support).toEqual(compared);
  expect(returned.target).toBe(null);
  expect(returned.frame).toBe(null);

  const pending = authoredStack();
  pending.push([0x08]);
  const noRead = pending.returned({ ...context, e: null });
  expect(noRead.reads).toEqual([]);
  expect(pending.queries).toEqual([]);
  expect(noRead.facts.condition_support).toBe(undefined);
  expect(noRead.facts.condition_flags).toEqual({
    negative: false,
    zero: false,
    overflow: true,
  });
  expect(noRead.target).toBe(null);
  expect(noRead.frame).toBe(null);
});

const budgetGraph = async (budget: number) => {
  const main = [
      0x4b, 0xf4, 0xa0, 0x81, 0xaf, 0x40, 0x21, 0, 0xc9, 0x80, 0x08, 0xa9, 0x40,
      0x40,
    ],
    reads: number[] = [];
  const graph = snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        reads.push(address);
        const value = address === 0x8081a0 ? 0xdb : main[address - 0x808000];
        return value === undefined
          ? err("Outside authored budget source")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { ...context, c: false },
          stack_pointer: 0x1ff0,
          direct_page: 0,
          data_bank: 0,
          decimal_mode: false,
          interrupt_disable: false,
          condition_flags: { negative: false, zero: false, overflow: false },
        },
      ],
      { maxWorkItems: budget },
    ),
  );
  return { graph, reads };
};
const at = (graph: SnesCodeDiscovery, address: number) => {
  const state = graph.states.find((state) => state.address === address);
  if (state === undefined) throw new Error("Missing budget checkpoint");
  return state;
};

it("waits for the actual RTI pull at exact work boundaries without granting a nominal frame or prospective target evidence", async () => {
  const before = await budgetGraph(6),
    after = await budgetGraph(7),
    complete = await budgetGraph(8),
    pendingRti = at(before.graph, 0x80800d),
    executedRti = at(after.graph, 0x80800d),
    pendingTarget = at(after.graph, 0x8081a0);
  expect(pendingRti.status).toBe("pending");
  expect(pendingRti.facts.condition_support).toBe(undefined);
  expect(pendingRti.facts.condition_flags).toMatchObject({
    negative: false,
    zero: false,
  });
  expect(executedRti.status).toBe("decoded");
  if (executedRti.status !== "decoded") throw new Error("RTI was not executed");
  expect(executedRti.facts_after.condition_support).toEqual({
    origin_state: 3,
    allowed_mask: 26,
  });
  expect(pendingTarget.status).toBe("pending");
  expect(pendingTarget.facts.condition_support).toEqual(
    executedRti.facts_after.condition_support,
  );
  expect(after.reads).not.toContain(0x8081a0);
  expect(at(complete.graph, 0x8081a0).status).toBe("decoded");
  expect(complete.reads).toContain(0x8081a0);
  expect(after.graph.call_frames).toEqual([]);
  expect(
    after.graph.edges.find((edge) => edge.kind === "return"),
  ).toMatchObject({
    frame_index: null,
    target_address: 0x8081a0,
    stack_reads: [3, 2, 1, 0],
  });
  const forged = structuredClone(before.graph);
  at(forged, 0x80800d).facts.condition_support = {
    origin_state: 3,
    allowed_mask: 26,
  };
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

const widthRestoreGraph = async (restore: "PLP" | "RTI") => {
  const prefix = [0xaf, 0x40, 0x21, 0, 0xc9, 0x80],
    selection = [0x90, 1, 0xdb, 0x30, 1, 0xdb, 0xea, 0xdb],
    changedStatus = [0xe2, 0x11, 0xa9, 0x40],
    main =
      restore === "PLP"
        ? [...prefix, 0x08, ...changedStatus, 0x28, ...selection]
        : [...prefix, ...selection],
    target = 0x808000 + main.length - 2,
    bytes = new Map<number, number>();
  for (const [address, code] of [
    [0x808000, main],
    [0x9000, [...changedStatus, 0x40]],
    [0xffea, [0, 0x90]],
  ] as const)
    code.forEach((value, offset) => bytes.set(address + offset, value));
  const graph = snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = bytes.get(address);
        return value === undefined
          ? err("Outside authored width-restore source")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { ...context, x: false, c: false },
          stack_pointer: 0x1ff0,
          direct_page: 0,
          data_bank: 0,
          decimal_mode: false,
          interrupt_disable: false,
          condition_flags: { negative: false, zero: false, overflow: false },
          interrupt_events:
            restore === "RTI"
              ? [{ before_address: 0x808006, kind: "nmi" }]
              : [],
          hdma_events: [],
        },
      ],
      { maxWorkItems: 100 },
    ),
  );
  return { graph, target };
};

it("uses restored carry while applying restored index width, preserving the real C0/N1 path through original PLP and complete RTI", async () => {
  // With native X=word the exact saved P bytes are $21,$23,$a0. Input A=$00
  // witnesses the legal $a0 status: CMP #$80 has C=0,N=1. SEP #$11 in the
  // handler changes X and C; neither that C=1 nor the old byte layout may
  // select one member of the subsequently restored P byte set.
  for (const restore of ["PLP", "RTI"] as const) {
    const { graph, target } = await widthRestoreGraph(restore),
      restored = graph.states.find(
        (state) =>
          state.status === "decoded" && state.instruction.mnemonic === restore,
      ),
      reached = at(graph, target);
    if (restored?.status !== "decoded")
      throw new Error("Missing actual status pull");
    expect(restored.instruction.context_before).toMatchObject({
      x: true,
      c: true,
    });
    expect(restored.instruction.context_after).toMatchObject({
      x: false,
      c: null,
    });
    expect(restored.facts_after.condition_support).toEqual({
      origin_state: 1,
      allowed_mask: 26,
    });
    expect(restored.facts_after.condition_flags).toEqual({
      negative: null,
      zero: null,
      overflow: false,
    });
    for (const register of ["x_high", "y_high"] as const)
      expect(
        snesRegisterBits(
          restored.facts_after,
          register,
          restored.instruction.context_after,
        ),
      ).toMatchObject({ known_mask: 255, value: 0 });
    expect(reached.status).toBe("decoded");
    expect(reached.context.c).toBe(false);
    expect(reached.facts.condition_flags).toMatchObject({
      negative: true,
      zero: false,
    });
    if (restore === "RTI")
      expect(graph.edges.find((edge) => edge.kind === "return")).toMatchObject({
        frame_index: 0,
        target_address: 0x808006,
      });
  }
});
