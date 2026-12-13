import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesDiscovery } from "../../../scripts/verify-package-snes-discovery.mjs";
import { verifyPackageSnesControlFlow } from "../../../scripts/verify-package-snes-control-flow.mjs";
import { verifyPackageSnesRam } from "../../../scripts/verify-package-snes-ram.mjs";
import { verifyPackageSnesData } from "../../../scripts/verify-package-snes-data.mjs";
import { verifyPackageSnesRamCode } from "../../../scripts/verify-package-snes-ram-code.mjs";
import { verifyPackageSnesWramPort } from "../../../scripts/verify-package-snes-wram-port.mjs";
import { verifyPackageSnesDma } from "../../../scripts/verify-package-snes-dma.mjs";
import { verifyPackageSnesHdma } from "../../../scripts/verify-package-snes-hdma.mjs";
import { verifyPackageSnesInterrupts } from "../../../scripts/verify-package-snes-interrupts.mjs";
import { verifyPackageSnesSoftwareInterrupts } from "../../../scripts/verify-package-snes-software-interrupts.mjs";
import { verifyPackageSnesBitOperations } from "../../../scripts/verify-package-snes-bit-operations.mjs";
import { verifyPackageSnesArithmetic } from "../../../scripts/verify-package-snes-arithmetic.mjs";
import { verifyPackageSnesConditions } from "../../../scripts/verify-package-snes-conditions.mjs";
import { verifyPackageSnesStatus } from "../../../scripts/verify-package-snes-status.mjs";
import { verifyPackageSnesStackReturns } from "../../../scripts/verify-package-snes-stack-returns.mjs";
import { verifyPackageSnesRamStack } from "../../../scripts/verify-package-snes-ram-stack.mjs";
import { verifyPackageSnesStatusFlow } from "../../../scripts/verify-package-snes-status-flow.mjs";
import { verifyPackageSnesRegisterStatus } from "../../../scripts/verify-package-snes-register-status.mjs";
import { verifyPackageSnesKnownBits } from "../../../scripts/verify-package-snes-known-bits.mjs";
import { verifyPackageSnesDecimalBits } from "../../../scripts/verify-package-snes-decimal-bits.mjs";
import { verifyPackageSnesBinaryFlags } from "../../../scripts/verify-package-snes-binary-flags.mjs";
import { verifyPackageSnesValuePredicate } from "../../../scripts/verify-package-snes-value-predicate.mjs";
import { verifyPackageSnesLiveWidth } from "../../../scripts/verify-package-snes-live-width.mjs";
import { verifyPackageSnesMode } from "../../../scripts/verify-package-snes-mode.mjs";
import { verifyPackageSnesStackPointer } from "../../../scripts/verify-package-snes-stack-pointer.mjs";
import { verifyPackageSnesBlockMove } from "../../../scripts/verify-package-snes-block-move.mjs";
import { verifyPackageSnesPointerReads } from "../../../scripts/verify-package-snes-pointer-reads.mjs";
import { verifyPackageSnesPortFootprint } from "../../../scripts/verify-package-snes-port-footprint.mjs";
import { verifyPackageSnesIrqCondition } from "../../../scripts/verify-package-snes-irq-condition.mjs";
import { verifyPackageSnesECondition } from "../../../scripts/verify-package-snes-e-condition.mjs";
import { verifyPackageSnesWidthCondition } from "../../../scripts/verify-package-snes-width-condition.mjs";
import { snesCartridgeFixture } from "../../../scripts/verify-package-snes-fixture.mjs";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { AnalysisCancelledError } from "../../domain/analysisErrorCore.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
  type SnesCodeDiscoveryReport,
} from "../../domain/snesCodeDiscovery.js";
import { verifyPackageSnesApuIo } from "../../../scripts/verify-package-snes-apu-io.mjs";
import { verifyPackageSnesDataFootprint } from "../../../scripts/verify-package-snes-data-footprint.mjs";
import { verifyPackageSnesBlockFootprint } from "../../../scripts/verify-package-snes-block-footprint.mjs";
import { verifyPackageSnesStackWindow } from "../../../scripts/verify-package-snes-stack-window.mjs";
import { verifyPackageSnesReturnBanks } from "../../../scripts/verify-package-snes-return-banks.mjs";
import { verifyPackageSnesCallProof } from "../../../scripts/verify-package-snes-call-proof.mjs";
import { verifyPackageSnesWriteFootprint } from "../../../scripts/verify-package-snes-write-footprint.mjs";
import { verifyPackageSnesAddressRegisters } from "../../../scripts/verify-package-snes-address-registers.mjs";
import { verifyPackageSnesPortDomains } from "../../../scripts/verify-package-snes-port-domains.mjs";
import { verifyPackageSnesWriteOrder } from "../../../scripts/verify-package-snes-write-order.mjs";
import { verifyPackageSnesOperandModes } from "../../../scripts/verify-package-snes-operand-modes.mjs";
import { verifyPackageSnesValueReuse } from "../../../scripts/verify-package-snes-value-reuse.mjs";
import { verifyPackageSnesControlOutcomes } from "../../../scripts/verify-package-snes-control-outcomes.mjs";
import { verifyPackageSnesPrefetch } from "../../../scripts/verify-package-snes-prefetch.mjs";
import { verifyPackageSnesStackDma } from "../../../scripts/verify-package-snes-stack-dma.mjs";
import { verifyPackageSnesStackBus } from "../../../scripts/verify-package-snes-stack-bus.mjs";
import { verifyPackageSnesDmaGrace } from "../../../scripts/verify-package-snes-dma-grace.mjs";
import { verifyPackageSnesCallPrefix } from "../../../scripts/verify-package-snes-call-prefix.mjs";
import { verifyPackageSnesStackFootprint } from "../../../scripts/verify-package-snes-stack-footprint.mjs";

/** Mutate genuine retained reports; structural errors cannot stand in for semantic rejection. */
const checkInterruptBoundaries = (
  report: SnesCodeDiscoveryReport,
  phase: "returned" | "pending" | "unbacked",
): number => {
  let checked = 0;
  const entry = (g: SnesCodeDiscovery) => {
    const found = g.states.find((state) =>
      state.status === "interrupt-entry"
        ? phase !== "unbacked" || state.interrupt_frame === null
        : state.status === "decoded" &&
          state.software_interrupt !== null &&
          (phase !== "unbacked" ||
            state.software_interrupt.interrupt_frame === null),
    );
    if (found?.status !== "interrupt-entry" && found?.status !== "decoded")
      throw new Error("Missing literal interrupt entry");
    return found;
  };
  const rti = (g: SnesCodeDiscovery) => {
    const found = g.states.find(
      (state) =>
        state.status === "decoded" &&
        state.instruction.mnemonic === "RTI" &&
        (phase !== "unbacked" ||
          g.edges.some(
            (edge) =>
              edge.from_state === state.index &&
              edge.admission === "unresolved",
          )),
    );
    if (found?.status !== "decoded") throw new Error("Missing literal RTI");
    return found;
  };
  const frontier = (g: SnesCodeDiscovery, source: number) => {
    const found = g.frontiers.find(
      (f) => f.state_index === source && f.reason === "return-target",
    );
    if (found === undefined) throw new Error("Missing literal return boundary");
    return found;
  };
  const reject = (edit: (g: SnesCodeDiscovery) => void) => {
    const forged = structuredClone(report);
    if (forged.discovery.status !== "derived")
      throw new Error("Missing interrupt graph");
    edit(forged.discovery);
    const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.every((issue) => issue.code === "custom"),
        JSON.stringify(parsed.error.issues),
      ).toBe(true);
    checked++;
  };
  const append = (
    g: SnesCodeDiscovery,
    source: ReturnType<typeof entry>,
    reason: "interrupt-target" | "return-target",
  ) =>
    g.frontiers.push({
      state_index: source.index,
      address: source.address,
      reason,
      message: "Invented interrupt boundary",
      source_bytes:
        source.status === "decoded" ? source.instruction.source_bytes : [],
    });
  if (phase === "returned") {
    for (const reason of ["interrupt-target", "return-target"] as const)
      reject((g) => append(g, entry(g), reason));
    reject((g) => append(g, rti(g), "return-target"));
    reject((g) => {
      g.edges.find(
        (edge) =>
          edge.from_state === entry(g).index && edge.kind === "interrupt",
      )!.reason = "Invented entry failure";
    });
    for (const reason of ["interrupt-target", "return-target"] as const)
      reject((g) => {
        const stop = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "STP",
        );
        if (stop?.status !== "decoded") throw new Error("Missing literal stop");
        append(g, stop, reason);
      });
    return checked;
  }
  reject((g) => {
    const source = entry(g);
    frontier(g, source.index).message = "Invented RTI failure";
    g.edges.find(
      (edge) =>
        edge.from_state === source.index &&
        edge.kind === "interrupt-continuation",
    )!.reason = "Invented RTI failure";
  });
  if (phase === "unbacked") {
    reject((g) => {
      frontier(g, rti(g).index).source_bytes = [];
    });
    reject((g) => {
      g.frontiers = g.frontiers.filter((f) => f !== frontier(g, rti(g).index));
    });
    reject((g) => g.frontiers.push(structuredClone(frontier(g, rti(g).index))));
    return checked;
  }
  reject((g) => {
    g.frontiers = g.frontiers.filter((f) => f !== frontier(g, entry(g).index));
  });
  reject((g) => g.frontiers.push(structuredClone(frontier(g, entry(g).index))));
  if (report.discovery.status !== "derived")
    throw new Error("Missing interrupt graph");
  if (entry(report.discovery).status === "interrupt-entry")
    reject((g) => {
      const source = entry(g);
      const byte = source.data_reads[0];
      if (byte?.source !== "rom") throw new Error("Missing literal dummy read");
      frontier(g, source.index).source_bytes = [
        {
          cpu_address: byte.cpu_address,
          file_offset: byte.file_offset,
          value: byte.value,
        },
      ];
    });
  else {
    reject((g) => {
      frontier(g, entry(g).index).source_bytes = [];
    });
    reject((g) => {
      frontier(g, entry(g).index).source_bytes.reverse();
    });
  }
  return checked;
};

it("retains disjoint RAM through partial-SP push footprints via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-footprint-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesStackFootprint(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const checked = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        for (const edit of stackFootprintMutations(input, workspace)) {
          const forged = structuredClone(checked.normalized_result);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing stack footprint graph");
          edit(forged.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(
            parsed.success,
            `${String(input.path)}: footprint mutation ${rejected + 1}`,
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
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
    expect(rejected).toBe(16);
  } finally {
    await service.close();
  }
});

it("retains RAM calls across disjoint prefix stack writes through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-call-prefix-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesCallPrefix(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const checked = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        for (const edit of callPrefixMutations(input, workspace)) {
          const forged = structuredClone(checked.normalized_result);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing call-prefix graph");
          edit(forged.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(
            parsed.success,
            `${String(input.path)}: prefix mutation ${rejected + 1}`,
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
    ).toMatchObject({ ok: true, workflows: 38, original_unchanged: true });
    expect(rejected).toBe(24);
  } finally {
    await service.close();
  }
});

