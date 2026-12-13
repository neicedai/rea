import { expect, it } from "vitest";
import {
  gameplayInputResultLinkSchema,
  type GameplayAccess,
  type GameplayEffect,
} from "./cartridgeGameplay.js";
import { gameplayInputResults } from "./gameplayInputResults.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import { snesGameplayInputResultFixture } from "./snesGameplayInputResult.fixture.js";

type Bits = GameplayAccess["bits"];
function literal(
  operation: "TSB" | "TRB",
  operand: { value: number | null; bits: Bits },
  mask: number | null = 255,
) {
  const read: GameplayAccess = {
      id: "read",
      point_id: "update",
      kind: "read",
      space: "snes-wram",
      address: 0x900,
      cpu_address: 0x7e0900,
      ...operand,
      purpose: "data",
      source_ref: "/operand",
    },
    write: GameplayAccess = {
      ...read,
      id: "write",
      kind: "write",
      value: null,
      bits: null,
      source_ref: "/result",
    },
    effect: GameplayEffect = {
      point: {
        id: "update",
        kind: "instruction",
        address: 0x808000,
        mnemonic: operation,
        file_offsets: [512],
        analysis_ref: "/update",
        context_ref: "/context",
        instruction_ref: "/instruction",
      },
      operation: operation === "TSB" ? "bit-set" : "bit-clear",
      width_bits: 8,
      writes: [write],
      read_refs: [read.source_ref],
      operand_reads: [{ read_ref: read.source_ref, byte_position: 0 }],
      register_inputs: [
        {
          input_ref: "/input",
          input_point_id: "input",
          register: "a",
          byte_position: 0,
          mask,
          relation: "local-register-input",
          source_refs: ["/input", "/instruction"],
        },
      ],
      write_facts: [
        {
          write_ref: write.source_ref,
          byte_position: 0,
          phase: "rmw-result",
          certainty: "definite",
        },
      ],
      source_refs: ["/instruction", "/operand", "/result"],
    };
  const accesses = new Map([
    [read.source_ref, read],
    [write.source_ref, write],
  ]);
  return {
    effect,
    accesses,
    read,
    write,
    derive: () => gameplayInputResults([effect], accesses),
  };
}
/** Whole-byte integer results, independent of the production known-bit derivation. */
function integerEquation(
  operation: "TSB" | "TRB",
  oldValues: readonly number[],
) {
  let equal = 255,
    inverted = 255;
  for (const b of oldValues)
    for (let a = 0; a < 256; a++) {
      const result = operation === "TSB" ? a | b : b & ~a & 255;
      equal &= ~(result ^ a);
      inverted &= ~(result ^ (~a & 255));
    }
  return operation === "TSB" ? equal : inverted;
}

it("matches independent whole-integer equations for every old byte and retained source masks", () => {
  let models = 0,
    tuples = 0;
  for (const operation of ["TSB", "TRB"] as const)
    for (let old = 0; old < 256; old++) {
      const equation = integerEquation(operation, [old]);
      tuples += 256;
      for (const sourceMask of [1, 128, 85, 170, 255]) {
        const value = literal(
            operation,
            { value: old, bits: { known_mask: 255, value: old } },
            sourceMask,
          ),
          links = value.derive(),
          expected = equation & sourceMask;
        expect(links.map((link) => link.mask)).toEqual(
          expected === 0 ? [] : [expected],
        );
        if (links.length > 0) {
          expect(links[0]!.relation).toBe(
            operation === "TSB" ? "local-bit-copy" : "local-bit-inversion",
          );
          expect(
            gameplayInputResultLinkSchema.safeParse(links[0]).success,
          ).toBe(true);
        }
        models++;
      }
    }
  expect(models).toBe(2560);
  expect(tuples).toBe(131072);
});

it("retains only universally proved bits across partial operand domains, without guessing unknown old bits", () => {
  let examined = 0;
  for (const operation of ["TSB", "TRB"] as const)
    for (const [known_mask, value] of [
      [0, 0],
      [240, 0],
      [240, 240],
      [15, 5],
      [170, 128],
      [85, 17],
    ] as const) {
      const oldValues = Array.from({ length: 256 }, (_, byte) => byte).filter(
          (byte) => (byte & known_mask) === (value & known_mask),
        ),
        expected = integerEquation(operation, oldValues),
        model = literal(
          operation,
          { value: null, bits: { known_mask, value } },
          null,
        ),
        before = structuredClone(model.read);
      expect(model.derive().map((link) => link.mask)).toEqual(
        expected === 0 ? [] : [expected],
      );
      expect(model.read).toEqual(before);
      examined += oldValues.length * 256;
    }
  expect(examined).toBe(172032);
});

