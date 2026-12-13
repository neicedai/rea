import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesDiscoveryStack } from "./snesDiscoveryStack.js";
import type { SnesRamTransaction } from "./snesDiscoveryRam.js";
import type {
  SnesInterruptKind,
  SnesInterruptOutcome,
  SnesQualifiedInterruptPlan,
} from "./snesInterrupt.js";
import { SNES_UNKNOWN_INTERRUPT_VECTOR_MESSAGE } from "./snesInterrupt.js";

/** Hardware entry reads the suspended PC; BRK/COP already fetched their signature before any push.
 * Software saves PC+2, passed as returnAddress; hardware saves the exact suspended PC.
 * Both select bank-zero vectors and share stack, status and memory ownership.
 */
export const runSnesInterruptEntry = (
  state: number,
  kind: SnesInterruptKind,
  returnAddress: number,
  context: SnesCpuDecodeContext,
  before: SnesFlowFacts,
  stack: SnesDiscoveryStack,
  memory: SnesRamTransaction,
  plan: SnesQualifiedInterruptPlan,
) => {
  let facts = {
    ...before,
    interrupt_event_index:
      before.interrupt_event_index +
      ((kind === "nmi" || kind === "irq") && plan.admission !== "conditional"
        ? 1
        : 0),
  };
  let frame: number | null = null;
  let handler: number | null = null;
  let message: string | null = null;
  const reads = [];
  const effects: string[] = [];
  let outcome: SnesInterruptOutcome =
    plan.admission === "masked"
      ? "masked"
      : plan.admission === "conditional"
        ? "conditional"
        : "unresolved";
  if (plan.admission === "enter") {
    if ((kind === "nmi" || kind === "irq") && before.prefetch_index === null)
      reads.push(memory.read(returnAddress));
    facts.prefetch_index = null;
    const pushed = stack.interrupt(state, kind, returnAddress, context, facts);
    frame = pushed.frame;
    memory.stackPush(
      pushed.indices.map((index) => stack.bytes[index]!),
      pushed.plan,
    );
    facts = {
      ...(pushed.plan.reason === null
        ? pushed.facts
        : memory.stackAfter(pushed.facts)),
      interrupt_disable: true,
      decimal_mode: false,
    };
    if (pushed.plan.reason !== null) effects.push(pushed.plan.reason);
    const vectors = [memory.read(plan.vector!), memory.read(plan.vector! + 1)];
    reads.push(...vectors);
    if (vectors.every((byte) => byte.value !== null)) {
      handler = vectors[0]!.value! + vectors[1]!.value! * 256;
      outcome = "entered";
    } else message = SNES_UNKNOWN_INTERRUPT_VECTOR_MESSAGE;
  }
  return {
    facts,
    outcome,
    vector_address: plan.vector,
    handler_address: handler,
    interrupt_frame: frame,
    message,
    reads,
    effects,
  };
};
