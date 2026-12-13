import { expect, it, vi } from "vitest";
import * as entriesModule from "./gameplayExplanationEntries.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayHardwareUsesForEvent } from "./gameplayHardwareUseViews.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import {
  gameplayHardwareUseSchema,
  type GameplayHardwareUse,
} from "./gameplayHardwareUses.js";
import {
  gameplayHardwareUsesFixture,
  gameplayHardwareUseGame,
  type GameplayHardwareUseKind,
} from "./gameplayHardwareUses.fixture.js";

type Fixture = Awaited<ReturnType<typeof gameplayHardwareUsesFixture>>;
const samples = new Map<GameplayHardwareUseKind, Promise<Fixture>>();
function sample(kind: GameplayHardwareUseKind) {
  let pending = samples.get(kind);
  if (pending === undefined) {
    pending = gameplayHardwareUsesFixture(kind);
    samples.set(kind, pending);
  }
  return pending;
}
function sourceUses(value: Fixture) {
  return gameplayHardwareUseSchema
    .array()
    .parse("hardware_uses" in value.source ? value.source.hardware_uses : []);
}
function resolve(original: unknown, reference: string): unknown {
  let current = original;
  for (const encoded of reference.slice(1).split("/")) {
    const key = encoded.replaceAll("~1", "/").replaceAll("~0", "~");
    if (
      current === null ||
      typeof current !== "object" ||
      !Object.hasOwn(current, key)
    )
      throw new Error(`Missing original source reference ${reference}`);
    current = Reflect.get(current, key);
  }
  return current;
}
function proofs(value: Fixture, uses: readonly GameplayHardwareUse[]) {
  for (const use of uses) {
    expect(() => resolve(value.raw, use.read_ref)).not.toThrow();
    expect(() => resolve(value.raw, use.transfer_ref)).not.toThrow();
    for (const reference of use.source_refs)
      expect(() => resolve(value.raw, reference)).not.toThrow();
    const writer = use.source_writer;
    if (writer === null) continue;
    const fact = value.source.state_change_facts?.find(
        (item) => item.point_id === writer.point_id,
      ),
      write = fact?.writes.find((item) => item.write_ref === writer.write_ref),
      node = value.source.nodes.find(
        (item) => item.point.id === writer.point_id,
      ),
      access = node?.accesses.find(
        (item) => item.source_ref === writer.write_ref,
      );
    expect(write).toMatchObject({
      certainty: "definite",
      byte_position: writer.write_byte_position,
    });
    expect(["store", "rmw-result"]).toContain(write?.phase);
    expect(access?.kind).toBe("write");
    expect(access?.space).toBe(
      value.platform === "nes" ? "nes-ram" : "snes-wram",
    );
    expect(() => resolve(value.raw, writer.write_ref)).not.toThrow();
  }
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
  expect(
    value.source.memory_flows?.some((flow) =>
      uses.some((use) => use.read_ref === flow.read_ref),
    ) ?? false,
  ).toBe(false);
}
function readAddress(value: Fixture, use: GameplayHardwareUse) {
  const read = resolve(value.raw, use.read_ref);
  if (
    read === null ||
    typeof read !== "object" ||
    !Object.hasOwn(read, "address")
  )
    throw new Error("Missing native NES DMA source address");
  return Reflect.get(read, "address");
}

function capture(value: Fixture) {
  const snapshot = JSON.stringify(value.source),
    evidence = `ev_${"a".repeat(64)}`,
    plain = projectCartridgeGameplay(value.source, evidence),
    game = gameplayHardwareUseGame(plain, value.kind),
    spy = vi.spyOn(entriesModule, "projectGameplayExplanationEntries");
  try {
    const report = projectCartridgeGameplay(value.source, evidence, [game]);
    expect(spy).toHaveBeenCalledTimes(1);
    const result = spy.mock.results[0];
    if (result?.type !== "return") throw new Error("Missing original entries");
    expect(JSON.stringify({ ...report, game_drafts: [] })).toBe(
      JSON.stringify({ ...plain, game_drafts: [] }),
    );
    expect(JSON.stringify(value.source)).toBe(snapshot);
    return { report, query: spy.mock.calls[0]![0], entries: result.value };
  } finally {
    spy.mockRestore();
  }
}

it.each(["nes-oam", "snes-dma-same-value"] as const)(
  "requires both the source writer and consumer context in %s game scope",
  async (kind) => {
    const value = await sample(kind),
      { report, query, entries } = capture(value),
      use = query.clues.hardware_uses?.find(
        (item) => item.source_writer !== null && item.context !== null,
      );
    if (
      use?.source_writer === null ||
      use?.context === null ||
      use === undefined
    )
      throw new Error("Missing original hardware use");
    const entry = entries.find(
      (item) => item.event.effect.point.id === use.source_writer?.point_id,
    );
    if (entry === undefined) throw new Error("Missing original writer entry");
    expect(entry.hardware_uses).toContain(use);
    expect(gameplayHardwareUsesForEvent(entry.event, query)).toContain(use);
    expect(report.game_drafts[0]?.draft_text).toContain("硬件供值用途：");
    const scope = new Set(query.scope);
    scope.delete(use.context.point_id);
    expect(scope.has(use.source_writer.point_id)).toBe(true);
    const narrowed = { ...query, scope },
      index = indexGameplayPlayGuideFacts(narrowed);
    expect(index.hardware_uses).toBe(query.clues.hardware_uses);
    expect(
      gameplayHardwareUsesForEvent(entry.event, { ...narrowed, index }),
    ).toEqual([]);
    proofs(value, sourceUses(value));
  },
);

