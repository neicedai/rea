export function verifyPackageSnesBitHistoryCoordinates(
  invoke: (command: string, input: Record<string, unknown>) => Promise<unknown>,
  workspace: string,
): Promise<{
  ok: true;
  programs: number;
  workflows: number;
  cutoff_workflows: number;
}>;
