import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { snesGameplayInputPairFixture } from "./snesGameplayInputPair.fixture.js";

type Fixture = Awaited<ReturnType<typeof snesGameplayInputPairFixture>>;
const evidence = `ev_${"c".repeat(64)}`,
  point = (index: number) => `snes-state:${index}`,
  readRef = (index: number, byte = 0) =>
    `/discovery/states/${index}/data_reads/${byte}`,
  writeRef = (index: number) => `/discovery/ram_writes/${index}`;
function graph(fixture: Fixture) {
  const discovery = fixture.raw.discovery;
  if (discovery.status !== "derived") throw new Error(discovery.reason);
  return discovery;
}
function statesAt(fixture: Fixture, address: number) {
  return graph(fixture).states.filter(
    (state) => state.status === "decoded" && state.address === address,
  );
}
function stateAt(fixture: Fixture, address: number) {
  const states = statesAt(fixture, address);
  if (states.length !== 1 || states[0]?.status !== "decoded")
    throw new Error(`Expected one decoded state at ${address}`);
  return states[0];
}
function writesAt(fixture: Fixture, address: number) {
  return graph(fixture).ram_writes.filter((write) =>
    statesAt(fixture, address).some(
      (state) => state.index === write.state_index,
    ),
  );
}
function pairsAt(fixture: Fixture, address = fixture.result_write) {
  const refs = new Set(
    writesAt(fixture, address).map((write) => writeRef(write.index)),
  );
  return (fixture.source.input_pair_links ?? []).filter((link) =>
    refs.has(link.write_ref),
  );
}
function references(raw: unknown, refs: readonly string[]) {
  for (const ref of refs) {
    let value: unknown = raw;
    for (const part of ref.slice(1).split("/"))
      value = (value as Record<string, unknown>)[
        part.replace(/~1/gu, "/").replace(/~0/gu, "~")
      ];
    expect(value, ref).not.toBeUndefined();
  }
}
function project(source: GameplaySource, games?: readonly GameplayGameInput[]) {
  return cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );
}
const functions = [
  { kind: "press", table: 2, integer: (p: number, c: number) => (p ^ c) & c },
  { kind: "release", table: 4, integer: (p: number, c: number) => (p ^ c) & p },
  { kind: "both", table: 8, integer: (p: number, c: number) => p & c },
  { kind: "changed", table: 6, integer: (p: number, c: number) => p ^ c },
  {
    kind: "complement",
    table: 9,
    integer: (p: number, c: number) => p ^ c ^ 1,
  },
] as const;

it("derives two-read Boolean functions from real unknown SFC inputs without inventing observed truth rows", async () => {
  for (const operation of functions) {
    let table = 0;
    for (const p of [0, 1])
      for (const c of [0, 1]) table |= operation.integer(p, c) << (p * 2 + c);
    expect(table).toBe(operation.table);
    const fixture = await snesGameplayInputPairFixture(operation.kind),
      earlier = stateAt(fixture, fixture.earlier_input),
      later = stateAt(fixture, fixture.later_input),
      written = writesAt(fixture, fixture.result_write)[0]!,
      links = pairsAt(fixture);
    for (const state of [earlier, later])
      expect(state.data_reads).toMatchObject([
        { source: "unavailable", cpu_address: 0x4218, value: null },
      ]);
    expect(written.value).toBeNull();
    expect(
      stateAt(fixture, fixture.result_read).data_reads[0]!.value,
    ).toBeNull();
    expect(links).toHaveLength(8);
    for (const [bit, link] of links.entries()) {
      expect(link).toMatchObject({
        earlier_input_ref: readRef(earlier.index),
        earlier_input_point_id: point(earlier.index),
        earlier_source_bit: bit,
        later_input_ref: readRef(later.index),
        later_input_point_id: point(later.index),
        later_source_bit: bit,
        write_ref: writeRef(written.index),
        write_point_id: point(written.state_index),
        space: "snes-wram",
        address: 0x904,
        byte_position: 0,
        target_bit: bit,
        truth_table: table,
        relation: "local-path-bit-function",
      });
      expect(link.source_refs).toEqual(
        expect.arrayContaining([
          readRef(earlier.index),
          readRef(later.index),
          writeRef(written.index),
        ]),
      );
      references(fixture.raw, link.source_refs);
    }
    expect(fixture.source.input_bindings ?? []).toEqual([]);
  }
});

