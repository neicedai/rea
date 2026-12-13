import type { z } from "zod";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { traceNesCodeInputSchema } from "../../src/domain/nesCodeTrace.js";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";
import { nesGameplayCartridge } from "./nesGameplayCartridge.js";

export type GameplayRegisterValueKind =
  | "add"
  | "subtract"
  | "copy"
  | "same-value-clobber"
  | "shift"
  | "rotate"
  | "index"
  | "accumulator-increment"
  | "unary-clobber"
  | "flag-carry"
  | "flag-overflow"
  | "flag-zero"
  | "flag-negative"
  | "compare-add"
  | "compare-shift"
  | "compare-x"
  | "compare-y"
  | "unary-flag-zero"
  | "unary-flag-carry"
  | "logical-flag-zero"
  | "logical-flag-negative";
type ResultFlagVariant = {
  kind: "logical" | "unary";
  operator: "DEX" | "ASL" | "AND" | "EOR";
  register: "a" | "x";
  flag: "c" | "z" | "n";
  is_set: boolean;
  seed: number;
  transform: readonly number[];
  branch: number;
  expected: number;
};
const resultFlagVariants: Partial<
  Record<GameplayRegisterValueKind, ResultFlagVariant>
> = {
  "unary-flag-zero": {
    kind: "unary",
    operator: "DEX",
    register: "x",
    flag: "z",
    is_set: true,
    seed: 0,
    transform: [0xca],
    branch: 0xf0,
    expected: 0,
  },
  "unary-flag-carry": {
    kind: "unary",
    operator: "ASL",
    register: "a",
    flag: "c",
    is_set: true,
    seed: 0x7f,
    transform: [0x0a],
    branch: 0xb0,
    expected: 0,
  },
  "logical-flag-zero": {
    kind: "logical",
    operator: "AND",
    register: "a",
    flag: "z",
    is_set: true,
    seed: 1,
    transform: [0x29, 1],
    branch: 0xf0,
    expected: 0,
  },
  "logical-flag-negative": {
    kind: "logical",
    operator: "EOR",
    register: "a",
    flag: "n",
    is_set: true,
    seed: 2,
    transform: [0x49, 0x80],
    branch: 0x30,
    expected: 0x83,
  },
};
type ComparisonVariant = {
  operator: "CMP" | "CPX" | "CPY";
  register: "a" | "x" | "y";
  load: number;
  transform: readonly number[];
  opcode: number;
  expected: number;
};
const comparisonVariants: Partial<
  Record<GameplayRegisterValueKind, ComparisonVariant>
> = {
  "compare-add": {
    operator: "CMP",
    register: "a",
    load: 0xad,
    transform: [0x18, 0x69, 1],
    opcode: 0xc9,
    expected: 4,
  },
  "compare-shift": {
    operator: "CMP",
    register: "a",
    load: 0xad,
    transform: [0x0a],
    opcode: 0xc9,
    expected: 6,
  },
  "compare-x": {
    operator: "CPX",
    register: "x",
    load: 0xae,
    transform: [0xe8],
    opcode: 0xe0,
    expected: 4,
  },
  "compare-y": {
    operator: "CPY",
    register: "y",
    load: 0xac,
    transform: [0xc8],
    opcode: 0xc0,
    expected: 4,
  },
};
type FlagVariant = {
  operator: "ADC" | "SBC";
  flag: "c" | "z" | "n" | "v";
  mnemonic: "BCC" | "BVS" | "BNE" | "BMI";
  is_set: boolean;
  opcode: number;
  seed: number;
  expected: number;
};
const flagVariants: Partial<Record<GameplayRegisterValueKind, FlagVariant>> = {
  "flag-carry": {
    operator: "ADC",
    flag: "c",
    mnemonic: "BCC",
    is_set: false,
    opcode: 0x90,
    seed: 0x7e,
    expected: 0x80,
  },
  "flag-overflow": {
    operator: "SBC",
    flag: "v",
    mnemonic: "BVS",
    is_set: true,
    opcode: 0x70,
    seed: 0x7f,
    expected: 0x7f,
  },
  "flag-zero": {
    operator: "SBC",
    flag: "z",
    mnemonic: "BNE",
    is_set: false,
    opcode: 0xd0,
    seed: 2,
    expected: 2,
  },
  "flag-negative": {
    operator: "ADC",
    flag: "n",
    mnemonic: "BMI",
    is_set: true,
    opcode: 0x30,
    seed: 0x7e,
    expected: 0x80,
  },
};
const layouts = {
  nes: { root: 0x8000, counter: 0x600, input: 0x4016, mask: 1 },
  snes: { root: 0x808000, counter: 0x900, input: 0x4218, mask: 128 },
};
type UnaryVariant = {
  opcode: number;
  expected: number;
  index?: true;
  rotate?: true;
  clobber?: true;
  snesOnly?: true;
};
const unaryVariants: Partial<Record<GameplayRegisterValueKind, UnaryVariant>> =
  {
    shift: { opcode: 0x0a, expected: 7 },
    rotate: { opcode: 0x2a, expected: 7, rotate: true },
    index: { opcode: 0xe8, expected: 5, index: true },
    "accumulator-increment": { opcode: 0x1a, expected: 5, snesOnly: true },
    "unary-clobber": { opcode: 0x0a, expected: 7, clobber: true },
  };
