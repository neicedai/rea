import { expect } from "vitest";
import { verifyPackageSnesIndexDispatch } from "../../../scripts/verify-package-snes-index-dispatch.mjs";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

type Delivery = Awaited<ReturnType<typeof createToolDelivery>>;
type Evidence = Awaited<ReturnType<Delivery["invoke"]>>;
const condition = (g: SnesCodeDiscovery) => {
  const state = g.states.find((s) => s.status === "index-value-condition");
  if (state?.status !== "index-value-condition")
    throw new Error("Missing numeric X checkpoint");
  return state;
};
const restore = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  if (state?.status !== "decoded") throw new Error("Missing original RTI");
  return state;
};
function verifyStructuralProbes(
  evidence: Evidence,
  delivery: Delivery,
): number {
  const edits: ((state: Record<string, unknown>) => void)[] = [
    (s) => {
      s.register = "y";
    },
    (s) => {
      s.bit_index = -1;
    },
    (s) => {
      s.bit_index = 16;
    },
    (s) => {
      s.bit_index = 0.5;
    },
    (s) => {
      s.bit_index = "1";
    },
    (s) => {
      delete s.bit_index;
    },
    (s) => {
      s.source_bytes = [];
    },
    (s) => {
      s.source_bytes = [s.source_bytes, s.source_bytes].flat();
    },
    (s) => {
      s.data_pointer = {};
    },
    (s) => {
      s.effects = ["synthetic index write"];
    },
    (s) => {
      s.ram_writes = [0];
    },
    (s) => {
      s.selector_cap = 256;
    },
  ];
  for (const edit of edits) {
    const forged = {
      ...structuredClone(evidence),
      normalized_result: snesCodeDiscoveryReportSchema.parse(
        structuredClone(evidence.normalized_result),
      ),
    };
    const g = forged.normalized_result.discovery;
    if (g.status !== "derived") throw new Error("Missing indexed graph");
    edit(condition(g) as unknown as Record<string, unknown>);
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
  }
  return edits.length;
}
const semanticProfiles = [
  "jsr-byte-nmi",
  "jsr-word-irq",
  "jmp-byte-nmi",
  "jsr-byte-unknown-second-pointer",
  "jsr-byte-table-wrap",
  "staged-jsr-late-high-nmi",
  "held-mdma-jsr-nmi",
  "unbounded-word-budget-control",
];
function mutateRichProbe(
  g: SnesCodeDiscovery,
  profile: string,
  second: boolean,
): void {
  const pointer = g.indirect_pointers[0];
  if (profile === "unbounded-word-budget-control") {
    if (second) g.coverage.pending_states = 0;
    else g.termination = "queue-exhausted";
  } else if (profile === "jsr-byte-nmi") {
    if (second) condition(g).facts_after.sp_value = 0x1fe8;
    else condition(g).bit_index = 0;
  } else if (profile === "jsr-word-irq") {
    if (second) restore(g).instruction.context_after.x = true;
    else pointer!.base_address = 0x7e1202;
  } else if (profile === "jmp-byte-nmi") {
    if (second) pointer!.source_bytes[1]!.value = 13;
    else g.call_frames[2]!.call_state = pointer!.state_index;
  } else if (profile === "jsr-byte-unknown-second-pointer") {
    const unknown = g.indirect_pointers.find((p) => p.x_value === 2);
    if (!unknown) throw new Error("Missing unknown pointer sibling");
    if (second) unknown.source_bytes[1]!.value = 13;
    else unknown.target_address = 0x7e0d00;
  } else if (profile === "jsr-byte-table-wrap") {
    if (second) pointer!.source_bytes[1]!.cpu_address = 0x7f0000;
    else pointer!.base_address = 0x7effff - 1;
  } else if (profile === "staged-jsr-late-high-nmi") {
    if (second) restore(g).data_reads[0]!.cpu_address = 0x1fe9;
    else {
      const late = g.states.find(
        (s) => s.status === "stack-step" && s.stack_action === "fetch-late",
      );
      if (late?.status !== "stack-step")
        throw new Error("Missing actual late operand");
      late.source_bytes[0]!.value = 0x12;
    }
  } else if (second) condition(g).facts.prefetch_index = null;
  else condition(g).source_bytes[0]!.value = 0xdb;
}
function verifyRichProbes(normalized: unknown, profile: string): number {
  for (const second of [false, true]) {
    const report = snesCodeDiscoveryReportSchema.parse(
      structuredClone(normalized),
    );
    if (report.discovery.status !== "derived")
      throw new Error("Missing path-qualified graph");
    mutateRichProbe(report.discovery, profile, second);
    expect(report).not.toEqual(normalized);
    const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
    expect(parsed.success, `${profile} ${second}`).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.every((issue) => issue.code === "custom"),
        JSON.stringify(parsed.error.issues),
      ).toBe(true);
  }
  return 2;
}
cliTest(
  "discovers numeric indexed RAM dispatch and original interrupt returns through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-index-dispatch-public-",
      ),
      client = await connectTestMcp("snes-index-dispatch-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let structuralProbes = 0,
      semanticProbes = 0;
    expect(
      await verifyPackageSnesIndexDispatch(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          path = String(input.path);
        if (path.endsWith("literal-index-dispatch-jsr-byte-nmi.smc"))
          structuralProbes += verifyStructuralProbes(evidence, delivery);
        const profile = semanticProfiles.find((p) =>
          path.endsWith(`literal-index-dispatch-${p}.smc`),
        );
        if (profile !== undefined)
          semanticProbes += verifyRichProbes(
            evidence.normalized_result,
            profile,
          );
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 15,
      workflows: 31,
      cutoff_workflows: 16,
      original_unchanged: true,
    });
    expect(structuralProbes).toBe(12);
    expect(semanticProbes).toBe(16);
    await client.ping();
  },
  180_000,
);
