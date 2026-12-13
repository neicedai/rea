import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesRamOperands } from "../../../scripts/verify-package-snes-ram-operands.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const operation = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["ADC", "SBC", "CMP", "CPX", "CPY"].includes(s.instruction.mnemonic),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing actual arithmetic operand read");
  return state;
};
const restoration = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" && ["RTI", "PLP"].includes(s.instruction.mnemonic),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing actual saved P restore");
  return state;
};
const operandRead = (g: SnesCodeDiscovery) => {
  const read = operation(g).data_reads[0];
  if (read?.source !== "ram" && read?.source !== "wram-port")
    throw new Error("Missing actual selected RAM byte");
  return read;
};
const statusByte = (g: SnesCodeDiscovery) => {
  const state = restoration(g),
    edge = g.edges.find(
      (e) => e.from_state === state.index && e.kind === "return",
    ),
    index =
      state.instruction.mnemonic === "RTI"
        ? edge?.stack_reads[0]
        : state.facts.stack_index;
  if (typeof index !== "number" || g.stack_bytes[index] === undefined)
    throw new Error("Missing original physical saved P");
  return g.stack_bytes[index];
};
const returned = (g: SnesCodeDiscovery, mnemonic: string) => {
  const edge = g.edges.find(
    (e) =>
      e.kind === "return" &&
      e.admission === "followed" &&
      (() => {
        const state = g.states[e.from_state];
        return (
          state?.status === "decoded" && state.instruction.mnemonic === mnemonic
        );
      })(),
  );
  if (!edge) throw new Error("Missing " + mnemonic + " proved return");
  return edge;
};
const write = (g: SnesCodeDiscovery, latest = false) => {
  const read = operandRead(g),
    op = operation(g);
  const candidates = g.ram_writes.filter(
    (w) => w.ram_offset === read.ram_offset && w.state_index < op.index,
  );
  const found = latest
    ? candidates.at(-1)
    : read.write_index === null
      ? undefined
      : g.ram_writes[read.write_index];
  if (found === undefined) throw new Error("Missing actual RAM write event");
  return found;
};
type Edit = (g: SnesCodeDiscovery) => void;
const special: Record<string, Edit[]> = {
  "same-word-sbc-ram": [
    (g) => {
      statusByte(g).role = "data";
    },
    (g) => {
      restoration(g).data_reads[0]!.cpu_address = 0x1feb;
    },
  ],
  "independent-word-sbc-ram-control": [
    (g) => {
      returned(g, "RTS").frame_index = null;
    },
    (g) => {
      const edge = returned(g, "RTL");
      if (edge.frame_index === null) throw new Error("Missing outer frame");
      g.call_frames[edge.frame_index]!.parent_frame = edge.frame_index;
    },
  ],
  "same-mask-overwrite-byte-control": [
    (g) => {
      const source = write(g, true).source;
      if (source.kind !== "register")
        throw new Error("Missing replacement register write");
      source.register = "x";
    },
    (g) => {
      operandRead(g).write_index = write(g, true).index;
    },
  ],
  "ram-high-overwrite-word-control": [
    (g) => {
      operation(g).facts.a_high = 0;
    },
    (g) => {
      operation(g).facts_after.a_low = null;
      const facts = operation(g).facts_after.register_byte_facts;
      if (facts) facts.a_low = null;
    },
  ],
  "wram-port-advanced-byte-control": [
    (g) => {
      operandRead(g).ram_offset = 0x900;
    },
    (g) => {
      const read = operandRead(g);
      read.write_index = write(g).index;
      read.value = 0;
    },
  ],
  "ram-only-word-reload": [
    (g) => {
      const op = operation(g),
        reload = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.index < op.index &&
            s.data_reads[0]?.cpu_address === 0x7e0900,
        );
      if (reload?.status !== "decoded")
        throw new Error("Missing RAM-only reconnect");
      reload.data_reads[0]!.cpu_address = 0x7e0902;
    },
    (g) => {
      const source = write(g).source;
      if (source.kind !== "register")
        throw new Error("Missing second copy store");
      source.part = "high";
    },
  ],
};
const bridgeEdits: Record<string, Edit> = {
  "same-word-sbc-ram": (g) => {
    operation(g).facts.register_ram_aliases = {
      ...operation(g).facts.register_ram_aliases,
      a_low: 0x902,
    };
  },
  "cpx-word-current-x-irq": (g) => {
    operation(g).facts.register_ram_aliases = {
      ...operation(g).facts.register_ram_aliases,
      a_low: 0x900,
    };
  },
  "same-mask-overwrite-byte-control": (g) => {
    operation(g).facts.register_ram_aliases = {
      ...operation(g).facts.register_ram_aliases,
      a_low: 0x900,
    };
  },
  "ram-high-overwrite-word-control": (g) => {
    operation(g).facts.register_ram_aliases = {
      ...operation(g).facts.register_ram_aliases,
      a_high: 0x901,
    };
  },
  "current-high-replaced-byte": (g) => {
    operation(g).facts.register_ram_aliases = {
      ...operation(g).facts.register_ram_aliases,
      a_high: 0x901,
    };
  },
  "cross-swap-word-control": (g) => {
    operation(g).facts.register_ram_aliases = {
      ...operation(g).facts.register_ram_aliases,
      a_low: 0x900,
    };
  },
  "wram-port-advanced-byte-control": (g) => {
    operation(g).facts.register_ram_aliases = {
      ...operation(g).facts.register_ram_aliases,
      a_low: 0x901,
    };
  },
  "ram-only-word-reload": (g) => {
    operation(g).facts.register_ram_aliases = {
      ...operation(g).facts.register_ram_aliases,
      a_low: 0x903,
    };
  },
};
const ordinary: Edit[] = [
  (g) => {
    operandRead(g).cpu_address ^= 1;
  },
  (g) => {
    const flags = operation(g).facts_after.condition_flags;
    flags.zero = flags.zero === true ? false : true;
  },
];
it("keeps current RAM operand equality separate from read witnesses, saved P and return frames", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-ram-operands-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let semanticProbes = 0;
  try {
    expect(
      await verifyPackageSnesRamOperands(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-ram-operands-",
            "",
          );
        const bridgeEdit = bridgeEdits[name];
        if (!name.includes("-cut-"))
          for (const [index, edit] of [
            ...ordinary,
            ...(special[name] ?? []),
            ...(bridgeEdit === undefined ? [] : [bridgeEdit]),
          ].entries()) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(report.discovery);
            expect(report).not.toEqual(evidence.normalized_result);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, `${name} semantic edit ${index}`).toBe(
              false,
            );
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            semanticProbes++;
          }
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 24,
      workflows: 34,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(semanticProbes).toBe(68);
  } finally {
    await service.close();
  }
}, 180_000);
