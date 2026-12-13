import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { SnesCodeService } from "./SnesCodeService.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { parseSnesRom } from "../../domain/snes.js";
import { ok } from "../../domain/result.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { snesCartridgeFixture } from "../../../scripts/verify-package-snes-fixture.mjs";
import { verifyPackageSnesEvidence } from "../../../scripts/verify-package-snes-evidence.mjs";
import { assertSnesEvidenceIntegrity } from "../../../tests/support/snesEvidenceIntegrity.js";
import { SnesCartridgeService } from "./SnesCartridgeService.js";
import { snesCodeDiscoveryReportSchema } from "../../domain/snesCodeDiscovery.js";
import { snesCartridgeSchema } from "../../domain/snesCartridge.js";

it.each(["cpu", "file", "omission"] as const)(
  "rejects a coherent cartridge report for a different %s query",
  async (change) => {
    const workspace = await createTestTempDirectory("rea-snes-query-identity-");
    const path = join(workspace, "query.sfc");
    await writeFile(path, snesCartridgeFixture("lorom"));
    const provider = new SnesCartridgeProvider();
    const service = new SnesCartridgeService({
      identity: provider.identity,
      close: () => provider.close(),
      captureRom: (input, options) => provider.captureRom(input, options),
      inspect: async (input, options) => {
        const result = await provider.inspect(
          {
            ...input,
            ...(change === "cpu"
              ? { cpu_address: 0x808001 }
              : change === "file"
                ? { file_offset: 1 }
                : { cpu_address: undefined }),
          },
          options,
        );
        if (result.ok)
          expect(snesCartridgeSchema.safeParse(result.value).success).toBe(
            true,
          );
        return result;
      },
    });
    try {
      expect(
        await service.inspect({ path, cpu_address: 0x808000, file_offset: 0 }),
      ).toMatchObject({
        ok: false,
        error: {
          _tag: "AnalysisOutputError",
          operation: "inspect_snes_cartridge",
        },
      });
    } finally {
      await service.close();
    }
  },
);

it("owns source bytes across discovery yields even if a provider reuses its returned buffer", async () => {
  const workspace = await createTestTempDirectory("rea-snes-owned-snapshot-");
  const path = join(workspace, "owned.sfc"),
    bytes = snesCartridgeFixture("lorom");
  bytes[0] = 0xea;
  await writeFile(path, bytes);
  const provider = new SnesCartridgeProvider();
  let changed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const service = new SnesCodeDiscoveryService({
    identity: provider.identity,
    close: () => provider.close(),
    inspect: (input, options) => provider.inspect(input, options),
    captureRom: async (input, options) => {
      const captured = await provider.captureRom(input, options);
      if (captured.ok)
        timer = setTimeout(() => {
          captured.value.bytes[0x1000] = 0xdb;
          changed = true;
        }, 1);
      return captured;
    },
  });
  try {
    const result = await service.discover({ path, max_work_items: 5000 });
    if (!result.ok) throw result.error;
    expect(changed).toBe(true);
    const report = snesCodeDiscoveryReportSchema.parse(
      result.value.normalized_result,
    );
    if (report.discovery.status !== "derived")
      throw new Error("Missing captured discovery");
    const state = report.discovery.states.find(
      (state) => state.address === 0x9000,
    );
    expect(state).toMatchObject({
      status: "decoded",
      instruction: {
        mnemonic: "NOP",
        source_bytes: [{ value: 0xea, file_offset: 0x1000 }],
      },
    });
    expect(await readFile(path)).toEqual(bytes);
  } finally {
    clearTimeout(timer);
    await service.close();
  }
}, 60_000);

it("binds genuine cartridge, instruction, vector, pointer and copy witnesses to their original source coordinates", async () => {
  const workspace = await createTestTempDirectory("rea-snes-evidence-source-");
  const provider = new SnesCartridgeProvider();
  const cartridge = new SnesCartridgeService(provider),
    code = new SnesCodeService(provider),
    discovery = new SnesCodeDiscoveryService(provider);
  try {
    expect(
      await verifyPackageSnesEvidence(async (command, input) => {
        const result =
          command === "inspect-snes-cartridge"
            ? await cartridge.inspect(input)
            : command === "disassemble-snes-code"
              ? await code.disassemble(input)
              : await discovery.discover(input);
        if (!result.ok) throw result.error;
        assertSnesEvidenceIntegrity(command, result.value);
        return result.value;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 16, original_unchanged: true });
  } finally {
    await provider.close();
  }
}, 60_000);

it.each(["disassemble_snes_code", "discover_snes_code"])(
  "%s rejects different instruction bytes even when all header and sum16 facts remain identical",
  async (operation) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-snapshot-identity-",
    );
    const path = join(workspace, "original.sfc");
    const bytes = snesCartridgeFixture("lorom");
    bytes.set([0x78, 0x18, 0x60]);
    await writeFile(path, bytes);
    const provider = new SnesCartridgeProvider();
    const source = {
      identity: provider.identity,
      close: () => provider.close(),
      inspect: (input, options) => provider.inspect(input, options),
      captureRom: async (input, options) => {
        const captured = await provider.captureRom(input, options);
        if (!captured.ok) return captured;
        const before = parseSnesRom(captured.value.bytes);
        captured.value.bytes.set([0x18, 0x78]);
        expect(parseSnesRom(captured.value.bytes)).toEqual(before);
        return ok(captured.value);
      },
    } satisfies ConstructorParameters<typeof SnesCodeService>[0];
    const service =
      operation === "disassemble_snes_code"
        ? new SnesCodeService(source)
        : new SnesCodeDiscoveryService(source);
    try {
      const result =
        service instanceof SnesCodeService
          ? await service.disassemble({ path })
          : await service.discover({ path });
      expect(result).toMatchObject({
        ok: false,
        error: {
          _tag: "AnalysisOutputError",
          operation,
        },
      });
    } finally {
      await service.close();
    }
  },
);
