import { getHeapStatistics } from "node:v8";
import { constants } from "node:buffer";

import { AnalysisResourceConstraintError } from "../../domain/analysisErrorCore.js";
import type { GameplayAllocation } from "../../domain/gameplay/gameplayAllocation.js";

type HeapHeadroom = {
  readonly total_available_size: number;
  readonly heap_size_limit: number;
};
const ALLOCATION_CHECK_BYTES = 64 * 1024;

/** Admit estimated gameplay representation growth against live runtime capacity.
 * Sampling selects when to inspect headroom; it is not a document-size cap. */
export function createGameplayAllocation(
  readHeap: () => HeapHeadroom = getHeapStatistics,
  operation = "analyze_cartridge_gameplay",
): GameplayAllocation {
  let projectedBytes = 0,
    nextCheck = 0;
  return {
    checkString(codeUnits, phase) {
      if (!Number.isSafeInteger(codeUnits) || codeUnits < 0)
        throw new RangeError(
          "Gameplay string estimates must be nonnegative safe integers.",
        );
      if (codeUnits > constants.MAX_STRING_LENGTH)
        throw new AnalysisResourceConstraintError(
          operation,
          "memory",
          "A complete gameplay string exceeds the runtime's string representation limit.",
          {
            boundary: "cartridge-gameplay-string",
            phase,
            string_code_units: codeUnits,
            max_string_code_units: constants.MAX_STRING_LENGTH,
          },
        );
    },
    reserve(bytes, phase) {
      if (!Number.isSafeInteger(bytes) || bytes < 0)
        throw new RangeError(
          "Gameplay allocation estimates must be nonnegative safe integers.",
        );
      projectedBytes += bytes;
      if (projectedBytes < nextCheck) return;
      const heap = readHeap(),
        requiredBytes = projectedBytes + ALLOCATION_CHECK_BYTES;
      if (
        !Number.isSafeInteger(requiredBytes) ||
        requiredBytes > heap.total_available_size
      )
        throw new AnalysisResourceConstraintError(
          operation,
          "memory",
          "Insufficient heap headroom to materialize complete cartridge gameplay evidence.",
          {
            boundary: "cartridge-gameplay-allocation",
            phase,
            projected_allocation_bytes: projectedBytes,
            required_headroom_bytes: requiredBytes,
            available_heap_bytes: heap.total_available_size,
            heap_size_limit_bytes: heap.heap_size_limit,
          },
          {
            remediationAction:
              "Re-analyze a smaller original selection or shorter trace and provide its complete source Evidence. Do not trim authenticated Evidence or provenance references.",
          },
        );
      nextCheck = projectedBytes + ALLOCATION_CHECK_BYTES;
    },
  };
}