function emitUnary(
  emit: (name: string, ...values: number[]) => number,
  variant: UnaryVariant,
  context: { platform: "nes" | "snes"; counter: number; target: number },
) {
  const { platform, counter, target } = context;
  if (platform === "nes" && variant.snesOnly)
    throw new Error("2A03 has no accumulator INC opcode");
  emit("increment", 0xee, counter & 255, counter >>> 8);
  emit("operand", variant.index ? 0xae : 0xad, counter & 255, counter >>> 8);
  if (variant.rotate) emit("unaryCarry", 0x18);
  emit("unary", variant.opcode);
  if (variant.index) emit("transfer", 0x8a);
  emit("carry", 0x18);
  emit("arithmetic", 0x69, 1);
  if (variant.clobber) emit("replacement", 0xa9, variant.expected);
  emit("store", 0x8d, target & 255, target >>> 8);
}
function emitFlag(
  emit: (name: string, ...values: number[]) => number,
  variant: FlagVariant,
  counter: number,
) {
  emit("increment", 0xee, counter & 255, counter >>> 8);
  emit("operand", 0xad, counter & 255, counter >>> 8);
  emit("carry", variant.operator === "SBC" ? 0x38 : 0x18);
  emit("arithmetic", variant.operator === "SBC" ? 0xe9 : 0x69, 1);
  return emit("threshold", variant.opcode, 0);
}
function emitComparison(
  emit: (name: string, ...values: number[]) => number,
  variant: ComparisonVariant,
  counter: number,
) {
  emit("increment", 0xee, counter & 255, counter >>> 8);
  emit("operand", variant.load, counter & 255, counter >>> 8);
  emit("transform", ...variant.transform);
  emit("compare", variant.opcode, variant.expected);
  return emit("threshold", 0xb0, 0);
}
function emitTerminal(
  emit: (name: string, ...values: number[]) => number,
  context: {
    platform: "nes" | "snes";
    counter: number;
    target: number;
    expected: number;
    directThreshold: number | undefined;
  },
) {
  const { platform, counter, target, expected, directThreshold } = context;
  let read: number | undefined;
  if (directThreshold === undefined) {
    read = emit("read", 0xad, target & 255, target >>> 8);
    emit("compare", 0xc9, expected);
  }
  const threshold = directThreshold ?? emit("threshold", 0xd0, 0),
    result = emit("result", 0xa9, 1);
  emit("candidate", 0x8d, (counter + 2) & 255, (counter + 2) >>> 8);
  const stop = emit("stop", platform === "nes" ? 2 : 0xdb);
  return {
    guardTarget: read ?? stop,
    threshold,
    thresholdTarget: directThreshold === undefined ? stop : result,
  };
}
function emitUpdate(
  emit: (name: string, ...values: number[]) => number,
  context: {
    platform: "nes" | "snes";
    kind: GameplayRegisterValueKind;
    counter: number;
    target: number;
  },
  variants: {
    variant: UnaryVariant | undefined;
    flag_test: FlagVariant | undefined;
    result_flag_test: ResultFlagVariant | undefined;
    comparison_test: ComparisonVariant | undefined;
  },
) {
  const { platform, kind, counter, target } = context;
  const { variant, flag_test, result_flag_test, comparison_test } = variants;
  let directThreshold: number | undefined;
  if (result_flag_test !== undefined) {
    emit("increment", 0xee, counter & 255, counter >>> 8);
    emit(
      "operand",
      result_flag_test.register === "x" ? 0xae : 0xad,
      counter & 255,
      counter >>> 8,
    );
    emit("flagOperation", ...result_flag_test.transform);
    directThreshold = emit("threshold", result_flag_test.branch, 0);
    emit("fallthrough", platform === "nes" ? 2 : 0xdb);
  } else if (comparison_test !== undefined || flag_test !== undefined) {
    directThreshold =
      comparison_test !== undefined
        ? emitComparison(emit, comparison_test, counter)
        : emitFlag(emit, flag_test!, counter);
    emit("fallthrough", platform === "nes" ? 2 : 0xdb);
  } else if (variant !== undefined) {
    emitUnary(emit, variant, { platform, counter, target });
  } else if (kind === "copy") {
    emit("increment", 0xee, counter & 255, counter >>> 8);
    emit("operand", 0xad, counter & 255, counter >>> 8);
    const store = emit("store", 0x8d, target & 255, target >>> 8);
    const jump = store + 3;
    if (platform === "snes") emit("jump", 0x80, 0);
    else emit("jump", 0x4c, (jump + 3) & 255, (jump + 3) >>> 8);
  } else {
    emit("operand", 0xad, counter & 255, counter >>> 8);
    emit("carry", kind === "subtract" ? 0x38 : 0x18);
    emit("arithmetic", kind === "subtract" ? 0xe9 : 0x69, 1);
    if (kind === "same-value-clobber") emit("replacement", 0xa9, 3);
    emit("store", 0x8d, target & 255, target >>> 8);
  }
  return directThreshold;
}
function program(platform: "nes" | "snes", kind: GameplayRegisterValueKind) {
  const variant = unaryVariants[kind],
    flag_test = flagVariants[kind],
    result_flag_test = resultFlagVariants[kind],
    comparison_test = comparisonVariants[kind];
  const { root, counter, input, mask } = layouts[platform];
  const target =
      kind === "copy" || variant !== undefined ? counter + 1 : counter,
    expected =
      (comparison_test ?? flag_test ?? result_flag_test ?? variant)?.expected ??
      (kind === "subtract" ? 1 : 3),
    bytes: number[] = [],
    addresses: Record<string, number> = {};
  const emit = (name: string, ...values: number[]) => {
    addresses[name] = root + bytes.length;
    bytes.push(...values);
    return addresses[name]!;
  };
  emit("decimal", 0xd8);
  emit("initial", 0xa9, flag_test?.seed ?? result_flag_test?.seed ?? 2);
  emit("seed", 0x8d, counter & 255, counter >>> 8);
  emit("input", 0xad, input & 255, input >>> 8);
  emit("mask", 0x29, mask);
  const guard = emit("guard", 0xf0, 0);
  const directThreshold = emitUpdate(
    emit,
    { platform, kind, counter, target },
    { variant, flag_test, result_flag_test, comparison_test },
  );
  const terminal = emitTerminal(emit, {
    platform,
    counter,
    target,
    expected,
    directThreshold,
  });
  bytes[guard - root + 1] = terminal.guardTarget - guard - 2;
  bytes[terminal.threshold - root + 1] =
    terminal.thresholdTarget - terminal.threshold - 2;
  return {
    platform,
    kind,
    root,
    counter,
    target,
    expected,
    mask,
    flag_test,
    result_flag_test,
    comparison_test,
    addresses,
    program: bytes,
  };
}
export function nesGameplayRegisterValueCartridge(
  kind: GameplayRegisterValueKind = "add",
) {
  const fixture = nesGameplayCartridge(),
    code = program("nes", kind);
  fixture.bytes.fill(
    2,
    fixture.fileOffset(code.root),
    fixture.fileOffset(code.root + 128),
  );
  fixture.bytes.set(code.program, fixture.fileOffset(code.root));
  const request = {
    initial: fixture.initial,
    entry: code.root,
    cpu: { d: false },
    max_instructions: 64,
    initial_controllers: {
      model: "standard-controllers",
      buttons: [1, null],
      strobe: true,
      ports: [{}, {}],
      dma_reads: "absent",
      oam_dma_pending: { status: "none" },
    },
  } satisfies Omit<z.input<typeof traceNesCodeInputSchema>, "path">;
  return { ...code, platform: "nes" as const, bytes: fixture.bytes, request };
}
export function snesGameplayRegisterValueCartridge(
  kind: GameplayRegisterValueKind = "add",
) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    code = program("snes", kind);
  fixture.bytes.fill(0xdb, 512, 768);
  fixture.bytes.set(code.program, 512);
  const request = {
    roots: [
      {
        address: code.root,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_decimal_mode: false,
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        hdma_events: [],
        interrupt_events: [],
      },
    ],
    max_work_items: 256,
  } satisfies Omit<z.input<typeof discoverSnesCodeInputSchema>, "path">;
  return { ...code, platform: "snes" as const, bytes: fixture.bytes, request };
}
export type GameplayRegisterValueCartridge =
  | ReturnType<typeof nesGameplayRegisterValueCartridge>
  | ReturnType<typeof snesGameplayRegisterValueCartridge>;

