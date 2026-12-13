import { expect, it } from "vitest";
import type {
  GameplaySource,
  GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import { snesGameplayRegisterInputFixture } from "./snesGameplayRegisterInput.fixture.js";

const accesses = (source: GameplaySource) =>
  new Map(
    source.nodes
      .flatMap((node) => node.accesses)
      .map((access) => [access.source_ref, access]),
  );
function updateFacts(source: GameplaySource, address: number) {
  const points = new Set(
    source.nodes
      .filter((node) => node.point.address === address)
      .map((node) => node.point.id),
  );
  return source.state_change_facts!.filter((fact) => points.has(fact.point_id));
}
function references(fact: GameplayStateChangeFact, raw: unknown) {
  for (const input of fact.register_inputs ?? []) {
    for (const ref of [input.input_ref, ...input.source_refs]) {
      let value: unknown = raw;
      for (const part of ref.slice(1).split("/"))
        value = (value as Record<string, unknown>)[part];
      expect(value, ref).not.toBeUndefined();
    }
  }
}

it("retains byte TSB/TRB register operands as original actual input reads without fabricating a copied result", async () => {
  for (const kind of ["tsb-byte", "trb-byte", "tsb-full"] as const) {
    const fixture = await snesGameplayRegisterInputFixture(kind),
      { source, raw } = fixture,
      byRef = accesses(source),
      fact = updateFacts(source, fixture.update_address)[0]!,
      inputNode = source.nodes.find(
        (node) => node.point.address === fixture.input_address,
      )!,
      input = inputNode.accesses.find((access) => access.kind === "read")!;
    references(fact, raw);
    expect(input).toMatchObject({
      cpu_address: 0x4218,
      value: null,
      kind: "read",
      purpose: "data",
    });
    expect(fact.register_inputs).toMatchObject([
      {
        input_ref: input.source_ref,
        input_point_id: input.point_id,
        register: "a",
        byte_position: 0,
        mask: kind === "tsb-full" ? null : 0x80,
        relation: "local-register-input",
      },
    ]);
    const instruction = source.nodes.find(
      (node) => node.point.id === fact.point_id,
    )!.point.instruction_ref!;
    expect(fact.register_inputs![0]!.source_refs).toEqual(
      expect.arrayContaining([input.source_ref, instruction]),
    );
    expect(fact.operand_reads).toHaveLength(1);
    expect(
      source.memory_flows!.find(
        (flow) => flow.read_ref === fact.operand_reads![0]!.read_ref,
      )!.write_ref,
    ).toBe(
      updateFacts(source, fixture.initial_write_address)[0]!.writes[0]!
        .write_ref,
    );
    const reload = source.nodes.find(
      (node) => node.point.address === fixture.reload_address,
    )!.accesses[0]!;
    expect(
      source.memory_flows!.find((flow) => flow.read_ref === reload.source_ref)!
        .write_ref,
    ).toBe(fact.writes[0]!.write_ref);
    expect(byRef.get(fact.writes[0]!.write_ref)!.value).toBeNull();
    expect(fact.writes[0]).toMatchObject({
      phase: "rmw-result",
      certainty: "definite",
    });
    expect(source.input_state_links).toEqual([]);
    const branches = source.transfers.filter(
      (edge) => edge.condition !== null && edge.admission === "followed",
    );
    expect(branches).toHaveLength(2);
    expect(branches.map((edge) => edge.condition!.predicate)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "comparison",
          width_bits: 8,
          operand: {
            origin: "immediate",
            known_mask: 255,
            value: fixture.threshold,
          },
        }),
      ]),
    );
    expect(
      branches.every((edge) =>
        edge.condition!.subjects.every(
          (subject) => subject.kind !== "input-read",
        ),
      ),
    ).toBe(true);
  }
});

it("keeps logical operation bytes separate from XBA-swapped original input bytes, masks and high-first physical writes", async () => {
  for (const kind of ["tsb-word-xba", "trb-word-xba"] as const) {
    const fixture = await snesGameplayRegisterInputFixture(kind),
      { source, raw } = fixture,
      fact = updateFacts(source, fixture.update_address)[0]!,
      input = source.nodes.find(
        (node) => node.point.address === fixture.input_address,
      )!,
      swap = source.nodes.find(
        (node) => node.point.address === fixture.swap_address,
      )!;
    references(fact, raw);
    expect(
      fact.register_inputs!.map((item) => ({
        input_ref: item.input_ref,
        byte_position: item.byte_position,
        mask: item.mask,
      })),
    ).toEqual([
      {
        input_ref: input.accesses[1]!.source_ref,
        byte_position: 0,
        mask: 0x80,
      },
      {
        input_ref: input.accesses[0]!.source_ref,
        byte_position: 1,
        mask: 0xf0,
      },
    ]);
    for (const item of fact.register_inputs!)
      expect(item.source_refs).toContain(swap.point.instruction_ref);
    expect(fact.writes.map((write) => write.byte_position)).toEqual([1, 0]);
    expect(fact.operand_reads!.map((read) => read.byte_position)).toEqual([
      0, 1,
    ]);
    expect(
      input.accesses.map((read) => [read.cpu_address, read.value]),
    ).toEqual([
      [0x4218, null],
      [0x4219, null],
    ]);
    expect(source.input_state_links).toEqual([]);
    expect(
      source.transfers
        .filter(
          (edge) => edge.admission === "followed" && edge.condition !== null,
        )
        .every((edge) => edge.condition!.predicate?.width_bits === 16),
    ).toBe(true);
  }
});

