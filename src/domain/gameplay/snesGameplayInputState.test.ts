import { expect, it } from "vitest";
import type { GameplayInputStateLink } from "./cartridgeGameplay.js";
import {
  snesGameplayFixture,
  type SnesGameplayFixtureKind,
} from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

async function sourceFor(kind: SnesGameplayFixtureKind) {
  const { report } = await snesGameplayFixture(kind),
    source = adaptSnesGameplaySource(report),
    links = source.input_state_links;
  expect(links).toBeDefined();
  for (const link of links ?? []) {
    const accesses = source.nodes.flatMap((node) => node.accesses);
    expect(
      accesses.find((access) => access.source_ref === link.input_ref),
    ).toMatchObject({ kind: "read", purpose: "data", space: "io" });
    expect(
      accesses.find((access) => access.source_ref === link.write_ref),
    ).toMatchObject({
      kind: "write",
      purpose: "data",
      space: link.space,
      address: link.address,
      point_id: link.write_point_id,
    });
    for (const ref of [link.input_ref, link.write_ref, ...link.source_refs]) {
      let value: unknown = report;
      for (const part of ref.slice(1).split("/"))
        value = (value as Record<string, unknown>)[part];
      expect(value, ref).not.toBeUndefined();
    }
  }
  return { report, source, links: links ?? [] };
}
const identity = (link: GameplayInputStateLink) => ({
  address: link.address,
  input_ref: link.input_ref,
  relation: link.relation,
  mask: link.mask,
});

it("retains an actual input-to-WRAM copy with no condition, including a register transfer", async () => {
  for (const kind of ["input-state-copy", "input-state-index"] as const) {
    const { source, links } = await sourceFor(kind);
    expect(source.transfers.every((edge) => edge.condition === null)).toBe(
      true,
    );
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      space: "snes-wram",
      address: 0x900,
      input_ref: "/discovery/states/0/data_reads/0",
      input_point_id: "snes-state:0",
      relation: "local-copy",
      mask: null,
      write_ref: "/discovery/ram_writes/0",
    });
    const write = source.nodes.find(
      (node) => node.point.id === links[0]!.write_point_id,
    );
    expect(write?.point.mnemonic).toBe(
      kind === "input-state-copy" ? "STA" : "STY",
    );
  }
  const { links } = await sourceFor("threshold");
  expect(links).toHaveLength(1);
  expect(links[0]!.write_ref).toBe("/discovery/ram_writes/0");
});

it("links each physical word-store byte to its original input byte across XBA", async () => {
  for (const [kind, inputs] of [
    ["input-state-word", [0, 1]],
    ["input-state-xba", [1, 0]],
  ] as const) {
    const { links } = await sourceFor(kind);
    expect(links.map(identity)).toEqual(
      inputs.map((input, offset) => ({
        address: 0x900 + offset,
        input_ref: `/discovery/states/1/data_reads/${input}`,
        relation: "local-copy",
        mask: null,
      })),
    );
    expect(links.map((link) => link.write_ref)).toEqual([
      "/discovery/ram_writes/0",
      "/discovery/ram_writes/1",
    ]);
  }
});

it("keeps masks in each source input-byte coordinate after a word AND and XBA", async () => {
  const { links } = await sourceFor("input-state-mask-xba");
  expect(links.map(identity)).toEqual([
    {
      address: 0x900,
      input_ref: "/discovery/states/1/data_reads/1",
      relation: "local-masked-copy",
      mask: 0x0f,
    },
    {
      address: 0x901,
      input_ref: "/discovery/states/1/data_reads/0",
      relation: "local-masked-copy",
      mask: 0xf0,
    },
  ]);
  expect(links[0]!.source_refs).toContain(
    "/discovery/states/2/instruction/source_bytes/2",
  );
  expect(links[1]!.source_refs).toContain(
    "/discovery/states/2/instruction/source_bytes/1",
  );
  expect(
    links.every((link) =>
      link.source_refs.includes("/discovery/states/3/instruction"),
    ),
  ).toBe(true);
});

it("canonicalizes AND FF to a copy and omits AND zero because no input bits remain", async () => {
  const full = await sourceFor("input-state-and-ff");
  expect(full.links).toMatchObject([{ relation: "local-copy", mask: null }]);
  expect(full.links[0]!.source_refs).toContain(
    "/discovery/states/1/instruction/source_bytes/1",
  );
  const zero = await sourceFor("input-state-and-zero");
  expect(zero.links).toEqual([]);
  expect(zero.source.nodes.flatMap((node) => node.accesses)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "write", address: 0x900, value: 0 }),
    ]),
  );
});

it("keeps separate physical input writes even when the numeric read witness reuses an older partial write", async () => {
  const { report, links } = await sourceFor("input-overwrite");
  if (report.discovery.status !== "derived")
    throw new Error("Missing actual discovery");
  const graph = report.discovery,
    reload = graph.states.find(
      (state) => state.status === "decoded" && state.address === 0x808010,
    );
  expect(reload).toMatchObject({
    data_reads: [{ source: "ram", write_index: 0 }],
  });
  expect(links).toHaveLength(2);
  expect(links.map((link) => link.write_ref)).toEqual([
    "/discovery/ram_writes/0",
    "/discovery/ram_writes/1",
  ]);
  expect(links.map((link) => link.input_ref)).toEqual([
    "/discovery/states/0/data_reads/0",
    "/discovery/states/3/data_reads/0",
  ]);
  expect(links.every((link) => link.mask === 0xfe)).toBe(true);
});

it("does not claim copies through unsupported arithmetic, stack recovery, or ambiguous RAM destinations", async () => {
  for (const kind of [
    "input-state-clobber",
    "stack-input",
    "input-state-ambiguous",
  ] as const) {
    const { source, links } = await sourceFor(kind);
    expect(links).toEqual([]);
    expect(
      source.nodes.some((node) =>
        node.accesses.some((access) => access.kind === "write"),
      ),
    ).toBe(true);
    if (kind === "input-state-ambiguous")
      expect(
        source.nodes
          .flatMap((node) => node.accesses)
          .some((access) => access.source_ref.includes("/ram_invalidations/")),
      ).toBe(true);
  }
});

it("stops copy identity at branches, calls and actual DMA phases while preserving the destination writes", async () => {
  for (const kind of [
    "input-state-branch",
    "input-state-call",
    "input-state-phase",
  ] as const) {
    const { source, links } = await sourceFor(kind);
    expect(links).toEqual([]);
    expect(source.nodes.flatMap((node) => node.accesses)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "write",
          purpose: "data",
          address: kind === "input-state-phase" ? 0x904 : 0x900,
        }),
      ]),
    );
    if (kind === "input-state-phase")
      expect(source.nodes.some((node) => node.point.kind === "transfer")).toBe(
        true,
      );
  }
});
