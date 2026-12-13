import { expect, it } from "vitest";
import type { GameplaySource } from "./cartridgeGameplay.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { snesGameplayStateChangeFixtureBytes } from "./snesGameplayStateChange.fixture.js";
import { snesGameplayFixture } from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";

function nodeFacts(source: GameplaySource, mnemonic: string) {
  const points = new Set(
    source.nodes
      .filter((node) => node.point.mnemonic === mnemonic)
      .map((node) => node.point.id),
  );
  return (source.state_change_facts ?? []).filter((fact) =>
    points.has(fact.point_id),
  );
}
function access(source: GameplaySource, ref: string) {
  const result = source.nodes
    .flatMap((node) => node.accesses)
    .find((item) => item.source_ref === ref);
  if (result === undefined) throw new Error(`Missing actual access ${ref}`);
  return result;
}
function references(source: GameplaySource, raw: unknown) {
  for (const fact of source.state_change_facts ?? []) {
    const node = source.nodes.find(
      (point) => point.point.id === fact.point_id,
    )!;
    expect(node.point.kind).toBe("instruction");
    expect(fact.writes.map((write) => write.write_ref)).toEqual(
      node.accesses
        .filter(
          (item) =>
            item.kind === "write" &&
            item.purpose === "data" &&
            ["nes-ram", "snes-wram"].includes(item.space),
        )
        .map((item) => item.source_ref),
    );
    for (const ref of [
      ...fact.source_refs,
      ...fact.writes.map((write) => write.write_ref),
      ...(fact.operand_reads ?? []).map((read) => read.read_ref),
    ]) {
      let value: unknown = raw;
      for (const part of ref.slice(1).split("/"))
        value = (value as Record<string, unknown>)[part];
      expect(value, ref).not.toBeUndefined();
    }
  }
}

it("retains unconditional constants, a real zero-to-FF decrement and both NMOS physical writes in discovery and trace", async () => {
  for (const kind of ["discovery", "trace"] as const) {
    const { raw, source } = await nesStateChangeFixture(
        [0xa9, 0, 0x85, 2, 0xc6, 2, 0xa9, 0, 0x85, 3, 2],
        kind,
      ),
      stores = nodeFacts(source, "STA"),
      decrement = nodeFacts(source, "DEC")[0]!;
    references(source, raw);
    expect(stores).toHaveLength(2);
    expect(stores.every((fact) => fact.operand_reads === null)).toBe(true);
    expect(stores.map((fact) => fact.writes[0])).toMatchObject([
      { phase: "store", byte_position: 0, certainty: "definite" },
      { phase: "store", byte_position: 0, certainty: "definite" },
    ]);
    expect(
      stores.map((fact) => access(source, fact.writes[0]!.write_ref).value),
    ).toEqual([0, 0]);
    expect(
      decrement.writes.map((write) => [
        write.phase,
        write.byte_position,
        access(source, write.write_ref).value,
      ]),
    ).toEqual([
      ["rmw-dummy", 0, 0],
      ["rmw-result", 0, 255],
    ]);
    expect(decrement.operand_reads).toHaveLength(1);
    expect(access(source, decrement.operand_reads![0]!.read_ref)).toMatchObject(
      { address: 2, value: 0 },
    );
    expect(source.transfers.some((edge) => edge.condition !== null)).toBe(
      false,
    );
  }
});

it("does not reinterpret an adjacent load/ORA/store as a read-modify-write or invent a complete written value", async () => {
  for (const kind of ["discovery", "trace"] as const) {
    const { raw, source } = await nesStateChangeFixture(
        [0xad, 2, 0x20, 0x09, 4, 0x85, 2, 2],
        kind,
      ),
      store = nodeFacts(source, "STA")[0]!;
    references(source, raw);
    expect(store.operand_reads).toBeNull();
    expect(store.writes[0]).toMatchObject({ phase: "store", byte_position: 0 });
    expect(access(source, store.writes[0]!.write_ref)).toMatchObject({
      value: null,
      bits: { known_mask: 4, value: 4 },
    });
  }
});

