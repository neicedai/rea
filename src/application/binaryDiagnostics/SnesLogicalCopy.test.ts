import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesLogicalCopy } from "../../../scripts/verify-package-snes-logical-copy.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

type Edit = (g: SnesCodeDiscovery) => void;
const decoded = (g: SnesCodeDiscovery, address: number) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  if (s?.status !== "decoded") throw new Error("Missing decoded state");
  return s;
};
const logical = (g: SnesCodeDiscovery) => {
  const first = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "XBA",
  );
  if (!first) throw new Error("Missing byte exchange");
  return decoded(g, first.address + 1);
};
const assignHigh = (g: SnesCodeDiscovery) => {
  const op = logical(g);
  op.facts_after.stack_pointer_copies ??= {
    a: null,
    x: null,
    y: null,
    d: null,
  };
  op.facts_after.stack_pointer_copies.a_high = {
    width: 16,
    offset: 0,
    origin_state: op.index,
    byte_swapped: true,
  };
};
const edits = (name: string): Edit[] => {
  if (name === "and-high-nmi")
    return [
      (g) => {
        delete logical(g).facts_after.stack_pointer_copies!.a_high;
      },
      (g) => {
        logical(g).facts_after.stack_pointer_copies!.a = {
          width: 16,
          offset: 0,
          origin_state: logical(g).index,
          byte_swapped: true,
        };
      },
      (g) => {
        logical(g).facts_after.stack_pointer_copies!.a_high!.offset = 1;
      },
      (g) => {
        logical(g).facts_after.stack_pointer_copies!.a_high!.origin_state--;
      },
      (g) => {
        Reflect.deleteProperty(
          logical(g).facts_after.stack_pointer_copies!.a_high!,
          "byte_swapped",
        );
      },
      (g) => {
        logical(g).facts_after.frame_index = 0;
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === 1,
        )!.frame_index = 0;
      },
      (g) => {
        const pull = g.states.findLast(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "PLA",
        );
        if (pull?.status !== "decoded") throw new Error("Missing pull");
        pull.facts_after.stack_pointer_copies!.a_high!.offset = 1;
      },
    ];
  if (name === "xor-high-nmi")
    return [
      (g) => {
        logical(g).facts_after.stack_pointer_copies!.a_high!.offset = 0;
      },
      (g) => {
        logical(g).facts_after.stack_pointer_copies!.a!.offset = 32768;
      },
      (g) => {
        Reflect.deleteProperty(
          logical(g).facts_after.stack_pointer_copies!.a!,
          "byte_swapped",
        );
      },
      (g) => {
        Reflect.deleteProperty(
          logical(g).facts_after.stack_pointer_copies!.a_high!,
          "byte_swapped",
        );
      },
      (g) => {
        logical(g).facts_after.stack_pointer_copies!.a = {
          width: 16,
          offset: 0,
          origin_state: logical(g).index,
          byte_swapped: true,
        };
      },
    ];
  if (name === "partial-and")
    return [
      (g) => {
        const read = logical(g).data_reads[1];
        if (read?.source !== "ram" || read.write_index === null)
          throw new Error("Missing operand witness");
        Object.assign(g.ram_writes[read.write_index]!.byte_facts!, {
          known_mask: 255,
          value: 255,
        });
      },
      (g) => {
        Reflect.deleteProperty(
          logical(g).facts_after.stack_pointer_copies!.a!,
          "byte_swapped",
        );
      },
      (g) => {
        logical(g).facts_after.stack_pointer_copies!.a!.offset = 1;
      },
    ];
  if (name === "variable-and" || name === "partial-xor")
    return [
      assignHigh,
      (g) => {
        logical(g).facts_after.stack_pointer_copies!.a = {
          width: 16,
          offset: 0,
          origin_state: logical(g).index,
          byte_swapped: true,
        };
      },
    ];
  if (["constant-and", "constant-unowned", "variable-xor"].includes(name))
    return [assignHigh];
  if (name === "or-high-irq")
    return [
      (g) => {
        logical(g).facts_after.stack_pointer_copies!.a_high!.offset = 128;
      },
      (g) => {
        Reflect.deleteProperty(
          logical(g).facts_after.stack_pointer_copies!.a_high!,
          "byte_swapped",
        );
      },
    ];
  return [];
};

it("preserves logical byte differences through RAM targets and interrupt returns without borrowing constants or unknown operands", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-logical-copy-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const result = await verifyPackageSnesLogicalCopy(async (command, input) => {
    expect(command).toBe("discover-snes-code");
    const result = await service.discover(input);
    if (!result.ok) throw result.error;
    const e = toolContract("discover_snes_code").outputSchema.parse(
      result.value,
    );
    if (input.max_work_items === 512)
      for (const edit of edits(
        basename(String(input.path), ".smc").replace(
          "literal-logical-copy-",
          "",
        ),
      )) {
        const changed = structuredClone(e.normalized_result);
        if (changed.discovery.status !== "derived")
          throw new Error("Missing graph");
        edit(changed.discovery);
        const parsed = snesCodeDiscoveryReportSchema.safeParse(changed);
        expect(parsed.success).toBe(false);
        if (!parsed.success)
          expect(
            parsed.error.issues.every((i) => i.code === "custom"),
            JSON.stringify(parsed.error.issues),
          ).toBe(true);
        rejected++;
      }
    return e;
  }, workspace);
  expect(result).toEqual({
    ok: true,
    programs: 23,
    workflows: 35,
    cutoff_workflows: 12,
    original_unchanged: true,
  });
  expect(rejected).toBe(25);
}, 60_000);
