import type { GhidraLanguageOverride } from "../config/ghidraLanguageOverride.js";
import type { NesRomMetadata } from "../domain/nes.js";
import { resolveNesMapperLayout } from "../domain/nesMapper.js";
import type { NesPrgView } from "../domain/nesPrgViews.js";
import { isAbsolute, join } from "node:path";
import writeFileAtomic from "write-file-atomic";
import {
  GHIDRA_NES_COMPILER_SPEC_ID,
  GHIDRA_NES_LANGUAGE_ID,
} from "./GhidraNesProfile.js";

/** Provider-owned interpretations applied by the headless import boundary. */
export interface GhidraImportOptions {
  readonly platform?: NodeJS.Platform;
  readonly dosMz?: true;
  readonly dosCom?: true;
  /** Admitted cartridge layout from the original iNES/NES 2.0 snapshot. */
  readonly nes?: NesRomMetadata;
  /** Caller-selected complete MMC PRG register states. */
  readonly nesPrgViews?: readonly NesPrgView[];
  /** Explicit import language committed by the analysis profile. */
  readonly languageOverride?: GhidraLanguageOverride;
}

/** Snapshot a bounded-argv layout under the launcher runtime owner's cleanup. */
export const snapshotGhidraNesLayout = async (
  options: GhidraImportOptions,
  runtimeRoot: string,
): Promise<string | undefined> => {
  if (options.nes === undefined) return undefined;
  ghidraImportArguments(options);
  const layout = resolveNesMapperLayout(options.nes, options.nesPrgViews);
  if (!layout.ok) throw new Error(layout.error);
  const path = join(runtimeRoot, "nes-layout.json");
  await writeFileAtomic(path, JSON.stringify(layout.value), {
    encoding: "utf8",
    mode: 0o600,
  });
  return path;
};

/** Source identity and mapper interpretation passed to the NES preparation script. */
export const ghidraNesPreparationArguments = (
  targetPath: string,
  metadata: NesRomMetadata,
  layoutPath: string | undefined,
): readonly string[] => {
  if (layoutPath === undefined || !isAbsolute(layoutPath))
    throw new Error(
      "NES preparation requires an absolute private layout manifest path.",
    );
  return [
    targetPath,
    String(metadata.prgRom.offset),
    String(metadata.prgRom.size),
    Buffer.from(metadata.header).toString("hex"),
    layoutPath,
  ];
};

/** Select one admitted loader/language interpretation without overlapping flags. */
export const ghidraImportArguments = (
  options: GhidraImportOptions,
): readonly string[] => {
  const override = options.languageOverride;
  if (options.nes !== undefined) {
    const layout = resolveNesMapperLayout(options.nes, options.nesPrgViews);
    if (!layout.ok) throw new Error(layout.error);
    if ((options.platform ?? process.platform) === "win32")
      throw new Error(
        "NES import preparation is outside Windows Ghidra P0 authority.",
      );
    if (
      options.dosMz === true ||
      options.dosCom === true ||
      override !== undefined
    )
      throw new Error(
        "NES import cannot be combined with a DOS import or language override.",
      );
    return [
      "-loader",
      "BinaryLoader",
      "-loader-baseAddr",
      "0x8000",
      // Ghidra BinaryLoader parses both options as hexadecimal (including digits-only values).
      "-loader-fileOffset",
      `0x${options.nes.prgRom.offset.toString(16)}`,
      "-loader-length",
      `0x${Math.min(options.nes.prgRom.size, 0x4000).toString(16)}`,
      "-loader-blockName",
      "NES_PRG_IMPORT",
      "-processor",
      GHIDRA_NES_LANGUAGE_ID,
      "-cspec",
      GHIDRA_NES_COMPILER_SPEC_ID,
    ];
  }
  if (options.nesPrgViews !== undefined)
    throw new Error("NES PRG views require an admitted NES cartridge.");
  if (
    override !== undefined &&
    (options.dosMz === true || options.dosCom === true)
  )
    throw new Error(
      "A Ghidra language override cannot be combined with a DOS import.",
    );
  if (options.dosMz === true)
    return [
      "-loader",
      "MzLoader",
      "-processor",
      "x86:LE:16:Real Mode",
      "-cspec",
      "default",
    ];
  if (options.dosCom === true)
    return [
      "-loader",
      "BinaryLoader",
      "-loader-baseAddr",
      "1000:0100",
      "-processor",
      "x86:LE:16:Real Mode",
      "-cspec",
      "default",
    ];
  if (override !== undefined)
    return [
      "-processor",
      override.languageId,
      ...(override.compilerSpecId === undefined
        ? []
        : ["-cspec", override.compilerSpecId]),
    ];
  return [];
};
