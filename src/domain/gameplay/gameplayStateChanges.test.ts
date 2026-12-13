import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  gameplayStateChangeFactSchema,
  type GameplayAccess,
  type GameplayNode,
  type GameplaySource,
  type GameplayStateChangeFact,
  type GameplayTransfer,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import {
  gameplayEffectId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
} from "./gameplayMechanicGraph.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import {
  gameplayStateChangeDescription,
  gameplayStateChangeMeanings,
} from "./gameplayStateChangeStatements.js";

const evidence = `ev_${"a".repeat(64)}`;
function access(
  point: string,
  name: string,
  kind: "read" | "write",
  byte: { address: number | null; value: number | null },
): GameplayAccess {
  const { address, value } = byte;
  return {
    id: `${point}:${name}`,
    point_id: point,
    kind,
    space: "snes-wram",
    address,
    cpu_address: address === null ? null : 0x7e0000 + address,
    value,
    bits: value === null ? null : { known_mask: 255, value },
    purpose: "data",
    source_ref: `/source/${point}/${name}`,
  };
}
function node(
  id: string,
  mnemonic: string,
  accesses: GameplayAccess[],
  width_bits: 8 | 16 | null = 8,
): GameplayNode {
  return {
    point: {
      id,
      kind: "instruction",
      address: 0x808000,
      mnemonic,
      file_offsets: [0],
      analysis_ref: `/source/${id}`,
      context_ref: `/source/${id}/context`,
      instruction_ref: `/source/${id}/instruction`,
    },
    accesses,
    width_bits,
    input_candidates: [],
  };
}
function source(
  nodes: GameplayNode[],
  state_change_facts?: GameplayStateChangeFact[],
): GameplaySource {
  return {
    platform: "snes",
    operation: "discover_snes_code",
    artifact: { path: "/literal.sfc", sha256: "b".repeat(64) },
    status: "derived",
    termination: "queue-exhausted",
    entries:
      nodes.length === 0
        ? []
        : [
            {
              address: 0x808000,
              point_id: nodes[0]!.point.id,
              source_ref: "/roots/0",
            },
          ],
    nodes,
    transfers: [],
    frontier_refs: [],
    pending_refs: [],
    limitations: [],
    ...(state_change_facts === undefined ? {} : { state_change_facts }),
  };
}
const fact = (
  point_id: string,
  writes: GameplayStateChangeFact["writes"],
  operand_reads: GameplayStateChangeFact["operand_reads"] = null,
): GameplayStateChangeFact => ({
  point_id,
  writes,
  operand_reads,
  source_refs: [`/source/${point_id}`],
});
const writeFact = (
  write: GameplayAccess,
  byte_position: 0 | 1,
  phase: "store" | "rmw-dummy" | "rmw-result" = "store",
): GameplayStateChangeFact["writes"][number] => ({
  write_ref: write.source_ref,
  byte_position,
  phase,
  certainty: "definite",
});
const project = (input: GameplaySource, games?: GameplayGameInput[]) =>
  cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(input, evidence, games),
  );