it("keeps word/XBA source bytes separate from destination logical byte positions", async () => {
  const fixture = await snesGameplayInputPairFixture("word-xba"),
    earlier = stateAt(fixture, fixture.earlier_input),
    later = stateAt(fixture, fixture.later_input),
    links = pairsAt(fixture);
  expect(earlier.data_reads.map((read) => read.cpu_address)).toEqual([
    0x4218, 0x4219,
  ]);
  expect(later.data_reads.map((read) => read.cpu_address)).toEqual([
    0x4218, 0x4219,
  ]);
  expect(
    writesAt(fixture, fixture.result_write).map((write) => [
      write.ram_offset,
      write.byte_index,
      write.source,
    ]),
  ).toEqual([
    [0x904, 0, { kind: "register", register: "a", part: "low" }],
    [0x905, 1, { kind: "register", register: "a", part: "high" }],
  ]);
  expect(links).toHaveLength(16);
  for (const link of links) {
    const destination = link.address - 0x904,
      sourceByte = destination === 0 ? 1 : 0;
    expect(link).toMatchObject({
      byte_position: destination,
      earlier_input_ref: readRef(earlier.index, sourceByte),
      later_input_ref: readRef(later.index, sourceByte),
      earlier_source_bit: link.target_bit,
      later_source_bit: link.target_bit,
      truth_table: 2,
      relation: "local-path-bit-function",
    });
    expect(link.source_refs).toContain(
      `/discovery/states/${stateAt(fixture, fixture.swap!).index}/instruction`,
    );
    references(fixture.raw, link.source_refs);
  }
});

it("uses a WRAM port's physical read at 0900 and following physical result write at 0901", async () => {
  const fixture = await snesGameplayInputPairFixture("port"),
    operand = stateAt(fixture, fixture.xor!),
    read = operand.data_reads[0]!,
    result = writesAt(fixture, fixture.result_write)[0]!,
    earlierWrite = writesAt(fixture, fixture.earlier_store)[0]!,
    links = pairsAt(fixture);
  expect(read).toMatchObject({
    source: "wram-port",
    cpu_address: 0x2180,
    ram_offset: 0x900,
    value: null,
  });
  expect(result).toMatchObject({
    cpu_address: 0x7e0901,
    ram_offset: 0x901,
    value: null,
  });
  expect(fixture.source.memory_flows).toContainEqual(
    expect.objectContaining({
      address: 0x900,
      write_ref: writeRef(earlierWrite.index),
      read_ref: readRef(operand.index),
      qualification: "local-path-last-writer",
    }),
  );
  expect(links).toHaveLength(8);
  for (const link of links) {
    expect(link.address).toBe(0x901);
    expect(link.source_refs).toEqual(
      expect.arrayContaining([
        writeRef(earlierWrite.index),
        readRef(operand.index),
        writeRef(result.index),
      ]),
    );
    references(fixture.raw, link.source_refs);
  }
});

it("preserves pure single-read copies and inversions while rejecting false pairs from cancellation, overwrites and opaque inputs", async () => {
  for (const kind of [
    "single",
    "inverted",
    "same-read",
    "cancel-earlier",
    "overwrite-earlier",
    "overwrite-later",
    "unknown-earlier",
    "third-read",
    "distinct-opaque-registers",
  ] as const) {
    const fixture = await snesGameplayInputPairFixture(kind),
      target = writeRef(writesAt(fixture, fixture.result_write)[0]!.index),
      links = (fixture.source.input_bit_links ?? []).filter(
        (link) => link.write_ref === target,
      );
    expect(pairsAt(fixture), kind).toEqual([]);
    if (kind === "distinct-opaque-registers")
      expect(
        graph(fixture)
          .ram_writes.filter(
            (write) => write.ram_offset === 0x908 || write.ram_offset === 0x90a,
          )
          .map((write) => [write.ram_offset, write.value]),
      ).toEqual([
        [0x908, null],
        [0x90a, null],
      ]);
    if (
      kind === "single" ||
      kind === "inverted" ||
      kind === "cancel-earlier" ||
      kind === "overwrite-earlier"
    ) {
      expect(links, kind).toHaveLength(8);
      for (const link of links) {
        expect(link).toMatchObject({
          input_ref: readRef(stateAt(fixture, fixture.later_input).index),
          source_bit: link.target_bit,
          space: "snes-wram",
          address: 0x904,
          byte_position: 0,
          relation:
            kind === "inverted"
              ? "local-path-bit-inversion"
              : "local-path-bit-copy",
        });
        references(fixture.raw, link.source_refs);
      }
    } else expect(links, kind).toEqual([]);
  }
});

