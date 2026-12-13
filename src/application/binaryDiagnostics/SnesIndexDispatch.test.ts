import { expect, it } from "vitest";
import { basename } from "node:path";
import { verifyPackageSnesIndexDispatch } from "../../../scripts/verify-package-snes-index-dispatch.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const condition = (g: SnesCodeDiscovery) => {
  const s = g.states.find((s) => s.status === "index-value-condition");
  if (s?.status !== "index-value-condition")
    throw new Error("Missing numeric X checkpoint");
  return s;
};
const pointer = (g: SnesCodeDiscovery, x?: number) => {
  const p = g.indirect_pointers.find((p) => x === undefined || p.x_value === x);
  if (!p) throw new Error("Missing path-local pointer");
  return p;
};
const pointerByte = (g: SnesCodeDiscovery, x: number, index: number) => {
  const b = pointer(g, x).source_bytes[index];
  if (b?.source !== "ram") throw new Error("Missing actual RAM table byte");
  return b;
};
const operation = (g: SnesCodeDiscovery) => {
  const s = g.states[pointer(g).state_index];
  if (s?.status !== "decoded" && s?.status !== "stack-step")
    throw new Error("Missing indexed operation");
  return s;
};
const rti = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  if (s?.status !== "decoded") throw new Error("Missing actual RTI");
  return s;
};
const choice = (g: SnesCodeDiscovery, set = false) => {
  const e = g.edges.find(
    (e) =>
      e.from_state === condition(g).index &&
      e.kind === (set ? "index-bit-set" : "index-bit-clear"),
  );
  if (!e || e.to_state === null) throw new Error("Missing numeric X child");
  return { edge: e, state: g.states[e.to_state]! };
};
const returned = (g: SnesCodeDiscovery) => {
  const e = g.edges.find(
    (e) => e.from_state === rti(g).index && e.kind === "return",
  );
  if (!e) throw new Error("Missing interrupt return edge");
  return e;
};
const lateFetch = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "stack-step" && s.stack_action === "fetch-late",
  );
  if (s?.status !== "stack-step") throw new Error("Missing late operand read");
  return s;
};
const push = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "stack-step" && s.stack_action === "push",
  );
  if (s?.status !== "stack-step") throw new Error("Missing ordered call push");
  return s;
};
const edits: Record<string, ((g: SnesCodeDiscovery) => void)[]> = {
  "jsr-byte-nmi": [
    (g) => {
      condition(g).bit_index = 0;
    },
    (g) => {
      condition(g).facts.x_value = 0;
    },
    (g) => {
      condition(g).facts_after.sp_value = 0x1fe8;
    },
    (g) => {
      condition(g).source_bytes[0]!.value = 0xea;
    },
    (g) => {
      delete condition(g).facts.register_aliases;
    },
    (g) => {
      choice(g).edge.kind = "index-bit-set";
    },
    (g) => {
      condition(g).facts_after.condition_value = null;
    },
    (g) => {
      returned(g).frame_index = 0;
    },
  ],
  "jsr-word-irq": [
    (g) => {
      condition(g).bit_index = 1;
    },
    (g) => {
      condition(g).facts.register_byte_facts!.x_high!.known_mask = 255;
    },
    (g) => {
      choice(g, true).state.facts.x_value = 0;
    },
    (g) => {
      pointer(g, 0x100).base_address = 0x7e1202;
    },
    (g) => {
      rti(g).instruction.context_after.x = true;
    },
    (g) => {
      returned(g).stack_reads = [];
    },
  ],
  "jmp-byte-nmi": [
    (g) => {
      choice(g).edge.frame_index = 2;
    },
    (g) => {
      pointer(g).source_bytes[0]!.cpu_address = 0x7e1202;
    },
    (g) => {
      g.call_frames[2]!.call_state = operation(g).index;
    },
    (g) => {
      returned(g).target_address = 0x808a81;
    },
  ],
  "jmp-word-irq": [
    (g) => {
      condition(g).context.x = true;
    },
    (g) => {
      pointer(g, 0x100).x_value = 2;
    },
  ],
  "jsr-byte-constant-zero-control": [
    (g) => {
      pointer(g).x_value = 2;
    },
    (g) => {
      g.call_frames[2]!.parent_frame = 0;
    },
  ],
  "jsr-word-constant-high-control": [
    (g) => {
      operation(g).facts.x_value = 0;
    },
    (g) => {
      pointer(g).source_bytes[1]!.value = 12;
    },
  ],
  "jsr-byte-unknown-second-pointer": [
    (g) => {
      pointer(g, 2).target_address = 0x7e0d00;
    },
    (g) => {
      pointer(g, 2).source_bytes[1]!.value = 13;
    },
    (g) => {
      pointerByte(g, 2, 1).write_index = pointerByte(g, 0, 1).write_index;
    },
    (g) => {
      pointer(g, 0).source_bytes[1]!.value = null;
    },
  ],
  "jmp-word-unknown-first-pointer": [
    (g) => {
      pointer(g, 0).target_address = 0x7e0c00;
    },
    (g) => {
      pointer(g, 0x100).source_bytes[0]!.cpu_address = 0x7e1200;
    },
  ],
  "jsr-byte-table-wrap": [
    (g) => {
      pointer(g, 0).base_address = 0x7efffe;
    },
    (g) => {
      pointer(g, 0).source_bytes[1]!.cpu_address = 0x7f0000;
    },
    (g) => {
      pointer(g, 2).source_bytes[0]!.cpu_address = 0x7f0001;
    },
  ],
  "jsr-byte-table-wrap-constant-control": [
    (g) => {
      pointer(g).target_address = 0x7f0d00;
    },
  ],
  "staged-jsr-late-high-nmi": [
    (g) => {
      condition(g).facts_after.stack_bus_cursor = structuredClone(
        push(g).facts.stack_bus_cursor,
      );
    },
    (g) => {
      lateFetch(g).source_bytes[0]!.value = 0x12;
    },
    (g) => {
      const byte = lateFetch(g).source_bytes[0],
        opcode = condition(g).source_bytes[0];
      if (
        !byte ||
        !("source" in byte) ||
        byte.source !== "ram" ||
        !opcode ||
        !("source" in opcode) ||
        opcode.source !== "ram"
      )
        throw new Error("Missing staged RAM sources");
      byte.write_index = opcode.write_index;
    },
    (g) => {
      g.ram_writes[push(g).ram_writes[0]!]!.value = 0x12;
    },
    (g) => {
      pointer(g, 0).base_address = 0x7e1200;
    },
    (g) => {
      pointer(g, 2).source_bytes[1]!.cpu_address = 0x7e1203;
    },
    (g) => {
      rti(g).data_reads[0]!.cpu_address = 0x1fe9;
    },
    (g) => {
      rti(g).instruction.context_after.m = true;
    },
  ],
  "staged-jsr-late-high-constant-control": [
    (g) => {
      lateFetch(g).source_bytes[0]!.cpu_address = 0x7e1fe8;
    },
    (g) => {
      returned(g).frame_index = 2;
    },
  ],
  "held-mdma-jsr-nmi": [
    (g) => {
      condition(g).source_bytes[0]!.value = 0xdb;
    },
    (g) => {
      condition(g).facts.prefetch_index = null;
    },
    (g) => {
      operation(g).facts.prefetch_index = null;
    },
    (g) => {
      g.prefetches[0]!.byte.value = 0xdb;
    },
    (g) => {
      g.prefetches[0]!.origin_state = condition(g).index;
    },
    (g) => {
      const s = g.states.find((s) => s.status === "dma-transfer");
      if (s?.status !== "dma-transfer") throw new Error("Missing DMA");
      g.ram_writes[s.ram_writes[0]!]!.value = 0xfc;
    },
  ],
  "held-mdma-jsr-constant-control": [
    (g) => {
      const s = operation(g);
      if (s.status !== "decoded") throw new Error("Missing held call");
      s.instruction.source_bytes[0]!.value = 0xdb;
    },
    (g) => {
      returned(g).target_address = 0x808000;
    },
  ],
  "unbounded-word-budget-control": [
    (g) => {
      g.termination = "queue-exhausted";
    },
    (g) => {
      g.coverage.index_states = 1;
    },
    (g) => {
      condition(g).bit_index = 15;
    },
    (g) => {
      choice(g).state.facts.x_value = 0;
    },
    (g) => {
      choice(g).edge.admission = "unresolved";
    },
    (g) => {
      condition(g).facts_after.frame_index = null;
    },
  ],
};
it("discovers path-local indexed RAM dispatch while retaining staged bus order, pending work and original interrupt returns", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-index-dispatch-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesIndexDispatch(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-index-dispatch-",
            "",
          );
        if (!name.includes("-cut-"))
          for (const [index, edit] of (edits[name] ?? []).entries()) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing indexed dispatch graph");
            edit(report.discovery);
            expect(report).not.toEqual(evidence.normalized_result);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, `${name} edit ${index}`).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 15,
      workflows: 31,
      cutoff_workflows: 16,
      original_unchanged: true,
    });
    expect(rejected).toBe(58);
  } finally {
    await service.close();
  }
}, 180_000);
