import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesBitExpressions } from "../../../scripts/verify-package-snes-bit-expressions.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
  type SnesCodeDiscoveryReport,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

function operation(g: SnesCodeDiscovery) {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["BIT", "TSB", "TRB"].includes(s.instruction.mnemonic) &&
      s.data_reads.some((r) => r.source === "ram" && r.ram_offset === 0x900),
  );
  if (s?.status !== "decoded")
    throw new Error("Missing original actual RAM operation");
  return s;
}
function predicate(g: SnesCodeDiscovery) {
  const p = operation(g).facts_after.condition_value;
  if (!p?.zero) throw new Error("Missing original zero expression");
  return p;
}
function wrongExpression(g: SnesCodeDiscovery) {
  const p = predicate(g),
    z = p.zero;
  if (z && "kind" in z && z.kind === "bit-joint")
    p.zero = { kind: "bit-test", known_mask: 0, value: 0 };
  else p.zero = { kind: "bit-test", known_mask: 65535, value: 65535 };
}
function wrongRead(g: SnesCodeDiscovery) {
  const r = operation(g).data_reads[0];
  if (r?.source !== "ram") throw new Error("Missing actual RAM read");
  r.cpu_address ^= 1;
}
function wrongFrame(g: SnesCodeDiscovery) {
  const e = g.edges.find((e) => {
    const s = g.states[e.from_state];
    return (
      e.kind === "return" &&
      e.admission === "followed" &&
      s?.status === "decoded" &&
      s.instruction.mnemonic === "RTI"
    );
  });
  if (!e) throw new Error("Missing actual RTI");
  e.frame_index = null;
}
function consumer(g: SnesCodeDiscovery) {
  const op = operation(g),
    s = g.states.find(
      (s) =>
        s.status === "decoded" &&
        s.address > op.address &&
        ["ADC", "CMP"].includes(s.instruction.mnemonic) &&
        s.instruction.addressing_mode === "immediate-m",
    );
  if (s?.status !== "decoded") throw new Error("Missing actual word consumer");
  return s;
}
function specific(g: SnesCodeDiscovery, name: string) {
  if (name === "trb-cross-zero-historical-php-adc") {
    const r = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    );
    if (r?.status !== "decoded") throw new Error("Missing owned PLP");
    const p = r.facts_after.condition_value;
    if (!p) throw new Error("Missing historical expression");
    p.origin_state = r.index;
  } else if (name === "bit-cross-swapped-snapshot-control") {
    const r = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    );
    if (r?.status !== "decoded" || !r.facts_after.condition_value)
      throw new Error("Missing swapped original expression");
    Reflect.deleteProperty(r.facts_after.condition_value, "byte_swap");
  } else if (name === "bit-cross-lost-high-replacement-control") {
    const r = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    );
    if (r?.status !== "decoded" || !r.facts_after.condition_value)
      throw new Error("Missing partial original expression");
    const p = r.facts_after.condition_value;
    Object.assign(p, { register: "a" });
    Reflect.deleteProperty(p, "byte_sources");
  } else if (name === "bit-byte-hidden-high-word-adc-control") {
    const p = predicate(g);
    expect(p.width).toBe(false);
    expect(p.operation_width).toBe(8);
    Reflect.deleteProperty(p, "operation_width");
  } else if (
    name === "bit-cross-v-guard-zero-cmp-owned-irq" ||
    name === "bit-cross-n-guard-zero-cmp-owned-nmi"
  ) {
    const s = consumer(g);
    s.facts.a_low = 0;
  } else throw new Error("Unexpected specific forgery");
}
const specificNames = new Set([
  "trb-cross-zero-historical-php-adc",
  "bit-cross-swapped-snapshot-control",
  "bit-cross-lost-high-replacement-control",
  "bit-byte-hidden-high-word-adc-control",
  "bit-cross-v-guard-zero-cmp-owned-irq",
  "bit-cross-n-guard-zero-cmp-owned-nmi",
]);
function reject(report: SnesCodeDiscoveryReport, label: string) {
  const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
  expect(parsed.success, label).toBe(false);
  if (!parsed.success)
    expect(
      parsed.error.issues.every((i) => i.code === "custom"),
      JSON.stringify(parsed.error.issues),
    ).toBe(true);
}
it("retains original cross-byte BIT/TSB/TRB expressions through owned P, replacements and real RAM calls without borrowing frame credit", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-bit-expressions-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let probes = 0;
  try {
    expect(
      await verifyPackageSnesBitExpressions(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const e = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-bit-expressions-",
            "",
          );
        if (!name.includes("-cut-")) {
          const edits = [wrongExpression, wrongRead, wrongFrame];
          if (specificNames.has(name)) edits.push((g) => specific(g, name));
          for (const edit of edits) {
            const forged = structuredClone(e.normalized_result);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(forged.discovery);
            expect(forged).not.toEqual(e.normalized_result);
            reject(forged, name);
            probes++;
          }
        }
        return e;
      }, workspace),
    ).toEqual({ ok: true, programs: 14, workflows: 26, cutoff_workflows: 12 });
    expect(probes).toBe(48);
  } finally {
    await service.close();
  }
}, 180_000);
