import type { Client } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { snesGameplayInputResultFixtureBytes } from "../../../src/domain/gameplay/snesGameplayInputResult.fixture.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { assertGameplayDraftSections } from "../../support/cartridgeGameplayDraftAssertions.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

function assertReferences(source: unknown, refs: readonly string[]) {
  for (const ref of refs) {
    const value = ref
      .split("/")
      .slice(1)
      .reduce<unknown>((current, part) => {
        const key = part.replace(/~1/gu, "/").replace(/~0/gu, "~");
        return current !== null &&
          typeof current === "object" &&
          Object.hasOwn(current, key)
          ? (current as Record<string, unknown>)[key]
          : undefined;
      }, source);
    expect(value, ref).not.toBeUndefined();
  }
}

async function project(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
  parent: Evidence;
  name: string;
  games?: GameplayGameInput[];
}) {
  const { cli, client, workspace, parent, name, games } = options;
  const { contract } = await createToolDelivery(client, cli, workspace);
  const wire = contract("analyze_cartridge_gameplay");
  const input = { source: parent, ...(games === undefined ? {} : { games }) };
  const original = JSON.stringify(parent);
  const path = join(workspace, `${name}.json`);
  await writeFile(path, JSON.stringify(input));
  expect(wire.input(input)).toBe(true);
  const run = await cli.run({
    arguments: ["analyze-cartridge-gameplay", path, "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json)).toBe(true);
  const evidence = parseEvidence(run.json);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", input),
    evidence,
  );
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      ...(games === undefined ? {} : { games }),
    }),
    evidence,
  );
  expect(JSON.stringify(parent)).toBe(original);
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    ...(games === undefined ? {} : { games }),
  });
  const report = cartridgeGameplayReportSchema.parse(
    evidence.normalized_result,
  );
  assertGameplayDraftSections(report, parent.normalized_result);
  expect(evidence.confidence).toBe("inferred");
  expect(report.coverage.whole_game_rules_complete).toBe(false);
  return { evidence, wire, report };
}

