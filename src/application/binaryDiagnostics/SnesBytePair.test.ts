import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesBytePair } from "../../../scripts/verify-package-snes-byte-pair.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

type Edit = (g: SnesCodeDiscovery) => void;
const instruction = (g: SnesCodeDiscovery, names: string[]) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address >= 0x7f0c00 &&
      s.address < 0x7f1000 &&
      names.includes(s.instruction.mnemonic),
  );
  if (s?.status !== "decoded") throw new Error("Missing RAM instruction");
  return s;
};
const operation = (g: SnesCodeDiscovery) =>
  instruction(g, ["AND", "ORA", "EOR"]);
const transfer = (g: SnesCodeDiscovery) => instruction(g, ["TCS", "TXS"]);
const forceWord = (g: SnesCodeDiscovery) => {
  const op = operation(g);
  op.facts_after.stack_pointer_copies ??= {
    a: null,
    x: null,
    y: null,
    d: null,
  };
  op.facts_after.stack_pointer_copies.a = {
    width: 16,
    offset: 128,
    origin_state: op.index,
  };
};
const resurrect = (g: SnesCodeDiscovery) => {
  Object.assign(transfer(g).facts_after, {
    stack_height: 6,
    stack_index: 5,
    frame_index: 1,
  });
};
const partialOperand = (g: SnesCodeDiscovery) => {
  const read = operation(g).data_reads[0];
  if (read?.source !== "ram" || read.write_index === null)
    throw new Error("Missing operand write");
  return g.ram_writes[read.write_index]!;
};
const edits: Record<string, readonly Edit[]> = {
  "word-eor-nmi": [
    (g) => {
      operation(g).facts_after.stack_pointer_copies!.a = null;
    },
    (g) => {
      Object.assign(operation(g).facts_after.stack_pointer_copies!.a!, {
        width: 8,
      });
    },
    (g) => {
      operation(g).facts_after.stack_pointer_copies!.a!.offset = 0;
    },
    (g) => {
      operation(g).facts_after.stack_pointer_copies!.a!.offset = 65408;
    },
    (g) => {
      Object.assign(operation(g).facts_after.stack_pointer_copies!.a!, {
        byte_swapped: true,
      });
    },
    (g) => {
      operation(g).facts_after.stack_pointer_copies!.a!.origin_state--;
    },
    (g) => {
      Object.assign(transfer(g).facts_after, {
        stack_height: 0,
        stack_index: null,
        frame_index: null,
      });
    },
    (g) => {
      g.edges.find(
        (e) => e.kind === "return" && e.frame_index === 1,
      )!.frame_index = 0;
    },
  ],
  "byte-eor-irq": [
    (g) => {
      operation(g).facts_after.stack_pointer_copies!.a!.offset = 129;
    },
    (g) => {
      transfer(g).facts_after.stack_index = 6;
    },
    (g) => {
      instruction(g, ["RTI"]).instruction.context_after.m = false;
    },
  ],
  "unknown-high": [
    forceWord,
    (g) => {
      const op = operation(g);
      op.facts_after.stack_pointer_copies!.a_high = {
        width: 16,
        offset: 0,
        origin_state: op.index,
      };
    },
  ],
  "ambiguous-carry": [
    forceWord,
    (g) => {
      operation(g).facts_after.stack_pointer_copies!.a_high!.offset = 128;
    },
    resurrect,
  ],
  unowned: [forceWord],
  constant: [forceWord],
  "partial-or": [
    (g) => {
      operation(g).facts_after.stack_pointer_copies!.a!.offset = 0;
    },
    (g) => {
      Object.assign(partialOperand(g).byte_facts!, {
        known_mask: 255,
        value: 128,
      });
    },
    (g) => {
      operation(g).data_reads[0]!.value = 128;
    },
  ],
  "outside-prefix": [
    resurrect,
    (g) => {
      operation(g).facts_after.stack_pointer_copies!.a!.offset = 128;
    },
  ],
  borrow: [
    (g) => {
      operation(g).facts_after.stack_pointer_copies!.a!.offset = 128;
    },
    (g) => {
      Object.assign(operation(g).facts_after.stack_pointer_copies!.a!, {
        width: 8,
        offset: 128,
      });
    },
  ],
};

it("combines proven byte differences for RAM stack unwinding and original NMI/IRQ returns without inventing a carry or frame", async () => {
  const workspace = await createTestTempDirectory("rea-snes-byte-pair-source-"),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const result = await verifyPackageSnesBytePair(async (command, input) => {
    expect(command).toBe("discover-snes-code");
    const result = await service.discover(input);
    if (!result.ok) throw result.error;
    const e = toolContract("discover_snes_code").outputSchema.parse(
      result.value,
    );
    const name = basename(String(input.path), ".smc").replace(
      "literal-byte-pair-",
      "",
    );
    if (input.max_work_items === 512)
      for (const edit of edits[name] ?? []) {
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
    programs: 19,
    workflows: 35,
    cutoff_workflows: 16,
    original_unchanged: true,
  });
  expect(rejected).toBe(25);
}, 60_000);