it("continues ordinary trailing writes before DMA through RAM calls and interrupts", async () => {
  const workspace = await createTestTempDirectory("rea-snes-dma-grace-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesDmaGrace(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const checked = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        for (const edit of dmaGraceMutations(input, workspace)) {
          const forged = structuredClone(checked.normalized_result);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing DMA grace graph");
          edit(forged.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(
            parsed.success,
            `${String(input.path)}: semantic mutation ${rejected + 1}`,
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
    ).toMatchObject({ ok: true, workflows: 39, original_unchanged: true });
    expect(rejected).toBe(22);
  } finally {
    await service.close();
  }
});

it("tracks retained CPU opcodes through MDMA, interrupts, modes and RAM returns", async () => {
  const workspace = await createTestTempDirectory("rea-snes-prefetch-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesPrefetch(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const checked = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        for (const edit of instructionPrefetchMutations(input, workspace)) {
          const forged = structuredClone(checked.normalized_result);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing prefetch graph");
          edit(forged.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(parsed.success).toBe(false);
          if (!parsed.success)
            expect(
              parsed.error.issues.every((issue) => issue.code === "custom"),
              JSON.stringify(parsed.error.issues),
            ).toBe(true);
          rejected++;
        }
        return checked;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 40, original_unchanged: true });
    expect(rejected).toBe(48);
  } finally {
    await service.close();
  }
});

type SnesGraphMutation = (graph: SnesCodeDiscovery) => void;
const stackFootprintState = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) =>
      (s.status === "decoded" || s.status === "interrupt-entry") &&
      s.ram_invalidations.length > 0,
  );
  if (state?.status !== "decoded" && state?.status !== "interrupt-entry")
    throw new Error("Missing partial-SP footprint");
  return state;
};
const stackFootprintMutations = (
  input: Record<string, unknown>,
  workspace: string,
): readonly SnesGraphMutation[] => {
  if (input.max_work_items !== 256) return [];
  const named = (name: string) =>
    input.path === join(workspace, `literal-stack-footprint-${name}.smc`);
  if (named("php"))
    return [
      (g) => {
        stackFootprintState(g).ram_invalidations = [];
      },
      (g) => {
        const f = stackFootprintState(g).ram_invalidations[0]!;
        if ("start" in f) f.start++;
      },
      (g) => {
        stackFootprintState(g).ram_invalidations[0]!.write_position = 1;
      },
      (g) => {
        stackFootprintState(g).facts_after.wram_address_mid = null;
      },
      (g) => {
        stackFootprintState(g).facts_after.sp_bits = null;
      },
      (g) => {
        stackFootprintState(g).ram_writes.push(g.ram_writes[0]!.index);
      },
    ];
  if (named("sparse-word"))
    return [
      (g) => {
        const f = stackFootprintState(g).ram_invalidations[0]!;
        if ("domain" in f) f.domain.offset += 16;
      },
      (g) => {
        const f = stackFootprintState(g).ram_invalidations[0]!;
        if ("domain" in f) f.domain.known_mask ^= 16;
      },
    ];
  if (named("mixed-jsr")) {
    const native = (g: SnesCodeDiscovery) => {
      const s = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "JSR" &&
          s.context.e === false,
      );
      if (s?.status !== "decoded")
        throw new Error("Missing qualified native JSR");
      return s;
    };
    return [
      (g) => {
        native(g).facts_after.sp_value = 0x1fe;
      },
      (g) => {
        const s = native(g);
        g.ram_writes[s.ram_writes[0]!]!.value = 0x81;
      },
      (g) => {
        native(g).ram_writes = [];
      },
    ];
  }
  if (named("sparse-call"))
    return [
      (g) => {
        prefixInstruction(g).ram_invalidations = [];
      },
      (g) => {
        const s = prefixInstruction(g);
        g.edges.find(
          (e) => e.from_state === s.index && e.kind === "call",
        )!.target_address = 0x80a001;
      },
    ];
  if (named("nmi-handler"))
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        )!;
        g.edges.find(
          (e) => e.from_state === s.index && e.kind === "return",
        )!.frame_index = g.call_frames[0]!.index;
      },
    ];
  if (named("nmi-partial-entry"))
    return [
      (g) => {
        stackFootprintState(g).ram_invalidations = [];
      },
      (g) => {
        stackFootprintState(g).facts_after.sp_bits = null;
      },
    ];
  return [];
};
const prefixInstruction = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.instruction.flow.kind === "call" &&
      "source" in s.instruction.source_bytes[0]! &&
      s.instruction.source_bytes[0]!.source === "ram",
  );
  if (state?.status !== "decoded") throw new Error("Missing RAM prefix call");
  return state;
};
const callPrefixMutations = (
  input: Record<string, unknown>,
  workspace: string,
): readonly SnesGraphMutation[] => {
  if (input.max_work_items !== 256) return [];
  const named = (name: string) =>
    input.path === join(workspace, `literal-call-prefix-${name}.smc`);
  if (named("apu"))
    return [
      (g) => {
        prefixInstruction(g).other_writes[0]!.value = 0;
      },
      (g) => {
        prefixInstruction(g).other_writes[0]!.cpu_address = 0x2180;
      },
      (g) => {
        prefixInstruction(g).other_writes[0]!.source = {
          kind: "register",
          register: "a",
          part: "low",
        };
      },
      (g) => {
        prefixInstruction(g).other_writes.pop();
      },
      (g) => {
        g.edges.find(
          (e) =>
            e.from_state === prefixInstruction(g).index && e.kind === "call",
        )!.target_address = 0x7e0701;
      },
      (g) => {
        g.edges = g.edges.filter(
          (e) =>
            e.from_state !== prefixInstruction(g).index ||
            e.kind !== "call-continuation",
        );
      },
      (g) => {
        const b = prefixInstruction(g).instruction.source_bytes.at(-1)!;
        if ("source" in b && b.source === "ram") b.ram_offset++;
      },
    ];
  if (named("port-domain"))
    return [
      (g) => {
        prefixInstruction(g).facts.wram_address_domain = null;
      },
      (g) => {
        prefixInstruction(g).io_writes[0]!.value = 0x80;
      },
      (g) => {
        prefixInstruction(g).ram_invalidations = [];
      },
      (g) => {
        const s = prefixInstruction(g);
        s.facts_after.wram_address_domain = s.facts.wram_address_domain;
      },
    ];
  if (named("indexed-port-retarget"))
    return [
      (g) => {
        g.indirect_pointers[0]!.target_address = 0x7e0700;
      },
      (g) => {
        const b = g.indirect_pointers[0]!.source_bytes[0]!;
        if (b.source === "ram")
          b.write_index = g.ram_writes.find(
            (w) => w.ram_offset === 0x605,
          )!.index;
      },
      (g) => {
        prefixInstruction(g).io_writes[1]!.ram_write_index = null;
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x7e0702,
        );
        if (s?.status === "decoded") {
          const b = s.data_reads[0]!;
          if (b.source === "wram-port") b.ram_offset = 0x607;
        }
      },
    ];
  if (named("hdma-qualified"))
    return [
      (g) => {
        prefixInstruction(g).hdma_writes[0]!.value = 0;
      },
      (g) => {
        prefixInstruction(g).facts.hdma_schedule = null;
      },
    ];
  if (named("mdma-zero"))
    return [
      (g) => {
        g.dma_triggers[0]!.write.value = 1;
      },
      (g) => {
        prefixInstruction(g).facts_after.dma_pending_trigger = 0;
      },
    ];
  if (named("port-alias"))
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "frontier" && s.address === 0x7e0500,
        );
        if (s?.status === "frontier") s.reason = "unmapped-source";
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "frontier" && s.address === 0x7e0500,
        );
        if (s?.status === "frontier") s.facts.wram_address_mid = 9;
      },
    ];
  if (named("rom-ignored"))
    return [
      (g) => {
        prefixInstruction(g).other_writes[0]!.admission = "unmodeled";
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x7e0700,
        );
        if (s?.status === "decoded") s.data_reads[0]!.value = 3;
      },
    ];
  if (named("nmi"))
    return [
      (g) => {
        const e = g.edges.find(
          (e) => e.kind === "return" && e.frame_index === 0,
        );
        if (e === undefined)
          throw new Error("Missing original interrupt return");
        e.frame_index = null;
      },
    ];
  return [];
};
const dmaGraceTrigger = (g: SnesCodeDiscovery) =>
  g.dma_triggers.find((t) => t.grace_write !== null && t.write.value !== 0)!;
