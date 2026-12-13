import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesHighArithmetic } from "../../../scripts/verify-package-snes-high-arithmetic.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

type Edit = (g: SnesCodeDiscovery) => void;
const operation = (g: SnesCodeDiscovery, name: string) => {
  const r = name[0] as "a" | "x" | "y",
    mode = name.slice(2),
    mnemonic =
      mode === "mvn"
        ? "MVN"
        : mode === "mvp"
          ? "MVP"
          : mode === "adc" || mode === "decimal"
            ? "ADC"
            : mode === "sbc"
              ? "SBC"
              : ["dec", "borrow", "byte-borrow"].includes(mode)
                ? { a: "DEC", x: "DEX", y: "DEY" }[r]
                : { a: "INC", x: "INX", y: "INY" }[r];
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
  );
  if (s?.status !== "decoded") throw new Error("Missing literal arithmetic");
  return s;
};
const edits = (name: string): Edit[] => {
  const r = name[0] as "a" | "x" | "y",
    field = `${r}_high` as const;
  const forged: Edit = (g) => {
    const s = operation(g, name);
    s.facts_after.stack_pointer_copies = {
      a: null,
      x: null,
      y: null,
      d: null,
      ...s.facts_after.stack_pointer_copies,
      [field]: { width: 16, offset: 0, origin_state: s.index },
    };
  };
  if (["a-inc", "x-inc", "y-inc"].includes(name))
    return [
      (g) => {
        delete operation(g, name).facts_after.stack_pointer_copies![field];
      },
      (g) => {
        operation(g, name).facts_after.stack_pointer_copies![field]!.offset =
          256;
      },
      (g) => {
        const s = operation(g, name);
        s.facts_after.stack_pointer_copies![r] = {
          width: 16,
          offset: 1,
          origin_state: s.index,
        };
      },
      (g) => {
        Object.assign(operation(g, name).facts_after, {
          sp_value: 1,
          sp_bits: null,
          sp_domain: null,
        });
      },
      (g) => {
        operation(g, name).facts_after.frame_index = null;
      },
    ];
  if (name === "a-borrow")
    return [
      (g) => {
        operation(g, name).facts_after.stack_pointer_copies!.a_high!.offset = 0;
      },
      (g) => {
        operation(g, name).facts_after.stack_pointer_copies!.a_high!.offset =
          65535;
      },
      (g) => {
        const s = operation(g, name);
        s.facts_after.stack_pointer_copies!.a_high!.origin_state = s.index + 1;
      },
    ];
  if (name === "x-partial")
    return [
      (g) => {
        delete operation(g, name).facts_after.stack_pointer_copies!.x_high;
      },
      (g) => {
        const s = operation(g, name);
        s.facts_after.stack_pointer_copies!.x = {
          width: 8,
          offset: 1,
          origin_state: s.index,
        };
      },
      (g) => {
        Object.assign(operation(g, name).facts_after, {
          sp_value: 1,
          sp_bits: null,
          sp_domain: null,
        });
      },
    ];
  if (name.endsWith("ambiguous") || name === "a-decimal") return [forged];
  if (name === "a-byte-borrow")
    return [
      (g) => {
        operation(g, name).facts_after.stack_pointer_copies!.a_high!.offset =
          65280;
      },
      (g) => {
        const s = operation(g, name);
        s.facts_after.stack_pointer_copies!.a_high!.origin_state = s.index;
      },
    ];
  if (name.endsWith("mvn") || name.endsWith("mvp"))
    return [
      (g) => {
        delete operation(g, name).facts_after.stack_pointer_copies![field];
      },
      (g) => {
        const s = operation(g, name);
        s.facts_after.stack_pointer_copies!.a_high = {
          width: 16,
          offset: 65280,
          origin_state: s.index,
        };
      },
      ...(name === "y-mvn"
        ? [
            (g: SnesCodeDiscovery) => {
              g.edges.find(
                (e) => e.kind === "return" && e.frame_index === 1,
              )!.frame_index = 0;
            },
          ]
        : []),
    ];
  return [];
};

it("retains only uniformly proved high-byte word carries through RAM code and original interrupt returns", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-high-arithmetic-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const verified = await verifyPackageSnesHighArithmetic(
    async (command, input) => {
      expect(command).toBe("discover-snes-code");
      const result = await service.discover(input);
      if (!result.ok) throw result.error;
      const e = toolContract("discover_snes_code").outputSchema.parse(
        result.value,
      );
      if (input.max_work_items === 512)
        for (const edit of edits(
          basename(String(input.path), ".smc").replace(
            "literal-high-arithmetic-",
            "",
          ),
        )) {
          const report = structuredClone(e.normalized_result);
          if (report.discovery.status !== "derived")
            throw new Error("Missing graph");
          edit(report.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
          expect(parsed.success).toBe(false);
          if (!parsed.success)
            expect(
              parsed.error.issues.every((i) => i.code === "custom"),
              JSON.stringify(parsed.error.issues),
            ).toBe(true);
          rejected++;
        }
      return e;
    },
    workspace,
  );
  expect(verified).toEqual({
    ok: true,
    programs: 27,
    workflows: 33,
    cutoff_workflows: 6,
    original_unchanged: true,
  });
  expect(rejected).toBe(36);
}, 60_000);