it("ends pair continuity at real branch, call, stack, device and declared-root boundaries", async () => {
  for (const kind of [
    "branch-boundary",
    "call-boundary",
    "stack-boundary",
    "phase-boundary",
  ] as const) {
    const fixture = await snesGameplayInputPairFixture(kind);
    expect(pairsAt(fixture), kind).toEqual([]);
    expect(
      graph(fixture).states.some((state) => state.address === fixture.boundary),
    ).toBe(true);
  }
  const fixture = await snesGameplayInputPairFixture("root-boundary"),
    discovery = graph(fixture),
    extra = discovery.roots.find((root) => root.input_index === 1)!;
  expect(extra).toBeDefined();
  const chain = [...new SnesGameplayLocalPath(discovery).chains()].find(
    (entry) => entry[0]?.index === extra.state_index,
  )!;
  expect(chain).toBeDefined();
  const writes = new Set(
    chain.flatMap((state) => state.ram_writes).map(writeRef),
  );
  expect(
    (fixture.source.input_pair_links ?? []).filter((link) =>
      writes.has(link.write_ref),
    ),
  ).toEqual([]);
});

it("keeps interleaved independent public roots within their own actual local paths", async () => {
  const fixture = await snesGameplayInputPairFixture("public"),
    discovery = graph(fixture),
    chains = [...new SnesGameplayLocalPath(discovery).chains()];
  expect(discovery.roots).toHaveLength(3);
  expect(discovery.frontiers).toEqual([]);
  expect(discovery.states.length).toBeLessThan(128);
  for (const profile of fixture.profiles) {
    const earlier = stateAt(fixture, profile.earlier_input),
      later = stateAt(fixture, profile.later_input),
      writer = stateAt(fixture, profile.result_write),
      chain = chains.find((entry) =>
        entry.some((state) => state.index === earlier.index),
      )!;
    expect(
      chain.findIndex((state) => state.index === earlier.index),
    ).toBeLessThan(chain.findIndex((state) => state.index === later.index));
    expect(
      chain.findIndex((state) => state.index === later.index),
    ).toBeLessThan(chain.findIndex((state) => state.index === writer.index));
    expect(pairsAt(fixture, profile.result_write)).toHaveLength(
      profile.width_bits,
    );
  }
});

function callerGame(fixture: Fixture, edge_ref: string): GameplayGameInput {
  return {
    id: "sfc-input-state",
    title: "Caller-described SFC action",
    objective: null,
    entry_point_ids: [point(graph(fixture).roots[0]!.state_index)],
    controls: [
      {
        id: "earlier",
        access_ref: readRef(stateAt(fixture, fixture.earlier_input).index),
        mask: 128,
        button: "Action",
        description: "Caller names the earlier read",
      },
      {
        id: "later",
        access_ref: readRef(stateAt(fixture, fixture.later_input).index),
        mask: 128,
        button: "Action",
        description: "Caller names the later read",
      },
    ],
    variables: [
      {
        id: "comparison",
        space: "snes-wram",
        address: 0x904,
        label: "InputComparison",
        description: "Caller describes this state",
        at_point_ids: [point(stateAt(fixture, fixture.result_write).index)],
      },
    ],
    outcomes: [
      {
        id: "win",
        edge_ref,
        kind: "win",
        description: "Caller proposes victory at this actual threshold",
      },
    ],
  };
}