async function discover(options: {
  cli: TestCli;
  client: Client;
  workspace: string;
}) {
  const { cli, client, workspace } = options;
  const fixture = snesGameplayInputResultFixtureBytes("public");
  const path = join(workspace, "input-result.sfc");
  await writeFile(path, fixture.bytes);
  const request = {
    path,
    roots: [fixture.root, ...fixture.extra_roots].map((address) => ({
      address,
      initial_cpu: { e: false, m: true, x: true, c: null },
      initial_stack_pointer: 0x1ff0,
      initial_data_bank: 0,
      initial_direct_page: 0,
      interrupt_events: [],
      hdma_events: [],
    })),
    max_work_items: 128,
  };
  const { contract } = await createToolDelivery(client, cli, workspace);
  const wire = contract("discover_snes_code");
  expect(wire.input(request)).toBe(true);
  const run = await cli.run({
    arguments: ["discover-snes-code", JSON.stringify(request), "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json)).toBe(true);
  const parent = parseEvidence(run.json);
  const source = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  const graph = source.discovery;
  if (graph.status !== "derived") throw new Error(graph.reason);
  const result = await project({
    ...options,
    parent,
    name: "input-result-source",
  });
  // Inline projection retains the immutable source before its producer runs in this session.
  assert.deepEqual(
    await invokeMcpEvidence(client, "discover_snes_code", request),
    parent,
  );
  expect(graph.termination).toBe("queue-exhausted");
  const digest = (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  expect(digest(await readFile(path))).toBe(digest(fixture.bytes));
  return { ...result, parent, source, graph, fixture, path, digest };
}

type Sample = Awaited<ReturnType<typeof discover>>;
type Profile = Sample["fixture"]["profiles"][number];

function profileFacts(sample: Sample, profile: Profile) {
  const stateAt = (address: number) => {
    const state = sample.graph.states.find(
      (item) => item.address === address && item.status === "decoded",
    );
    if (state?.status !== "decoded")
      throw new Error(`Missing decoded state at ${address}`);
    return state;
  };
  if (profile.input_address === null)
    throw new Error("Public profile must retain a controller read");
  const input = stateAt(profile.input_address),
    update = stateAt(profile.update_address),
    read = stateAt(profile.reload_address);
  const inputPosition = input.data_reads.findIndex(
    (access) => access.cpu_address === 0x4218,
  );
  expect(inputPosition).toBeGreaterThanOrEqual(0);
  expect(input.data_reads[inputPosition]?.value).toBeNull();
  const write = sample.graph.ram_writes.find(
    (item) =>
      item.state_index === update.index &&
      item.ram_offset === profile.result_ram_offset,
  );
  if (write === undefined)
    throw new Error("Missing actual register-consuming result write");
  const readPosition = read.data_reads.findIndex(
    (access) =>
      access.source === "ram" &&
      access.ram_offset === profile.result_ram_offset,
  );
  expect(readPosition).toBeGreaterThanOrEqual(0);
  const input_ref = `/discovery/states/${input.index}/data_reads/${inputPosition}`;
  const write_ref = `/discovery/ram_writes/${write.index}`;
  const read_ref = `/discovery/states/${read.index}/data_reads/${readPosition}`;
  const change = sample.report.state_changes.find(
    (item) => item.point.id === `snes-state:${update.index}`,
  );
  if (change === undefined)
    throw new Error("Missing register-consuming operation");
  const rule = sample.report.conditional_rules.find(
    (item) =>
      item.branch.address === profile.branch_address &&
      item.admission === "followed" &&
      item.condition.predicate?.kind === "comparison" &&
      item.condition.predicate.operator === "eq",
  );
  if (rule === undefined) throw new Error("Missing actual equality condition");
  const entry = sample.report.entry_points.find(
    (item) => item.address === profile.root,
  )?.point_id;
  if (entry == null) throw new Error("Missing distinct original root point");
  return {
    profile,
    input,
    update,
    read,
    write,
    input_ref,
    write_ref,
    read_ref,
    change,
    rule,
    entry,
  };
}

type Facts = ReturnType<typeof profileFacts>;

function callerGame(facts: Facts): GameplayGameInput {
  const { profile } = facts;
  return {
    id: profile.kind,
    title: `Caller-described ${profile.kind}`,
    entry_point_ids: [facts.entry],
    controls: [
      {
        id: "consume",
        access_ref: facts.input_ref,
        mask: 128,
        button: "Action",
        description: "Caller labels this input source as an action",
      },
    ],
    variables: [
      {
        id: "state",
        space: "snes-wram",
        address: profile.result_ram_offset,
        label: "ActionState",
        description: "Caller-described local state",
        at_point_ids: [facts.change.point.id, `snes-state:${facts.read.index}`],
      },
    ],
    outcomes: [
      {
        id: "finish",
        edge_ref: facts.rule.edge_ref,
        kind: "win",
        description: "Caller proposes victory at this followed condition",
      },
      {
        id: "advance",
        edge_ref: facts.rule.edge_ref,
        kind: "progression",
        description: "Caller also proposes progression",
      },
    ],
    objective: null,
  };
}

function resultProof(sample: Sample, facts: Facts) {
  const operand = facts.change.operand_reads?.find(
    (read) => read.byte_position === 0,
  );
  if (operand === undefined)
    throw new Error("Missing original logical low operand");
  const access = sample.report.memory_accesses.find(
    (read) => read.source_ref === operand.read_ref,
  );
  if (access === undefined) throw new Error("Missing original operand access");
  const relation =
    facts.profile.operation === "TSB"
      ? "local-bit-copy"
      : "local-bit-inversion";
  const link = sample.report.input_result_links.find(
    (candidate) => candidate.write_ref === facts.write_ref,
  );
  expect(facts.change.register_inputs).toMatchObject([
    {
      input_ref: facts.input_ref,
      register: "a",
      byte_position: 0,
      mask: 128,
      relation: "local-register-input",
    },
  ]);
  expect(access).toMatchObject({
    kind: "read",
    space: "snes-wram",
    address: facts.profile.operand_ram_offset,
    point_id: facts.change.point.id,
    value:
      facts.profile.operation === "TSB"
        ? 0
        : facts.profile.kind === "trb-constant"
          ? 0
          : 255,
  });
  if (facts.profile.kind === "trb-constant") {
    expect(link).toBeUndefined();
    expect(facts.write.value).toBe(0);
    expect(
      sample.report.mechanic_graph.links.some(
        (edge) =>
          edge.kind === "input-result-write" &&
          edge.to === `memory-write:${facts.write_ref}`,
      ),
    ).toBe(false);
  } else {
    expect(link).toMatchObject({
      input_ref: facts.input_ref,
      input_point_id: `snes-state:${facts.input.index}`,
      operand_read_ref: operand.read_ref,
      write_ref: facts.write_ref,
      write_point_id: facts.change.point.id,
      byte_position: 0,
      mask: 128,
      relation,
    });
    expect(facts.write.value).toBeNull();
    expect(link?.source_refs).toEqual(
      expect.arrayContaining([
        facts.input_ref,
        operand.read_ref,
        facts.write_ref,
      ]),
    );
    assertReferences(sample.source, link?.source_refs ?? []);
    expect(sample.report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `input:${facts.input_ref}`,
        to: `memory-write:${facts.write_ref}`,
        kind: "input-result-write",
        relation,
        byte_position: 0,
        mask: 128,
        source_refs: link?.source_refs,
      }),
    );
  }
  expect(sample.report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: facts.write_ref,
      read_ref: facts.read_ref,
      write_point_id: facts.change.point.id,
      read_point_id: `snes-state:${facts.read.index}`,
      qualification: "local-path-last-writer",
    }),
  );
  expect(facts.rule.condition.predicate).toEqual({
    kind: "comparison",
    width_bits: 8,
    operator: "eq",
    operand: {
      origin: "immediate",
      known_mask: 255,
      value: facts.profile.threshold,
    },
  });
  expect(facts.rule.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      access_ref: facts.read_ref,
      relation: "actual-read",
      at_point_id: `snes-state:${facts.read.index}`,
    }),
  );
  return { operand, access, link, relation };
}