it("indexes unconditional assignments and one RMW effect while retaining both ordered bus writes and exact operands", () => {
  const init = access("init", "write", "write", { address: 0, value: 2 }),
    old = access("inc", "read", "read", { address: 0, value: 2 }),
    dummy = access("inc", "dummy", "write", { address: 0, value: 2 }),
    result = access("inc", "result", "write", { address: 0, value: 3 });
  const input = source(
    [
      node("init", "STA", [init]),
      node("branch", "BEQ", []),
      node("inc", "INC", [old, dummy, result]),
    ],
    [
      fact("init", [writeFact(init, 0)]),
      fact(
        "inc",
        [writeFact(dummy, 0, "rmw-dummy"), writeFact(result, 0, "rmw-result")],
        [{ read_ref: old.source_ref, byte_position: 0 }],
      ),
    ],
  );
  const edge: GameplayTransfer = {
    id: "edge",
    from: "branch",
    to: "inc",
    target_address: 0x808000,
    kind: "branch-not-taken",
    indirect: false,
    admission: "followed",
    source_ref: "/edges/0",
    unresolved_reason: null,
    condition: {
      flag: "z",
      value: false,
      summary: "literal",
      predicate: null,
      outcome_basis: "source-condition",
      producer_refs: [],
      predicate_refs: [],
      subjects: [],
    },
  };
  const raw = projectCartridgeGameplay(
      { ...input, transfers: [edge] },
      evidence,
    ),
    report = cartridgeGameplayReportSchema.parse(raw);
  expect(raw.conditional_rules[0]!.effects[0]).toBe(raw.state_changes[1]);
  expect(report.state_changes.map((change) => change.point.id)).toEqual([
    "init",
    "inc",
  ]);
  expect(report.state_changes[1]!.writes.map((write) => write.value)).toEqual([
    2, 3,
  ]);
  expect(report.memory_accesses).toEqual(
    input.nodes.flatMap((item) => item.accesses),
  );
  const text = report.game_drafts[0]!.draft_text;
  expect(text).toContain("写入 WRAM[$0]");
  expect(text).toContain("总线中间写入 WRAM[$0] ← $02");
  expect(text).toContain("实际操作前值 $02 → 写入值 $03");
  const canonicalText = report.game_drafts[0]!.statements.map(
    (statement) => statement.text,
  ).join("\n");
  expect(canonicalText.match(/递增 WRAM/gu)).toHaveLength(1);
  expect(
    report.mechanic_graph.nodes.filter((item) => item.kind === "effect"),
  ).toHaveLength(2);
  for (const write of [init, dummy, result])
    expect(report.mechanic_graph.nodes).toContainEqual(
      expect.objectContaining({ id: gameplayMemoryWriteId(write.source_ref) }),
    );
  expect(
    report.mechanic_graph.links.filter(
      (link) => link.kind === "conditional-effect",
    ),
  ).toHaveLength(1);
});

it("uses explicit logical coordinates for a word while preserving high-first physical writes", () => {
  const low = access("word", "low", "read", { address: 0x900, value: 0x34 }),
    high = access("word", "high", "read", { address: 0x901, value: 0x12 }),
    newHigh = access("word", "new-high", "write", {
      address: 0x901,
      value: 0x12,
    }),
    newLow = access("word", "new-low", "write", {
      address: 0x900,
      value: 0x35,
    });
  const report = project(
    source(
      [node("word", "INC", [low, high, newHigh, newLow], 16)],
      [
        fact(
          "word",
          [
            writeFact(newHigh, 1, "rmw-result"),
            writeFact(newLow, 0, "rmw-result"),
          ],
          [
            { read_ref: low.source_ref, byte_position: 0 },
            { read_ref: high.source_ref, byte_position: 1 },
          ],
        ),
      ],
    ),
  );
  const change = report.state_changes[0]!,
    text = report.game_drafts[0]!.draft_text;
  expect(change.writes.map((write) => write.source_ref)).toEqual([
    newHigh.source_ref,
    newLow.source_ref,
  ]);
  expect(change.write_facts.map((write) => write.byte_position)).toEqual([
    1, 0,
  ]);
  expect(text).toContain("一次16 位操作");
  expect(text).toContain("写入结果为 $1235");
  expect(text.indexOf("WRAM[$901] 的高字节")).toBeLessThan(
    text.indexOf("WRAM[$900] 的低字节"),
  );
  expect(report.state_variables).toHaveLength(2);
  expect(
    report.mechanic_graph.links
      .filter((link) => link.kind === "effect-memory-write")
      .map((link) => link.byte_position),
  ).toEqual([1, 0]);
  expect(
    report.mechanic_graph.links
      .filter((link) => link.kind === "operand-effect")
      .map((link) => [link.from, link.to, link.byte_position, link.relation]),
  ).toEqual([
    [
      gameplayMemoryReadId(low.source_ref),
      gameplayEffectId("word"),
      0,
      "actual-operand",
    ],
    [
      gameplayMemoryReadId(high.source_ref),
      gameplayEffectId("word"),
      1,
      "actual-operand",
    ],
  ]);
});

