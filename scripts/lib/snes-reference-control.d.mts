export interface SnesReferenceControlCheck {
  readonly selected_test: string;
  readonly profile: string;
  readonly next_test_address: number;
  readonly examined_states: number;
  readonly ram_target: number;
  readonly pointer_address: number | null;
  readonly saved_stack: readonly (readonly [number, number])[];
  readonly unproven_call_continuation: number | null;
  readonly reconstructed_wrapper_return: number;
  readonly matched_ram_call_return: false;
}
export function assertSnesReferenceControlSlice(
  graph: unknown,
  id: string,
): SnesReferenceControlCheck;
export function verifySnesReferenceControl(
  run: (
    profile: string,
    root: Record<string, unknown>,
    limit: number,
  ) => Promise<unknown>,
): Promise<readonly SnesReferenceControlCheck[]>;
