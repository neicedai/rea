export function verifyPackageSnesArithmeticIdentity(
  invoke: (command: string, input: Record<string, unknown>) => Promise<unknown>,
  workspace: string,
): Promise<{
  readonly ok: true;
  readonly programs: number;
  readonly workflows: number;
  readonly cutoff_workflows: number;
  readonly original_unchanged: true;
}>;