it("leaves a discovery indexed dummy-read ambiguity explicit while trace retains its sole semantic operand", async () => {
  for (const kind of ["discovery", "trace"] as const) {
    const { raw, source } = await nesStateChangeFixture(
        [0xa2, 0, 0xa9, 1, 0x85, 2, 0xfe, 2, 0, 2],
        kind,
      ),
      increment = nodeFacts(source, "INC")[0]!;
    references(source, raw);
    expect(increment.writes.map((write) => write.phase)).toEqual([
      "rmw-dummy",
      "rmw-result",
    ]);
    if (kind === "discovery") expect(increment.operand_reads).toBeNull();
    else {
      expect(increment.operand_reads).toHaveLength(1);
      expect(
        access(source, increment.operand_reads![0]!.read_ref),
      ).toMatchObject({ address: 2, value: 1 });
    }
  }
});

it("preserves genuine unofficial store and RMW phases without assigning an official operation meaning", async () => {
  for (const kind of ["discovery", "trace"] as const) {
    const { raw, source } = await nesStateChangeFixture(
        [0xa9, 3, 0xa2, 1, 0x87, 2, 0xc7, 2, 2],
        kind,
      ),
      store = nodeFacts(source, "SAX")[0]!,
      modified = nodeFacts(source, "DCP")[0]!;
    references(source, raw);
    expect(store.writes[0]).toMatchObject({ phase: "store", byte_position: 0 });
    expect(store.operand_reads).toBeNull();
    expect(
      modified.writes.map((write) => [
        write.phase,
        access(source, write.write_ref).value,
      ]),
    ).toEqual([
      ["rmw-dummy", 1],
      ["rmw-result", 0],
    ]);
    const projected = projectCartridgeGameplay(source, `ev_${"a".repeat(64)}`);
    for (const fact of [store, modified]) {
      const result = projected.state_changes.find(
        (change) => change.point.id === fact.point_id,
      )!;
      expect(result.operation).toBe("other-write");
      expect(result.write_facts).toEqual(fact.writes);
    }
  }
});

it("keeps word high-first writes and exact byte RMW operands for bit set, bit clear and a separate zero store", async () => {
  const fixture = snesGameplayStateChangeFixtureBytes(),
    coordinates = fixture.state_changes,
    { raw, source } = await snesStateChangeFixture(coordinates.program, {
      bytes: fixture.bytes,
      address: coordinates.root,
    }),
    increment = nodeFacts(source, "INC")[0]!,
    bitSet = nodeFacts(source, "TSB")[0]!,
    bitClear = nodeFacts(source, "TRB")[0]!,
    zero = nodeFacts(source, "STZ")[0]!;
  references(source, raw);
  expect(
    source.nodes.find((node) => node.point.id === increment.point_id)?.point
      .address,
  ).toBe(coordinates.word_increment);
  expect(
    increment.operand_reads!.map((read) => [
      read.byte_position,
      access(source, read.read_ref).address,
      access(source, read.read_ref).value,
    ]),
  ).toEqual([
    [0, 0x910, 0x34],
    [1, 0x911, 0x12],
  ]);
  expect(
    increment.writes.map((write) => [
      write.byte_position,
      write.phase,
      access(source, write.write_ref).address,
      access(source, write.write_ref).value,
    ]),
  ).toEqual([
    [1, "rmw-result", 0x911, 0x12],
    [0, "rmw-result", 0x910, 0x35],
  ]);
  for (const [fact, before, after] of [
    [bitSet, 0x0f, 0x8f],
    [bitClear, 0x8f, 0x8b],
  ] as const) {
    expect(fact.writes[0]).toMatchObject({
      byte_position: 0,
      phase: "rmw-result",
      certainty: "definite",
    });
    expect(access(source, fact.operand_reads![0]!.read_ref).value).toBe(before);
    expect(access(source, fact.writes[0]!.write_ref).value).toBe(after);
  }
  expect(zero.operand_reads).toBeNull();
  expect(access(source, zero.writes[0]!.write_ref)).toMatchObject({
    address: 0x913,
    value: 0,
  });
});

