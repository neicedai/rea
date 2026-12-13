export function snesXbaCopyProgram(profile: {
  name: string;
  kind: "nmi" | "irq" | null;
  setup?: readonly number[];
  between?: readonly number[];
  second?: boolean;
  target_address?: number;
  after_save_sp?: number;
}): {
  bytes: Uint8Array;
  first: number;
  second: number;
  saved: number;
  pulled: number;
  pointerStore: number;
  jump: number;
  continuation: number;
  targetAddress: number;
  root: Record<string, unknown>;
};

export function verifyPackageSnesXbaCopy(
  invoke: (command: string, input: Record<string, unknown>) => Promise<unknown>,
  workspace: string,
): Promise<{
  readonly ok: true;
  readonly programs: number;
  readonly workflows: number;
  readonly cutoff_workflows: number;
  readonly original_unchanged: true;
}>;
