import { z } from "zod";

/** Ordered single-line symbols; swift-demangle ends each result with LF. */
export const swiftSymbolsSchema = z
  .array(
    z
      .string()
      .min(1)
      .regex(/^[^\n]*$/u, "Each Swift symbol must be one line.")
      .regex(/^[^\x00]*$/u, "Swift symbols cannot contain NUL."),
  )
  .min(1);