const dmaGraceState = (g: SnesCodeDiscovery) => {
  const state = g.states[dmaGraceTrigger(g).state_index];
  if (state?.status !== "decoded")
    throw new Error("Missing DMA write instruction");
  return state;
};
const dmaGraceCoreMutations: readonly SnesGraphMutation[] = [
  (g) => {
    dmaGraceTrigger(g).grace_write!.cpu_address++;
  },
  (g) => {
    dmaGraceTrigger(g).grace_write!.value = 1;
  },
  (g) => {
    dmaGraceTrigger(g).grace_write!.source = {
      kind: "register",
      register: "a",
      part: "low",
    };
  },
  (g) => {
    dmaGraceTrigger(g).grace_write!.definite = false;
  },
  (g) => {
    dmaGraceTrigger(g).grace_write!.byte_index = 0;
  },
  (g) => {
    dmaGraceTrigger(g).grace_write = null;
  },
  (g) => {
    dmaGraceState(g).hdma_writes = [];
  },
  (g) => {
    dmaGraceState(g).hdma_writes[0]!.value = 1;
  },
  (g) => {
    dmaGraceState(g).facts_after.hdma_enable = 1;
  },
  (g) => {
    dmaGraceState(g).facts_after.dma_cursor = null;
  },
  (g) => {
    dmaGraceState(g).facts_after.dma_pending_trigger = 0;
  },
  (g) => {
    g.states.find((s) => s.status === "dma-transfer")!.facts.hdma_enable = null;
  },
  (g) => {
    const state = g.states.find(
      (s) => s.status === "decoded" && s.address === 0x7e0508,
    );
    if (state?.status === "decoded")
      state.instruction.source_bytes[0]!.value = 0xdb;
  },
  (g) => {
    dmaGraceTrigger(g).write.byte_index = 1;
  },
];
const dmaGraceMutations = (
  input: Record<string, unknown>,
  workspace: string,
): readonly SnesGraphMutation[] => {
  if (input.max_work_items !== 512) return [];
  const named = (name: string) =>
    input.path === join(workspace, `literal-dma-grace-${name}.smc`);
  if (named("absolute")) return dmaGraceCoreMutations;
  if (named("unknown-long"))
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "mode-condition" && s.cause === "register-width",
        );
        if (s?.status !== "mode-condition")
          throw new Error("Missing TXA width checkpoint");
        s.cause = "instruction-width";
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "mode-condition" && s.cause === "register-width",
        );
        if (s?.status !== "mode-condition")
          throw new Error("Missing TXA width checkpoint");
        s.flag = "x";
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "mode-condition" && s.cause === "register-width",
        );
        if (s?.status !== "mode-condition")
          throw new Error("Missing TXA width checkpoint");
        s.source_bytes.pop();
      },
    ];
  if (named("rmw-word"))
    return [
      (g) => {
        dmaGraceTrigger(g).grace_write!.byte_index = 1;
      },
    ];
  if (named("rmw-byte"))
    return [
      (g) => {
        g.dma_triggers[0]!.grace_write = {
          cpu_address: 0x420a,
          value: 255,
          definite: true,
          byte_index: 0,
          source: { kind: "read-modify-write", read_indices: [0] },
        };
      },
    ];
  if (named("irq"))
    return [
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "interrupt-entry" && s.interrupt_outcome === "entered",
        );
        if (s?.status === "interrupt-entry") s.data_reads[0]!.value = 0xdb;
      },
    ];
  if (named("hdma"))
    return [
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "JSL" &&
            s.address === 0x7e0508,
        );
        if (s?.status === "decoded") {
          const b = s.instruction.source_bytes[2]!;
          if ("source" in b && b.source === "ram")
            b.write_index = g.ram_writes.find(
              (w) =>
                w.ram_offset === b.ram_offset &&
                g.states[w.state_index]?.status === "dma-transfer",
            )!.index;
        }
      },
    ];
  if (named("unknown-mask"))
    return [
      (g) => {
        dmaGraceTrigger(g).grace_write!.value = 1;
      },
    ];
  return [];
};
const instructionPrefetchState = (g: SnesCodeDiscovery) => {
  const state = g.states.find((s) => s.status === "dma-prefetch");
  if (state?.status !== "dma-prefetch")
    throw new Error("Missing boundary read");
  return state;
};
const instructionPrefetchConsumer = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.facts.prefetch_index !== null,
  );
  if (state?.status !== "decoded") throw new Error("Missing opcode consumer");
  return state;
};
const instructionPrefetchCoreMutations: readonly SnesGraphMutation[] = [
  (g) => {
    g.prefetches[0]!.byte.value = 0xdb;
  },
  (g) => {
    g.prefetches[0]!.origin_state++;
  },
  (g) => {
    const byte = g.prefetches[0]!.byte;
    if (byte.source === "ram")
      byte.write_index = g.ram_writes.find(
        (w) =>
          w.ram_offset === 0x505 &&
          g.states[w.state_index]?.status === "dma-transfer",
      )!.index;
  },
  (g) => {
    instructionPrefetchConsumer(g).instruction.source_bytes[0]!.value = 0xdb;
  },
  (g) => {
    instructionPrefetchConsumer(g).facts_after.prefetch_index = 0;
  },
  (g) => {
    instructionPrefetchState(g).facts_after.prefetch_index = null;
  },
  (g) => {
    const byte = instructionPrefetchState(g).data_reads[0]!;
    if (byte.cpu_address === null)
      throw new Error("Expected addressed prefetch");
    byte.cpu_address++;
  },
  (g) => {
    const state = g.states.find(
      (s) => s.status === "decoded" && s.dma_triggers.length > 0,
    );
    if (state?.status === "decoded")
      state.facts_after.dma_pending_trigger = null;
  },
  (g) => {
    instructionPrefetchState(g).trigger_index++;
  },
  (g) => {
    instructionPrefetchState(g).facts_after.dma_cursor = null;
  },
  (g) => {
    g.states.find((s) => s.status === "dma-transfer")!.facts.prefetch_index =
      null;
  },
  (g) => {
    const state = g.states.find((s) => s.status === "dma-transfer");
    if (state?.status === "dma-transfer")
      state.facts_after.prefetch_index = null;
  },
  (g) => {
    instructionPrefetchConsumer(g).instruction.source_bytes[2]!.value = 6;
  },
  (g) => {
    instructionPrefetchConsumer(g).facts.prefetch_index = 999;
  },
  (g) => {
    g.prefetches.push(structuredClone(g.prefetches[0]!));
  },
];
const instructionPrefetchMutations = (
  input: Record<string, unknown>,
  workspace: string,
): readonly SnesGraphMutation[] => {
  if (input.max_work_items !== 512) return [];
  const named = (name: string) =>
    input.path === join(workspace, `literal-prefetch-${name}.smc`);
  if (named("sta-absolute")) return instructionPrefetchCoreMutations;
  const modes = {
    "unknown-m-memory": { cause: "operand-width", flag: "m" },
    "unknown-m-accumulator": { cause: "accumulator-width", flag: "m" },
    "unknown-m-transfer": { cause: "register-width", flag: "m" },
    "unknown-x-index": { cause: "index-width", flag: "x" },
    "unknown-e-direct-page": { cause: "direct-page", flag: "e" },
    "unknown-d-arithmetic": { cause: "decimal-mode", flag: "d" },
    "unknown-c-arithmetic": { cause: "carry-input", flag: "c" },
    "unknown-c-exchange": { cause: "xce", flag: "c" },
    "unknown-e-stack-pointer": { cause: "stack-mode", flag: "e" },
    "unknown-e-stack-push": { cause: "stack-mode", flag: "e" },
    "unknown-e-status-mask": { cause: "status-mask", flag: "e" },
  } as const;
  const mode = Object.entries(modes).find(([name]) => named(name))?.[1];
  if (mode)
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "mode-condition" && s.cause === mode.cause,
        );
        if (s?.status !== "mode-condition")
          throw new Error("Missing held operand checkpoint");
        s.facts_after.prefetch_index = null;
      },
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.address === g.prefetches[0]!.byte.cpu_address &&
            (mode.flag === "d"
              ? s.facts.decimal_mode
              : s.context[mode.flag]) === false,
        );
        if (s?.status !== "decoded")
          throw new Error("Missing held mode consumer");
        s.facts.prefetch_index = null;
      },
    ];
  if (named("unknown-opcode"))
    return [
      (g) => {
        const state = g.states.find(
          (s) => s.status === "frontier" && s.reason === "prefetch-source",
        );
        if (state?.status === "frontier") state.reason = "unmapped-source";
      },
      (g) => {
        g.states.find(
          (s) => s.status === "frontier" && s.reason === "prefetch-source",
        )!.facts.prefetch_index = null;
      },
    ];
  if (named("irq-conditional"))
    return [
      (g) => {
        const state = g.states.find(
          (s) =>
            s.status === "interrupt-entry" && s.interrupt_outcome === "entered",
        );
        if (state?.status === "interrupt-entry")
          state.data_reads.unshift(structuredClone(g.prefetches[0]!.byte));
      },
      (g) => {
        const state = g.states.find(
          (s) =>
            s.status === "interrupt-entry" && s.interrupt_outcome === "masked",
        );
        if (state?.status === "interrupt-entry")
          state.facts_after.prefetch_index = null;
      },
      (g) => {
        const state = g.states.find(
          (s) =>
            s.status === "interrupt-entry" &&
            s.interrupt_outcome === "conditional",
        );
        if (state?.status === "interrupt-entry")
          state.facts_after.prefetch_index = null;
      },
    ];
  if (named("cached-rti"))
    return [
      (g) => {
        instructionPrefetchConsumer(g).facts_after.prefetch_index = 0;
      },
    ];
  if (named("unknown-m-immediate"))
    return [
      (g) => {
        const state = g.states.find((s) => s.status === "mode-condition");
        if (state?.status === "mode-condition")
          state.facts_after.prefetch_index = null;
      },
    ];
  if (named("hdma-operands"))
    return [
      (g) => {
        const state = g.states.find((s) => s.status === "hdma-step");
        if (state?.status === "hdma-step")
          state.facts_after.prefetch_index = null;
      },
    ];
  if (named("port-dummy-once"))
    return [
      (g) => {
        const state = g.states.find((s) => s.status === "interrupt-entry");
        if (state?.status === "interrupt-entry")
          state.facts_after.wram_address_low = 3;
      },
    ];
  if (named("mvn-idle") || named("zero-enable"))
    return [
      (g) => {
        const state = g.states.find(
          (s) => s.status === "decoded" && s.dma_triggers.length > 0,
        );
        if (state?.status === "decoded")
          state.facts_after.dma_pending_trigger = 0;
      },
    ];
  return [];
};

const stackDmaPhase = (graph: SnesCodeDiscovery, action: string) => {
  const state = graph.states.find(
    (s) => s.status === "stack-step" && s.stack_action === action,
  );
  if (state?.status !== "stack-step")
    throw new Error("Missing stack DMA phase");
  return state;
};
const stackDmaEntryMutations: readonly SnesGraphMutation[] = [
  (g) => {
    g.stack_bus_cursors[0]!.parent_index = 0;
  },
  (g) => {
    g.stack_bus_cursors[1]!.operation_state++;
  },
  (g) => {
    g.stack_bus_cursors[2]!.push_index = 4;
  },
  (g) => {
    stackDmaPhase(g, "start-nmi").facts_after.interrupt_event_index = 0;
  },
  (g) => {
    stackDmaPhase(g, "dummy").data_reads = [];
  },
  (g) => {
    const byte = stackDmaPhase(g, "dummy").data_reads[0]!;
    if (byte.cpu_address === null)
      throw new Error("Expected addressed dummy read");
    byte.cpu_address++;
  },
  (g) => {
    stackDmaPhase(g, "push").facts_after.sp_value = 0x420b;
  },
  (g) => {
    stackDmaPhase(g, "push").facts_after.stack_bus_cursor = null;
  },
  (g) => {
    stackDmaPhase(g, "control").data_reads.reverse();
  },
  (g) => {
    stackDmaPhase(g, "control").facts_after.interrupt_disable = false;
  },
  (g) => {
    stackDmaPhase(g, "control").facts_after.decimal_mode = true;
  },
  (g) => {
    const result = stackDmaPhase(g, "control").stack_result;
    if (result?.kind === "interrupt" && result.handler_address !== null)
      result.handler_address++;
  },
  (g) => {
    g.dma_triggers[0]!.write.value = 0;
  },
  (g) => {
    const edge = g.edges.find(
      (e) => e.from_state === stackDmaPhase(g, "push").index,
    )!;
    edge.target_address = (edge.target_address ?? 0) + 1;
  },
  (g) => {
    g.frontiers.push({
      state_index: stackDmaPhase(g, "dummy").index,
      address: 0x808000,
      reason: "stack-source",
      message: "Invented missing source",
      source_bytes: [],
    });
  },
  (g) => {
    g.frontiers = [];
  },
  (g) => {
    g.frontiers.push(structuredClone(g.frontiers[0]!));
  },
  (g) => {
    stackDmaPhase(g, "start-nmi").facts.sp_value = 0x420a;
  },
  (g) => {
    g.stack_bus_cursors[2]!.queued_dma_trigger = null;
  },
  (g) => {
    g.edges.find((e) => e.kind === "dma-start")!.from_state = stackDmaPhase(
      g,
      "push",
    ).index;
  },
];
const stackDmaMutationsFor = (
  input: Record<string, unknown>,
  workspace: string,
): readonly SnesGraphMutation[] => {
  const named = (name: string) =>
    input.path === join(workspace, `literal-stack-dma-${name}.smc`);
  if (named("nmi") && input.max_work_items === 320)
    return stackDmaEntryMutations;
  if (named("late-ram-bank"))
    return [
      (g) => {
        stackDmaPhase(g, "fetch-late").source_bytes[0]!.value = 0x80;
      },
      (g) => {
        const instruction = stackDmaPhase(g, "control").stack_instruction!;
        instruction.source_bytes[0] = structuredClone(
          instruction.source_bytes[3]!,
        );
      },
      (g) => {
        g.stack_bus_cursors
          .find((c) => c.phase === "control")!
          .source_bytes.reverse();
      },
    ];
  if (named("post-dma-indexed-table"))
    return [
      (g) => {
        g.indirect_pointers[0]!.source_bytes.reverse();
      },
      (g) => {
        g.indirect_pointers[0]!.ram_version = null;
      },
    ];
  if (named("nmi-status-enable"))
    return [
      (g) => {
        g.stack_bus_cursors.find(
          (c) => c.vector_low !== null,
        )!.vector_low!.value = 1;
      },
      (g) => {
        stackDmaPhase(g, "vector-low").data_reads = [];
      },
    ];
  if (named("pre-dma-indexed-high"))
    return [
      (g) => {
        stackDmaPhase(g, "fetch-late").source_bytes[0]!.value = 7;
      },
    ];
  if (named("callee-prefetch-unavailable"))
    return [
      (g) => {
        const write = g.ram_writes.find(
          (w) =>
            w.ram_offset === 0x400 &&
            g.states[w.state_index]?.status === "dma-transfer",
        )!;
        stackDmaPhase(g, "fetch-next").data_reads[0] = {
          source: "ram",
          cpu_address: 0x7e0400,
          ram_offset: 0x400,
          value: 0x6b,
          write_index: write.index,
        };
      },
    ];
  if (named("prefetch-opcode-changed"))
    return [
      (g) => {
        g.prefetches[0]!.byte.value = 0xdb;
      },
    ];
  if (named("late-ram-unavailable"))
    return [
      (g) => {
        stackDmaPhase(g, "fetch-late").stack_fetch_failure!.message =
          "Invented missing byte";
      },
    ];
  if (named("pre-dma-indexed-unavailable"))
    return [
      (g) => {
        g.stack_bus_cursors.find(
          (c) => c.failed_fetch !== null,
        )!.failed_fetch!.message = "Invented cached failure";
      },
    ];
  return [];
};