it("retains actual register input consumption even when TSB/TRB produce a constant byte", async () => {
  for (const [kind, value] of [
    ["tsb-constant", 255],
    ["trb-constant", 0],
  ] as const) {
    const fixture = await snesGameplayRegisterInputFixture(kind),
      { source, raw } = fixture,
      fact = updateFacts(source, fixture.update_address)[0]!,
      byRef = accesses(source);
    references(fact, raw);
    expect(fact.register_inputs).toHaveLength(1);
    expect(fact.register_inputs![0]).toMatchObject({
      mask: 0x80,
      relation: "local-register-input",
    });
    expect(byRef.get(fact.register_inputs![0]!.input_ref)!.value).toBeNull();
    expect(byRef.get(fact.writes[0]!.write_ref)).toMatchObject({
      value,
      bits: { known_mask: 255, value },
    });
    expect(source.input_state_links).toEqual([]);
    expect(
      source.transfers
        .filter(
          (edge) => edge.admission === "followed" && edge.condition !== null,
        )
        .map((edge) => edge.condition!.predicate),
    ).toMatchObject([
      {
        kind: "comparison",
        operator: "eq",
        operand: { value, known_mask: 255 },
      },
    ]);
  }
});

it("does not attach overwritten, eliminated, absent or unused accumulator sources to an update", async () => {
  for (const kind of [
    "clobber",
    "and-zero",
    "no-input",
    "non-a-update",
  ] as const) {
    const fixture = await snesGameplayRegisterInputFixture(kind),
      facts = updateFacts(fixture.source, fixture.update_address);
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.every((fact) => fact.register_inputs?.length === 0)).toBe(
      true,
    );
    if (kind === "no-input")
      expect(
        fixture.source.nodes.flatMap((node) => node.input_candidates),
      ).toEqual([]);
    else
      expect(
        fixture.source.nodes.flatMap((node) => node.input_candidates).length,
      ).toBeGreaterThan(0);
  }
});

it("ends register input identity at real branch, call and DMA phases while retaining the later RAM update", async () => {
  for (const kind of [
    "branch-boundary",
    "call-boundary",
    "phase-boundary",
  ] as const) {
    const fixture = await snesGameplayRegisterInputFixture(kind),
      facts = updateFacts(fixture.source, fixture.update_address);
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.every((fact) => fact.register_inputs?.length === 0)).toBe(
      true,
    );
    expect(
      fixture.source.nodes.flatMap((node) => node.input_candidates).length,
    ).toBeGreaterThan(0);
    if (kind === "phase-boundary")
      expect(
        fixture.source.nodes.some((node) => node.point.kind === "transfer"),
      ).toBe(true);
    if (fixture.raw.discovery.status !== "derived")
      throw new Error("Expected actual discovery");
    expect(fixture.raw.discovery.termination).toBe("queue-exhausted");
  }
});

it("provides two independent public roots with actual TSB and constant-result TRB input consumers within the original work budget", async () => {
  const fixture = await snesGameplayRegisterInputFixture("public"),
    { source, raw } = fixture;
  expect(source.entries.map((entry) => entry.address)).toEqual([
    0x808000, 0x808100,
  ]);
  for (const coordinates of fixture.profiles) {
    const fact = updateFacts(source, coordinates.update_address)[0]!,
      input = source.nodes.find(
        (node) => node.point.address === coordinates.input_address,
      )!;
    references(fact, raw);
    expect(fact.register_inputs).toMatchObject([
      {
        input_ref: input.accesses[0]!.source_ref,
        input_point_id: input.point.id,
        mask: 128,
        byte_position: 0,
      },
    ]);
    expect(
      source.nodes.find((node) => node.point.id === fact.point_id)!.point
        .mnemonic,
    ).toBe(coordinates.operation);
  }
  if (raw.discovery.status !== "derived")
    throw new Error("Expected actual discovery");
  expect(raw.discovery.termination).toBe("queue-exhausted");
  expect(raw.discovery.coverage.examined_states).toBeLessThanOrEqual(128);
});
