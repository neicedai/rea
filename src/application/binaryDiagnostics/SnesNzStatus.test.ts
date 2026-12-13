import { expect, it } from "vitest";
import { basename } from "node:path";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { verifyPackageSnesNzStatus } from "../../../scripts/verify-package-snes-nz-status.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const op = (g: SnesCodeDiscovery, mnemonic: string, last = false) => {
  const states = g.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    ),
    state = last ? states.at(-1) : states[0];
  if (state?.status !== "decoded") throw new Error("Missing " + mnemonic);
  return state;
};
const restored = (g: SnesCodeDiscovery) => {
  const state = g.states
    .filter(
      (state) =>
        state.status === "decoded" &&
        ["RTI", "PLP"].includes(state.instruction.mnemonic),
    )
    .at(-1);
  if (state?.status !== "decoded") throw new Error("Missing restore");
  return state.facts_after;
};
const nz = (g: SnesCodeDiscovery) => {
  const value = restored(g).condition_support;
  if (value === undefined) throw new Error("Missing N/Z support");
  return value;
};
const fakePair = (g: SnesCodeDiscovery, mnemonic = "TCD") => {
  restored(g).condition_support = {
    origin_state: op(g, mnemonic).index,
    allowed_mask: 0x15,
  };
};
const fakeValue = (g: SnesCodeDiscovery, live = false) => {
  const facts = live ? op(g, "INC").facts_after : restored(g);
  facts.condition_value = {
    register: "d",
    width: false,
    origin_state: op(g, live ? "INC" : "TCD").index,
    negative: true,
    zero: { known_mask: 65535, value: 0 },
  };
};
const second = (g: SnesCodeDiscovery) => {
  const branches = g.states.filter(
      (state) =>
        state.status === "decoded" &&
        ["BPL", "BMI", "BEQ", "BNE"].includes(state.instruction.mnemonic),
    ),
    state = branches[1];
  if (state?.status !== "decoded") throw new Error("Missing second branch");
  return state;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "nmi-zero-negative": [
    (g) => {
      delete restored(g).condition_support;
    },
    (g) => {
      nz(g).allowed_mask = 0x14;
    },
    (g) => {
      nz(g).origin_state++;
    },
    (g) => {
      restored(g).condition_support = {
        origin_state: op(g, "PLB", true).index,
        allowed_mask: 0x14,
      };
    },
    (g) => {
      fakeValue(g);
    },
    (g) => {
      restored(g).x_value = 0x80;
    },
    (g) => {
      const read = op(g, "RTI").data_reads[0];
      if (read?.source !== "ram" || read.write_index === null)
        throw new Error("Missing saved P");
      g.ram_writes[read.write_index]!.value = 0x30;
    },
    (g) => {
      restored(g).condition_flags.negative = false;
    },
  ],
  "sign-positive-nonzero": [
    (g) => {
      nz(g).allowed_mask = 0x15;
    },
    (g) => {
      restored(g).condition_flags.zero = false;
    },
  ],
  "compare-zero-negative": [
    (g) => {
      nz(g).origin_state = op(g, "TCD").index;
    },
    (g) => {
      nz(g).allowed_mask = 0x14;
    },
  ],
  "decimal-negative-zero": [
    (g) => {
      nz(g).origin_state = op(g, "TCD").index;
    },
    (g) => {
      nz(g).allowed_mask = 0x14;
    },
  ],
  "memory-zero-negative": [
    (g) => {
      nz(g).origin_state = op(g, "TCD").index;
    },
    (g) => {
      const write = g.ram_writes.find((write) => write.ram_offset === 0x900);
      if (write === undefined) throw new Error("Missing input write");
      write.value = 0;
    },
  ],
  "live-memory-zero-negative": [
    (g) => {
      delete op(g, "INC").facts_after.condition_support;
    },
    (g) => {
      fakeValue(g, true);
    },
    (g) => {
      op(g, "INC").facts_after.condition_support!.allowed_mask = 0x14;
    },
  ],
  "resaved-zero-negative": [
    (g) => {
      delete restored(g).condition_support;
    },
    (g) => {
      nz(g).origin_state = op(g, "PHP", true).index;
    },
    (g) => {
      op(g, "REP", true).facts_after.condition_support = {
        origin_state: op(g, "TCD").index,
        allowed_mask: 0x15,
      };
    },
    (g) => {
      const saved = g.stack_bytes.filter((byte) => byte.role === "status");
      if (saved.length !== 2) throw new Error("Missing status saves");
      saved[1]!.origin_state = saved[0]!.origin_state;
    },
  ],
  "independent-bit-zero-negative": [
    (g) => {
      fakePair(g, "BIT");
    },
    (g) => {
      fakePair(g);
    },
  ],
  "overwritten-interrupt-status": [
    (g) => {
      fakePair(g);
    },
    (g) => {
      const edge = g.edges.find(
        (edge) =>
          edge.kind === "return" && edge.from_state === op(g, "RTI").index,
      );
      if (edge === undefined) throw new Error("Missing raw RTI");
      edge.frame_index = 1;
    },
  ],
  "constructed-plain-status": [
    (g) => {
      fakePair(g, "PLP");
    },
    (g) => {
      const byte = g.stack_bytes.find(
        (byte) => byte.origin_state === op(g, "PHA", true).index,
      );
      if (byte === undefined) throw new Error("Missing raw status push");
      byte.role = "status";
    },
  ],
  "emulation-plain-status-unknown": [
    (g) => {
      restored(g).condition_support = {
        origin_state: op(g, "LDA", true).index,
        allowed_mask: 0x15,
      };
    },
    (g) => {
      const byte = g.stack_bytes.find(
        (byte) => byte.origin_state === op(g, "PHA", true).index,
      );
      if (byte === undefined) throw new Error("Missing raw unknown push");
      byte.role = "status";
    },
  ],
  "overwrite-n-after-zero": [
    (g) => {
      second(g).facts.condition_support = {
        origin_state: op(g, "TCD").index,
        allowed_mask: 0x15,
      };
    },
  ],
  "overwrite-z-after-negative": [
    (g) => {
      second(g).facts.condition_support = {
        origin_state: op(g, "TCD").index,
        allowed_mask: 0x15,
      };
    },
  ],
  "nmi-negative-zero": [
    (g) => {
      const edge = g.edges.find(
        (edge) =>
          edge.from_state === second(g).index && edge.kind === "branch-taken",
      );
      if (edge === undefined) throw new Error("Missing excluded branch");
      edge.admission = "followed";
    },
    (g) => {
      second(g).facts.condition_flags.zero = true;
    },
  ],
};
it("preserves N/Z support after every result carrier is lost without forging status, memory or return identity", async () => {
  const workspace = await createTestTempDirectory("rea-snes-nz-status-source-"),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesNzStatus(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-nz-status-",
            "",
          );
        if (!name.includes("-cut-"))
          for (const [index, edit] of (edits[name] ?? []).entries()) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(report.discovery);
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
      programs: 22,
      workflows: 32,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(35);
  } finally {
    await service.close();
  }
}, 120_000);