const verifyStackDmaCancellation = async (
  capacityInput: Record<string, unknown>,
): Promise<void> => {
  const provider = new SnesCartridgeProvider(),
    controller = new AbortController();
  let captures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancelling = new SnesCodeDiscoveryService({
    identity: provider.identity,
    close: () => provider.close(),
    inspect: (input, options) => provider.inspect(input, options),
    captureRom: async (input, options) => {
      const result = await provider.captureRom(input, options);
      if (result.ok) {
        captures++;
        timer = setTimeout(() => controller.abort(), 50);
      }
      return result;
    },
  });
  try {
    expect(
      await cancelling.discover(
        { ...capacityInput, max_work_items: 50000 },
        { signal: controller.signal },
      ),
    ).toMatchObject({ ok: false, error: { _tag: "AnalysisCancelledError" } });
    expect(captures).toBe(1);
  } finally {
    clearTimeout(timer);
    await cancelling.close();
  }
};

it("resumes literal stack DMA phases through RAM calls and verifies their temporal provenance", async () => {
  const workspace = await createTestTempDirectory("rea-snes-stack-dma-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  let capacityInput: Record<string, unknown> | undefined;
  try {
    expect(
      await verifyPackageSnesStackDma(async (_command, input) => {
        if (input.path === join(workspace, "literal-stack-dma-capacity.smc"))
          capacityInput = structuredClone(input);
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const checked = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        for (const edit of stackDmaMutationsFor(input, workspace)) {
          const forged = structuredClone(checked.normalized_result);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing stack DMA graph");
          edit(forged.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(parsed.success).toBe(false);
          if (!parsed.success)
            expect(
              parsed.error.issues.every((issue) => issue.code === "custom"),
              JSON.stringify(parsed.error.issues),
            ).toBe(true);
          rejected++;
        }
        return checked;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 47, original_unchanged: true });
    expect(rejected).toBe(32);
    if (capacityInput === undefined)
      throw new Error("Missing literal stack DMA capacity input");
    await verifyStackDmaCancellation(capacityInput);
  } finally {
    await service.close();
  }
});

it("retains literal unowned stack bus effects and known-zero MDMA controls through native capture", async () => {
  const workspace = await createTestTempDirectory("rea-snes-stack-bus-matrix-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesStackBus(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const checked = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        const reject = (edit: (g: SnesCodeDiscovery) => void) => {
          const forged = structuredClone(checked.normalized_result);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing stack bus graph");
          edit(forged.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(parsed.success).toBe(false);
          if (!parsed.success)
            expect(
              parsed.error.issues.every((issue) => issue.code === "custom"),
              JSON.stringify(parsed.error.issues),
            ).toBe(true);
          rejected++;
        };
        const entry = (g: SnesCodeDiscovery) => {
          const state = g.states.find((s) => s.status === "interrupt-entry");
          if (state?.status !== "interrupt-entry")
            throw new Error("Missing literal stack bus entry");
          return state;
        };
        const named = (name: string) =>
          input.path === join(workspace, `literal-stack-bus-${name}.smc`);
        if (named("rom-nmi")) {
          reject((g) => {
            entry(g).other_writes = [];
          });
          reject((g) => {
            entry(g).other_writes.at(-1)!.value = 0;
          });
          reject((g) => {
            entry(g).other_writes[0]!.admission = "unmodeled";
          });
          reject((g) => {
            entry(g).interrupt_frame = 0;
          });
        }
        if (named("wrap-nmi")) {
          reject((g) => {
            g.ram_writes[entry(g).ram_writes[0]!]!.source = {
              kind: "stack",
              stack_index: 0,
            };
          });
          reject((g) => {
            entry(g).ram_writes = [];
          });
        }
        if (named("port-nmi")) {
          reject((g) => {
            entry(g).io_writes[3]!.byte_index = 2;
          });
          reject((g) => {
            entry(g).io_writes.reverse();
          });
          reject((g) => {
            g.ram_writes[entry(g).ram_writes[0]!]!.source = { kind: "unknown" };
          });
        }
        return checked;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 25, original_unchanged: true });
    expect(rejected).toBe(9);
  } finally {
    await service.close();
  }
});

const literalControlState = (g: SnesCodeDiscovery, address = 0x808000) => {
  const found = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  if (found?.status !== "decoded")
    throw new Error("Missing literal control source");
  return found;
};
const literalControlEdge = (g: SnesCodeDiscovery) =>
  g.edges.find((e) => e.from_state === literalControlState(g).index)!;
const retargetLiteralControl = (g: SnesCodeDiscovery) => {
  const target = literalControlState(g, 0x808100);
  const edge = literalControlEdge(g);
  edge.target_address = target.address;
  edge.to_state = target.index;
};

it("authenticates ordinary control outcomes and qualified WAI boundaries through native capture", async () => {
  const workspace = await createTestTempDirectory("rea-snes-control-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesControlOutcomes(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (report.discovery.status !== "derived")
          throw new Error("Missing control graph");
        const reject = (edit: (g: SnesCodeDiscovery) => void) => {
          const forged = structuredClone(report);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing control graph");
          edit(forged.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(parsed.success).toBe(false);
          if (!parsed.success)
            expect(
              parsed.error.issues.every((issue) => issue.code === "custom"),
              JSON.stringify(parsed.error.issues),
            ).toBe(true);
          rejected++;
        };
        const named = (name: string) =>
          input.path === join(workspace, `literal-control-${name}.smc`);
        const remove = (g: SnesCodeDiscovery) => {
          g.edges = g.edges
            .filter((e) => e.from_state !== literalControlState(g).index)
            .map((e, index) => ({ ...e, index }));
        };
        if (named("stop"))
          reject((g) => {
            const from = literalControlState(g),
              to = literalControlState(g, 0x808100);
            g.edges.push({
              index: g.edges.length,
              from_state: from.index,
              to_state: to.index,
              target_address: to.address,
              kind: "fallthrough",
              admission: "followed",
              reason: null,
              frame_index: null,
              pointer_index: null,
              stack_reads: [],
            });
          });
        if (named("fallthrough")) {
          reject(retargetLiteralControl);
          reject(remove);
          reject((g) => {
            g.edges.push({ ...literalControlEdge(g), index: g.edges.length });
          });
          reject((g) => {
            literalControlEdge(g).frame_index = 0;
          });
        }
        if (named("direct-jump")) {
          reject(retargetLiteralControl);
          reject(remove);
          reject((g) => {
            literalControlEdge(g).kind = "fallthrough";
          });
        }
        if (named("short-pointer")) {
          reject((g) => {
            literalControlEdge(g).pointer_index = null;
          });
          reject((g) => {
            literalControlEdge(g).pointer_index = null;
            retargetLiteralControl(g);
          });
        }
        if (named("unknown-index"))
          reject((g) => {
            const from = g.states.find(
              (s) =>
                s.status === "index-value-condition" && s.address === 0x808000,
            );
            if (from?.status !== "index-value-condition")
              throw new Error("Missing numeric index checkpoint");
            const to = literalControlState(g, 0x808100);
            const e = g.edges.find((item) => item.from_state === from.index)!;
            e.kind = "jump";
            e.target_address = to.address;
            e.to_state = to.index;
          });
        if (named("unknown-pointer"))
          reject((g) => {
            const e = literalControlEdge(g);
            retargetLiteralControl(g);
            e.admission = "followed";
            e.reason = null;
            e.pointer_index = null;
            g.frontiers = g.frontiers.filter(
              (f) =>
                !(
                  f.state_index === literalControlState(g).index &&
                  f.reason === "indirect-target"
                ),
            );
            g.coverage.unresolved_edges--;
          });
        if (named("wai-unqualified")) {
          reject((g) => {
            literalControlEdge(g).target_address = 0x808001;
          });
          reject((g) => {
            literalControlEdge(g).frame_index = 0;
          });
          reject((g) => {
            g.frontiers = g.frontiers.filter((f) => f.reason !== "wait-resume");
          });
          reject((g) => {
            g.frontiers.push(
              structuredClone(
                g.frontiers.find((f) => f.reason === "wait-resume")!,
              ),
            );
          });
          reject((g) => {
            g.frontiers.find((f) => f.reason === "wait-resume")!.message =
              "Invented wake boundary";
          });
          reject((g) => {
            g.frontiers.find((f) => f.reason === "wait-resume")!.source_bytes =
              [];
          });
        }
        if (named("wai-nmi-native"))
          reject((g) => {
            g.edges.find(
              (e) => e.from_state === literalControlState(g, 0x80a000).index,
            )!.frame_index = 0;
          });
        return result.value;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 20, original_unchanged: true });
    expect(rejected).toBe(19);
  } finally {
    await service.close();
  }
});

