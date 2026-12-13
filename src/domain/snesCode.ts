import { z } from "zod";
import { snesCartridgeSchema } from "./snesCartridge.js";
import { snesDisassemblySchema } from "./snesDisassembly.js";
import { SnesRomByteValidation } from "./snesRomByteValidation.js";
import { advanceSnesProgramCounter } from "./snesCpu.js";

/** Source identity survives an unavailable mapping or entry interpretation. */
export const snesCodeReportSchema = z
  .strictObject({
    cartridge: snesCartridgeSchema,
    disassembly: z.discriminatedUnion("status", [
      snesDisassemblySchema.extend({ status: z.literal("derived") }),
      z.strictObject({
        status: z.literal("unavailable"),
        reason: z.string().min(1),
      }),
    ]),
  })
  .superRefine((report, ctx) => {
    if (report.disassembly.status !== "derived") return;
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (report.cartridge.header.mapping.status !== "modeled")
      issue(
        ["disassembly"],
        "Derived disassembly requires an admitted conventional ROM mapping.",
      );
    const bytes = new SnesRomByteValidation(report.cartridge.header, issue);
    report.disassembly.instructions.forEach((instruction, index) =>
      instruction.source_bytes.forEach((byte, position) =>
        bytes.byte(byte, [
          "disassembly",
          "instructions",
          index,
          "source_bytes",
          position,
        ]),
      ),
    );
    const frontier = report.disassembly.frontier;
    frontier.source_bytes.forEach((byte, position) =>
      bytes.byte(byte, ["disassembly", "frontier", "source_bytes", position]),
    );
    if (frontier.reason === "unmapped-source")
      bytes.unavailable(
        advanceSnesProgramCounter(
          frontier.address,
          frontier.source_bytes.length,
        ),
        ["disassembly", "frontier"],
      );
  });
export type SnesCodeReport = z.infer<typeof snesCodeReportSchema>;
