import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesRegisterHigh } from "../../../scripts/verify-package-snes-register-high.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

type Edit = (g: SnesCodeDiscovery) => void;
const decoded = (g: SnesCodeDiscovery, address: number) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  if (s?.status !== "decoded") throw new Error("Missing literal instruction");
  return s;
};
const edits = (name: string): Edit[] => {
  const r = name.at(-1) as "d" | "x" | "y",
    field = `${r}_high` as const;
  if (name.startsWith("nmi-"))
    return [
      (g) => {
        delete decoded(g, 0x808603).facts_after.stack_pointer_copies![field];
      },
      (g) => {
        decoded(g, 0x808603).facts_after.stack_pointer_copies![field]!.offset =
          1;
      },
      (g) => {
        const s = decoded(g, 0x808603);
        s.facts_after.stack_pointer_copies![r] = {
          width: 8,
          offset: 0,
          origin_state: s.index,
        };
      },
      (g) => {
        const s = decoded(g, 0x808603);
        delete s.facts_after.stack_pointer_copies![field];
        s.facts_after.stack_pointer_copies![r] = {
          width: 16,
          offset: 0,
          origin_state: s.index,
        };
      },
      (g) => {
        const s = decoded(g, 0x808603);
        s.facts_after.stack_pointer_copies![field]!.origin_state = s.index + 1;
      },
      (g) => {
        decoded(g, 0x808603).facts_after.frame_index = null;
      },
    ];
  if (name === "deferred-x")
    return [
      (g) => {
        Object.assign(decoded(g, 0x7f0c0c).facts_after, {
          sp_value: 1,
          sp_bits: null,
          sp_domain: null,
        });
      },
      (g) => {
        g.stack_bytes[0]!.physical_address = 7;
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "TXA",
        );
        if (s?.status !== "decoded") throw new Error("Missing TXA");
        delete s.facts_after.stack_pointer_copies!.a_high;
      },
    ];
  if (name.startsWith("resave-"))
    return [
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === { d: "PHD", x: "PHX", y: "PHY" }[r],
        );
        if (s?.status !== "decoded") throw new Error("Missing save");
        delete s.facts.stack_pointer_copies![field];
      },
      (g) => {
        const s = g.states
          .filter(
            (s) =>
              s.status === "decoded" &&
              s.instruction.mnemonic === { d: "PLD", x: "PLX", y: "PLY" }[r],
          )
          .at(-1);
        if (s?.status !== "decoded") throw new Error("Missing restore");
        s.facts_after.stack_pointer_copies![field]!.origin_state = decoded(
          g,
          0x808603,
        ).index;
      },
    ];
  if (name.startsWith("width-") || name === "replaced-d")
    return [
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            (name === "replaced-d"
              ? s.instruction.mnemonic === "TCD"
              : s.instruction.mnemonic === "SEP" &&
                s.instruction.source_bytes[1]?.value === 0x10),
        );
        if (s?.status !== "decoded")
          throw new Error("Missing actual replacement");
        s.facts_after.stack_pointer_copies = {
          a: null,
          x: null,
          y: null,
          d: null,
          ...s.facts_after.stack_pointer_copies,
          [field]: {
            width: 16,
            offset: 0,
            origin_state: decoded(g, 0x7f0c0c).index,
          },
        };
      },
    ];
  return [];
};

it("preserves independent register high slices through opaque RAM interrupt calls and rejects invented low relations or retired witnesses", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-register-high-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const verified = await verifyPackageSnesRegisterHigh(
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
            "literal-register-high-",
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
    programs: 21,
    workflows: 27,
    cutoff_workflows: 6,
    original_unchanged: true,
  });
  expect(rejected).toBe(30);
}, 60_000);
