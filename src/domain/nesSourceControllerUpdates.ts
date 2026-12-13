import { scheduler } from "node:timers/promises";
import type { Nes6502Context } from "./nes6502Context.js";
import type {
  NesControllerUpdate,
  NesControllerUpdatesTrace,
} from "./nesControllerUpdates.js";

type Applied = NesControllerUpdatesTrace["applied"][number];

/** The caller sequence advances only with one containing source instruction. */
export class NesSourceControllerUpdates {
  private next = 0;
  private readonly applied: Applied[] = [];
  private staged: Applied[] = [];
  constructor(
    private readonly updates: readonly NesControllerUpdate[] | undefined,
  ) {}

  get hasPending(): boolean {
    return this.next < (this.updates?.length ?? 0);
  }

  async stage(
    index: number,
    address: number,
    context: Nes6502Context,
    signal?: AbortSignal,
  ): Promise<boolean> {
    signal?.throwIfAborted();
    const first = this.updates?.[this.next];
    if (first === undefined || first.before_instruction_index > index)
      return true;
    if (
      first.before_instruction_index !== index ||
      first.expected_address !== address
    )
      return false;
    while (this.updates?.[this.next]?.before_instruction_index === index) {
      if (this.staged.length > 0 && this.staged.length % 128 === 0) {
        await scheduler.yield();
        signal?.throwIfAborted();
      }
      const update = this.updates[this.next]!;
      const mapper_event_index = context.nextMapperEventIndex;
      context.updateControllerButtons(update);
      this.staged.push({
        update_index: this.next++,
        before_instruction_index: index,
        mapper_event_index,
      });
    }
    return true;
  }

  commit(): void {
    for (const update of this.staged) this.applied.push(update);
    this.staged = [];
  }

  report(): NesControllerUpdatesTrace | undefined {
    if (this.updates === undefined) return undefined;
    return {
      applied: this.applied,
      frontier: this.staged.map(
        ({ update_index, before_instruction_index }) => ({
          update_index,
          before_instruction_index,
        }),
      ),
      pending: { start: this.next, count: this.updates.length - this.next },
    };
  }
}