it("never uses result values to prove a relation and preserves conflicting original operand facts without deriving", () => {
  for (const operation of ["TSB", "TRB"] as const) {
    const unknown = literal(operation, { value: null, bits: null });
    unknown.write.value = operation === "TSB" ? 0 : 255;
    unknown.write.bits = { known_mask: 255, value: unknown.write.value };
    expect(unknown.derive()).toEqual([]);
    const conflict = literal(operation, {
        value: 0,
        bits: { known_mask: 128, value: 128 },
      }),
      before = structuredClone(conflict.read);
    expect(conflict.derive()).toEqual([]);
    expect(conflict.read).toEqual(before);
  }
});

it("refuses missing, possible, dummy, unselected or foreign byte endpoints", () => {
  const mutations: ((model: ReturnType<typeof literal>) => void)[] = [
    (model) => {
      model.effect.operand_reads = null;
    },
    (model) => {
      model.effect.write_facts[0]!.certainty = "possible";
    },
    (model) => {
      model.effect.write_facts[0]!.phase = "rmw-dummy";
    },
    (model) => {
      model.effect.write_facts[0]!.byte_position = 1;
    },
    (model) => {
      model.effect.width_bits = null;
    },
    (model) => {
      model.effect.operation = "store";
    },
    (model) => {
      model.effect.point.mnemonic = "INC";
    },
    (model) => {
      model.read.point_id = "elsewhere";
    },
    (model) => {
      model.read.purpose = "stack";
    },
    (model) => {
      model.write.point_id = "elsewhere";
    },
    (model) => {
      model.write.address = null;
    },
    (model) => {
      model.write.space = "nes-ram";
    },
  ];
  for (const mutate of mutations) {
    const model = literal("TSB", { value: 0, bits: null });
    mutate(model);
    expect(model.derive()).toEqual([]);
  }
  const base = literal("TSB", { value: 0, bits: null }).derive()[0]!;
  for (const mask of [0, 256, -1])
    expect(
      gameplayInputResultLinkSchema.safeParse({ ...base, mask }).success,
    ).toBe(false);
  expect(
    gameplayInputResultLinkSchema.safeParse({ ...base, extra: true }).success,
  ).toBe(false);
});

it("preserves real partial, word-XBA, constant and cross-cell port evidence without turning the operand into destination-before", async () => {
  for (const kind of [
    "tsb-byte",
    "trb-byte",
    "tsb-word-xba",
    "trb-word-xba",
    "tsb-partial",
    "trb-partial",
    "unknown-old",
    "tsb-constant",
    "trb-constant",
    "port",
  ] as const) {
    const fixture = await snesGameplayInputResultFixture(kind),
      effects = [...gameplayStateChanges(fixture.source).values()],
      byRef = new Map(
        fixture.source.nodes
          .flatMap((node) => node.accesses)
          .map((access) => [access.source_ref, access]),
      ),
      effect = effects.find(
        (effect) => effect.point.address === fixture.update_address,
      )!,
      links = gameplayInputResults(effects, byRef).filter(
        (link) => link.write_point_id === effect.point.id,
      ),
      empty = kind === "unknown-old" || kind.endsWith("constant"),
      word = kind.includes("word");
    expect(effect.register_inputs.length).toBeGreaterThan(0);
    expect(links.map((link) => link.mask)).toEqual(
      empty ? [] : word ? [240, 128] : [kind.endsWith("partial") ? 240 : 128],
    );
    if (empty) continue;
    for (const link of links) {
      const read = byRef.get(link.operand_read_ref)!,
        write = byRef.get(link.write_ref)!,
        input = byRef.get(link.input_ref)!;
      expect(link.relation).toBe(
        kind.startsWith("trb") ? "local-bit-inversion" : "local-bit-copy",
      );
      expect(link.source_refs).toEqual(
        expect.arrayContaining([
          link.input_ref,
          link.operand_read_ref,
          link.write_ref,
          effect.point.instruction_ref!,
        ]),
      );
      expect(input.value).toBeNull();
      if (kind === "port") {
        expect(read).toMatchObject({
          address: 0x900,
          cpu_address: 0x2180,
          value: 0,
        });
        expect(write).toMatchObject({ address: 0x901, cpu_address: 0x7e0901 });
        expect(
          fixture.source.nodes
            .flatMap((node) => node.accesses)
            .some(
              (access) =>
                access.kind === "write" &&
                access.address === 0x901 &&
                access.value === 255 &&
                access.point_id !== effect.point.id,
            ),
        ).toBe(true);
      } else expect(read.address).toBe(write.address);
      if (word) {
        expect(input.cpu_address).toBe(
          link.byte_position === 0 ? 0x4219 : 0x4218,
        );
        expect(link.mask).toBe(link.byte_position === 0 ? 128 : 240);
      }
    }
  }
});
