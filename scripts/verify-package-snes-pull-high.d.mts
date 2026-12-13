export function snesPullHighProgram(profile: {
  kind?: "nmi" | "irq";
  source?: "high" | "d" | "unknown";
  overwritten?: boolean;
  prep?: number[];
}): {
  continuation: number;
  pieces: [number, number[]][];
  roots: Record<string, unknown>[];
};
export function verifyPackageSnesPullHigh(
  invoke: (command: string, input: Record<string, unknown>) => Promise<unknown>,
  workspace: string,
): Promise<{
  readonly ok: true;
  readonly programs: number;
  readonly workflows: number;
  readonly cutoff_workflows: number;
  readonly original_unchanged: true;
}>;
