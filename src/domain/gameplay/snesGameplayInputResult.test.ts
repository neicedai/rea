import { expect, it } from "vitest";
import type { GameplaySource } from "./cartridgeGameplay.js";
import {
  snesGameplayInputResultFixture,
  type SnesGameplayInputResultProfile,
} from "./snesGameplayInputResult.fixture.js";

function operands(
  source: GameplaySource,
  coordinates: SnesGameplayInputResultProfile,
) {
  const node = source.nodes.find(
      (entry) => entry.point.address === coordinates.update_address,
    )!,
    fact = source.state_change_facts!.find(
      (entry) => entry.point_id === node.point.id,
    )!,
    accesses = new Map(
      source.nodes
        .flatMap((entry) => entry.accesses)
        .map((access) => [access.source_ref, access]),
    );
  return {
    node,
    fact,
    reads: fact.operand_reads!.map((read) => ({
      ...read,
      access: accesses.get(read.read_ref)!,
    })),
    writes: fact.writes.map((write) => ({
      ...write,
      access: accesses.get(write.write_ref)!,
    })),
    inputs: fact.register_inputs!.map((input) => ({
      ...input,
      access: accesses.get(input.input_ref)!,
    })),
  };
}

function resolvedReferences(raw: unknown, refs: readonly string[]) {
  for (const ref of refs) {
    let value: unknown = raw;
    for (const part of ref.slice(1).split("/"))
      value = (value as Record<string, unknown>)[part];
    expect(value, ref).not.toBeUndefined();
  }
}

it("retains actual zero/one RAM operands and masked input bytes for TSB and TRB result identities", async () => {
  for (const [kind, old, result] of [
    ["tsb-byte", 0, 0],
    ["trb-byte", 255, 127],
  ] as const) {
    const fixture = await snesGameplayInputResultFixture(kind),
      { fact, reads, writes, inputs } = operands(fixture.source, fixture);
    expect(reads).toMatchObject([
      {
        byte_position: 0,
        access: {
          address: 0x900,
          value: old,
          bits: { known_mask: 255, value: old },
        },
      },
    ]);
    expect(inputs).toMatchObject([
      {
        byte_position: 0,
        mask: 128,
        access: { cpu_address: 0x4218, value: null, bits: null },
      },
    ]);
    expect(writes).toMatchObject([
      {
        byte_position: 0,
        phase: "rmw-result",
        certainty: "definite",
        access: {
          address: 0x900,
          value: null,
          bits: { known_mask: 127, value: result },
        },
      },
    ]);
    resolvedReferences(fixture.raw, fact.source_refs);
    expect(fixture.source.input_state_links).toEqual([]);
  }
});

it("keeps partial old RAM bits from a separate input read without turning raw unknowns into scalar values", async () => {
  for (const [kind, known] of [
    ["tsb-partial", 0],
    ["trb-partial", 240],
  ] as const) {
    const fixture = await snesGameplayInputResultFixture(kind),
      { reads, writes, inputs } = operands(fixture.source, fixture),
      seed = fixture.source.nodes.find(
        (entry) => entry.point.address === fixture.seed_input_address,
      )!.accesses[0]!;
    expect(seed).toMatchObject({ cpu_address: 0x4219, value: null });
    expect(reads[0]!.access).toMatchObject({
      address: 0x900,
      value: null,
      bits: { known_mask: 240, value: known },
    });
    expect(inputs).toMatchObject([
      {
        byte_position: 0,
        mask: null,
        access: { cpu_address: 0x4218, value: null, bits: null },
      },
    ]);
    expect(inputs[0]!.input_ref).not.toBe(seed.source_ref);
    expect(writes[0]!.access).toMatchObject({ value: null, bits: null });
    expect(
      fixture.source.memory_flows!.find(
        (flow) => flow.read_ref === reads[0]!.read_ref,
      )!.write_ref,
    ).toBe(
      fixture.source.state_change_facts!.find(
        (fact) =>
          fact.point_id ===
          fixture.source.nodes.find(
            (entry) => entry.point.address === fixture.initial_write_address,
          )!.point.id,
      )!.writes[0]!.write_ref,
    );
  }
});