it("does not manufacture a complete word or a destination-before value from partial payloads and a same-point store read", () => {
  const read = access("store", "read", "read", { address: 0x900, value: 7 }),
    write = access("store", "write", "write", { address: 0x900, value: null });
  write.bits = { known_mask: 0xf0, value: 0xa0 };
  const report = project(
    source(
      [node("store", "STA", [read, write], 16)],
      [fact("store", [writeFact(write, 0)])],
    ),
  );
  expect(report.state_changes[0]!.operand_reads).toBeNull();
  expect(report.state_changes[0]!.writes[0]).toMatchObject({
    value: null,
    bits: { known_mask: 0xf0, value: 0xa0 },
  });
  const text = report.game_drafts[0]!.draft_text;
  expect(text).toContain("原始值未知（已知位掩码 $F0，位值 $A0）");
  expect(text).not.toContain("实际操作前值");
  expect(text).not.toContain("写入结果为");
});

it("keeps a WRAM-port operand distinct from the cell it later writes", () => {
  const read = access("port", "read", "read", { address: 0x900, value: 1 }),
    write = access("port", "write", "write", { address: 0x901, value: 2 });
  const report = project(
    source(
      [node("port", "INC", [read, write])],
      [
        fact(
          "port",
          [writeFact(write, 0, "rmw-result")],
          [{ read_ref: read.source_ref, byte_position: 0 }],
        ),
      ],
    ),
  );
  const text = report.game_drafts[0]!.draft_text;
  expect(text).toContain(
    "以 WRAM[$900] 的实际操作数 $01 生成写入 WRAM[$901] 的值 $02",
  );
  expect(text).not.toContain("WRAM[$901] 的实际操作前值");
  expect(report.memory_flows).toEqual([]);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: gameplayMemoryReadId(read.source_ref),
      to: gameplayEffectId("port"),
      kind: "operand-effect",
      relation: "actual-operand",
    }),
  );
  expect(
    report.mechanic_graph.links.some((link) => link.kind === "reaching-write"),
  ).toBe(false);
});

it("retains known roles on possible writes and unknown invalidations without guaranteed physical-write links", () => {
  const possible = access("uncertain", "high", "write", {
      address: 0x900,
      value: null,
    }),
    unknown = access("uncertain", "invalidate", "write", {
      address: null,
      value: null,
    });
  const input = source(
    [node("uncertain", "INC", [possible, unknown], 16)],
    [
      fact("uncertain", [
        { ...writeFact(possible, 1, "rmw-result"), certainty: "possible" },
        {
          write_ref: unknown.source_ref,
          byte_position: null,
          phase: "unclassified",
          certainty: "unknown",
        },
      ]),
    ],
  );
  const report = project(input),
    text = report.game_drafts[0]!.draft_text;
  expect(report.state_changes[0]!.write_facts).toEqual(
    input.state_change_facts![0]!.writes,
  );
  expect(text).toContain("可能递增");
  expect(text).toContain("可能写入 WRAM[$900] 的高字节");
  expect(text).toContain("写入是否发生未确认 未选定的内存目标");
  expect(
    report.mechanic_graph.links.some(
      (link) => link.relation === "physical-write",
    ),
  ).toBe(false);
  expect(
    report.mechanic_graph.links
      .filter((link) => link.kind === "effect-memory-write")
      .map((link) => link.relation),
  ).toEqual(["possible-write", "unknown-write"]);
  expect(report.mechanic_graph.nodes).toContainEqual(
    expect.objectContaining({
      id: gameplayMemoryWriteId(unknown.source_ref),
      address: null,
    }),
  );
});