it("keeps controller data and the OAM X consumer on the same exact RAM write event", async () => {
  const value = await sample("nes-oam-input"),
    { report, entries } = capture(value),
    use = sourceUses(value).find((item) => readAddress(value, item) === 0x202),
    entry = entries.find(
      (item) =>
        item.event.effect.point.address === value.addresses["input-store"],
    );
  if (entry === undefined)
    throw new Error("Missing original controller-fed write");
  expect(use?.source_writer?.point_id).toBe(entry.event.effect.point.id);
  expect(use?.destination).toMatchObject({
    kind: "nes-oam",
    field: "x",
    address: 255,
  });
  expect(
    entry.inputs.some(
      (item) => item.kind === "data" || item.kind === "data-path",
    ),
  ).toBe(true);
  expect(
    entry.hardware_uses?.some((item) => item.read_ref === use?.read_ref),
  ).toBe(true);
  expect(report.input_candidates).toHaveLength(1);
  expect(report.input_candidates[0]?.cpu_address).toBe(0x4016);
  const text = report.game_drafts[0]?.draft_text ?? "",
    own = text
      .split(/\n(?=条目 \d+：原事件 )/u)
      .find((part) => part.startsWith(`条目 ${entry.position + 1}：`));
  expect(own).toContain(entry.event.effect.point.id);
  expect(own).toContain("硬件供值用途：");
  expect(own).toContain("X 坐标字节");
  proofs(value, sourceUses(value));
});

it("binds native NES OAM reads to exact source writes and rotated hardware fields", async () => {
  const value = await sample("nes-oam"),
    uses = sourceUses(value);
  expect(uses).toHaveLength(256);
  expect(uses.filter((use) => use.source_writer !== null)).toHaveLength(4);
  const consumer = value.source.nodes.find(
    (node) => node.point.address === value.addresses.consumer,
  );
  if (consumer === undefined) throw new Error("Missing committed DMA context");
  for (const use of uses)
    expect(use.context).toEqual({
      point_id: consumer.point.id,
      phase: "before",
    });
  for (const [address, destination, sprite, field, mask] of [
    [0x200, 253, 63, "tile-index", 255],
    [0x201, 254, 63, "attributes", 227],
    [0x202, 255, 63, "x", 255],
    [0x203, 0, 0, "y", 255],
  ] as const) {
    const use = uses.find((item) => readAddress(value, item) === address);
    expect(use?.source_writer).not.toBeNull();
    expect(use).toMatchObject({
      qualification: "conditional-trace-hardware-use",
      destination: {
        kind: "nes-oam",
        address: destination,
        sprite_index: sprite,
        field,
        destination_mask: mask,
        status: "written",
      },
    });
  }
  if (value.platform !== "nes" || value.raw.code_trace.status !== "derived")
    throw new Error("Missing native NES trace");
  const mapped = value.raw.code_trace.mapper_trace;
  if (mapped.status !== "derived" || !("ppu_trace" in mapped))
    throw new Error("Missing original OAM consumer");
  expect(mapped.ppu_trace.final.oam?.cells["254"]).toMatchObject({
    value: 227,
  });
  expect(mapped.ppu_trace.final.oam?.cells["255"]).toMatchObject({
    value: 0x20,
  });
  expect(mapped.ppu_trace.final.oam?.cells["0"]).toMatchObject({ value: 0x30 });
  proofs(value, uses);
});

it("keeps ordered DMA committed before an unsupported successor without inventing a CPU node", async () => {
  const value = await sample("nes-oam-timed"),
    uses = sourceUses(value);
  if (value.platform !== "nes" || value.raw.code_trace.status !== "derived")
    throw new Error("Missing native timed NES trace");
  const trace = value.raw.code_trace;
  if (!("cpu_dma" in trace)) throw new Error("Missing original ordered DMA");
  expect(trace.stop.reason).toBe("unsupported-opcode");
  expect(trace.cpu_dma.transfers).toHaveLength(1);
  expect(trace.cpu_dma.transfers[0]?.writes).toHaveLength(256);
  expect(trace.cpu_dma.transfers[0]?.before_instruction_index).toBe(
    trace.instructions.length,
  );
  expect(uses).toHaveLength(256);
  expect(uses.filter((use) => use.source_writer !== null)).toHaveLength(4);
  const committed = value.source.nodes.find(
    (node) => node.point.address === value.addresses.trigger,
  );
  if (committed === undefined) throw new Error("Missing committed trigger");
  for (const use of uses)
    expect(use.context).toEqual({
      point_id: committed.point.id,
      phase: "after",
    });
  expect(
    value.source.nodes.some(
      (node) =>
        node.point.kind === "instruction" &&
        node.point.address === value.addresses.stop,
    ),
  ).toBe(false);
  proofs(value, uses);
});

