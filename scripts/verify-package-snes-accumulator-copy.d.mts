export function verifyPackageSnesAccumulatorCopy(
  invoke: (command: string, input: Record<string, unknown>) => Promise<unknown>,
  workspace: string,
): Promise<{
  readonly ok: true;
  readonly workflows: number;
  readonly programs: number;
  readonly cutoff_workflows: number;
  readonly original_unchanged: true;
  readonly scope: string;
}>;
