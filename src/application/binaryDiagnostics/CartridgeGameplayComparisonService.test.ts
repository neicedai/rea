import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  nesTraceGameplayCartridge,
  type NesTraceGameplayFixtureKind,
} from "../../../tests/fixtures/nesTraceGameplayCartridge.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import {
  cartridgeGameplayComparisonReportSchema,
  type CartridgeGameplayComparisonReport,
} from "../../domain/gameplay/gameplayComparison.js";
import {
  nesCodeTraceReportSchema,
  traceNesCodeInputSchema,
} from "../../domain/nesCodeTrace.js";
import { NesCartridgeProvider } from "../../native/nes/NesCartridgeProvider.js";
import { compareCartridgeGameplayValidated } from "./CartridgeGameplayComparisonService.js";
import { NesCodeTraceService } from "./NesCodeTraceService.js";

type Run = {
  buttons: number | null;
  choices?: { address: number; taken: boolean }[];
  name?: string;
  bytes?: Uint8Array;
  max_instructions?: number;
};

/** Real source derivation owns its provider; the later comparison receives Evidence only. */
async function traces(kind: NesTraceGameplayFixtureKind, runs: readonly Run[]) {
  const fixture = nesTraceGameplayCartridge(kind),
    workspace = await createTestTempDirectory(
      "rea-gameplay-comparison-source-",
    ),
    service = new NesCodeTraceService(new NesCartridgeProvider()),
    parents: Evidence[] = [],
    paths = new Set<string>();
  try {
    for (const run of runs) {
      const path = join(workspace, run.name ?? "same-game.nes");
      if (!paths.has(path)) {
        await writeFile(path, run.bytes ?? fixture.bytes);
        paths.add(path);
      }
      const request = traceNesCodeInputSchema.parse({
        ...fixture.request,
        path,
        initial_controllers: {
          ...fixture.request.initial_controllers,
          buttons: [run.buttons, null],
        },
        branch_choices: run.choices ?? [],
        ...(run.max_instructions === undefined
          ? {}
          : { max_instructions: run.max_instructions }),
      });
      const result = await service.trace(request);
      if (!result.ok) throw result.error;
      parents.push(result.value);
    }
  } finally {
    await service.close();
  }
  return { fixture, parents, paths: [...paths] };
}
function compare(left: Evidence, right: Evidence) {
  const result = compareCartridgeGameplayValidated({ left, right });
  if (!result.ok) throw result.error;
  return {
    evidence: result.value,
    report: cartridgeGameplayComparisonReportSchema.parse(
      result.value.normalized_result,
    ),
  };
}
function event(report: CartridgeGameplayComparisonReport, address: number) {
  const found = report.paired_events.find((item) => item.address === address);
  if (found === undefined) throw new Error(`Missing paired event ${address}`);
  return found;
}
function committed(parent: Evidence, address: number) {
  const trace = nesCodeTraceReportSchema.parse(
    parent.normalized_result,
  ).code_trace;
  if (trace.status !== "derived") throw new Error(trace.reason);
  const instruction = trace.instructions.find(
    (item) => item.address === address,
  );
  if (instruction === undefined)
    throw new Error(`Missing original instruction ${address}`);
  return instruction;
}

