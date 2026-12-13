import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesValueDomains } from "../../../scripts/verify-package-snes-value-domains.mjs";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
  type SnesCodeDiscoveryReport,
} from "../../../src/domain/snesCodeDiscovery.js";
import type { SnesValueDomain } from "../../../src/domain/snesValueDomain.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
type Delivery = Awaited<ReturnType<typeof createToolDelivery>>;
type Evidence = Awaited<ReturnType<Delivery["invoke"]>>;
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

function injectRoot(g: SnesCodeDiscovery) {
  const root = g.states.find((s) => s.index === 0);
  if (!root) throw new Error("Missing actual public root");
  root.facts.current_value_domains = [
    { fields: ["a_low"], domain: structuredClone(nonzeroDomain) },
  ];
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

function borrowLostInput(g: SnesCodeDiscovery) {
  const p = bodyOp(g, "CMP").facts_after.condition_compare;
  if (!p) throw new Error("Missing actual word comparison");
  p.input_domain = structuredClone(wordNonzeroDomain);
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

function rich(original: SnesCodeDiscoveryReport, name: string) {
  const edits = [(g: SnesCodeDiscovery) => wrongKnowledge(g, name)];
  if (name === "masked-range-cmp-zero-owned-nmi") edits.push(injectRoot);
  if (name === "masked-byte-owned-data-raw-rti-nmi") edits.push(borrowFrame);
  if (name === "masked-word-lost-low-zero-control") edits.push(borrowLostInput);
  let count = 0;
  for (const edit of edits) {
    const forged = structuredClone(original);
    if (forged.discovery.status !== "derived") throw new Error("Missing graph");
    edit(forged.discovery);
    expect(forged).not.toEqual(original);
    reject(forged, name);
    count++;
  }
  return count;
}
function structural(evidence: Evidence, delivery: Delivery) {
  const base = snesCodeDiscoveryReportSchema.parse(
    structuredClone(evidence.normalized_result),
  );
  if (base.discovery.status !== "derived") throw new Error("Missing graph");
  const input = firstCompare(base.discovery).input_domain!;
  let count = 0;
  const currentForms = [
    null,
    [],
    [{ fields: [], domain: input }],
    [{ fields: ["a_low", "a_high", "x_low"], domain: input }],
    [{ fields: ["invalid"], domain: input }],
    [{ fields: ["a_low"], domain: { ...input, width: 32 } }],
    [{ fields: ["a_low"], domain: { ...input, root: -1 } }],
    [{ fields: ["a_low"], domain: { ...input, physical_offset: 0 } }],
  ];
  for (const value of currentForms) {
    const forged = {
      ...structuredClone(evidence),
      normalized_result: structuredClone(base),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    Object.assign(bodyOp(forged.normalized_result.discovery, "CMP").facts, {
      current_value_domains: value,
    });
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  for (const value of [
    { ...input, root: 5477 },
    { ...input, nodes: [[8, 0, 1, 0, 1]] },
    { ...input, nodes: [[0, 0, 1, 0]] },
    { width: 8, root: 2 },
  ]) {
    const forged = {
      ...structuredClone(evidence),
      normalized_result: structuredClone(base),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    Object.assign(firstCompare(forged.normalized_result.discovery), {
      input_domain: value,
    });
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  return count;
}
cliTest(
  "preserves independent current values and historical comparison inputs through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-value-domains-public-",
      ),
      client = await connectTestMcp("snes-value-domains-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richCount = 0,
      shapeCount = 0;
    expect(
      await verifyPackageSnesValueDomains(async (command, input) => {
        const e = await delivery.invoke(command, input),
          name = basename(String(input.path), ".smc").replace(
            "literal-value-domains-",
            "",
          );
        if (!name.includes("-cut-")) {
          richCount += rich(
            snesCodeDiscoveryReportSchema.parse(
              structuredClone(e.normalized_result),
            ),
            name,
          );
          if (name === "masked-range-cmp-zero-owned-nmi")
            shapeCount += structural(e, delivery);
        }
        return e;
      }, workspace),
    ).toEqual({ ok: true, programs: 9, workflows: 19, cutoff_workflows: 10 });
    expect(richCount).toBe(12);
    expect(shapeCount).toBe(12);
    await client.ping();
  },
  120_000,
);