type ResultProof = ReturnType<typeof resultProof>;

function assertExplanation(
  sample: Sample,
  facts: Facts,
  proof: ResultProof,
  options: { result: Awaited<ReturnType<typeof project>>; caller?: boolean },
) {
  const { result, caller = false } = options;
  const draft = result.report.game_drafts.find(
    (item) => item.game_id === (caller ? facts.profile.kind : null),
  );
  if (draft === undefined) throw new Error("Missing input-result draft");
  const chainNodes = [
    `input:${facts.input_ref}`,
    `effect:${facts.change.point.id}`,
    `memory-read:${proof.operand.read_ref}`,
    `memory-write:${facts.write_ref}`,
    `memory-read:${facts.read_ref}`,
    `condition:${facts.rule.edge_ref}`,
  ];
  const chain = draft.statements.find(
    (statement) =>
      statement.topic === "mechanic" &&
      chainNodes.every((id) => statement.mechanic_node_ids.includes(id)),
  );
  if (chain === undefined)
    throw new Error("Missing exact consuming condition chain");
  expect(chain).toMatchObject({
    basis: caller ? "caller-interpretation" : "static-derivation",
    verification: caller ? "unverified-meaning" : "machine-evidence",
  });
  expect(chain.source_refs).toEqual(
    expect.arrayContaining([
      facts.input_ref,
      proof.operand.read_ref,
      facts.write_ref,
      facts.read_ref,
      facts.rule.edge_ref,
    ]),
  );
  assertReferences(sample.source, chain.source_refs);
  if (caller) {
    expect(chain.annotation_ids).toEqual(
      expect.arrayContaining(["consume", "state", "finish", "advance"]),
    );
    for (const text of ["Action", "ActionState", "候选胜利", "候选进程推进"])
      expect(chain.text).toContain(text);
  } else {
    expect(chain.annotation_ids).toEqual([]);
    expect(chain.text).not.toContain("候选胜利");
    expect(
      draft.statements.some((statement) => statement.topic === "win-loss"),
    ).toBe(false);
  }
  const standalone = draft.statements.find(
    (statement) =>
      statement.topic === "controls" &&
      statement.text.startsWith("输入结果位关系：") &&
      statement.source_refs.includes(facts.write_ref),
  );
  if (proof.link === undefined) {
    expect(standalone).toBeUndefined();
    expect(chain.text).not.toContain("输入结果位关系：");
  } else {
    const relation =
      proof.relation === "local-bit-copy" ? "同编号位相同" : "同编号位逐位取反";
    expect(standalone).toMatchObject({
      basis: caller ? "caller-interpretation" : "static-derivation",
      verification: caller ? "unverified-meaning" : "machine-evidence",
    });
    expect(standalone?.source_refs).toEqual(
      expect.arrayContaining(proof.link.source_refs),
    );
    expect(standalone?.mechanic_node_ids).toEqual(
      expect.arrayContaining(chainNodes.slice(0, 4)),
    );
    for (const text of [
      relation,
      "掩码 $80",
      "在源分析所保留的条件下",
      "不单独证明不同按键会改变最终判断或游戏结果",
    ])
      expect(standalone?.text).toContain(text);
    expect(chain.text).toContain(relation);
    expect(chain.text).toContain("结果位由此后的实际读取接收并用于本条件");
    expect(chain.text).toContain("未证明整个判断对另一个按键状态的响应");
  }
  expect(draft.whole_game_rules_complete).toBe(false);
  for (const id of chainNodes) {
    const node = result.report.mechanic_graph.nodes.find(
      (item) => item.id === id,
    );
    expect(node).toBeDefined();
    if (node?.point_id !== null)
      expect(draft.scope_point_ids).toContain(node?.point_id);
  }
}

