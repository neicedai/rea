import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesRelativeStack } from "../../../scripts/verify-package-snes-relative-stack.mjs";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";

const at = (g: SnesCodeDiscovery, address: number) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error("Missing literal relative-stack state");
  return state;
};
type Mutation = (g: SnesCodeDiscovery) => void;
const mutations = (name: string): readonly Mutation[] => {
  if (name === "pea")
    return [
      (g) => {
        at(g, 0x808008).facts_after.stack_height = 0;
      },
      (g) => {
        at(g, 0x808008).facts_after.sp_value = 0x10c;
        at(g, 0x808008).facts_after.sp_bits = null;
      },
      (g) => {
        g.stack_bytes[0]!.physical_address = 0x10e;
      },
      (g) => {
        g.stack_bytes[0]!.value = 0x81;
      },
    ];
  if (name === "jsl")
    return [
      (g) => {
        at(g, 0x808008).facts_after.frame_index = null;
      },
      (g) => {
        g.call_frames[0]!.kind = "rts";
      },
      (g) => {
        g.edges.find((e) => e.kind === "return")!.frame_index = null;
      },
    ];
  if (name === "nmi")
    return [
      (g) => {
        at(g, 0x708).facts_after.d_value = null;
      },
      (g) => {
        at(g, 0x708).facts_after.frame_index = null;
      },
      (g) => {
        g.edges.find(
          (e) => e.from_state === at(g, 0x709).index && e.kind === "return",
        )!.target_address!++;
      },
    ];
  if (name === "pull-cross")
    return [
      (g) => {
        at(g, 0x808009).facts_after.d_value = 0x3120;
      },
    ];
  if (name === "retired")
    return [
      (g) => {
        g.edges.find((e) => e.kind === "return")!.frame_index = 0;
      },
    ];
  if (name === "table-alias")
    return [
      (g) => {
        g.indirect_pointers[0]!.target_address = 0x800900;
      },
      (g) => {
        const byte = g.indirect_pointers[0]!.source_bytes[0]!;
        const writer = g.ram_writes.find((w) => w.ram_offset === 0x12d)!;
        if (byte.source !== "ram")
          throw new Error("Missing stale RAM pointer control");
        byte.value = writer.value;
        byte.write_index = writer.index;
      },
    ];
  if (name === "long-alias")
    return [
      (g) => {
        g.frontiers[0]!.reason = "unmapped-source";
      },
      (g) => {
        g.frontiers[0]!.address++;
      },
      (g) => {
        g.frontiers[0]!.source_bytes.pop();
      },
      (g) => {
        g.frontiers.push(structuredClone(g.frontiers[0]!));
      },
      (g) => {
        g.frontiers.pop();
      },
      (g) => {
        g.frontiers[0]!.message = "Unrelated decode failure";
      },
    ];
  return [];
};

type AfterState = Extract<
  SnesCodeDiscovery["states"][number],
  { facts_after: unknown }
>;
const afterStates = (g: SnesCodeDiscovery) =>
  g.states.filter((s): s is AfterState => "facts_after" in s);
const domainState = (g: SnesCodeDiscovery, width?: 8 | 16) => {
  const state = afterStates(g).find(
    (s) =>
      s.facts_after.sp_domain !== null &&
      (width === undefined || s.facts_after.sp_domain.width === width),
  );
  if (state === undefined) throw new Error("Missing correlated SP state");
  return state;
};
const domainMutations = (name: string): readonly Mutation[] => {
  if (name === "repeated")
    return [
      (g) => {
        domainState(g).facts_after.sp_domain = null;
      },
      (g) => {
        domainState(g).facts_after.sp_domain!.origin_state =
          g.states.length - 1;
      },
      (g) => {
        g.states[0]!.facts.sp_domain = {
          width: 8,
          known_mask: 0xfe,
          offset: 0xeb,
          span: 0,
          origin_state: 0,
        };
        g.states[0]!.facts.sp_bits = {
          known_mask: 0xf8,
          value: 0xe8,
          origin_state: 0,
        };
      },
    ];
  if (name === "domain-join")
    return [
      (g) => {
        const calls = afterStates(g).filter(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "JSL",
        );
        const original = calls[0]!.facts.sp_domain!;
        calls[0]!.facts.sp_domain = {
          ...calls[1]!.facts.sp_domain!,
          origin_state: original.origin_state,
        };
      },
      (g) => {
        domainState(g).facts_after.sp_domain = null;
      },
    ];
  if (name === "spread")
    return [
      (g) => {
        const xce = afterStates(g).find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "XCE",
        )!;
        xce.facts_after.sp_domain = {
          width: 8,
          known_mask: 8,
          offset: 9,
          span: 5,
          origin_state: xce.index,
        };
      },
      (g) => {
        const domain = domainState(g, 16).facts_after.sp_domain!;
        domain.width = 8;
        domain.known_mask = domain.known_mask & 255 || 1;
        domain.offset &= 255;
        domain.span &= 255;
      },
      (g) => {
        domainState(g, 16).facts_after.sp_domain = null;
      },
    ];
  if (name === "spread-stale")
    return [
      (g) => {
        const byte = g.indirect_pointers[0]!.source_bytes[0]!;
        const writer = g.ram_writes.find((w) => w.ram_offset === 0x106)!;
        if (byte.source !== "ram")
          throw new Error("Missing stale pointer byte");
        byte.value = writer.value;
        byte.write_index = writer.index;
      },
    ];
  const status =
    name === "nmi-domain"
      ? "interrupt-entry"
      : name === "dma-domain"
        ? "dma-transfer"
        : name === "hdma-domain"
          ? "hdma-step"
          : null;
  return status === null
    ? []
    : [
        (g) => {
          const state = afterStates(g).find(
            (s) => s.status === status && s.facts_after.sp_domain !== null,
          );
          if (state === undefined)
            throw new Error("Missing SP-preserving state");
          state.facts_after.sp_domain = null;
        },
      ];
};

it("qualifies partial-SP native-style operations and RAM interrupt prologues via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-relative-stack-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesRelativeStack(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 256) {
          if (typeof input.path !== "string")
            throw new Error("Missing ROM path");
          const name = basename(input.path, ".smc").replace(
            "literal-relative-stack-",
            "",
          );
          for (const edit of [...mutations(name), ...domainMutations(name)]) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing native relative-stack graph");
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
    ).toMatchObject({ ok: true, workflows: 57, original_unchanged: true });
    expect(rejected).toBe(32);
  } finally {
    await service.close();
  }
});