it("compares authentic A-state scenarios without rereading the ROM or turning an unpaired path into an absent effect", async () => {
  const { fixture, parents, paths } = await traces("held-a", [
      { buttons: 1 },
      { buttons: 0 },
    ]),
    [left, right] = parents as [Evidence, Evidence],
    originals = JSON.stringify(parents);
  expect(await readFile(paths[0]!)).toEqual(fixture.bytes);
  await unlink(paths[0]!);
  const { evidence, report } = compare(left, right),
    retained = compareCartridgeGameplayValidated(
      {
        left: { kind: "retained-evidence", evidence_id: left.evidence_id },
        right: { kind: "retained-evidence", evidence_id: right.evidence_id },
      },
      (id) => parents.find((parent) => parent.evidence_id === id),
    );
  if (!retained.ok) throw retained.error;
  expect(retained.value).toEqual(evidence);
  expect(evidence.evidence_links).toEqual([
    left.evidence_id,
    right.evidence_id,
  ]);
  expect(report.assumptions.basis).toBe("controller-buttons-only");
  expect(report.assumptions.differences.map((item) => item.path)).toContain(
    "/initial_controllers/buttons/0",
  );
  expect(report.scenarios.left).toMatchObject({
    evidence_id: left.evidence_id,
    provider: left.provider,
    parameters: left.parameters,
    branch_choices_used: 0,
  });
  expect(report.scenarios.right.parameters).toEqual(right.parameters);
  const input = event(report, fixture.addresses.input_read).accesses.find(
      (item) => item.left?.cpu_address === 0x4016,
    )!,
    branch = event(report, fixture.addresses.input_branch).branch!;
  expect(input).toMatchObject({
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
  const increment = report.suffixes.left.effects.find(
    (effect) => effect.point.address === fixture.addresses.increment,
  )!;
  expect(increment.operation).toBe("increment");
  expect(increment.writes.map((write) => write.value)).toEqual([2, 3]);
  expect(report.suffixes.right.effects).not.toContainEqual(
    expect.objectContaining({ operation: "increment" }),
  );
  const leftReturn = committed(left, fixture.addresses.return),
    rightReturn = committed(right, fixture.addresses.return);
  expect(report.suffixes.left.point_ids).toContain(
    `nes-trace:${leftReturn.index}`,
  );
  expect(report.suffixes.right.point_ids).toContain(
    `nes-trace:${rightReturn.index}`,
  );
  expect(leftReturn.index).not.toBe(rightReturn.index);
  expect(report).toMatchObject({
    physical_gameplay_observed: false,
    whole_game_rules_complete: false,
  });
  expect(JSON.stringify(parents)).toBe(originals);
});

it("continues a zero-offset branch whose selected outcome differs while the actual successor and RAM increment stay equal", async () => {
  const { fixture, parents } = await traces("zero-offset", [
      { buttons: 1 },
      { buttons: 0 },
    ]),
    { report } = compare(parents[0]!, parents[1]!),
    branch = event(report, fixture.addresses.input_branch).branch!;
  expect(branch.outcome_comparison).toBe("different-selected-branch");
  expect(branch.left?.target_address).toBe(branch.right?.target_address);
  const increment = event(report, fixture.addresses.increment),
    writes = increment.accesses.filter(
      (access) => access.left?.kind === "write",
    );
  expect(
    writes.map((access) => [access.left?.value, access.right?.value]),
  ).toEqual([
    [2, 2],
    [3, 3],
  ]);
  expect(
    writes.map((access) => [
      access.left_write_fact?.phase,
      access.right_write_fact?.phase,
    ]),
  ).toEqual([
    ["rmw-dummy", "rmw-dummy"],
    ["rmw-result", "rmw-result"],
  ]);
  for (const access of writes) {
    expect(access.left_write_fact).toMatchObject({
      write_ref: access.left!.source_ref,
      byte_position: 0,
      certainty: "definite",
    });
    expect(access.right_write_fact).toMatchObject({
      write_ref: access.right!.source_ref,
      byte_position: 0,
      certainty: "definite",
    });
  }
  expect(report.alignment.boundary.reason).toBe("both-ended");
  expect(report.suffixes.left.effects).toEqual([]);
  expect(report.suffixes.right.effects).toEqual([]);
});

it("retains a changed supplied B state without inventing a changed A-only sample, branch or write", async () => {
  const { fixture, parents } = await traces("held-a", [
      { buttons: 1 },
      { buttons: 3 },
    ]),
    { report } = compare(parents[0]!, parents[1]!),
    sample = event(report, fixture.addresses.input_read).accesses.find(
      (access) => access.left?.cpu_address === 0x4016,
    )!;
  expect(report.assumptions.basis).toBe("controller-buttons-only");
  expect(sample.differing_known_mask).toBe(0);
  expect(sample.left_binding?.button).toBe("A");
  expect(sample.right_binding?.button).toBe("A");
  expect(
    event(report, fixture.addresses.input_branch).branch?.outcome_comparison,
  ).toBe("same-selected-branch");
  expect(report.alignment.boundary.reason).toBe("both-ended");
  expect(
    report.paired_events
      .flatMap((item) => item.accesses)
      .filter((access) => access.left?.kind === "write")
      .every((access) => access.differing_known_mask === 0),
  ).toBe(true);
});

it("distinguishes the input-copy write from a later equal constant overwrite and its unchanged condition", async () => {
  const { fixture, parents } = await traces("stored-input-overwritten", [
      { buttons: 1 },
      { buttons: 0 },
    ]),
    { report } = compare(parents[0]!, parents[1]!),
    coordinates = fixture.stored_input_condition!,
    copied = event(report, coordinates.input_store).accesses.find(
      (access) => access.left?.kind === "write",
    )!,
    replaced = event(report, coordinates.overwrite!).accesses.find(
      (access) => access.left?.kind === "write",
    )!,
    branch = event(report, coordinates.branch).branch!;
  expect(copied).toMatchObject({ left: { value: 1 }, right: { value: 0 } });
  expect(copied.differing_known_mask).toBe(1);
  expect(replaced).toMatchObject({
    relation: "same-target",
    left: { cpu_address: 0x1002, address: 2, value: 1 },
    right: { cpu_address: 0x1002, address: 2, value: 1 },
    differing_known_mask: 0,
  });
  expect(branch.outcome_comparison).toBe("same-selected-branch");
  for (const selected of [branch.left, branch.right])
    expect(
      selected?.condition?.subjects.filter(
        (subject) => subject.kind === "input-read",
      ),
    ).toEqual([]);
  expect(report.alignment.boundary.reason).toBe("both-ended");
});

it("preserves explicit unknown-branch choices as mixed assumptions rather than attributing their selected path to a supplied button", async () => {
  const address = nesTraceGameplayCartridge().addresses.input_branch,
    { parents } = await traces("held-a", [
      { buttons: 1 },
      { buttons: null, choices: [{ address, taken: false }] },
    ]),
    { report } = compare(parents[0]!, parents[1]!),
    branch = event(report, address).branch!;
  expect(report.assumptions.basis).toBe("mixed-assumptions");
  expect(
    report.assumptions.differences.some((difference) =>
      difference.path.startsWith("/branch_choices"),
    ),
  ).toBe(true);
  expect(report.scenarios.right.branch_choices_used).toBe(1);
  expect(branch.right?.condition?.outcome_basis).toBe("caller-branch-choice");
  expect(
    branch.right?.condition?.predicate_refs.some((ref) =>
      ref.endsWith("/branch_assumption"),
    ),
  ).toBe(true);
});

it("retains a budget-stopped scenario as a shorter prefix with an original frontier rather than a claim that later writes cannot happen", async () => {
  const { fixture, parents } = await traces("held-a", [
      { buttons: 1 },
      { buttons: 1, max_instructions: 2 },
    ]),
    [left, right] = parents as [Evidence, Evidence],
    { report } = compare(left, right),
    original = nesCodeTraceReportSchema.parse(
      right.normalized_result,
    ).code_trace;
  if (original.status !== "derived") throw new Error(original.reason);
  expect(original.instructions).toHaveLength(2);
  expect(report.alignment).toMatchObject({
    paired_instruction_count: 2,
    boundary: { reason: "right-ended" },
  });
  expect(report.scenarios.right.termination).toBe(original.stop.reason);
  expect(report.assumptions.basis).toBe("mixed-assumptions");
  expect(report.suffixes.right.effects).toEqual([]);
  expect(report.suffixes.right.frontier_refs.length).toBeGreaterThan(0);
  expect(report.suffixes.left.effects).toContainEqual(
    expect.objectContaining({
      point: expect.objectContaining({ address: fixture.addresses.increment }),
      operation: "increment",
    }),
  );
  expect(report.whole_game_rules_complete).toBe(false);
});

it("accepts authentic same-content paths while rejecting a different ROM, missing references, wrong operations and semantic tampering", async () => {
  const { fixture, parents } = await traces("held-a", [
      { buttons: 1, name: "left.nes" },
      { buttons: 0, name: "right.nes" },
      {
        buttons: 0,
        name: "different.nes",
        bytes: Buffer.concat([
          nesTraceGameplayCartridge().bytes,
          Buffer.from([0]),
        ]),
      },
    ]),
    [left, right, different] = parents as [Evidence, Evidence, Evidence],
    { report } = compare(left, right);
  expect(report.artifact.left_path).not.toBe(report.artifact.right_path);
  expect(report.artifact.sha256).toBe(left.subject!.digest.sha256);
  expect(
    compareCartridgeGameplayValidated({ left, right: different }),
  ).toMatchObject({
    ok: false,
    error: {
      _tag: "AnalysisInputError",
      operation: "compare_cartridge_gameplay",
      issues: [
        {
          path: ["right", "normalized_result", "artifact", "sha256"],
          reason: "invalid_value",
        },
      ],
    },
  });
  expect(
    compareCartridgeGameplayValidated({
      left,
      right: { kind: "retained-evidence", evidence_id: right.evidence_id },
    }),
  ).toMatchObject({ ok: false, error: { reason: "missing" } });
  expect(
    compareCartridgeGameplayValidated(
      {
        left,
        right: { kind: "retained-evidence", evidence_id: right.evidence_id },
      },
      () => left,
    ),
  ).toMatchObject({ ok: false, error: { reason: "identity_mismatch" } });
  const tampered = structuredClone(right);
  tampered.parameters = {
    ...tampered.parameters,
    path: "/changed-after-signing.nes",
  };
  expect(
    compareCartridgeGameplayValidated({ left, right: tampered }),
  ).toMatchObject({ ok: false, error: { _tag: "EvidenceIntegrityError" } });
  const original = nesCodeTraceReportSchema.parse(right.normalized_result),
    wrongOperation = createEvidence(
      {
        path: original.artifact.path,
        sha256: original.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      right.provider,
      {
        operation: "explore_nes_code",
        parameters: right.parameters,
        result: original,
      },
    );
  expect(
    compareCartridgeGameplayValidated({ left, right: wrongOperation }),
  ).toMatchObject({ ok: false, error: { reason: "wrong_operation" } });
  expect(original.artifact.bytes).toBe(fixture.bytes.length);
});

it("honors pre-cancellation and in-scan cancellation without publishing comparison Evidence or changing either original trace", async () => {
  const { parents } = await traces("held-a", [{ buttons: 1 }, { buttons: 0 }]),
    [left, right] = parents as [Evidence, Evidence],
    original = JSON.stringify(parents),
    before = new AbortController();
  before.abort(new Error("Comparison cancelled before admission"));
  expect(
    compareCartridgeGameplayValidated(
      { left, right },
      undefined,
      undefined,
      before.signal,
    ),
  ).toMatchObject({
    ok: false,
    error: {
      _tag: "AnalysisCancelledError",
      operation: "compare_cartridge_gameplay",
    },
  });
  const during = new AbortController();
  let paired = false;
  const result = compareCartridgeGameplayValidated(
    { left, right },
    undefined,
    {
      reserve(_bytes, phase) {
        if (phase === "gameplay-comparison-pair") {
          paired = true;
          during.abort(
            new Error(
              "Comparison cancelled while pairing original instructions",
            ),
          );
        }
      },
    },
    during.signal,
  );
  expect(paired).toBe(true);
  expect(result).toMatchObject({
    ok: false,
    error: {
      _tag: "AnalysisCancelledError",
      operation: "compare_cartridge_gameplay",
    },
  });
  expect(JSON.stringify(parents)).toBe(original);
});
