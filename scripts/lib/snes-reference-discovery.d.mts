import type { SnesReferenceInterruptCheck } from "./snes-reference-interrupts.mjs";
import type { SnesReferenceControlCheck } from "./snes-reference-control.mjs";

export function qualifySnesReferenceArtifacts(
  files: ReadonlyMap<string, Uint8Array>,
): void;
export function verifySnesReferenceDiscovery(options: {
  directory: string;
  scope?: "discovery" | "control-transfers";
  invoke: (command: string, input: Record<string, unknown>) => Promise<unknown>;
}): Promise<{
  readonly ok: true;
  readonly profile: string;
  readonly scope: "discovery" | "control-transfers";
  readonly workflows: number;
  readonly interrupt_slices: readonly SnesReferenceInterruptCheck[];
  readonly control_slices: readonly SnesReferenceControlCheck[];
  readonly original_unchanged: true;
  readonly observed_execution: false;
  readonly full_rom_pass: false;
  readonly hardware_interrupts_verified: false;
}>;