it("defaults omitted producer roles to explicit unknowns even when scalar values and addresses match", () => {
  const old = access("legacy", "read", "read", { address: 0, value: 2 }),
    write = access("legacy", "write", "write", { address: 0, value: 3 }),
    report = project(source([node("legacy", "INC", [old, write])]));
  expect(report.state_changes[0]).toMatchObject({
    operand_reads: null,
    write_facts: [
      { phase: "unclassified", certainty: "unknown", byte_position: null },
    ],
  });
  expect(report.game_drafts[0]!.draft_text).not.toContain("实际操作前值");
  expect(
    report.mechanic_graph.links.some(
      (link) => link.relation === "physical-write",
    ),
  ).toBe(false);
});

it("rejects foreign operands, reordered or incomplete writes, invalid coordinates and duplicate point facts", () => {
  const read = access("inc", "read", "read", { address: 0, value: 2 }),
    first = access("inc", "first", "write", { address: 0, value: 2 }),
    last = access("inc", "last", "write", { address: 0, value: 3 }),
    base = fact(
      "inc",
      [writeFact(first, 0, "rmw-dummy"), writeFact(last, 0, "rmw-result")],
      [{ read_ref: read.source_ref, byte_position: 0 }],
    );
  const input = source([node("inc", "INC", [read, first, last])]);
  const bad: GameplayStateChangeFact[] = [
    { ...base, operand_reads: [{ read_ref: "/elsewhere", byte_position: 0 }] },
    { ...base, writes: [...base.writes].reverse() },
    { ...base, writes: [base.writes[0]!] },
    {
      ...base,
      writes: base.writes.map((write) => ({ ...write, byte_position: 1 })),
    },
  ];
  for (const invalid of bad)
    expect(() =>
      project({ ...input, state_change_facts: [invalid] }),
    ).toThrow();
  expect(() =>
    project({ ...input, state_change_facts: [base, base] }),
  ).toThrow();
  expect(
    gameplayStateChangeFactSchema.safeParse({ ...base, extra: true }).success,
  ).toBe(false);
  for (const phase of ["store", "unclassified"] as const)
    expect(() =>
      project(
        source(
          [node("inc", "STA", [read, last])],
          [
            fact(
              "inc",
              [{ ...writeFact(last, 0), phase }],
              [{ read_ref: read.source_ref, byte_position: 0 }],
            ),
          ],
        ),
      ),
    ).toThrow();
});

it("groups physical variables without joining distinct events or leaking caller meanings into another scope", () => {
  const first = access("first", "write", "write", { address: 0, value: 0 }),
    second = access("second", "write", "write", { address: 0, value: 1 }),
    input = source(
      [node("first", "STA", [first]), node("second", "STA", [second])],
      [
        fact("first", [writeFact(first, 0)]),
        fact("second", [writeFact(second, 0)]),
      ],
    );
  const game = (id: string): GameplayGameInput => ({
    id,
    title: id,
    entry_point_ids: [id],
    controls: [],
    variables: [],
    outcomes: [],
    objective: null,
  });
  const selected = game("first");
  selected.variables = [
    {
      id: "meaning",
      space: "snes-wram",
      address: 0,
      label: "调用者标签",
      description: "尚未证实",
      at_point_ids: ["first"],
    },
  ];
  const report = project(input, [selected, game("second")]);
  expect(report.state_variables).toMatchObject([
    { semantic_role: null, write_refs: [first.source_ref, second.source_ref] },
  ]);
  expect(report.state_changes).toHaveLength(2);
  expect(report.game_drafts[0]!.draft_text).toContain("调用者标签");
  expect(report.game_drafts[1]!.draft_text).not.toContain("调用者标签");
  expect(report.game_drafts[1]!.draft_text).toContain("← $01");
  expect(
    report.game_drafts[0]!.statements.some((statement) =>
      statement.text.includes("重置"),
    ),
  ).toBe(false);
  expect(
    report.mechanic_graph.links.some((link) => link.kind === "reaching-write"),
  ).toBe(false);
  expect(report.mechanic_graph.nodes).toContainEqual(
    expect.objectContaining({ id: gameplayEffectId("first") }),
  );
});

