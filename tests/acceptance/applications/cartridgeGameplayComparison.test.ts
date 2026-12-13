import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";

import { parseEvidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayComparisonReportSchema,
  type CartridgeGameplayComparisonReport,
} from "../../../src/domain/gameplay/gameplayComparison.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { nesTraceGameplayCartridge } from "../../fixtures/nesTraceGameplayCartridge.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

function resolve(source: unknown, reference: string) {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Missing original comparison proof ${reference}`);
      const value = Reflect.get(
        current,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, source);
}

function assertScenarioBranches(
  report: CartridgeGameplayComparisonReport,
  fixture: ReturnType<typeof nesTraceGameplayCartridge>,
) {
  expect(report.assumptions.basis).toBe("controller-buttons-only");
  expect(
    report.assumptions.differences.map((difference) => difference.path),
  ).toContain("/initial_controllers/buttons/0");
  const inputEvent = report.paired_events.find(
      (item) => item.address === fixture.addresses.input_read,
    )!,
    inputPair = inputEvent.accesses.find(
      (item) => item.left?.cpu_address === 0x4016,
    )!,
    branch = report.paired_events.find(
      (item) => item.address === fixture.addresses.input_branch,
    )!.branch!;
  expect(inputPair).toMatchObject({
    relation: "same-target",
    common_known_mask: 1,
    differing_known_mask: 1,
    left: { value: null, bits: { known_mask: 1, value: 1 } },
    right: { value: null, bits: { known_mask: 1, value: 0 } },
    left_binding: { button: "A", qualification: "conditional-trace-sample" },
    right_binding: { button: "A", qualification: "conditional-trace-sample" },
  });
  expect(branch.outcome_comparison).toBe("different-selected-branch");
  expect(branch.left?.condition?.outcome_basis).toBe("source-condition");
  expect(branch.right?.condition?.outcome_basis).toBe("source-condition");
  expect(report.alignment.boundary.reason).toBe("continuation-divergence");
  expect(report.paired_events.at(-1)?.address).toBe(
    fixture.addresses.input_branch,
  );
  // The literal fixture executes ten common instructions, including register-only setup.
  expect(report.alignment.paired_instruction_count).toBe(10);
  expect(report.paired_events.map((event) => event.ordinal)).toEqual([
    3, 5, 6, 7, 9,
  ]);
  const increment = report.suffixes.left.effects.find(
    (effect) => effect.point.address === fixture.addresses.increment,
  )!;
  expect(increment.operation).toBe("increment");
  expect(increment.writes.map((write) => write.value)).toEqual([2, 3]);
  expect(increment.write_facts.map((write) => write.phase)).toEqual([
    "rmw-dummy",
    "rmw-result",
  ]);
  expect(
    report.suffixes.right.effects.some(
      (effect) => effect.operation === "increment",
    ),
  ).toBe(false);
}

cliTest(
  "compares two authenticated controller scenarios through CLI and default SDK after the shared ROM is removed, preserving divergent paths and source ownership",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-comparison-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-comparison"),
      delivery = await createToolDelivery(client, cli, workspace),
      fixture = nesTraceGameplayCartridge("held-a"),
      path = join(workspace, "same-game.nes");
    await writeFile(path, fixture.bytes);
    const request = (buttons: number) => ({
        ...fixture.request,
        path,
        initial_controllers: {
          ...fixture.request.initial_controllers,
          buttons: [buttons, null],
        },
      }),
      left = await delivery.invoke("trace-nes-code", request(1)),
      right = await delivery.invoke("trace-nes-code", request(0)),
      leftSource = nesCodeTraceReportSchema.parse(left.normalized_result),
      rightSource = nesCodeTraceReportSchema.parse(right.normalized_result),
      original = JSON.stringify([left, right]),
      sha256 = (bytes: Uint8Array) =>
        createHash("sha256").update(bytes).digest("hex");
    expect(leftSource.artifact.sha256).toBe(sha256(fixture.bytes));
    expect(rightSource.artifact).toEqual(leftSource.artifact);
    expect(sha256(await readFile(path))).toBe(sha256(fixture.bytes));
    await unlink(path);

    const wire = delivery.contract("compare_cartridge_gameplay"),
      input = { left, right },
      workflow = join(workspace, "compare-controller-scenarios.json");
    expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
    await writeFile(workflow, JSON.stringify(input));
    const run = await cli.run({
      arguments: ["compare-cartridge-gameplay", workflow, "--json"],
    });
    expect(run.exitCode, run.stderr).toBe(0);
    expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(
      true,
    );
    const evidence = parseEvidence(run.json);
    assert.deepEqual(
      await invokeMcpEvidence(client, "compare_cartridge_gameplay", input),
      evidence,
    );
    assert.deepEqual(
      await invokeMcpEvidence(client, "compare_cartridge_gameplay", {
        left: { kind: "retained-evidence", evidence_id: left.evidence_id },
        right: { kind: "retained-evidence", evidence_id: right.evidence_id },
      }),
      evidence,
    );
    const report = cartridgeGameplayComparisonReportSchema.parse(
      evidence.normalized_result,
    );
    expect(evidence.evidence_links).toEqual([
      left.evidence_id,
      right.evidence_id,
    ]);
    expect(report.artifact).toEqual({
      sha256: sha256(fixture.bytes),
      left_path: path,
      right_path: path,
    });
    expect(report.scenarios.left).toMatchObject({
      evidence_id: left.evidence_id,
      provider: left.provider,
      parameters: left.parameters,
      branch_choices_used: 0,
    });
    expect(report.scenarios.right).toMatchObject({
      evidence_id: right.evidence_id,
      provider: right.provider,
      parameters: right.parameters,
      branch_choices_used: 0,
    });
    assertScenarioBranches(report, fixture);
    for (const event of report.paired_events) {
      expect(resolve(leftSource, event.left_ref)).toMatchObject({
        address: event.address,
        bytes_hex: event.bytes_hex,
      });
      expect(resolve(rightSource, event.right_ref)).toMatchObject({
        address: event.address,
        bytes_hex: event.bytes_hex,
      });
      for (const pair of event.accesses) {
        if (pair.left !== null) resolve(leftSource, pair.left.source_ref);
        if (pair.right !== null) resolve(rightSource, pair.right.source_ref);
      }
    }
    for (const effect of report.suffixes.left.effects)
      for (const ref of effect.source_refs) resolve(leftSource, ref);
    for (const effect of report.suffixes.right.effects)
      for (const ref of effect.source_refs) resolve(rightSource, ref);
    expect(report).toMatchObject({
      physical_gameplay_observed: false,
      whole_game_rules_complete: false,
    });
    for (const field of [
      "physical_gameplay_observed",
      "whole_game_rules_complete",
    ])
      expect(
        wire.output({
          ...evidence,
          normalized_result: { ...report, [field]: true },
        }),
      ).toBe(false);

    const tampered = structuredClone(right);
    tampered.parameters = {
      ...tampered.parameters,
      path: "/unsigned-change.nes",
    };
    for (const rejected of [
      { left, right: tampered },
      { left: evidence, right },
      {
        left,
        right: {
          kind: "retained-evidence",
          evidence_id: `ev_${"0".repeat(64)}`,
        },
      },
    ]) {
      expect(wire.input(rejected)).toBe(true);
      expect(
        (
          await client.callTool({
            name: "compare_cartridge_gameplay",
            arguments: rejected,
          })
        ).isError,
      ).toBe(true);
    }
    expect(JSON.stringify([left, right])).toBe(original);
    await client.ping();
  },
);