it("converges repeated partial RAM values without merging stack-byte ownership", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-value-reuse-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checked = 0;
  try {
    expect(
      await verifyPackageSnesValueReuse(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (report.discovery.status !== "derived")
          throw new Error("Missing reuse graph");
        const reject = (
          index: number,
          edit: (
            graph: SnesCodeDiscovery,
            state: Extract<
              SnesCodeDiscovery["states"][number],
              { status: "decoded" }
            >,
          ) => void,
        ) => {
          const forged = structuredClone(report);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing reuse graph");
          const state = forged.discovery.states[index];
          if (state?.status !== "decoded")
            throw new Error("Missing reuse state");
          edit(forged.discovery, state);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(parsed.success).toBe(false);
          if (!parsed.success)
            expect(
              parsed.error.issues.every((issue) => issue.code === "custom"),
              JSON.stringify(parsed.error.issues),
            ).toBe(true);
          checked++;
        };
        const graph = report.discovery;
        if (
          input.path ===
          join(workspace, "literal-value-reuse-nmi-byte-loop.smc")
        ) {
          const store = graph.states.find(
            (s) =>
              s.status === "decoded" &&
              s.address >= 0x9000 &&
              s.instruction.mnemonic === "STA" &&
              s.facts.ram_version === s.facts_after.ram_version,
          );
          if (store?.status !== "decoded")
            throw new Error("Missing stable physical writer");
          reject(store.index, (_g, s) => {
            s.ram_writes = [];
          });
          reject(store.index, (_g, s) => {
            s.facts_after.ram_version = null;
          });
          reject(store.index, (g, s) => {
            const b = g.ram_writes[s.ram_writes[0]!]!.byte_facts!;
            b.known_mask = 0x3f;
            b.value = 0x2b;
          });
        }
        if (
          input.path === join(workspace, "literal-value-reuse-rmw-loop.smc")
        ) {
          const states = graph.states.filter(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "TRB",
          );
          const before = states[0],
            after = states[1];
          if (before?.status !== "decoded" || after?.status !== "decoded")
            throw new Error("Missing repeated partial RMW");
          reject(after.index, (_g, s) => {
            const b = s.data_reads[0]!;
            if (b.source !== "ram") throw new Error("Missing partial RAM read");
            b.write_index = before.ram_writes[0]!;
          });
        }
        if (
          input.path ===
          join(workspace, "literal-value-reuse-partial-stack.smc")
        ) {
          const pulls = graph.states.filter(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "PLA",
          );
          const before = pulls[0],
            after = pulls[1];
          if (before?.status !== "decoded" || after?.status !== "decoded")
            throw new Error("Missing separate stack pushes");
          reject(after.index, (g, s) => {
            const b = s.data_reads[0]!;
            if (b.source !== "ram" || s.facts.stack_index === null)
              throw new Error("Missing partial stack read");
            const push =
              g.states[g.stack_bytes[s.facts.stack_index]!.origin_state];
            if (push?.status !== "decoded")
              throw new Error("Missing physical push");
            b.write_index = push.ram_writes[0]!;
          });
          reject(after.index, (g, s) => {
            if (s.facts.stack_index === null)
              throw new Error("Missing protected byte");
            const push =
              g.states[g.stack_bytes[s.facts.stack_index]!.origin_state];
            if (push?.status !== "decoded")
              throw new Error("Missing physical push");
            const source = g.ram_writes[push.ram_writes[0]!]!.source;
            if (source.kind !== "stack")
              throw new Error("Missing push identity");
            source.stack_index = before.facts.stack_index!;
          });
          reject(after.index, (_g, s) => {
            s.facts_after.stack_index = null;
            s.facts_after.stack_height = 0;
            s.facts_after.frame_index = null;
          });
        }
        if (
          input.path === join(workspace, "literal-value-reuse-stack-alias.smc")
        ) {
          const pull = graph.states.find(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "PLA",
          );
          if (pull?.status !== "decoded")
            throw new Error("Missing retired stack read");
          reject(pull.index, (g, s) => {
            const b = s.data_reads[0]!;
            if (b.source !== "ram" || b.write_index === null)
              throw new Error("Missing retained value witness");
            const source = g.ram_writes[b.write_index]!.source;
            if (source.kind !== "stack")
              throw new Error("Missing value-only stack witness");
            s.facts_after.stack_index = source.stack_index;
            s.facts_after.stack_height = 1;
          });
        }
        return result.value;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 26, original_unchanged: true });
    expect(checked).toBe(8);
  } finally {
    await service.close();
  }
});

it("uses the operand's own width and native-only high bytes through interrupt RAM calls", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-operand-modes-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checked = 0;
  try {
    expect(
      await verifyPackageSnesOperandModes(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (report.discovery.status !== "derived")
          throw new Error("Missing operand graph");
        const reject = (
          index: number,
          edit: (
            graph: SnesCodeDiscovery,
            state: Extract<
              SnesCodeDiscovery["states"][number],
              { status: "decoded" }
            >,
          ) => void,
        ) => {
          const forged = structuredClone(report);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing operand graph");
          const state = forged.discovery.states[index];
          if (state?.status !== "decoded")
            throw new Error("Missing operand state");
          edit(forged.discovery, state);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(parsed.success).toBe(false);
          if (!parsed.success)
            expect(
              parsed.error.issues.every((issue) => issue.code === "custom"),
            ).toBe(true);
          checked++;
        };
        if (
          input.path ===
          join(
            workspace,
            "literal-operand-mode-index-word-accumulator-byte.smc",
          )
        ) {
          const load = report.discovery.states.find(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "LDX",
          );
          if (load?.status !== "decoded")
            throw new Error("Missing word index load");
          reject(load.index, (_g, s) => {
            s.data_reads.pop();
          });
          reject(load.index, (_g, s) => {
            s.facts_after.x_value = 0;
          });
        }
        if (
          input.path ===
          join(workspace, "literal-operand-mode-optional-native-high.smc")
        ) {
          const store = report.discovery.states.find(
            (s) =>
              s.status === "decoded" &&
              s.instruction.mnemonic === "STA" &&
              s.instruction.addressing_mode === "direct" &&
              s.context.m === false,
          );
          if (store?.status !== "decoded")
            throw new Error("Missing optional high write");
          reject(store.index, (_g, s) => {
            s.instruction.context_after.e = null;
            s.instruction.context_after.m = null;
          });
          reject(store.index, (g, s) => {
            g.ram_writes[s.ram_writes[0]!]!.definite = false;
          });
          reject(store.index, (g, s) => {
            g.ram_writes[s.ram_writes[0]!]!.ram_offset = 0xff00;
          });
          reject(store.index, (_g, s) => {
            s.ram_invalidations.push({
              start: 0,
              end: 0x20000,
              write_position: 0,
              reason: "Invented emulation high byte",
            });
          });
        }
        if (
          input.path ===
          join(
            workspace,
            "literal-operand-mode-unknown-pointer-qualified-mode.smc",
          )
        ) {
          const load = report.discovery.states.find(
            (s) =>
              s.status === "decoded" &&
              s.instruction.mnemonic === "LDA" &&
              s.instruction.addressing_mode === "direct-indirect",
          );
          if (load?.status !== "decoded")
            throw new Error("Missing mode-qualified pointer");
          reject(load.index, (_g, s) => {
            s.data_pointer!.source_bytes.push(
              structuredClone(s.data_pointer!.source_bytes[0]!),
            );
          });
        }
        return result.value;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 25, original_unchanged: true });
    expect(checked).toBe(7);
  } finally {
    await service.close();
  }
});

it("retains definite writes after earlier unknown bus effects through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-write-order-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checked = 0;
  try {
    expect(
      await verifyPackageSnesWriteOrder(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (checked === 0 && report.discovery.status === "derived") {
          const state = report.discovery.states.find(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "INC",
          );
          if (state?.status !== "decoded")
            throw new Error("Missing ordered writer");
          const reject = (
            edit: (
              graph: SnesCodeDiscovery,
              writer: Extract<
                SnesCodeDiscovery["states"][number],
                { status: "decoded" }
              >,
            ) => void,
          ) => {
            const forged = structuredClone(report);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing ordered graph");
            const writer = forged.discovery.states[state.index];
            if (writer?.status !== "decoded")
              throw new Error("Missing ordered writer");
            edit(forged.discovery, writer);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
            expect(parsed.success).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
              ).toBe(true);
            checked++;
          };
          reject((_g, s) => {
            s.ram_invalidations[0]!.write_position = 1;
          });
          reject((_g, s) => {
            s.ram_invalidations = [];
          });
          reject((_g, s) => {
            s.ram_writes = [];
          });
          reject((_g, s) => {
            s.ram_invalidations.push({ ...s.ram_invalidations[0]! });
          });
          reject((_g, s) => {
            s.ram_invalidations[0] = {
              start: 0x1fff,
              end: 0x2000,
              write_position: 0,
              reason: "invented narrow clobber",
            };
          });
          reject((g, s) => {
            g.ram_writes[s.ram_writes[0]!]!.definite = false;
          });
          reject((g) => {
            const ram = g.states.find(
              (s) => s.status === "decoded" && s.address === 0x7e1fff,
            );
            if (ram?.status !== "decoded")
              throw new Error("Missing fresh RAM instruction");
            const byte = ram.instruction.source_bytes[0];
            if (
              byte === undefined ||
              !("source" in byte) ||
              byte.source !== "ram"
            )
              throw new Error("Missing fresh RAM writer");
            byte.write_index = 0;
          });
          reject((g, s) => {
            g.ram_writes[s.ram_writes[0]!]!.source = { kind: "unknown" };
          });
        }
        return result.value;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 22, original_unchanged: true });
    expect(checked).toBe(8);
  } finally {
    await service.close();
  }
});

it("retains partial WRAM-port streams through interrupt RAM code and returns", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-port-domains-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checked = 0;
  try {
    expect(
      await verifyPackageSnesPortDomains(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (
          checked === 0 &&
          input.path === join(workspace, "literal-port-domain-nmi-page.smc")
        ) {
          if (report.discovery.status !== "derived")
            throw new Error("Missing port graph");
          const writer = report.discovery.states.find(
            (s) => s.status === "decoded" && s.address === 0x9002,
          );
          if (writer?.status !== "decoded")
            throw new Error("Missing port writer");
          const reject = (
            edit: (
              state: Extract<
                SnesCodeDiscovery["states"][number],
                { status: "decoded" }
              >,
            ) => void,
          ) => {
            const forged = structuredClone(report);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing port graph");
            const target = forged.discovery.states[writer.index];
            if (target?.status !== "decoded")
              throw new Error("Missing port writer");
            edit(target);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
            expect(parsed.success).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
              ).toBe(true);
            checked++;
          };
          reject((s) => {
            s.facts_after.wram_address_domain = null;
          });
          reject((s) => {
            s.facts_after.wram_address_domain!.offset += 16;
          });
          reject((s) => {
            s.facts_after.wram_address_mid = 0x30;
          });
          reject((s) => {
            s.ram_invalidations = [];
          });
          reject((s) => {
            s.ram_invalidations = [
              {
                start: 0,
                end: 0x20000,
                write_position: 0,
                reason: "invented full clobber",
              },
            ];
          });
          reject((s) => {
            s.ram_invalidations = [
              {
                start: 0x3000,
                end: 0x3001,
                write_position: 0,
                reason: "invented selected address",
              },
            ];
          });
          reject((s) => {
            s.io_writes[0]!.ram_write_index = 0;
          });
          reject((s) => {
            s.facts_after.wram_address_domain!.span = 1;
          });
        }
        return result.value;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 27, original_unchanged: true });
    expect(checked).toBe(8);
  } finally {
    await service.close();
  }
});

it("preserves partial direct-page and data-bank register transport through interrupt RAM code and returns", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-address-registers-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checked = 0;
  try {
    expect(
      await verifyPackageSnesAddressRegisters(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        const decoded = (graph: SnesCodeDiscovery, mnemonic: string) => {
          const state = graph.states.find(
            (s) =>
              s.status === "decoded" && s.instruction.mnemonic === mnemonic,
          );
          if (state?.status !== "decoded")
            throw new Error("Missing register producer");
          return state;
        };
        const reject = (
          edit: (graph: SnesCodeDiscovery) => void,
          format = false,
        ) => {
          const forged = structuredClone(report);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing register graph");
          edit(forged.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(parsed.success).toBe(false);
          if (!parsed.success)
            expect(
              format
                ? parsed.error.issues.some((issue) => issue.code !== "custom")
                : parsed.error.issues.every((issue) => issue.code === "custom"),
            ).toBe(true);
          checked++;
        };
        if (
          input.path ===
          join(workspace, "literal-address-register-direct-page.smc")
        ) {
          for (const concrete of [false, true])
            reject((graph) => {
              const facts = decoded(graph, "TCD").facts_after;
              facts.register_byte_facts!.d_low = null;
              if (
                Object.values(facts.register_byte_facts!).every(
                  (byte) => byte === null,
                )
              )
                facts.register_byte_facts = null;
              if (concrete) facts.d_value = 0x6b;
            });
          reject((graph) => {
            decoded(graph, "RTI").facts_after.condition_value = structuredClone(
              decoded(graph, "PLD").facts_after.condition_value,
            );
          });
        }
        if (
          input.path ===
          join(workspace, "literal-address-register-data-bank.smc")
        ) {
          reject((graph) => {
            decoded(
              graph,
              "PLB",
            ).facts_after.register_byte_facts!.dbr!.origin_state = 0;
          });
          reject((graph) => {
            const bits = decoded(graph, "PLB").facts_after.register_byte_facts!
              .dbr!;
            bits.known_mask = 1;
            bits.value = 0;
          });
        }
        if (
          input.path ===
          join(
            workspace,
            "literal-address-register-full-direct-normalization.smc",
          )
        )
          reject((graph) => {
            const state = decoded(graph, "PLD");
            state.facts_after.register_byte_facts = {
              a_low: null,
              a_high: null,
              x_low: null,
              x_high: null,
              y_low: null,
              y_high: null,
              d_low: {
                known_mask: 255,
                value: 0x6b,
                origin_state: state.index,
                origin_byte: 0,
              },
              d_high: null,
              dbr: null,
            };
          });
        if (
          input.path ===
          join(workspace, "literal-address-register-bank-positive.smc")
        )
          reject((graph) => {
            (
              decoded(graph, "PLB").facts_after
                .condition_value! as unknown as Record<string, unknown>
            ).width = null;
          }, true);
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 40, original_unchanged: true });
    expect(checked).toBe(7);
  } finally {
    await service.close();
  }
}, 60_000);