it("rejects one operand event assigned to two logical bytes and repeated final writes at one byte while preserving distinct event identities", () => {
  const low = access("word", "low-read", "read", { address: 0, value: 2 }),
    high = access("word", "high-read", "read", { address: 0, value: 2 }),
    lowWrite = access("word", "low-result", "write", { address: 0, value: 3 }),
    highWrite = access("word", "high-result", "write", {
      address: 1,
      value: 2,
    }),
    base = fact(
      "word",
      [
        writeFact(highWrite, 1, "rmw-result"),
        writeFact(lowWrite, 0, "rmw-result"),
      ],
      [
        { read_ref: low.source_ref, byte_position: 0 },
        { read_ref: high.source_ref, byte_position: 1 },
      ],
    ),
    original = source(
      [node("word", "INC", [low, high, highWrite, lowWrite], 16)],
      [base],
    );
  expect(project(original).state_changes[0]!.operand_reads).toEqual(
    base.operand_reads,
  );
  expect(() =>
    project({
      ...original,
      state_change_facts: [
        {
          ...base,
          operand_reads: [
            { read_ref: low.source_ref, byte_position: 0 },
            { read_ref: low.source_ref, byte_position: 1 },
          ],
        },
      ],
    }),
  ).toThrow(/operand/u);
  const duplicate = access("word", "another-high", "write", {
    address: 1,
    value: 2,
  });
  expect(() =>
    project(
      source(
        [node("word", "INC", [low, high, highWrite, lowWrite, duplicate], 16)],
        [
          {
            ...base,
            writes: [...base.writes, writeFact(duplicate, 1, "rmw-result")],
          },
        ],
      ),
    ),
  ).toThrow(/result byte/u);
});

it("keeps definite unclassified word writes separate from a complete operation result", () => {
  const high = access("unclassified-word", "high", "write", {
      address: 0x901,
      value: 0x12,
    }),
    low = access("unclassified-word", "low", "write", {
      address: 0x900,
      value: 0x35,
    }),
    declared = fact("unclassified-word", [
      { ...writeFact(high, 1, "rmw-result"), phase: "unclassified" },
      { ...writeFact(low, 0, "rmw-result"), phase: "unclassified" },
    ]),
    input = source(
      [node("unclassified-word", "INC", [high, low], 16)],
      [declared],
    ),
    report = project(input),
    change = report.state_changes[0]!,
    description = gameplayStateChangeDescription(change, {
      accesses: new Map(
        report.memory_accesses.map((access) => [access.source_ref, access]),
      ),
    });
  expect(change.write_facts).toEqual(declared.writes);
  expect(change.writes.map((write) => [write.source_ref, write.value])).toEqual(
    [
      [high.source_ref, 0x12],
      [low.source_ref, 0x35],
    ],
  );
  expect(description.annotations).toEqual([]);
  expect(description.text).toContain("WRAM[$901] 的高字节");
  expect(description.text).toContain("WRAM[$900] 的低字节");
  expect(description.text).toContain("$12");
  expect(description.text).toContain("$35");
  expect(description.text).not.toContain("写入结果为");
  expect(description.text).not.toContain("$1235");
  expect(report.game_drafts[0]!.draft_text).not.toContain("写入结果为 $1235");
});

