import type { SnesCpuDecodeContext } from "./snesCpu.js";
import { advanceSnesProgramCounter } from "./snesCpu.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import {
  planSnesStackPush,
  snesCallStackValues,
} from "./snesDiscoveryStack.js";
import { snesOtherWriteAdmission, snesWramOffset } from "./snesMemory.js";
import { snesCpuIoAddress } from "./snesDma.js";
import { SnesWramPort } from "./snesWramPort.js";
import { snesWramAddressContains } from "./snesWramAddress.js";
import { snesStackWriteFootprints } from "./snesStackFootprint.js";
import { snesRamFootprintContains } from "./snesRamFootprint.js";

/** Query only prefix effects on the unread RAM operand; all actual writes still execute once later.
 * The scratch port shares its producer's register/mask/domain arithmetic and allocates no RAM witness.
 */
export const snesCallPrefixMayAlias = (
  address: number,
  context: SnesCpuDecodeContext,
  facts: SnesFlowFacts,
  long: boolean,
  operandOffset: number,
  ignoredRomWrite: (address: number) => boolean,
): boolean => {
  const plan = planSnesStackPush(facts, context, long ? 3 : 2, true);
  const values = snesCallStackValues(
    address,
    advanceSnesProgramCounter(address, long ? 4 : 3),
    long,
  );
  const port = new SnesWramPort(facts);
  for (let position = 0; position < (long ? 1 : 2); position++) {
    const at = plan.addresses[position],
      value = values[position]!;
    if (at == null) {
      const footprints = snesStackWriteFootprints(
        facts,
        context,
        long ? 1 : 2,
        true,
        position,
      );
      return (
        footprints === null ||
        footprints.some((footprint) =>
          snesRamFootprintContains(footprint, operandOffset),
        )
      );
    }
    const offset = snesWramOffset(at);
    if (offset !== null) {
      if (offset === operandOffset) return true;
      continue;
    }
    const io = snesCpuIoAddress(at);
    if (io === 0x420b) {
      if (value !== 0) return true;
      continue;
    }
    if (io === 0x420c) {
      if (value !== 0 && facts.hdma_schedule === null) return true;
      continue;
    }
    if (io !== null && io >= 0x4300 && io <= 0x437f) continue;
    let alias = false;
    const written = port.write(
      {
        cpu_address: at,
        value,
        source: { kind: "unowned-stack" },
        definite: true,
        byte_index: position,
      },
      (physical) => {
        alias ||= snesWramOffset(physical) === operandOffset;
        return null;
      },
      (domain) => {
        alias ||= snesWramAddressContains(domain, operandOffset);
      },
    );
    if (written !== null) {
      if (alias) return true;
      continue;
    }
    if (
      snesOtherWriteAdmission(at, false) !== "unmodeled" ||
      ignoredRomWrite(at)
    )
      continue;
    return true;
  }
  return false;
};