it("retains RAM code and nested interrupt returns outside uncertain ordinary write footprints", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-write-footprint-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checked = 0;
  try {
    expect(
      await verifyPackageSnesWriteFootprint(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (report.discovery.status === "derived") {
          const reject = (
            edit: (
              state: Extract<
                SnesCodeDiscovery["states"][number],
                { status: "decoded" }
              >,
            ) => void,
            capacity = false,
          ) => {
            const forged = structuredClone(report);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing write graph");
            const state = forged.discovery.states.find(
              (state) =>
                state.status === "decoded" &&
                state.ram_invalidations.length > 0,
            );
            if (state?.status !== "decoded")
              throw new Error("Missing uncertain store");
            edit(state);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
            expect(parsed.success).toBe(false);
            if (!parsed.success)
              expect(
                capacity
                  ? parsed.error.issues.some(
                      (issue) => issue.code === "too_big",
                    )
                  : parsed.error.issues.every(
                      (issue) => issue.code === "custom",
                    ),
              ).toBe(true);
            checked++;
          };
          if (
            input.path ===
            join(workspace, "literal-write-footprint-nmi-long-byte.smc")
          ) {
            reject((state) => {
              state.ram_invalidations = [];
            });
            reject((state) => {
              const range = state.ram_invalidations[0]!;
              if ("end" in range) range.end--;
            });
            reject((state) => {
              const range = state.ram_invalidations[0]!;
              if ("start" in range) range.start = 0;
            });
          }
          if (
            input.path ===
            join(workspace, "literal-write-footprint-unknown-m.smc")
          )
            reject((state) => {
              state.ram_invalidations.pop();
            });
          if (
            input.path ===
            join(workspace, "literal-write-footprint-rmw-word-order.smc")
          )
            reject((state) => {
              state.ram_invalidations.reverse();
            });
          if (
            input.path ===
            join(workspace, "literal-write-footprint-word-mirror-carry.smc")
          )
            reject((state) => {
              state.ram_invalidations.push(
                structuredClone(state.ram_invalidations[0]!),
              );
            }, true);
          if (
            input.path ===
            join(workspace, "literal-write-footprint-rti-status-alias.smc")
          )
            reject((state) => {
              state.facts_after.frame_index = state.facts.frame_index;
              state.facts_after.stack_index = state.facts.stack_index;
              state.facts_after.stack_height = state.facts.stack_height;
            });
        }
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 39, original_unchanged: true });
    expect(checked).toBe(7);
  } finally {
    await service.close();
  }
}, 60_000);

type RejectCallGraph = (
  name: string,
  edit: (graph: SnesCodeDiscovery) => void,
) => void;
const rejectUnframedCallEvidence = (
  graph: SnesCodeDiscovery,
  reject: RejectCallGraph,
): void => {
  const nominal = graph.edges.find(
    (edge) => edge.kind === "call-continuation" && edge.frame_index === null,
  );
  if (nominal === undefined) return;
  reject("missing unframed continuation", (edited) => {
    edited.edges.splice(nominal.index, 1);
    edited.frontiers = edited.frontiers.filter(
      (frontier) =>
        !(
          frontier.state_index === nominal.from_state &&
          frontier.reason === "call-return-context"
        ),
    );
    edited.edges.forEach((edge, index) => {
      edge.index = index;
    });
    edited.coverage.unresolved_edges--;
  });
  reject("duplicate unframed continuation", (edited) => {
    edited.edges.push({
      ...edited.edges[nominal.index]!,
      index: edited.edges.length,
    });
    const frontier = edited.frontiers.find(
      (item) =>
        item.state_index === nominal.from_state &&
        item.reason === "call-return-context",
    )!;
    edited.frontiers.push(structuredClone(frontier));
    edited.coverage.unresolved_edges++;
  });
  reject("wrong unframed continuation address", (edited) => {
    const address = nominal.target_address! ^ 1;
    edited.edges[nominal.index]!.target_address = address;
    edited.frontiers.find(
      (item) =>
        item.state_index === nominal.from_state &&
        item.reason === "call-return-context",
    )!.address = address;
  });
  if (nominal.pointer_index !== null)
    reject("detached indirect pointer", (edited) => {
      for (const edge of edited.edges)
        if (
          edge.from_state === nominal.from_state &&
          (edge.kind === "call" || edge.kind === "call-continuation")
        )
          edge.pointer_index = null;
    });
};

it("owns framed and unframed call outcomes and nominal uncertainty through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-call-proof-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  const checked = new Set<string>();
  try {
    expect(
      await verifyPackageSnesCallProof(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (report.discovery.status === "derived") {
          const graph = report.discovery;
          const reject = (
            name: string,
            edit: (graph: SnesCodeDiscovery) => void,
          ) => {
            if (checked.has(name)) return;
            const forged = structuredClone(report);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing authored call graph");
            edit(forged.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
            expect(parsed.success, name).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
                `${name} must be structurally valid`,
              ).toBe(true);
            checked.add(name);
          };
          rejectUnframedCallEvidence(graph, reject);
          const unresolved = graph.edges.find(
            (edge) => edge.kind === "call" && edge.admission === "unresolved",
          );
          if (unresolved !== undefined)
            reject("missing unresolved callee outcome", (edited) => {
              edited.edges.splice(unresolved.index, 1);
              edited.frontiers = edited.frontiers.filter(
                (frontier) =>
                  !(
                    frontier.state_index === unresolved.from_state &&
                    frontier.reason === "indirect-target"
                  ),
              );
              edited.edges.forEach((edge, index) => {
                edge.index = index;
              });
              edited.coverage.unresolved_edges--;
            });
          if (
            input.path ===
            join(workspace, "literal-call-proof-native-qualified-stopped.smc")
          )
            reject("erased qualified frame and writes", (edited) => {
              edited.call_frames = [];
              edited.stack_bytes = [];
              edited.ram_writes = [];
              edited.ram_versions = [];
              for (const state of edited.states) {
                for (const facts of [
                  state.facts,
                  ...("facts_after" in state ? [state.facts_after] : []),
                ]) {
                  facts.frame_index = null;
                  facts.stack_index = null;
                  facts.stack_height = 0;
                  facts.ram_version = null;
                }
                if ("ram_writes" in state) state.ram_writes = [];
              }
              for (const edge of edited.edges) edge.frame_index = null;
            });
          const ordinary = graph.states.find(
            (state) =>
              state.status === "decoded" &&
              state.instruction.mnemonic === "NOP",
          );
          if (ordinary?.status === "decoded") {
            const invented = {
              state_index: ordinary.index,
              address: ordinary.instruction.next_address,
              reason: "call-return-context" as const,
              message: "Invented call uncertainty.",
              source_bytes: ordinary.instruction.source_bytes,
            };
            reject("invented noncall continuation", (edited) => {
              edited.edges.push({
                index: edited.edges.length,
                from_state: ordinary.index,
                to_state: null,
                target_address: ordinary.instruction.next_address,
                kind: "call-continuation",
                admission: "unresolved",
                reason: invented.message,
                frame_index: null,
                pointer_index: null,
                stack_reads: [],
              });
              edited.frontiers.push(structuredClone(invented));
              edited.coverage.unresolved_edges++;
            });
            reject("orphan noncall frontier", (edited) => {
              edited.frontiers.push(structuredClone(invented));
            });
          }
          const jump = graph.edges.find((edge) => edge.kind === "jump");
          if (jump !== undefined)
            reject("noncall callee outcome", (edited) => {
              edited.edges[jump.index]!.kind = "call";
            });
        }
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 28, original_unchanged: true });
    expect(checked.size).toBe(9);
  } finally {
    await service.close();
  }
}, 60_000);

it("distinguishes saved-frame consumption from raw return continuation addresses through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-return-banks-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checkedCall = false,
    checkedInterrupt = false;
  try {
    expect(
      await verifyPackageSnesReturnBanks(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (report.discovery.status === "derived") {
          const graph = report.discovery;
          const frame = graph.call_frames[0];
          const actual = graph.edges.find(
            (edge) => edge.kind === "return" && edge.frame_index === 0,
          );
          if (
            frame !== undefined &&
            actual !== undefined &&
            actual.target_address !== frame.return_address
          ) {
            const interrupt = frame.kind === "rti";
            if (interrupt ? !checkedInterrupt : !checkedCall) {
              const kind = interrupt
                ? "interrupt-continuation"
                : "call-continuation";
              for (const forgery of interrupt
                ? ["missing"]
                : [
                    "missing",
                    "duplicate",
                    "normalized",
                    "identity",
                    "foreign",
                  ]) {
                const forged = structuredClone(report);
                if (forged.discovery.status !== "derived")
                  throw new Error("Missing authored return graph");
                const edited = forged.discovery;
                const selected = edited.edges.findIndex(
                  (edge) => edge.kind === kind && edge.frame_index === 0,
                );
                const edge = edited.edges[selected]!;
                const frontierIndex = edited.frontiers.findIndex(
                  (frontier) =>
                    frontier.state_index === frame.call_state &&
                    frontier.address === frame.return_address &&
                    frontier.reason ===
                      (interrupt ? "return-target" : "call-return-context"),
                );
                if (forgery === "missing") {
                  edited.edges.splice(selected, 1);
                  edited.frontiers.splice(frontierIndex, 1);
                  edited.coverage.unresolved_edges--;
                } else if (forgery === "duplicate") {
                  edited.edges.push({ ...edge, index: edited.edges.length });
                  edited.frontiers.push(
                    structuredClone(edited.frontiers[frontierIndex]!),
                  );
                  edited.coverage.unresolved_edges++;
                } else if (forgery === "normalized") {
                  edge.target_address = actual.target_address;
                  edited.frontiers[frontierIndex]!.address =
                    actual.target_address!;
                } else if (forgery === "foreign")
                  edge.from_state = actual.from_state;
                else edited.edges[actual.index]!.frame_index = null;
                edited.edges.forEach((item, index) => {
                  item.index = index;
                });
                expect(
                  snesCodeDiscoveryReportSchema.safeParse(forged).success,
                ).toBe(false);
              }
              if (interrupt) checkedInterrupt = true;
              else checkedCall = true;
            }
          }
        }
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 31, original_unchanged: true });
    expect([checkedCall, checkedInterrupt]).toEqual([true, true]);
  } finally {
    await service.close();
  }
}, 60_000);

