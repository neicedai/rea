export type SnesHardwareReferenceProfile =
  | "unqualified"
  | "absent"
  | "nmi-only"
  | "nmi-irq"
  | "before-entry";
export interface SnesHardwareReferenceInterrupt {
  readonly kind: "nmi" | "irq";
  readonly entry_state: number;
  readonly frame_index: number;
  readonly vector_address: number;
  readonly handler_address: number;
  readonly return_address: number;
  readonly saved_bytes: readonly number[];
  readonly stack_restored: true;
}
export function assertSnesHardwareReferenceGraph(
  graph: unknown,
  profile: SnesHardwareReferenceProfile,
): readonly SnesHardwareReferenceInterrupt[];
export function verifySnesHardwareReference(options: {
  romPath: string;
  sourceDirectory: string;
  invoke: (command: string, input: Record<string, unknown>) => Promise<unknown>;
}): Promise<{
  readonly ok: true;
  readonly profile: string;
  readonly workflows: number;
  readonly original_unchanged: true;
  readonly observed_execution: false;
  readonly device_timing_verified: false;
  readonly full_rom_pass: false;
}>;