/** Caller hypotheses select exact original points; no action or outcome is verified. */
export function gameplayRegisterValueGame(
  report: CartridgeGameplayReport,
  fixture: GameplayRegisterValueCartridge,
  name = "Current",
): GameplayGameInput {
  const at = (key: string) => {
    const found = report.points.find(
      (point) => point.address === fixture.addresses[key],
    );
    if (found === undefined)
      throw new Error(`Missing original register value point ${key}`);
    return found;
  };
  const input = report.input_candidates.find(
      (candidate) => candidate.point_id === at("input").id,
    ),
    direct =
      fixture.flag_test !== undefined ||
      fixture.comparison_test !== undefined ||
      fixture.result_flag_test !== undefined,
    outcome = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.addresses.threshold &&
        rule.outcome === (!direct ? "branch-not-taken" : "branch-taken") &&
        rule.admission === "followed" &&
        (!direct
          ? rule.condition.subjects.some(
              (subject) =>
                subject.kind === "state-variable" &&
                subject.relation === "actual-read" &&
                report.memory_flows.some(
                  (flow) =>
                    flow.read_ref === subject.access_ref &&
                    flow.write_point_id === at("store").id,
                ),
            )
          : hasDirectCondition(report, fixture, rule, (key) => at(key).id)),
    );
  if (input === undefined || outcome === undefined)
    throw new Error("Missing original register value input or candidate");
  return {
    id: `${name}-game`,
    title: `${name} value-generated update`,
    entry_point_ids: [at("decimal").id],
    objective: null,
    controls: [
      {
        id: "action",
        access_ref: input.access_ref,
        mask: fixture.mask,
        button: `${name}Action`,
        description:
          "Caller proposes the action for this original read and mask",
      },
    ],
    variables: (!direct
      ? ["seed", "operand", "store", "read"]
      : ["seed", "increment", "operand"]
    ).map((key) => ({
      id: key,
      space: fixture.platform === "nes" ? "nes-ram" : "snes-wram",
      address:
        key === "store" || key === "read" ? fixture.target : fixture.counter,
      at_point_ids: [at(key).id],
      label: `${name}${key}`,
      description: "Caller meaning only at this original state access",
    })),
    outcomes: [
      {
        id: "candidate",
        edge_ref: outcome.edge_ref,
        kind: "win",
        description: `${name} proposed threshold outcome`,
      },
    ],
  };
}

