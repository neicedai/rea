import { beforeAll, expect, it } from "vitest";
import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { gameplayHardwareUsesFixture } from "./gameplayHardwareUses.fixture.js";
import { gameplayHardwareUseSchema } from "./gameplayHardwareUses.js";
import type { GameplayHardwareUse } from "./gameplayHardwareUses.js";
import { admitGameplayHardwareUses } from "./gameplayHardwareUseAdmission.js";
import { gameplayHardwareUseLines } from "./gameplayHardwareUseNarrative.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";

let sample: Awaited<ReturnType<typeof gameplayHardwareUsesFixture>>;
let use: Extract<
  GameplayHardwareUse,
  { qualification: "conditional-trace-hardware-use" }
>;
beforeAll(async () => {
  sample = await gameplayHardwareUsesFixture("nes-oam");
  const selected = sample.source.hardware_uses?.find(
    (item) => item.source_writer !== null,
  );
  if (
    selected === undefined ||
    selected.qualification !== "conditional-trace-hardware-use"
  )
    throw new Error("Missing native hardware use");
  use = selected;
});
const id = `ev_${"c".repeat(64)}`;

it("preserves omission and rejects cross-platform, fake writer and fake consumer claims", () => {
  const snapshot = JSON.stringify(sample.source),
    { hardware_uses: _omitted, ...omitted } = sample.source;
  expect(projectCartridgeGameplay(omitted, id).hardware_uses).toBeUndefined();
  const writer = use.source_writer;
  if (writer === null) throw new Error("Missing writer");
  for (const source of [
    { ...sample.source, platform: "snes" as const, hardware_uses: [use] },
    {
      ...sample.source,
      hardware_uses: [
        { ...use, source_writer: { ...writer, write_ref: "/fake/write" } },
      ],
    },
    {
      ...sample.source,
      hardware_uses: [
        { ...use, context: { point_id: "fake", phase: "before" as const } },
      ],
    },
    {
      ...sample.source,
      hardware_uses: [{ ...use, source_writer: null, unknown_reasons: [] }],
    },
    {
      ...sample.source,
      hardware_uses: [use],
      state_change_facts: (sample.source.state_change_facts ?? []).map(
        (fact) => ({
          ...fact,
          writes: fact.writes.map((write) =>
            write.write_ref === writer.write_ref
              ? { ...write, certainty: "possible" as const }
              : write,
          ),
        }),
      ),
    },
  ])
    expect(() => projectCartridgeGameplay(source, id)).toThrow(TypeError);
  expect(JSON.stringify(sample.source)).toBe(snapshot);
});

it("admits proof text before schema expansion and before rendering original DMA references", () => {
  const long = "/" + "source".repeat(4096),
    refused = new Error("Hardware proof capacity refused"),
    packet = { ...use, read_ref: long };
  let admitted = 0;
  expect(() =>
    admitGameplayHardwareUses(
      { ...sample.source, hardware_uses: [packet] },
      { nodes: new Map(), accesses: new Map(), effects: new Map() },
      {
        reserve(bytes, phase) {
          if (phase === "hardware-use-identity") {
            admitted = bytes;
            throw refused;
          }
        },
      },
    ),
  ).toThrow(refused);
  expect(admitted).toBeGreaterThanOrEqual(long.length * 4);
  expect(() =>
    gameplayHardwareUseLines([packet], {
      reserve(_bytes, phase) {
        if (phase === "hardware-use-reading-text") throw refused;
      },
    }),
  ).toThrow(refused);
});

it("validates converted hardware schemas and keeps unknown destinations explicit", () => {
  const validate = new Ajv2020({ strict: false }).compile(
    z.toJSONSchema(gameplayHardwareUseSchema),
  );
  expect(validate(use), JSON.stringify(validate.errors)).toBe(true);
  for (const value of [
    { ...use, observed_player: true },
    { ...use, qualification: "observed-play" },
    { ...use, destination: { ...use.destination, address: 256 } },
    { ...use, context: { point_id: "x", phase: "next-frame" } },
  ])
    expect(validate(value)).toBe(false);
  if (use.destination.kind !== "nes-oam") throw new Error("Missing OAM");
  const unknown: GameplayHardwareUse = {
    ...use,
    destination: {
      ...use.destination,
      sprite_index: null,
      field: null,
      destination_mask: null,
      status: "unverified",
    },
  };
  const lines = gameplayHardwareUseLines([unknown]).join("\n");
  expect(lines).toContain("设备写入尚未验证");
  expect(lines).toContain("精灵槽未知、字段未知");
  expect(lines).not.toContain("本次写值曾经供给");
});

it("authenticates the original SFC DMA read even without a scope anchor", async () => {
  const fixture = await gameplayHardwareUsesFixture("snes-dma"),
    packet = fixture.source.hardware_uses?.[0];
  if (packet === undefined) throw new Error("Missing native SFC DMA");
  expect(() =>
    projectCartridgeGameplay(
      {
        ...fixture.source,
        hardware_uses: [
          {
            ...packet,
            context: null,
            read_ref: "/foreign/read",
            unknown_reasons: ["scope-context-unproved"],
          },
        ],
      },
      id,
    ),
  ).toThrow("SFC hardware endpoint is not the original DMA read");
  expect(() =>
    projectCartridgeGameplay(
      {
        ...fixture.source,
        nodes: fixture.source.nodes.map((node) =>
          node.point.id === packet.read_point_id
            ? {
                ...node,
                point: { ...node.point, kind: "instruction" as const },
              }
            : node,
        ),
        hardware_uses: [
          {
            ...packet,
            context: null,
            unknown_reasons: ["scope-context-unproved"],
          },
        ],
      },
      id,
    ),
  ).toThrow("SFC hardware endpoint is not the original DMA read");
});