it("preserves intact interrupt frames above retired outer bytes through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-window-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checkedWindow = false;
  try {
    expect(
      await verifyPackageSnesStackWindow(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (!checkedWindow && report.discovery.status === "derived") {
          const selected = report.discovery.states.findIndex(
            (state) =>
              state.status === "decoded" &&
              state.facts_after.stack_height > 0 &&
              state.facts_after.stack_height < state.facts.stack_height &&
              state.instruction.mnemonic === "STA",
          );
          if (selected >= 0) {
            for (const kind of [
              "expand",
              "shorten",
              "frame",
              "head",
              "return",
              "caller",
            ]) {
              const forged = structuredClone(report);
              if (forged.discovery.status !== "derived")
                throw new Error("Missing authored window graph");
              const state = forged.discovery.states[selected]!;
              if (state.status !== "decoded")
                throw new Error("Missing authored window state");
              if (kind === "expand") state.facts_after.stack_height++;
              else if (kind === "shorten") state.facts_after.stack_height--;
              else if (kind === "frame") state.facts_after.frame_index = 0;
              else if (kind === "head")
                state.facts_after.stack_index =
                  forged.discovery.stack_bytes[
                    state.facts_after.stack_index!
                  ]!.parent_index;
              else if (kind === "caller")
                forged.discovery.call_frames[2]!.caller_stack_height++;
              else {
                const returned = forged.discovery.states.find(
                  (item) =>
                    item.status === "decoded" &&
                    item.instruction.mnemonic === "RTI",
                );
                if (returned?.status !== "decoded")
                  throw new Error("Missing authored RTI");
                returned.facts_after.frame_index = 0;
              }
              expect(
                snesCodeDiscoveryReportSchema.safeParse(forged).success,
              ).toBe(false);
            }
            checkedWindow = true;
          }
        }
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 31, original_unchanged: true });
    expect(checkedWindow).toBe(true);
  } finally {
    await service.close();
  }
}, 60_000);

it("bounds block-move bank/index effects on RAM code and interrupt frames through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-block-footprint-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checkedPattern = false;
  try {
    expect(
      await verifyPackageSnesBlockFootprint(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (!checkedPattern && report.discovery.status === "derived") {
          const selected = report.discovery.states.findIndex(
            (state) =>
              state.status === "decoded" &&
              state.ram_invalidations.some((item) => "known_mask" in item),
          );
          if (selected >= 0) {
            for (const kind of ["mask", "range", "missing", "frame", "write"]) {
              const forged = structuredClone(report);
              if (forged.discovery.status !== "derived")
                throw new Error("Missing authored block graph");
              const state = forged.discovery.states[selected]!;
              if (state.status !== "decoded")
                throw new Error("Missing authored block state");
              const pattern = state.ram_invalidations[0]!;
              if (!("known_mask" in pattern))
                throw new Error("Missing sparse footprint");
              if (kind === "mask") pattern.known_mask ^= 0x10;
              else if (kind === "range")
                state.ram_invalidations = [
                  {
                    start: 0,
                    end: 0x20000,
                    write_position: pattern.write_position,
                    reason: pattern.reason,
                  },
                ];
              else if (kind === "missing") state.ram_invalidations = [];
              else if (kind === "write") state.ram_writes.push(0);
              else {
                state.facts_after.frame_index = null;
                state.facts_after.stack_index = null;
                state.facts_after.stack_height = 0;
              }
              expect(
                snesCodeDiscoveryReportSchema.safeParse(forged).success,
              ).toBe(false);
            }
            checkedPattern = true;
          }
        }
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 41, original_unchanged: true });
    expect(checkedPattern).toBe(true);
  } finally {
    await service.close();
  }
}, 60_000);

it("retains bounded data-read footprints and RAM caller proofs through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-data-footprint-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checkedFootprint = false;
  try {
    expect(
      await verifyPackageSnesDataFootprint(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        if (!checkedFootprint) {
          const report = snesCodeDiscoveryReportSchema.parse(
            result.value.normalized_result,
          );
          if (report.discovery.status !== "derived")
            throw new Error("Missing authored footprint graph");
          const selected = report.discovery.states.findIndex(
            (state) =>
              state.status === "decoded" &&
              state.instruction.mnemonic === "LDA" &&
              state.data_pointer !== null &&
              state.data_pointer.value === null,
          );
          for (const kind of ["cursor", "read"]) {
            const forged = structuredClone(report);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing authored footprint graph");
            const state = forged.discovery.states[selected]!;
            if (state.status !== "decoded")
              throw new Error("Missing authored footprint state");
            if (kind === "cursor") state.facts_after.wram_address_low = null;
            else
              state.data_reads.push({
                source: "unavailable",
                cpu_address: 0x4000,
                value: null,
                reason: "Invented unselected operand read",
              });
            expect(
              snesCodeDiscoveryReportSchema.safeParse(forged).success,
            ).toBe(false);
          }
          checkedFootprint = true;
        }
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 43, original_unchanged: true });
    expect(checkedFootprint).toBe(true);
  } finally {
    await service.close();
  }
}, 60_000);

it("preserves RAM callers through CPU/APU port writes and interrupt transfers", async () => {
  const workspace = await createTestTempDirectory("rea-snes-apu-io-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesApuIo(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 13, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("discovers immediate-width alternatives and RAM caller returns through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-width-condition-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checkedWidthSource = false;
  try {
    expect(
      await verifyPackageSnesWidthCondition(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        if (!checkedWidthSource) {
          const report = snesCodeDiscoveryReportSchema.parse(
            result.value.normalized_result,
          );
          if (report.discovery.status !== "derived")
            throw new Error("Missing authored width report");
          const checkpoint = report.discovery.states.find(
            (state) =>
              state.status === "mode-condition" &&
              state.cause === "instruction-width",
          );
          if (checkpoint?.status !== "mode-condition")
            throw new Error("Missing authored width source");
          for (const kind of ["offset", "opcode"]) {
            const forged = structuredClone(report);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing authored width graph");
            const state = forged.discovery.states[checkpoint.index]!;
            if (
              state.status !== "mode-condition" ||
              !("file_offset" in state.source_bytes[0]!)
            )
              throw new Error("Missing authored ROM opcode");
            if (kind === "offset") state.source_bytes[0]!.file_offset++;
            else state.source_bytes[0]!.value = 0x29;
            expect(
              snesCodeDiscoveryReportSchema.safeParse(forged).success,
            ).toBe(false);
          }
          checkedWidthSource = true;
        }
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 44, original_unchanged: true });
    expect(checkedWidthSource).toBe(true);
  } finally {
    await service.close();
  }
}, 60_000);

it("retains both interrupt/RTI modes and path-local RAM caller returns through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-e-condition-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let checkedModeCoordinates = false;
  try {
    expect(
      await verifyPackageSnesECondition(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const report = snesCodeDiscoveryReportSchema.parse(
          result.value.normalized_result,
        );
        if (!checkedModeCoordinates && report.discovery.status === "derived") {
          const checkpoint = report.discovery.states.find(
            (state) =>
              state.status === "mode-condition" &&
              state.source_bytes.length !== 0,
          );
          if (checkpoint?.status === "mode-condition") {
            const forged = structuredClone(report);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing authored graph");
            const changed = forged.discovery.states[checkpoint.index]!;
            if (
              changed.status !== "mode-condition" ||
              !("file_offset" in changed.source_bytes[0]!)
            )
              throw new Error("Missing authored ROM mode source");
            changed.source_bytes[0]!.file_offset++;
            expect(
              snesCodeDiscoveryReportSchema.safeParse(forged).success,
            ).toBe(false);
            checkedModeCoordinates = true;
          }
        }
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 35, original_unchanged: true });
    expect(checkedModeCoordinates).toBe(true);
  } finally {
    await service.close();
  }
}, 60_000);

it("follows both IRQ mask conditions through RAM code and caller returns via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-irq-condition-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesIrqCondition(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 24, original_unchanged: true });
  } finally {
    await service.close();
  }
});

it("preserves port facts through bounded unknown reads and derives RAM calls through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-port-footprint-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesPortFootprint(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 26, original_unchanged: true });
  } finally {
    await service.close();
  }
});

it("retains complete indirect control reads and port effects through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-pointer-reads-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesPointerReads(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 16, original_unchanged: true });
  } finally {
    await service.close();
  }
});

it("qualifies block-move counters for RAM calls and interrupt continuations through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-block-count-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesBlockMove(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 20, original_unchanged: true });
  } finally {
    await service.close();
  }
});