function hasDirectCondition(
  report: CartridgeGameplayReport,
  fixture: GameplayRegisterValueCartridge,
  rule: CartridgeGameplayReport["conditional_rules"][number],
  at: (key: string) => string,
) {
  return (
    report.value_provenance?.conditions?.some((root) => {
      if (root.point_id !== rule.branch.id || root.flag !== rule.condition.flag)
        return false;
      if ("operation_id" in root)
        return (
          (fixture.flag_test !== undefined ||
            fixture.result_flag_test !== undefined) &&
          root.flag === (fixture.flag_test ?? fixture.result_flag_test)!.flag &&
          report.value_provenance!.nodes.some(
            (node) =>
              node.id === root.operation_id &&
              node.point_id ===
                at(
                  fixture.result_flag_test === undefined
                    ? "arithmetic"
                    : "flagOperation",
                ) &&
              node.kind === (fixture.result_flag_test?.kind ?? "arithmetic"),
          )
        );
      return (
        fixture.comparison_test !== undefined &&
        "comparison_id" in root &&
        report.value_provenance!.comparisons?.some(
          (comparison) =>
            comparison.id === root.comparison_id &&
            comparison.point_id === at("compare") &&
            comparison.operator === fixture.comparison_test!.operator,
        ) === true
      );
    }) === true
  );
}
