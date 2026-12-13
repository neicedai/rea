import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesValueDomains } from "../../../scripts/verify-package-snes-value-domains.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
  type SnesCodeDiscoveryReport,
} from "../../domain/snesCodeDiscovery.js";
import type { SnesValueDomain } from "../../domain/snesValueDomain.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const windowDomain: SnesValueDomain = {
  width: 8,
  root: 5,
  nodes: [
    [7, 1, 0, 1, 0],
    [6, 2, 0, 2, 0],
    [5, 3, 0, 3, 0],
    [4, 4, 0, 4, 0],
  ],
};
const nonzeroDomain: SnesValueDomain = {
  width: 8,
  root: 5,
  nodes: [
    [3, 0, 1, 0, 1],
    [2, 2, 1, 2, 1],
    [1, 3, 1, 3, 1],
    [0, 4, 1, 4, 1],
  ],
};
const positiveDomain: SnesValueDomain = {
  width: 8,
  root: 6,
  nodes: [
    [7, 1, 0, 1, 0],
    [3, 0, 2, 0, 2],
    [2, 3, 2, 3, 2],
    [1, 4, 2, 4, 2],
    [0, 5, 2, 5, 2],
  ],
};
const wordNonzeroDomain: SnesValueDomain = {
  width: 16,
  root: 5,
  nodes: [
    [3, 0, 1, 1, 1],
    [2, 2, 1, 1, 1],
    [1, 3, 1, 1, 1],
    [0, 4, 1, 1, 1],
  ],
};
function bodyOp(g: SnesCodeDiscovery, mnemonic: string, opcode?: number) {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address >= 0x808a80 &&
      s.address < 0x808b80 &&
      s.instruction.mnemonic === mnemonic &&
      (opcode === undefined || s.instruction.opcode === opcode),
  );
  if (s?.status !== "decoded")
    throw new Error("Missing actual body " + mnemonic);
  return s;
}
function rti(g: SnesCodeDiscovery) {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  if (s?.status !== "decoded") throw new Error("Missing actual RTI");
  return s;
}
function firstCompare(g: SnesCodeDiscovery) {
  const s = bodyOp(g, "CMP"),
    p = s.facts_after.condition_compare;
  if (!p?.input_domain)
    throw new Error("Missing original comparison input domain");
  return p;
}
function replaceCurrent(s: ReturnType<typeof rti>, domain: SnesValueDomain) {
  const entry = s.facts_after.current_value_domains?.find(
    (e) => e.fields.length === 1 && e.fields[0] === "a_low",
  );
  if (!entry) throw new Error("Missing actual current A domain");
  entry.domain = structuredClone(domain);
}
function wrongKnowledge(g: SnesCodeDiscovery, name: string) {
  if (name.startsWith("masked-range-"))
    firstCompare(g).input_domain = structuredClone(windowDomain);
  else if (name === "masked-byte-unrelated-ldx-nmi")
    replaceCurrent(bodyOp(g, "LDX"), windowDomain);
  else if (name === "masked-byte-copy-x-reconnect-irq") {
    const s = bodyOp(g, "LDA", 0xa9),
      entry = s.facts_after.current_value_domains?.find(
        (e) => e.fields.length === 1 && e.fields[0] === "x_low",
      );
    if (!entry) throw new Error("Missing actual surviving X value");
    entry.fields = ["a_low"];
  } else if (name === "masked-byte-true-a-zero-control")
    bodyOp(g, "LDA", 0xa9).facts_after.current_value_domains = [
      { fields: ["a_low"], domain: structuredClone(nonzeroDomain) },
    ];
  else if (name === "masked-byte-owned-data-unowned-php-nmi")
    replaceCurrent(bodyOp(g, "PLA"), windowDomain);
  else if (name === "masked-byte-owned-data-raw-rti-nmi")
    replaceCurrent(rti(g), positiveDomain);
  else if (name === "masked-word-lost-low-zero-control")
    bodyOp(g, "LDA", 0xa9).facts_after.current_value_domains = [
      {
        fields: ["a_low", "a_high"],
        domain: structuredClone(wordNonzeroDomain),
      },
    ];
  else throw new Error("Unexpected value-domain profile");
}
function wrongRead(g: SnesCodeDiscovery) {
  const read = bodyOp(g, "LDA").data_reads[0];
  if (typeof read?.cpu_address !== "number")
    throw new Error("Missing actual original APU read");
  read.cpu_address ^= 1;
}
function injectRoot(g: SnesCodeDiscovery) {
  const root = g.states.find((s) => s.index === 0);
  if (!root) throw new Error("Missing actual public root");
  root.facts.current_value_domains = [
    { fields: ["a_low"], domain: structuredClone(nonzeroDomain) },
  ];
}
function wrongOrigin(g: SnesCodeDiscovery) {
  firstCompare(g).origin_state = bodyOp(g, "CMP").index + 1;
}
function borrowStatusRead(g: SnesCodeDiscovery) {
  const pull = bodyOp(g, "PLP"),
    save = bodyOp(g, "PHA"),
    read = pull.data_reads[0];
  if (read?.source !== "ram") throw new Error("Missing actual raw P read");
  read.write_index = save.ram_writes[0]!;
}
function borrowFrame(g: SnesCodeDiscovery) {
  const returned = rti(g),
    edge = g.edges.find(
      (e) =>
        e.kind === "return" &&
        e.admission === "followed" &&
        e.from_state === returned.index,
    ),
    frame = g.call_frames.find((f) => f.kind === "rti");
  if (!edge || !frame || edge.frame_index !== null)
    throw new Error("Missing actual raw RTI without frame credit");
  edge.frame_index = frame.index;
}
function borrowDataWriter(g: SnesCodeDiscovery) {
  const pull = g.states.find(
      (s) =>
        s.status === "decoded" &&
        s.address >= 0x7f0e00 &&
        s.address < 0x7f0f00 &&
        s.instruction.mnemonic === "PLA",
    ),
    writer = g.ram_writes.find(
      (w) => w.cpu_address === 0x1fea && w.value === 0x30,
    );
  const read = pull?.status === "decoded" ? pull.data_reads[0] : undefined;
  if (read?.source !== "ram" || !writer)
    throw new Error(
      "Missing actual independent status writer and owned data pull",
    );
  read.write_index = writer.index;
}
function borrowLostInput(g: SnesCodeDiscovery) {
  const p = bodyOp(g, "CMP").facts_after.condition_compare;
  if (!p) throw new Error("Missing actual word comparison");
  p.input_domain = structuredClone(wordNonzeroDomain);
}
function extras(name: string) {
  if (name === "masked-range-cmp-zero-owned-nmi")
    return [injectRoot, wrongOrigin];
  if (name === "masked-byte-owned-data-unowned-php-nmi")
    return [borrowStatusRead];
  if (name === "masked-byte-owned-data-raw-rti-nmi")
    return [borrowFrame, borrowDataWriter];
  if (name === "masked-word-lost-low-zero-control") return [borrowLostInput];
  return [];
}
function reject(report: SnesCodeDiscoveryReport, label: string) {
  const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
  expect(parsed.success, label).toBe(false);
  if (!parsed.success)
    expect(
      parsed.error.issues.every((i) => i.code === "custom"),
      JSON.stringify(parsed.error.issues),
    ).toBe(true);
}

it("keeps current nonproduct values across flags, actual copies and owned data while preserving P and return authority", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-value-domains-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let probes = 0;
  try {
    expect(
      await verifyPackageSnesValueDomains(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-value-domains-",
            "",
          );
        if (!name.includes("-cut-")) {
          for (const edit of [
            (g: SnesCodeDiscovery) => wrongKnowledge(g, name),
            wrongRead,
            ...extras(name),
          ]) {
            const forged = structuredClone(evidence.normalized_result);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(forged.discovery);
            expect(forged).not.toEqual(evidence.normalized_result);
            reject(forged, name);
            probes++;
          }
        }
        return evidence;
      }, workspace),
    ).toEqual({ ok: true, programs: 9, workflows: 19, cutoff_workflows: 10 });
    expect(probes).toBe(24);
  } finally {
    await service.close();
  }
}, 120_000);