it("tracks partial SP and compatible physical frames through RAM calls and interrupt entry via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-pointer-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesStackPointer(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 72, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("qualifies CPU modes and common stack footprints for RAM and interrupt returns via native capture", async () => {
  const workspace = await createTestTempDirectory("rea-snes-mode-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesMode(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("recovers live M/X for RAM calls and native interrupt returns via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-live-width-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesLiveWidth(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("uses branch-qualified register values for RAM code and indirect returns via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-value-predicate-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesValuePredicate(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives binary nonzero flags through RAM code and matched interrupt returns via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-binary-flags-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesBinaryFlags(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives partial decimal results, flags and RAM calls through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-decimal-bits-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesDecimalBits(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives known-bit arithmetic, RAM code and interrupted returns via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-known-bits-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesKnownBits(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 42, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives partial saved status through register transport and new stack bytes via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-register-status-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesRegisterStatus(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("preserves partial saved status through port and direct-copy byte witnesses via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-status-flow-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesStatusFlow(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 20, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives RAM-backed stack pulls and redirected returns through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-ram-stack-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesRamStack(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 22, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives stack-constructed RTS/RTL/RTI and protected caller ownership through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-return-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesStackReturns(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 31, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives saved-P RAM code and pointers through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-status-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesStatus(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 22, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives N/Z/V branch conditions through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-conditions-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesConditions(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 26, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives arithmetic RAM code and pointers with decimal/status provenance through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-arithmetic-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesArithmetic(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 27, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives computed RAM code, bit operations and modified pointers through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-bits-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesBitOperations(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 18, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives literal BRK/COP signatures, RTI and RAM/transfer call paths through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-software-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let boundaries = 0;
  try {
    expect(
      await verifyPackageSnesSoftwareInterrupts(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const evidence = await service.discover(input);
        if (!evidence.ok) throw evidence.error;
        const checked = toolContract("discover_snes_code").outputSchema.parse(
          evidence.value,
        );
        const phase =
          input.path === join(workspace, "literal-software-native.smc")
            ? "returned"
            : input.path === join(workspace, "literal-software-pending-1.smc")
              ? "pending"
              : input.path === join(workspace, "literal-software-unknown.smc")
                ? "unbacked"
                : null;
        if (phase !== null)
          boundaries += checkInterruptBoundaries(
            checked.normalized_result,
            phase,
          );
        return checked;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 18, original_unchanged: true });
    expect(boundaries).toBe(15);
  } finally {
    await service.close();
  }
}, 60_000);

it("derives literal NMI/IRQ entry, RTI, interrupted WRAM and DMA/HDMA effects through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-interrupt-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let boundaries = 0;
  try {
    expect(
      await verifyPackageSnesInterrupts(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const evidence = await service.discover(input);
        if (!evidence.ok) throw evidence.error;
        const checked = toolContract("discover_snes_code").outputSchema.parse(
          evidence.value,
        );
        const phase =
          input.path === join(workspace, "literal-interrupt-native.smc")
            ? "returned"
            : input.path === join(workspace, "literal-interrupt-pending.smc")
              ? "pending"
              : input.path ===
                  join(workspace, "literal-interrupt-unqualified-frames.smc")
                ? "unbacked"
                : null;
        if (phase !== null)
          boundaries += checkInterruptBoundaries(
            checked.normalized_result,
            phase,
          );
        return checked;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 26, original_unchanged: true });
    expect(boundaries).toBe(14);
  } finally {
    await service.close();
  }
}, 60_000);

it("discovers literal width-qualified graphs and call references through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-discovery-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    const result = await verifyPackageSnesDiscovery(async (command, input) => {
      expect(command).toBe("discover-snes-code");
      const evidence = await service.discover(input);
      if (!evidence.ok) throw evidence.error;
      return toolContract("discover_snes_code").outputSchema.parse(
        evidence.value,
      );
    }, workspace);
    expect(result).toMatchObject({
      ok: true,
      workflows: 15,
      original_unchanged: true,
    });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives literal nested returns, status restoration and ROM indirect tables through authenticated native capture", async () => {
  const workspace = await createTestTempDirectory("rea-snes-flow-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesControlFlow(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const evidence = await service.discover(input);
        if (!evidence.ok) throw evidence.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          evidence.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 10, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("follows literal path-local RAM pointers, aliases and conservative clobbers through authenticated native capture", async () => {
  const workspace = await createTestTempDirectory("rea-snes-ram-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesRam(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const evidence = await service.discover(input);
        if (!evidence.ok) throw evidence.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          evidence.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 15, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("derives literal indirect data accesses and PEI through native capture and the named output contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-data-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesData(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const evidence = await service.discover(input);
        if (!evidence.ok) throw evidence.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          evidence.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 7, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("discovers copied WRAM programs, bounded block moves and versioned calls through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-ram-code-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesRamCode(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const evidence = await service.discover(input);
        if (!evidence.ok) throw evidence.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          evidence.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 15, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("follows WRAM-port copies and ordered read/write side effects through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-wram-port-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesWramPort(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 9, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("discovers literal DMA-copied WRAM code through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-dma-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesDma(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 15, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("traces qualified HDMA tables into WRAM code and call proofs through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory("rea-snes-hdma-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  try {
    expect(
      await verifyPackageSnesHdma(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        return toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 10, original_unchanged: true });
  } finally {
    await service.close();
  }
}, 60_000);

it("cancels source discovery after actual file capture before publishing Evidence", async () => {
  const workspace = await createTestTempDirectory("rea-snes-discovery-cancel-");
  const path = join(workspace, "cancel.sfc"),
    bytes = snesCartridgeFixture("lorom");
  bytes.fill(0xea, 0, 0x7fc0);
  await writeFile(path, bytes);
  const provider = new SnesCartridgeProvider(),
    controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let captures = 0;
  const service = new SnesCodeDiscoveryService({
    identity: provider.identity,
    close: () => provider.close(),
    inspect: (input, options) => provider.inspect(input, options),
    captureRom: async (input, options) => {
      const result = await provider.captureRom(input, options);
      if (result.ok) {
        captures++;
        timer = setTimeout(() => controller.abort(), 50);
      }
      return result;
    },
  });
  try {
    const result = await service.discover(
      { path, max_work_items: 50000 },
      { signal: controller.signal },
    );
    if (result.ok) throw new Error("Cancelled discovery published Evidence");
    expect(result.error).toBeInstanceOf(AnalysisCancelledError);
    expect(captures).toBe(1);
    expect(await readFile(path)).toEqual(bytes);
    expect(
      await service.discover({ path }, { signal: controller.signal }),
    ).toMatchObject({ ok: false, error: { _tag: "AnalysisCancelledError" } });
  } finally {
    clearTimeout(timer);
    await service.close();
  }
});

it("observes cancellation queued during Evidence construction before publishing", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-discovery-publish-",
  );
  const path = join(workspace, "publish.sfc"),
    bytes = snesCartridgeFixture("lorom");
  bytes[0] = 0xdb;
  await writeFile(path, bytes);
  const provider = new SnesCartridgeProvider(),
    controller = new AbortController();
  const service = new SnesCodeDiscoveryService({
    get identity() {
      setImmediate(() => controller.abort());
      return provider.identity;
    },
    close: () => provider.close(),
    inspect: (input, options) => provider.inspect(input, options),
    captureRom: (input, options) => provider.captureRom(input, options),
  });
  try {
    const result = await service.discover(
      { path },
      { signal: controller.signal },
    );
    if (result.ok)
      throw new Error(
        "Cancellation queued before publication returned Evidence",
      );
    expect(result.error).toBeInstanceOf(AnalysisCancelledError);
    expect(controller.signal.aborted).toBe(true);
    expect(await readFile(path)).toEqual(bytes);
  } finally {
    await service.close();
  }
});

it("cancels a large DMA transfer after native capture without publishing partial Evidence", async () => {
  const workspace = await createTestTempDirectory("rea-snes-dma-cancel-");
  const path = join(workspace, "cancel-dma.sfc");
  const bytes = snesCartridgeFixture("lorom");
  const store = (address: number, value: number) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const program = [
    ...store(0x420c, 0),
    ...store(0x2181, 0),
    ...store(0x2182, 0x40),
    ...store(0x2183, 0),
    ...[8, 0x80, 0, 0x90, 0, 0, 0].flatMap((value, offset) =>
      store(0x4300 + offset, value),
    ),
    ...store(0x420b, 1),
    0xdb,
  ];
  bytes.set(program, 0);
  await writeFile(path, bytes);
  const provider = new SnesCartridgeProvider(),
    controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let captures = 0;
  const service = new SnesCodeDiscoveryService({
    identity: provider.identity,
    close: () => provider.close(),
    inspect: (input, options) => provider.inspect(input, options),
    captureRom: async (input, options) => {
      const result = await provider.captureRom(input, options);
      if (result.ok) {
        captures++;
        timer = setTimeout(() => controller.abort(), 50);
      }
      return result;
    },
  });
  try {
    const result = await service.discover(
      { path, max_work_items: 50000 },
      { signal: controller.signal },
    );
    expect(result).toMatchObject({
      ok: false,
      error: { _tag: "AnalysisCancelledError" },
    });
    expect(captures).toBe(1);
    expect(await readFile(path)).toEqual(bytes);
  } finally {
    clearTimeout(timer);
    await service.close();
  }
});

it("cancels a BRK/RTI register-counter loop after native capture without publishing partial Evidence", async () => {
  const workspace = await createTestTempDirectory("rea-snes-software-cancel-");
  const path = join(workspace, "cancel-software.sfc"),
    bytes = snesCartridgeFixture("lorom");
  bytes.set([0xc2, 0x10, 0xa2, 0, 0, 0, 0xaa, 0x80, 0xfc], 0);
  bytes.set([0xe8, 0x40], 0x1000);
  bytes.writeUInt16LE(0x9000, 0x7fe6);
  await writeFile(path, bytes);
  const roots = [
      {
        address: 0x8000,
        initial_cpu: { e: false, m: true, x: true },
        initial_stack_pointer: 0x1ff0,
      },
    ],
    original = structuredClone(roots);
  const provider = new SnesCartridgeProvider(),
    controller = new AbortController();
  let captures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const service = new SnesCodeDiscoveryService({
    identity: provider.identity,
    close: () => provider.close(),
    inspect: (input, options) => provider.inspect(input, options),
    captureRom: async (input, options) => {
      const result = await provider.captureRom(input, options);
      if (result.ok) {
        captures++;
        timer = setTimeout(() => controller.abort(), 50);
      }
      return result;
    },
  });
  try {
    expect(
      await service.discover(
        { path, roots, max_work_items: 50000 },
        { signal: controller.signal },
      ),
    ).toMatchObject({ ok: false, error: { _tag: "AnalysisCancelledError" } });
    expect(captures).toBe(1);
    expect(roots).toEqual(original);
    expect(await readFile(path)).toEqual(bytes);
  } finally {
    clearTimeout(timer);
    await service.close();
  }
});

it("cancels a large interrupt/RTI schedule after native capture without publishing partial Evidence", async () => {
  const workspace = await createTestTempDirectory("rea-snes-interrupt-cancel-");
  const path = join(workspace, "cancel-interrupt.sfc"),
    bytes = snesCartridgeFixture("lorom");
  bytes[0] = 0xdb;
  bytes[0x1000] = 0x40;
  bytes.writeUInt16LE(0x9000, 0x7fea);
  await writeFile(path, bytes);
  const roots = [
      {
        address: 0x8000,
        initial_cpu: { e: false, m: true, x: true },
        initial_stack_pointer: 0x1ff0,
        interrupt_events: Array.from({ length: 30000 }, () => ({
          before_address: 0x8000,
          kind: "nmi",
        })),
      },
    ],
    original = structuredClone(roots);
  const provider = new SnesCartridgeProvider(),
    controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let captures = 0;
  const service = new SnesCodeDiscoveryService({
    identity: provider.identity,
    close: () => provider.close(),
    inspect: (input, options) => provider.inspect(input, options),
    captureRom: async (input, options) => {
      const result = await provider.captureRom(input, options);
      if (result.ok) {
        captures++;
        timer = setTimeout(() => controller.abort(), 50);
      }
      return result;
    },
  });
  try {
    expect(
      await service.discover(
        { path, roots, max_work_items: 50000 },
        { signal: controller.signal },
      ),
    ).toMatchObject({ ok: false, error: { _tag: "AnalysisCancelledError" } });
    expect(captures).toBe(1);
    expect(roots).toEqual(original);
    expect(await readFile(path)).toEqual(bytes);
  } finally {
    clearTimeout(timer);
    await service.close();
  }
});

it("cancels a large caller-qualified HDMA schedule after capture without publishing partial Evidence", async () => {
  const workspace = await createTestTempDirectory("rea-snes-hdma-cancel-");
  const path = join(workspace, "cancel-hdma.sfc"),
    bytes = snesCartridgeFixture("lorom");
  const store = (address: number, value: number) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const prefix = [
    ...store(0x2181, 0),
    ...store(0x2182, 0x40),
    ...store(0x2183, 0),
    ...store(0x4300, 0),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, 0x90),
    ...store(0x4304, 0),
    ...store(0x420c, 1),
  ];
  bytes.set([...prefix, 0xdb], 0);
  bytes.set([0xff, ...Array<number>(127).fill(0xea), 0], 0x1000);
  await writeFile(path, bytes);
  const events = Array.from({ length: 128 }, () => [
    { kind: "frame-start", before_address: 0x8000 + prefix.length },
    ...Array.from({ length: 127 }, () => ({
      kind: "scanline",
      before_address: 0x8000 + prefix.length,
    })),
  ]).flat();
  const roots = [
      {
        address: 0x8000,
        initial_cpu: { e: false, m: true, x: true },
        hdma_events: events,
      },
    ],
    originalRoots = structuredClone(roots);
  const provider = new SnesCartridgeProvider(),
    controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let captures = 0;
  const service = new SnesCodeDiscoveryService({
    identity: provider.identity,
    close: () => provider.close(),
    inspect: (input, options) => provider.inspect(input, options),
    captureRom: async (input, options) => {
      const result = await provider.captureRom(input, options);
      if (result.ok) {
        captures++;
        timer = setTimeout(() => controller.abort(), 50);
      }
      return result;
    },
  });
  try {
    expect(
      await service.discover(
        { path, roots, max_work_items: 50000 },
        { signal: controller.signal },
      ),
    ).toMatchObject({ ok: false, error: { _tag: "AnalysisCancelledError" } });
    expect(captures).toBe(1);
    expect(roots).toEqual(originalRoots);
    expect(await readFile(path)).toEqual(bytes);
  } finally {
    clearTimeout(timer);
    await service.close();
  }
});
