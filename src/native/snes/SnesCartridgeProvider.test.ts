import { createCartridgeFileProbe } from "../../../tests/support/filesystem/cartridgeFileProbe.js";
import type { CartridgeFileSystem } from "../cartridgeFile.js";
import { createHash } from "node:crypto";
import {
  lstat,
  open,
  symlink,
  unlink,
  writeFile,
  truncate,
} from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { projectAnalysisError } from "../../domain/analysisErrorProjection.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import {
  inspectSnesCartridgeInputSchema,
  snesCartridgeSchema,
} from "../../domain/snesCartridge.js";
import { SnesCartridgeProvider } from "./SnesCartridgeProvider.js";
import { snesCartridgeFixture } from "../../domain/snes.fixture.js";

const fileSystem: CartridgeFileSystem = {
  open,
  lstat: (path) => lstat(path, { bigint: true }),
};

it("captures unchanged original copier bytes and the same digest-bound instruction source", async () => {
  const root = await createTestTempDirectory("rea-snes-source-");
  const path = join(root, "arbitrary.extension");
  const bytes = snesCartridgeFixture({ copierHeader: true });
  await writeFile(path, bytes);
  const provider = new SnesCartridgeProvider();
  try {
    const result = await provider.captureRom(
      inspectSnesCartridgeInputSchema.parse({
        path,
        cpu_address: 0x808000,
        file_offset: 512,
      }),
    );
    if (!result.ok) throw result.error;
    expect(snesCartridgeSchema.safeParse(result.value.cartridge).success).toBe(
      true,
    );
    expect(result.value.bytes).toEqual(bytes);
    expect(result.value.cartridge.artifact).toEqual({
      path,
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(result.value.cartridge.address_lookup).toMatchObject({
      status: "rom",
      file_offset: 512,
    });
    expect(result.value.cartridge.offset_lookup).toMatchObject({
      status: "rom",
      rom_offset: 0,
    });
  } finally {
    await provider.close();
  }
});

it("enforces the cartridge aperture before allocating or reading source bytes", async () => {
  const root = await createTestTempDirectory("rea-snes-aperture-");
  const path = join(root, "oversized.sfc");
  await writeFile(path, Buffer.alloc(0));
  await truncate(path, 0x808000);
  let reads = 0;
  const provider = new SnesCartridgeProvider(undefined, {
    ...fileSystem,
    open: async (...args) =>
      new Proxy(await open(...args), {
        get(target, key) {
          if (key === "read")
            return async () => {
              reads++;
              throw new Error("Unexpected oversized source read");
            };
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }),
  });
  try {
    expect(
      await provider.inspect(
        inspectSnesCartridgeInputSchema.parse({
          path,
          max_file_bytes: 0x1000000,
        }),
      ),
    ).toMatchObject({ ok: false, error: { _tag: "AnalysisInputError" } });
    expect(reads).toBe(0);
  } finally {
    await provider.close();
  }
});

it("preserves access denial as an expected boundary failure", async () => {
  const provider = new SnesCartridgeProvider(undefined, {
    ...fileSystem,
    lstat: async () => {
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    },
  });
  try {
    expect(
      await provider.inspect(
        inspectSnesCartridgeInputSchema.parse({ path: "/denied.sfc" }),
      ),
    ).toMatchObject({
      ok: false,
      error: { _tag: "AnalysisAccessDeniedError", systemCode: "EACCES" },
    });
  } finally {
    await provider.close();
  }
});

it.each(["grow", "truncate"])(
  "rejects source %s during acquisition",
  async (mode) => {
    const root = await createTestTempDirectory("rea-snes-source-race-");
    const path = join(root, "game.sfc");
    const bytes = snesCartridgeFixture();
    await writeFile(path, bytes);
    let changed = false;
    const provider = new SnesCartridgeProvider(undefined, {
      ...fileSystem,
      open: async (...args) =>
        new Proxy(await open(...args), {
          get(target, key) {
            if (key === "read")
              return async (
                buffer: Buffer,
                offset: number,
                length: number,
                position: number,
              ) => {
                const result = await target.read(
                  buffer,
                  offset,
                  length,
                  position,
                );
                if (!changed) {
                  changed = true;
                  await writeFile(
                    path,
                    mode === "grow"
                      ? Buffer.concat([bytes, Buffer.from([1])])
                      : bytes.subarray(0, 1),
                  );
                }
                return result;
              };
            const value: unknown = Reflect.get(target, key, target);
            return typeof value === "function" ? value.bind(target) : value;
          },
        }),
    });
    try {
      expect(
        await provider.inspect(inspectSnesCartridgeInputSchema.parse({ path })),
      ).toMatchObject({
        ok: false,
        error: { _tag: "AnalysisArtifactChangedError" },
      });
      expect(changed).toBe(true);
    } finally {
      await provider.close();
    }
  },
);

it("rejects filename-only recognition, non-files, symlinks, file budgets and pre-open cancellation", async () => {
  const root = await createTestTempDirectory("rea-snes-admission-");
  const path = join(root, "game.sfc");
  const alias = join(root, "game.smc");
  await writeFile(path, Buffer.alloc(65536));
  await symlink(path, alias);
  const provider = new SnesCartridgeProvider();
  try {
    for (const selected of [path, alias, root, join(root, "missing.sfc")])
      expect(
        await provider.inspect(
          inspectSnesCartridgeInputSchema.parse({ path: selected }),
        ),
      ).toMatchObject({ ok: false, error: { _tag: "AnalysisInputError" } });
    await writeFile(path, snesCartridgeFixture());
    expect(
      await provider.inspect(
        inspectSnesCartridgeInputSchema.parse({ path, max_file_bytes: 32768 }),
      ),
    ).toMatchObject({
      ok: false,
      error: { _tag: "AnalysisResourceConstraintError" },
    });
    expect(
      await provider.inspect(inspectSnesCartridgeInputSchema.parse({ path }), {
        signal: AbortSignal.abort(),
      }),
    ).toMatchObject({ ok: false, error: { _tag: "AnalysisCancelledError" } });
  } finally {
    await provider.close();
  }
});

it.each(["replace", "remove"])(
  "rejects source path %s after the digest read",
  async (mode) => {
    const root = await createTestTempDirectory("rea-snes-identity-");
    const path = join(root, "game.sfc");
    await writeFile(path, snesCartridgeFixture());
    let lookups = 0;
    const provider = new SnesCartridgeProvider(undefined, {
      ...fileSystem,
      lstat: async (selected) => {
        if (++lookups === 2) {
          await unlink(selected);
          if (mode === "replace")
            await writeFile(selected, snesCartridgeFixture());
        }
        return fileSystem.lstat(selected);
      },
    });
    try {
      expect(
        await provider.inspect(inspectSnesCartridgeInputSchema.parse({ path })),
      ).toMatchObject({
        ok: false,
        error: { _tag: "AnalysisArtifactChangedError" },
      });
    } finally {
      await provider.close();
    }
  },
);

it("closes a cancelled descriptor and retains failed cleanup ownership for retry", async () => {
  const root = await createTestTempDirectory("rea-snes-cleanup-");
  const path = join(root, "game.sfc");
  await writeFile(path, snesCartridgeFixture());
  const controller = new AbortController();
  const probe = createCartridgeFileProbe(fileSystem, {
    close: {
      failures: 1,
      cause: () => new Error("injected descriptor close failure"),
    },
    afterRead: () => controller.abort(),
  });
  const provider = new SnesCartridgeProvider(undefined, probe.fileSystem);
  try {
    const result = await provider.inspect(
      inspectSnesCartridgeInputSchema.parse({ path }),
      { signal: controller.signal },
    );
    if (result.ok)
      throw new Error("Expected cancelled acquisition with failed cleanup");
    expect(result.error).toMatchObject({
      cleanupIncomplete: true,
      cleanupResources: [path],
    });
    expect(projectAnalysisError(result.error)).toMatchObject({
      code: "cleanup_incomplete",
      details: {
        operation: "inspect_snes_cartridge",
        diagnostics: {
          primary_error: { code: "cancelled" },
          cleanup_error: {
            code: "cleanup_incomplete",
            details: {
              resources: [path],
              diagnostics: {
                reason: expect.stringContaining(
                  "injected descriptor close failure",
                ),
              },
            },
          },
        },
      },
    });
    expect(probe.descriptor?.fd).toBeGreaterThanOrEqual(0);
  } finally {
    await provider.close();
  }
  expect(probe.closeAttempts).toBe(2);
  expect(probe.descriptor?.fd).toBe(-1);

  expect(probe.descriptors).toHaveLength(1);
});

it("returns cancellation after a successful descriptor close", async () => {
  const root = await createTestTempDirectory("rea-snes-cancel-");
  const path = join(root, "game.sfc");
  await writeFile(path, snesCartridgeFixture());
  const controller = new AbortController();
  const probe = createCartridgeFileProbe(fileSystem, {
    afterRead: () => controller.abort(),
  });
  const provider = new SnesCartridgeProvider(undefined, probe.fileSystem);
  try {
    expect(
      await provider.inspect(inspectSnesCartridgeInputSchema.parse({ path }), {
        signal: controller.signal,
      }),
    ).toMatchObject({ ok: false, error: { _tag: "AnalysisCancelledError" } });
    expect(probe.descriptor?.fd).toBe(-1);
  } finally {
    await provider.close();
  }

  expect(probe.descriptors).toHaveLength(1);
});