function assertOutputSchema(sample: Sample, proof: ResultProof) {
  if (proof.link === undefined)
    throw new Error("Missing positive result proof");
  for (const malformed of [
    { ...proof.link, mask: 0 },
    { ...proof.link, mask: 256 },
    { ...proof.link, byte_position: 2 },
    { ...proof.link, relation: "local-copy" },
  ])
    expect(
      sample.wire.output({
        ...sample.evidence,
        normalized_result: {
          ...sample.report,
          input_result_links: [malformed],
        },
      }),
    ).toBe(false);
  const incomplete: Record<string, unknown> = { ...sample.report };
  delete incomplete.input_result_links;
  expect(
    sample.wire.output({ ...sample.evidence, normalized_result: incomplete }),
  ).toBe(false);
}

cliTest(
  "preserves conditional SFC copied and inverted input-result bits through CLI/default SDK while rejecting saturated constant influence",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-gameplay-input-result-",
    );
    const client = await connectTestMcp("cartridge-gameplay-input-result");
    const sample = await discover({ cli, client, workspace });
    expect(sample.fixture.profiles.map((profile) => profile.kind)).toEqual([
      "tsb-byte",
      "trb-byte",
      "trb-constant",
    ]);
    expect(sample.report.input_state_links).toEqual([]);
    expect(sample.report.input_result_links).toHaveLength(2);
    expect(sample.report.game_drafts).toHaveLength(1);
    const facts = sample.fixture.profiles.map((profile) =>
      profileFacts(sample, profile),
    );
    const proofs = facts.map((item) => resultProof(sample, item));
    for (const [index, item] of facts.entries())
      assertExplanation(sample, item, proofs[index]!, { result: sample });
    const described = await project({
      cli,
      client,
      workspace,
      parent: sample.parent,
      name: "input-result-caller",
      games: facts.map(callerGame),
    });
    expect(described.report.game_drafts).toHaveLength(3);
    expect(described.report.input_result_links).toEqual(
      sample.report.input_result_links,
    );
    for (const [index, item] of facts.entries()) {
      assertExplanation(sample, item, proofs[index]!, {
        result: described,
        caller: true,
      });
      const draft = described.report.game_drafts.find(
        (candidate) => candidate.game_id === item.profile.kind,
      );
      for (const other of facts.filter((candidate) => candidate !== item)) {
        expect(draft?.scope_point_ids).not.toContain(other.change.point.id);
        expect(
          draft?.statements.some((statement) =>
            statement.mechanic_node_ids.includes(`input:${other.input_ref}`),
          ),
        ).toBe(false);
      }
    }
    assertOutputSchema(sample, proofs[0]!);
    expect(sample.digest(await readFile(sample.path))).toBe(
      sample.digest(sample.fixture.bytes),
    );
  },
);