it("keeps uncertain or unclassified actual operands and their point-qualified source labels without borrowing generic reads", () => {
  for (const [phase, certainty] of [
    ["rmw-result", "possible"],
    ["unclassified", "definite"],
  ] as const) {
    const read = access("qualified-operand", "read", "read", {
        address: 0x900,
        value: 7,
      }),
      write = access("qualified-operand", "write", "write", {
        address: 0x901,
        value: 8,
      }),
      declared = fact(
        "qualified-operand",
        [{ ...writeFact(write, 0, "rmw-result"), phase, certainty }],
        [{ read_ref: read.source_ref, byte_position: 0 }],
      ),
      input = source(
        [node("qualified-operand", "INC", [read, write])],
        [declared],
      ),
      game: GameplayGameInput = {
        id: "qualified-source",
        title: "Qualified source operand",
        entry_point_ids: ["qualified-operand"],
        controls: [],
        outcomes: [],
        objective: null,
        variables: [
          {
            id: "source-meaning",
            space: "snes-wram",
            address: 0x900,
            label: "SourceOnly",
            description: "Caller labels the actual operand only",
            at_point_ids: ["qualified-operand"],
          },
        ],
      },
      report = project(input, [game]),
      change = report.state_changes[0]!,
      accesses = new Map(
        report.memory_accesses.map((access) => [access.source_ref, access]),
      ),
      labels = labelIndex(game, new Map()),
      pure = gameplayStateChangeDescription(change, { accesses }),
      named = gameplayStateChangeDescription(change, { accesses, labels }),
      meanings = gameplayStateChangeMeanings(change, labels, accesses);
    expect(change.write_facts).toEqual(declared.writes);
    expect(change.operand_reads).toEqual([
      { read_ref: read.source_ref, byte_position: 0 },
    ]);
    expect(change.source_refs).toContain(read.source_ref);
    expect(accesses.get(read.source_ref)).toMatchObject({
      point_id: change.point.id,
      value: 7,
    });
    for (const description of [pure, named]) {
      expect(description.text).toContain("实际操作数");
      expect(description.text).toContain("$07");
      expect(description.text).toContain("WRAM[$900]");
      expect(description.text).toContain("$08");
      expect(description.text).not.toContain("实际操作前值");
      expect(description.text).not.toContain("生成写入");
      expect(description.text).not.toContain("写入结果为");
    }
    expect(pure.annotations).toEqual([]);
    expect(pure.text).not.toContain("SourceOnly");
    expect(named.annotations).toEqual(["source-meaning"]);
    expect(named.text).toContain("SourceOnly");
    expect(meanings).toEqual([
      expect.objectContaining({
        role: "update-operand",
        annotation_ids: ["source-meaning"],
        source_refs: [read.source_ref],
      }),
    ]);
    expect(meanings[0]!.text).toContain("SourceOnly");
    const canonical = report.game_drafts[0]!.statements.find(
      (statement) =>
        statement.text.startsWith("状态写入：") &&
        statement.mechanic_node_ids.includes(gameplayEffectId(change.point.id)),
    )!;
    expect(canonical).toMatchObject({
      basis: "caller-interpretation",
      verification: "unverified-meaning",
      annotation_ids: ["source-meaning"],
    });
    expect(canonical.source_refs).toContain(read.source_ref);
    expect(canonical.text).toContain("SourceOnly");
    expect(canonical.text).toContain("$07");
    const missing = project(
        {
          ...input,
          state_change_facts: [{ ...declared, operand_reads: null }],
        },
        [game],
      ).state_changes[0]!,
      unqualified = gameplayStateChangeDescription(missing, {
        accesses,
        labels,
      });
    expect(missing.read_refs).toContain(read.source_ref);
    expect(missing.operand_reads).toBeNull();
    expect(unqualified.annotations).toEqual([]);
    expect(unqualified.text).not.toContain("实际操作数");
    expect(unqualified.text).not.toContain("$07");
    expect(unqualified.text).not.toContain("SourceOnly");
    expect(gameplayStateChangeMeanings(missing, labels, accesses)).toEqual([]);
  }
});