it("retains only common OAM field facts for a partial start instead of selecting address zero", async () => {
  const value = await sample("nes-oam-partial-start"),
    uses = sourceUses(value);
  expect(uses).toHaveLength(256);
  const first = uses.find((use) => readAddress(value, use) === 0x200),
    attribute = uses.find((use) => readAddress(value, use) === 0x201);
  expect(first?.destination).toMatchObject({
    address: null,
    sprite_index: null,
    field: "tile-index",
    destination_mask: 255,
  });
  expect(attribute?.destination).toMatchObject({
    address: null,
    sprite_index: null,
    field: "attributes",
    destination_mask: 227,
  });
  expect(first?.unknown_reasons).toContain("destination-address-unknown");
  proofs(value, uses);
});

it("keeps unverified OAM retention and the original source writes separate", async () => {
  const value = await sample("nes-oam-unverified"),
    uses = sourceUses(value);
  expect(uses).toHaveLength(256);
  expect(uses.filter((use) => use.source_writer !== null)).toHaveLength(4);
  for (const use of uses) {
    expect(use.destination.status).toBe("unverified");
    expect(use.unknown_reasons).toContain("destination-unverified");
  }
  proofs(value, uses);
});

it("selects the latest equal-valued NES write event rather than a same-cell alias", async () => {
  const value = await sample("nes-oam-overwrite"),
    uses = sourceUses(value),
    use = uses.find((item) => readAddress(value, item) === 0x202),
    latest = value.source.nodes.find(
      (node) => node.point.address === value.addresses.replacement,
    );
  expect(latest?.point.mnemonic).toBe("STA");
  expect(use?.source_writer?.point_id).toBe(latest?.point.id);
  expect(use?.source_writer?.write_ref).toBe(
    latest?.accesses.find((access) => access.kind === "write")?.source_ref,
  );
  proofs(value, uses);
});

it("does not turn a budgeted hypothetical DMA prefix into a hardware consumer", async () => {
  const value = await sample("nes-oam-frontier");
  if (value.platform !== "nes" || value.raw.code_trace.status !== "derived")
    throw new Error("Missing original budget frontier");
  expect(value.raw.code_trace.stop.reason).toBe("oam-dma-source-budget");
  expect(sourceUses(value)).toEqual([]);
  proofs(value, []);
});

it.each(["snes-dma", "snes-dma-same-value", "snes-dma-word"] as const)(
  "retains %s original RAM version and exact B-bus byte destination",
  async (kind) => {
    const value = await sample(kind),
      uses = sourceUses(value);
    if (value.platform !== "snes" || value.raw.discovery.status !== "derived")
      throw new Error("Missing original SFC discovery");
    const transfers = value.raw.discovery.states.filter(
      (state) => state.status === "dma-transfer",
    );
    expect(uses).toHaveLength(kind === "snes-dma-word" ? 2 : 1);
    for (const [position, use] of uses.entries()) {
      const state = transfers[position];
      if (state?.status !== "dma-transfer")
        throw new Error("Missing original DMA byte");
      expect(use).toMatchObject({
        qualification: "local-discovery-hardware-use",
        read_ref: `/discovery/states/${state.index}/data_reads/0`,
        read_point_id: `snes-state:${state.index}`,
        transfer_ref: `/discovery/states/${state.index}/transfer`,
        context: { point_id: `snes-state:${state.index}`, phase: "transfer" },
        destination: {
          kind: "snes-bbus",
          address: 0x2118 + position,
          status: "written",
        },
      });
      const writer = use.source_writer;
      if (writer === null)
        throw new Error("Missing certified original RAM writer");
      expect(writer.write_byte_position).toBe(
        kind === "snes-dma-word" ? position : 0,
      );
      const node = value.source.nodes.find(
        (item) => item.point.id === writer.point_id,
      );
      expect(node?.point.address).toBe(
        value.addresses[
          kind === "snes-dma-same-value" ? "replacement" : "seed"
        ],
      );
      if (kind === "snes-dma-same-value") {
        expect(state.data_reads[0]).toMatchObject({
          source: "ram",
          ram_offset: 0x900,
          write_index: 0,
        });
        expect(writer.write_ref).toBe("/discovery/ram_writes/1");
      }
    }
    proofs(value, uses);
  },
);

it.each(["snes-direct-read", "snes-dma-reverse"] as const)(
  "does not invent an A-to-B DMA hardware use for %s",
  async (kind) => {
    const value = await sample(kind);
    expect(sourceUses(value)).toEqual([]);
    proofs(value, []);
  },
);
