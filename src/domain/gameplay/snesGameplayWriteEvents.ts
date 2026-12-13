type Writes = {
  readonly ram_writes: readonly number[];
  readonly ram_invalidations: readonly { readonly write_position: number }[];
};
type Event =
  | { kind: "write"; index: number }
  | { kind: "invalidation"; index: number };

/** Invalidation positions count preceding physical writes; ties keep source order. */
export function* snesGameplayWriteEvents(state: Writes): Generator<Event> {
  const invalidations = new Map<number, number[]>();
  for (const [index, event] of state.ram_invalidations.entries()) {
    const at = invalidations.get(event.write_position) ?? [];
    at.push(index);
    invalidations.set(event.write_position, at);
  }
  for (let position = 0; position <= state.ram_writes.length; position++) {
    for (const index of invalidations.get(position) ?? [])
      yield { kind: "invalidation", index };
    if (position < state.ram_writes.length)
      yield { kind: "write", index: state.ram_writes[position]! };
  }
}