it("preserves the WRAM-port operand read even when the subsequent physical write selects another cell", async () => {
  const { raw, source } = await snesStateChangeFixture([
      0xa9, 5, 0x8d, 0, 9, 0xa9, 0, 0x8d, 0x81, 0x21, 0xa9, 9, 0x8d, 0x82, 0x21,
      0xa9, 0, 0x8d, 0x83, 0x21, 0xee, 0x80, 0x21,
    ]),
    increment = nodeFacts(source, "INC")[0]!;
  references(source, raw);
  expect(access(source, increment.operand_reads![0]!.read_ref)).toMatchObject({
    cpu_address: 0x2180,
    address: 0x900,
    value: 5,
  });
  expect(access(source, increment.writes[0]!.write_ref)).toMatchObject({
    address: 0x901,
    value: 6,
  });
  expect(increment.writes[0]).toMatchObject({
    phase: "rmw-result",
    certainty: "definite",
  });
});

it("keeps selected low-byte writes and possible invalidations distinct instead of inventing a complete written word", async () => {
  const { raw, source } = await snesStateChangeFixture([
      0xc2, 0x20, 0xa9, 0x34, 0x12, 0x8d, 0xff, 0x1f,
    ]),
    store = nodeFacts(source, "STA")[0]!;
  references(source, raw);
  expect(store.operand_reads).toBeNull();
  expect(store.writes[0]).toMatchObject({
    byte_position: 0,
    phase: "store",
    certainty: "definite",
  });
  expect(access(source, store.writes[0]!.write_ref)).toMatchObject({
    address: 0x1fff,
    value: 0x34,
  });
  expect(store.writes.slice(1)).not.toHaveLength(0);
  expect(
    store.writes
      .slice(1)
      .every(
        (write) =>
          write.phase === "unclassified" &&
          write.certainty === "possible" &&
          write.byte_position === null,
      ),
  ).toBe(true);
});

it("retains byte and word operand positions after the real producer qualifies an unknown M width", async () => {
  const { raw, source } = await snesStateChangeFixture([0xee, 0, 9], {
      m: null,
    }),
    increments = nodeFacts(source, "INC");
  references(source, raw);
  expect(increments).toHaveLength(2);
  expect(
    increments
      .map((fact) => fact.operand_reads!.map((read) => read.byte_position))
      .sort((a, b) => a.length - b.length),
  ).toEqual([[0], [0, 1]]);
  expect(
    increments.every((fact) =>
      fact.writes.every(
        (write) =>
          write.phase === "rmw-result" && write.certainty === "definite",
      ),
    ),
  ).toBe(true);
});

it("uses the same original invalidation positions for canonical accesses and write facts before or after a fresh write", async () => {
  for (const kind of [
    "flow-before-invalidation",
    "flow-after-invalidation",
  ] as const) {
    const { report: raw } = await snesGameplayFixture(kind),
      source = adaptSnesGameplaySource(raw),
      change = nodeFacts(
        source,
        kind === "flow-before-invalidation" ? "INC" : "STA",
      )[0]!;
    references(source, raw);
    expect(change.writes.map((write) => write.phase)).toEqual(
      kind === "flow-before-invalidation"
        ? ["unclassified", "rmw-result"]
        : ["store", "unclassified"],
    );
    expect(
      change.writes.find((write) => write.phase === "unclassified"),
    ).toMatchObject({ certainty: "possible", byte_position: null });
    expect(
      change.writes.find((write) => write.phase !== "unclassified"),
    ).toMatchObject({ certainty: "definite", byte_position: 0 });
  }
});