it("joins the actual input guard to counter and threshold evidence while keeping caller victory semantics unverified", async () => {
  const fixture = await snesGameplayInputPairFixture(),
    report = project(fixture.source),
    result = writesAt(fixture, fixture.result_write)[0]!,
    guard = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.input_branch &&
        rule.admission === "followed" &&
        rule.effects.some(
          (effect) => effect.point.address === fixture.increment,
        ),
    )!,
    threshold = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.threshold_branch &&
        rule.admission === "followed" &&
        rule.effects.some(
          (effect) => effect.point.address === fixture.outcome_write,
        ),
    )!;
  expect(guard).toBeDefined();
  expect(threshold).toBeDefined();
  expect(guard.condition.predicate).toMatchObject({
    kind: "zero-test",
    width_bits: 8,
    operation_width_bits: 8,
    expression: "masked-result",
    mask: 128,
    equals_zero: false,
  });
  expect(threshold.condition.predicate).toMatchObject({
    kind: "comparison",
    operator: "eq",
    operand: { value: 1 },
  });
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: writeRef(result.index),
      read_ref: readRef(stateAt(fixture, fixture.result_read).index),
    }),
  );
  expect(
    report.mechanic_graph.links.filter(
      (link) =>
        link.kind === "input-pair-write" &&
        link.to === `memory-write:${writeRef(result.index)}`,
    ),
  ).toHaveLength(16);
  const chain = report.game_drafts[0]!.statements.find(
    (statement) =>
      statement.text.startsWith("输入来源与状态更新链") &&
      statement.source_refs.includes(threshold.edge_ref),
  );
  expect(chain).toBeDefined();
  expect(chain!.text).toContain(
    "本次已选条件对较早→较晚原位接受的取值对为 0→1",
  );
  expect(chain!.source_refs).toEqual(
    expect.arrayContaining([
      readRef(stateAt(fixture, fixture.earlier_input).index),
      readRef(stateAt(fixture, fixture.later_input).index),
      writeRef(result.index),
      guard.edge_ref,
      threshold.edge_ref,
    ]),
  );
  references(fixture.raw, chain!.source_refs);
  const guards = report.conditional_rules.filter(
    (rule) =>
      rule.branch.address === fixture.input_branch &&
      rule.admission === "followed",
  );
  expect(guards).toHaveLength(2);
  for (const rule of guards) {
    expect(rule.condition.predicate).toEqual({
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      expression: "masked-result",
      mask: 128,
      equals_zero: rule.condition.value,
    });
    expect(rule.condition.predicate_refs).toEqual(
      expect.arrayContaining([
        `/discovery/states/${stateAt(fixture, fixture.input_mask).index}/instruction`,
        readRef(stateAt(fixture, fixture.result_read).index),
        writeRef(result.index),
        readRef(stateAt(fixture, fixture.earlier_input).index),
        readRef(stateAt(fixture, fixture.later_input).index),
      ]),
    );
    references(fixture.raw, rule.condition.predicate_refs);
    const statement = report.game_drafts[0]!.statements.find(
      (entry) =>
        entry.text.startsWith("输入采样比较：") &&
        entry.source_refs.includes(rule.edge_ref),
    );
    expect(statement).toBeDefined();
    expect(statement!.text).toContain(
      `本次已选条件对较早→较晚原位接受的取值对为 ${rule.condition.value ? "0→0、1→0、1→1" : "0→1"}`,
    );
    expect(statement!.text).not.toContain("仅确认这些位参与条件");
    references(fixture.raw, statement!.source_refs);
  }
  const explained = project(fixture.source, [
      callerGame(fixture, threshold.edge_ref),
    ]),
    interpreted = explained.game_drafts[0]!.statements.find(
      (statement) =>
        statement.text.startsWith("输入来源与状态更新链") &&
        statement.source_refs.includes(threshold.edge_ref),
    );
  expect(interpreted).toMatchObject({
    basis: "caller-interpretation",
    verification: "unverified-meaning",
  });
  expect(interpreted!.annotation_ids).toContain("win");
  expect(explained.coverage.whole_game_rules_complete).toBe(false);
  const scoped = callerGame(fixture, threshold.edge_ref);
  scoped.entry_point_ids = [
    point(stateAt(fixture, fixture.result_write).index),
  ];
  const isolated = project(fixture.source, [scoped]);
  expect(
    isolated.game_drafts[0]!.statements.some((statement) =>
      statement.text.startsWith("输入采样比较："),
    ),
  ).toBe(false);
});
