import { join } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesCallInterleave } from "../../../scripts/verify-package-snes-call-interleave.mjs";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";

type Mutation = (graph: SnesCodeDiscovery) => void;
const call = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "stack-step" && s.stack_result?.kind === "call",
  );
  if (s?.status !== "stack-step" || s.stack_instruction === null)
    throw new Error("Missing staged call");
  return s;
};
const frame = (g: SnesCodeDiscovery) =>
  g.call_frames[call(g).facts_after.frame_index!]!;
const mutations = (
  input: Record<string, unknown>,
  workspace: string,
): readonly Mutation[] => {
  if (input.max_work_items !== 256) return [];
  const named = (name: string) =>
    input.path === join(workspace, `literal-call-interleave-${name}.smc`);
  if (named("jsl-zero"))
    return [
      (g) => {
        frame(g).sp_before!--;
      },
      (g) => {
        g.stack_bytes[frame(g).stack_indices[0]!]!.physical_address!--;
      },
      (g) => {
        g.stack_bytes[frame(g).stack_indices[0]!]!.origin_state = call(g).index;
      },
      (g) => {
        call(g).stack_instruction!.source_bytes[1]!.value = 3;
      },
      (g) => {
        const late = g.states.find(
          (s) => s.status === "stack-step" && s.stack_action === "fetch-late",
        );
        if (late?.status === "stack-step") {
          const b = late.source_bytes[0]!;
          if ("source" in b && b.source === "ram")
            b.write_index = g.ram_writes.find(
              (w) => w.ram_offset === 0x503 && w.value === 0x80,
            )!.index;
        }
      },
      (g) => {
        const push = g.states.find(
          (s) => s.status === "stack-step" && s.stack_action === "push",
        );
        if (push?.status === "stack-step") push.ram_writes = [];
      },
      (g) => {
        g.edges.find(
          (e) => e.from_state === call(g).index && e.kind === "call",
        )!.frame_index = null;
      },
      (g) => {
        g.call_frames = [];
        g.stack_bytes = [];
        for (const s of g.states)
          for (const f of [
            s.facts,
            ...("facts_after" in s ? [s.facts_after] : []),
          ]) {
            f.frame_index = null;
            f.stack_index = null;
            f.stack_height = 0;
          }
        for (const e of g.edges) {
          e.frame_index = null;
          e.stack_reads = [];
        }
      },
    ];
  if (named("indexed-first"))
    return [
      (g) => {
        const b = g.indirect_pointers[0]!.source_bytes[1]!;
        if (b.source === "ram")
          b.write_index = g.ram_writes.find(
            (w) => w.ram_offset === 0x501 && w.value === 0,
          )!.index;
      },
      (g) => {
        call(g).stack_instruction!.source_bytes[2]!.value = 6;
      },
      (g) => {
        frame(g).stack_indices.reverse();
      },
      (g) => {
        const result = call(g).stack_result;
        if (result?.kind === "call") result.target_address!++;
      },
    ];
  if (named("emulation-wrap"))
    return [
      (g) => {
        g.edges.find((e) => e.kind === "return")!.frame_index = 0;
      },
      (g) => {
        frame(g).sp_after = 0xfd;
      },
    ];
  if (named("nmi"))
    return [
      (g) => {
        frame(g).parent_frame = null;
      },
      (g) => {
        g.stack_bytes[frame(g).stack_indices[0]!]!.parent_index = null;
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        )!;
        g.edges.find(
          (e) => e.from_state === s.index && e.kind === "return",
        )!.frame_index = frame(g).index;
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        )!;
        g.edges.find((e) => e.from_state === s.index && e.kind === "return")!
          .target_address!++;
      },
    ];
  if (named("nonreturning"))
    return [
      (g) => {
        const state = call(g).index;
        g.edges = g.edges.filter(
          (e) => e.from_state !== state || e.kind !== "call-continuation",
        );
        g.edges.forEach((e, index) => {
          e.index = index;
        });
        g.frontiers = g.frontiers.filter(
          (f) => f.state_index !== state || f.reason !== "call-return-context",
        );
        g.coverage.unresolved_edges--;
      },
      (g) => {
        frame(g).model = "opaque-emulation";
      },
    ];
  return [];
};

it("follows aliased late RAM call bytes and protected returns via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-call-interleave-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesCallInterleave(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const checked = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        for (const edit of mutations(input, workspace)) {
          const forged = structuredClone(checked.normalized_result);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing interleaved call graph");
          edit(forged.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(
            parsed.success,
            `${String(input.path)}: interleave mutation ${rejected + 1}`,
          ).toBe(false);
          if (!parsed.success)
            expect(
              parsed.error.issues.every((i) => i.code === "custom"),
              JSON.stringify(parsed.error.issues),
            ).toBe(true);
          rejected++;
        }
        return checked;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 25, original_unchanged: true });
    expect(rejected).toBe(20);
  } finally {
    await service.close();
  }
});
