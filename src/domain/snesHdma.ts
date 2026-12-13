import { z } from "zod";
import { snesDmaBusTransferSchema } from "./snesDma.js";

const index = z.number().int().nonnegative();
const byte = z.number().int().min(0).max(255);
export const snesHdmaEventSchema = z.strictObject({
  before_address: z.number().int().min(0).max(0xffffff),
  kind: z.enum(["frame-start", "scanline"]),
});
export const snesHdmaScheduleSchema = z.strictObject({
  index,
  root_input_index: index,
  events: z.array(snesHdmaEventSchema),
});
export const snesHdmaVersionSchema = z.strictObject({
  index,
  parent_index: index.nullable(),
  origin_state: index,
  initialized_mask: byte,
  completed_mask: byte,
  transfer_mask: byte,
});
export const snesHdmaCursorSchema = z.strictObject({
  index,
  origin_state: index,
  parent_index: index.nullable(),
  event_index: index,
  stage: z.enum([
    "setup",
    "descriptor",
    "indirect-low",
    "indirect-high",
    "transfer",
    "advance",
    "reload",
  ]),
  channel: z.number().int().min(0).max(7),
  byte_index: z.number().int().min(0).max(3),
});
export const snesHdmaStepSchema = z.strictObject({
  cursor_index: index.nullable(),
  event_index: index,
  kind: z.enum([
    "event-start",
    "setup",
    "descriptor",
    "indirect-low",
    "indirect-high",
    "transfer",
    "advance",
    "dummy",
    "context",
  ]),
  channel: z.number().int().min(0).max(7).nullable(),
  table_address: z.number().int().min(0).max(0xffffff).nullable(),
  transfer: snesDmaBusTransferSchema.nullable(),
});
export type SnesHdmaEvent = z.infer<typeof snesHdmaEventSchema>;
export type SnesHdmaSchedule = z.infer<typeof snesHdmaScheduleSchema>;
export type SnesHdmaVersion = z.infer<typeof snesHdmaVersionSchema>;
export type SnesHdmaCursor = z.infer<typeof snesHdmaCursorSchema>;
export type SnesHdmaStep = z.infer<typeof snesHdmaStepSchema>;
export type SnesHdmaFlags = Pick<
  SnesHdmaVersion,
  "initialized_mask" | "completed_mask" | "transfer_mask"
>;

/** Immutable event assumptions and path-local internal flags; channel registers have the existing DMA owner. */
export class SnesDiscoveryHdma {
  readonly schedules: SnesHdmaSchedule[] = [];
  readonly versions: SnesHdmaVersion[] = [];
  readonly cursors: SnesHdmaCursor[] = [];
  schedule(
    root: number,
    events: readonly SnesHdmaEvent[] | undefined,
  ): number | null {
    if (events === undefined) return null;
    const index = this.schedules.length;
    this.schedules.push({
      index,
      root_input_index: root,
      events: events.map((event) => ({ ...event })),
    });
    return index;
  }
  flags(version: number | null): SnesHdmaFlags | null {
    const value = version === null ? undefined : this.versions[version];
    return value === undefined
      ? null
      : {
          initialized_mask: value.initialized_mask,
          completed_mask: value.completed_mask,
          transfer_mask: value.transfer_mask,
        };
  }
  commit(
    state: number,
    before: number | null,
    flags: SnesHdmaFlags | null,
  ): number | null {
    if (flags === null) return null;
    const prior = this.flags(before);
    if (
      prior !== null &&
      prior.initialized_mask === flags.initialized_mask &&
      prior.completed_mask === flags.completed_mask &&
      prior.transfer_mask === flags.transfer_mask
    )
      return before;
    const index = this.versions.length;
    this.versions.push({
      index,
      parent_index: before,
      origin_state: state,
      ...flags,
    });
    return index;
  }
  cursor(
    state: number,
    parent: number | null,
    event: number,
    stage: SnesHdmaCursor["stage"],
    channel: number,
    byte_index = 0,
  ): number {
    const index = this.cursors.length;
    this.cursors.push({
      index,
      origin_state: state,
      parent_index: parent,
      event_index: event,
      stage,
      channel,
      byte_index,
    });
    return index;
  }
}
