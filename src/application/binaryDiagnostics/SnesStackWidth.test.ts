import { expect, it } from "vitest";
import { basename } from "node:path";
import { verifyPackageSnesStackWidth } from "../../../scripts/verify-package-snes-stack-width.mjs";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";

type Graph = SnesCodeDiscovery;
type Mutation = (g: Graph) => void;
const operation = (
  g: Graph,
  address: number,
  flag: "m" | "x",
  byte: boolean,
) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === address &&
      s.context[flag] === byte,
  );
  if (s?.status !== "decoded")
    throw new Error("Missing literal width operation");
  return s;
};
const checkpoint = (g: Graph) => {
  const s = g.states.find(
    (s) => s.status === "mode-condition" && s.cause === "stack-width",
  );
  if (s?.status !== "mode-condition")
    throw new Error("Missing width checkpoint");
  return s;
};
const edits = (name: string): readonly Mutation[] => {
  if (name === "relative-pha")
    return [
      (g) => {
        checkpoint(g).flag = "x";
      },
      (g) => {
        checkpoint(g).cause = "instruction-width";
      },
      (g) => {
        checkpoint(g).source_bytes[0]!.value ^= 1;
      },
      (g) => {
        const s = checkpoint(g),
          b = structuredClone(s.source_bytes[0]!);
        b.cpu_address++;
        b.value = 0x68;
        s.source_bytes.push(b);
      },
      (g) => {
        checkpoint(g).facts_after.stack_height--;
      },
      (g) => {
        g.edges.find(
          (e) =>
            e.from_state === checkpoint(g).index && e.kind === "width-byte",
        )!.admission = "excluded";
      },
      (g) => {
        const bits = operation(g, 0x7e0900, "m", false).facts_after.sp_bits!;
        bits.value ^= bits.known_mask & -bits.known_mask;
      },
      (g) => {
        operation(g, 0x7e0900, "m", false).facts_after.sp_bits!.origin_state =
          0;
      },
      (g) => {
        g.stack_bytes.find(
          (b) => b.origin_state === operation(g, 0x7e0900, "m", false).index,
        )!.physical_address = 0x1f00;
      },
      (g) => {
        g.edges.find((e) => e.kind === "return")!.frame_index = null;
      },
    ];
  if (name === "pla")
    return [
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === 0,
        )!.frame_index = null;
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === null,
        )!.frame_index = 0;
      },
    ];
  if (name === "nmi")
    return [
      (g) => {
        g.edges.find((e) => e.kind === "return" && e.frame_index === 0)!
          .target_address!++;
      },
      (g) => {
        const state = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x7e0705,
        )!;
        g.edges.find(
          (e) => e.kind === "return" && e.from_state === state.index,
        )!.frame_index = 1;
      },
    ];
  if (name === "port-read")
    return [
      (g) => {
        const state = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "PLA" &&
            s.context.m === false,
        );
        if (state?.status !== "decoded")
          throw new Error("Missing word port read");
        state.facts_after.wram_address_low = 0;
      },
      (g) => {
        const states = g.states.filter(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "PLA",
          ),
          word = states.find((s) => s.context.m === false),
          byte = states.find((s) => s.context.m === true);
        if (word?.status !== "decoded" || byte?.status !== "decoded")
          throw new Error("Missing port alternatives");
        byte.data_reads.push(structuredClone(word.data_reads[1]!));
      },
    ];
  if (name === "hdma")
    return [
      (g) => {
        g.ram_writes.find((w) => w.ram_offset === 0xa00)!.value = 0x6b;
      },
    ];
  if (name === "physical-phx")
    return [
      (g) => {
        operation(g, 0x7e0900, "x", true).facts_after.x_value = 0x100;
      },
    ];
  if (name === "known-byte")
    return [
      (g) => {
        const s = operation(g, 0x7e0900, "m", true);
        s.context.m = null;
        s.instruction.context_before.m = null;
      },
    ];
  if (name === "prefetch")
    return [
      (g) => {
        checkpoint(g).facts_after.prefetch_index = null;
      },
      (g) => {
        operation(g, 0x7e0703, "m", true).facts.prefetch_index = null;
      },
    ];
  return [];
};

it("retains width-qualified RAM stack saves and matched caller returns through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-width-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesStackWidth(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 256) {
          if (typeof input.path !== "string")
            throw new Error("Missing literal path");
          const name = basename(input.path, ".smc").replace(
            "literal-stack-width-",
            "",
          );
          for (const edit of edits(name)) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, `${name}: mutation ${rejected + 1}`).toBe(
              false,
            );
            if (!parsed.success)
              expect(
                parsed.error.issues.every((i) => i.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 39, original_unchanged: true });
    expect(rejected).toBe(21);
  } finally {
    await service.close();
  }
});