it("preserves XBA source-byte identity independently of logical operation bytes and high-first physical writes", async () => {
  for (const [kind, low, high] of [
    ["tsb-word-xba", 0, 0],
    ["trb-word-xba", 127, 15],
  ] as const) {
    const fixture = await snesGameplayInputResultFixture(kind),
      { reads, writes, inputs } = operands(fixture.source, fixture);
    expect(
      reads.map((read) => [read.byte_position, read.access.address]),
    ).toEqual([
      [0, 0x900],
      [1, 0x901],
    ]);
    expect(
      inputs.map((input) => [
        input.byte_position,
        input.access.cpu_address,
        input.mask,
      ]),
    ).toEqual([
      [0, 0x4219, 128],
      [1, 0x4218, 240],
    ]);
    expect(writes).toMatchObject([
      {
        byte_position: 1,
        phase: "rmw-result",
        certainty: "definite",
        access: { address: 0x901, bits: { known_mask: 15, value: high } },
      },
      {
        byte_position: 0,
        phase: "rmw-result",
        certainty: "definite",
        access: { address: 0x900, bits: { known_mask: 127, value: low } },
      },
    ]);
    expect(writes.every((write) => write.access.value === null)).toBe(true);
  }
});

it("distinguishes unknown old operands from saturated constant results while retaining actual register consumption", async () => {
  for (const [kind, old] of [
    ["unknown-old", null],
    ["tsb-constant", 255],
    ["trb-constant", 0],
  ] as const) {
    const fixture = await snesGameplayInputResultFixture(kind),
      { reads, writes, inputs } = operands(fixture.source, fixture);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]!.access.value).toBeNull();
    expect(reads[0]!.access.value).toBe(old);
    expect(reads[0]!.access.bits).toEqual(
      old === null ? null : { known_mask: 255, value: old },
    );
    expect(writes[0]!.access.value).toBe(old);
    expect(writes[0]!.access.bits).toEqual(
      old === null ? null : { known_mask: 255, value: old },
    );
  }
});

it("uses the WRAM-port's actual old operand at 0900 and actual result at 0901, whose prior value differs", async () => {
  const fixture = await snesGameplayInputResultFixture("port"),
    { reads, writes, inputs } = operands(fixture.source, fixture),
    flow = fixture.source.memory_flows!.find(
      (entry) => entry.read_ref === reads[0]!.read_ref,
    )!;
  expect(reads[0]!.access).toMatchObject({
    cpu_address: 0x2180,
    address: 0x900,
    value: 0,
  });
  expect(writes[0]!.access).toMatchObject({
    cpu_address: 0x7e0901,
    address: 0x901,
    value: null,
    bits: { known_mask: 127, value: 0 },
  });
  expect(inputs[0]).toMatchObject({
    mask: 128,
    access: { cpu_address: 0x4218 },
  });
  const originalWrite = fixture.source.nodes
    .flatMap((node) => node.accesses)
    .find((access) => access.source_ref === flow.write_ref)!;
  expect(originalWrite).toMatchObject({ address: 0x900, value: 0 });
  expect(
    fixture.source.nodes
      .flatMap((node) => node.accesses)
      .filter((access) => access.kind === "write" && access.address === 0x901)
      .map((access) => access.value),
  ).toEqual([255, null]);
  const reload = fixture.source.nodes.find(
    (entry) => entry.point.address === fixture.reload_address,
  )!.accesses[0]!;
  expect(
    fixture.source.memory_flows!.find(
      (entry) => entry.read_ref === reload.source_ref,
    )!.write_ref,
  ).toBe(writes[0]!.write_ref);
});

it("provides three independent actual public roots with copy, inverted and saturated-result evidence within budget 128", async () => {
  const fixture = await snesGameplayInputResultFixture("public");
  expect(fixture.source.entries.map((entry) => entry.address)).toEqual([
    0x808000, 0x808100, 0x808200,
  ]);
  for (const profile of fixture.profiles) {
    const { fact, reads, writes, inputs } = operands(fixture.source, profile);
    expect(inputs[0]!.input_point_id).toBe(
      fixture.source.nodes.find(
        (entry) => entry.point.address === profile.input_address,
      )!.point.id,
    );
    expect(reads).toHaveLength(1);
    expect(writes).toHaveLength(1);
    resolvedReferences(fixture.raw, fact.source_refs);
    expect(writes[0]!.access.value).toBe(
      profile.kind === "trb-constant" ? 0 : null,
    );
    const reload = fixture.source.nodes.find(
      (entry) => entry.point.address === profile.reload_address,
    )!.accesses[0]!;
    expect(
      fixture.source.memory_flows!.find(
        (flow) => flow.read_ref === reload.source_ref,
      )!.write_ref,
    ).toBe(writes[0]!.write_ref);
  }
  if (fixture.raw.discovery.status !== "derived")
    throw new Error("Expected actual discovery");
  expect(fixture.raw.discovery.termination).toBe("queue-exhausted");
  expect(fixture.raw.discovery.coverage.examined_states).toBeLessThanOrEqual(
    128,
  );
});
