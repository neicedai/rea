interface SnesReferenceInterruptCheckBase {
  readonly rom: string;
  readonly profile: string;
  readonly selected_test: string;
  readonly next_test_address: number;
  readonly examined_states: number;
  readonly opcode_address: number;
  readonly matched_interrupt_return: false;
}
export type SnesReferenceInterruptCheck = SnesReferenceInterruptCheckBase &
  (
    | {
        readonly kind: "software-entry";
        readonly vector_address: number;
        readonly handler_address: number;
        readonly saved_return_address: number;
        readonly saved_stack: readonly (readonly [number, number])[];
      }
    | {
        readonly kind: "raw-rti";
        readonly return_address: number;
        readonly pulled_stack: readonly (readonly [number, number])[];
      }
  );
export function assertSnesReferenceInterruptSlice(
  graph: unknown,
  rom: string,
  id: string,
): SnesReferenceInterruptCheck;
export function verifySnesReferenceInterrupts(
  run: (
    profile: string,
    root: Record<string, unknown>,
    limit: number,
  ) => Promise<unknown>,
  rom: string,
): Promise<readonly SnesReferenceInterruptCheck[]>;
