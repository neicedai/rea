import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (at, value) => [
  0xa9,
  value,
  0x8f,
  at & 255,
  (at >>> 8) & 255,
  at >>> 16,
];
const copy = (at, bytes) =>
  bytes.flatMap((value, offset) => store(at + offset, value));
const cases = [
  { name: "jsr" },
  { name: "restricted", mask: 0x8f },
  { name: "sparse-bit", mask: 0x0b },
  { name: "split-range", mask: 0xfe, at: 0x102 },
  { name: "nonwrapping", value: 8, at: 0x101 },
  { name: "nmi", interrupt: "nmi" },
  { name: "irq", interrupt: "irq" },
  { name: "brk", interrupt: "brk" },
  { name: "cop", interrupt: "cop" },
  { name: "all-unknown", mask: 0, alias: true },
  { name: "pointer", pointer: true },
  { name: "pointer-alias", pointer: true, pointerAlias: true },
  { name: "port", port: true },
  { name: "dma", dma: true },
  { name: "hdma", hdma: true },
  { name: "fresh-native", fresh: true },
  { name: "code-alias", at: 0x10d, alias: true },
  { name: "other-page", at: 0x20f },
  { name: "mixed-e", mixed: true },
  { name: "interrupt-alias", interrupt: "nmi", at: 0x10d, blocked: true },
  { name: "opaque-cpu", write: "cpu" },
  { name: "opaque-range", write: "range" },
  { name: "opaque-sparse", write: "sparse" },
  { name: "opaque-domain", write: "domain" },
  { name: "opaque-port", write: "port" },
  { name: "opaque-dma", write: "dma" },
  { name: "opaque-hdma", write: "hdma" },
  { name: "opaque-nmi", interrupt: "nmi", write: "cpu" },
  { name: "opaque-irq", interrupt: "irq", write: "cpu" },
  { name: "opaque-brk", interrupt: "brk", write: "cpu" },
  { name: "opaque-cop", interrupt: "cop", write: "cpu" },
  { name: "opaque-nmi-hdma", interrupt: "nmi", write: "hdma" },
  { name: "opaque-irq-dma", interrupt: "irq", write: "dma" },
  { name: "opaque-top-alias", write: "cpu", writeAt: 0x12f, retained: 0 },
  { name: "opaque-older-alias", write: "cpu", writeAt: 0x120, retained: 1 },
  {
    name: "opaque-same-value",
    write: "cpu",
    writeAt: 0x120,
    writeValue: 1,
    retained: 1,
  },
  {
    name: "opaque-interrupt-alias",
    interrupt: "nmi",
    write: "cpu",
    writeAt: 0x12e,
    retained: 2,
  },
  { name: "opaque-unknown-alias", write: "cpu", mask: 0, retained: 0 },
];
const writer = (item) => {
  if (item.write === "cpu")
    return [
      ...store(0x7e0000 + (item.writeAt ?? 0x128), item.writeValue ?? 0x55),
      0x60,
    ];
  if (item.write === "range")
    return [
      0xad, 0x40, 0x21, 0x29, 3, 0x09, 0x28, 0xaa, 0xa9, 0x55, 0x9d, 0, 1, 0x60,
    ];
  if (item.write === "sparse")
    return [
      0xad,
      0x40,
      0x21,
      0x29,
      0xc0,
      0x09,
      0x28,
      0x8d,
      0x81,
      0x21,
      ...store(0x2180, 0x55),
      0x60,
    ];
  if (item.write === "domain")
    return [
      0xad,
      0x40,
      0x21,
      0x29,
      0x10,
      0x09,
      8,
      0x8d,
      0x81,
      0x21,
      ...Array.from({ length: 9 }, () => [0xad, 0x80, 0x21]).flat(),
      ...store(0x2180, 0x55),
      0x60,
    ];
  if (item.write === "port") return [...store(0x2180, 0x55), 0x60];
  if (item.write === "dma") return [...store(0x420b, 1), 0x60];
  return [0x60];
};
const fixture = (item) => {
  const original = snesCartridgeFixture("headered");
  const put = (at, bytes) => original.set(bytes, 512 + (at & 0x7fff));
  const at = item.at ?? 0x108,
    continuation = at + 3;
  const payload = [0x20, 0, 7, item.interrupt ? 0x40 : 0xdb];
  const prefix = [
    ...copy(
      0x7e0700,
      item.write
        ? writer(item)
        : item.pointer
          ? [0xdc, item.pointerAlias ? 0x0f : 0x18, 1]
          : item.port
            ? [0xad, 0x80, 0x21, 0x8f, 0, 9, 0x7e, 0x20, 0, 9, 0x60]
            : item.fresh
              ? [
                  0x18, 0xfb, 0xc2, 0x20, 0xa9, 0xf0, 0x1f, 0x1b, 0xe2, 0x30,
                  0x22, 0, 9, 0x7e, 0xdb,
                ]
              : item.mixed
                ? [0x5c, 0x0c, 1, 0]
                : [0x60],
    ),
    ...copy(0x7e0900, [item.fresh ? 0x6b : 0x60]),
    ...copy(item.pointerAlias ? 0x7e010f : 0x7e0118, [0, 9, 0]),
    ...copy(0x7e0300, [0x60]),
    ...store(
      0x2181,
      item.write
        ? (item.writeAt ?? 0x128) & 255
        : item.dma || item.hdma
          ? at & 255
          : 0,
    ),
    ...store(0x2182, item.write ? 1 : item.dma || item.hdma ? at >>> 8 : 3),
    ...store(0x2183, 0),
    ...store(0x4300, 0),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, item.write ? 0x94 : item.hdma ? 0x93 : 0x92),
    ...store(0x4304, 0x80),
    ...store(0x4305, item.write ? 1 : 4),
    ...store(0x4306, 0),
  ];
  if (!item.dma && !item.hdma) prefix.push(...copy(0x7e0000 + at, payload));
  if (item.dma || item.hdma)
    prefix.push(...store(item.dma ? 0x420b : 0x420c, 1));
  if (item.write === "hdma") prefix.push(...store(0x420c, 1));
  if (item.mixed) prefix.push(0x7b);
  prefix.push(
    0xad,
    0x40,
    0x21,
    0x29,
    255 ^ (item.mask ?? 15),
    0x09,
    item.value ?? 0,
    0x1b,
  );
  if (item.mixed) prefix.push(...copy(0x7e010c, [0xdb]));
  const checkpoint = 0x8000 + prefix.length;
  const hardware = item.interrupt === "nmi" || item.interrupt === "irq";
  const software = item.interrupt === "brk" || item.interrupt === "cop";
  put(0x8000, [
    ...prefix,
    ...(software
      ? [item.interrupt === "brk" ? 0 : 2, 0x55, 0xdb]
      : hardware
        ? [0xdb]
        : [0x5c, at & 255, at >>> 8, 0]),
  ]);
  put(0xa000, [0x5c, at & 255, at >>> 8, 0]);
  for (const vector of [0xfffa, 0xfffe, 0xfff4]) put(vector, [0, 0xa0]);
  put(0x9200, payload);
  put(0x9300, [0x84, ...payload, 0]);
  put(0x9400, item.write === "hdma" ? [1, 0x55, 0] : [0x55]);
  const roots = [
    {
      address: 0x8000,
      initial_cpu: { e: item.mixed ? null : true, m: true, x: true, c: false },
      initial_data_bank: 0,
      initial_direct_page: item.mixed ? 0x100 : 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: !!item.interrupt,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: hardware
        ? [{ before_address: checkpoint, kind: item.interrupt }]
        : [],
      hdma_events:
        item.hdma || item.write === "hdma"
          ? ["frame-start", ...Array(item.hdma ? 4 : 1).fill("scanline")].map(
              (kind) => ({
                before_address: item.write === "hdma" ? 0x700 : at,
                kind,
              }),
            )
          : [],
    },
  ];
  return {
    original,
    roots,
    at,
    continuation,
    checkpoint: checkpoint + (software ? 2 : 0),
  };
};
const decoded = (g, at) =>
  g.states.find((s) => s.status === "decoded" && s.address === at);

/** Authored wrap holes, aliases, interrupt status and transfer copies; no production planners. */
export async function verifyPackageSnesPageStack(invoke, workspace) {
  let workflows = 0,
    base,
    interruptBase,
    opaqueBase,
    opaqueInterruptBase;
  for (const item of cases) {
    const { original, roots, at, continuation, checkpoint } = fixture(item);
    const path = join(workspace, `literal-page-stack-${item.name}.smc`);
    await writeFile(path, original);
    const input = { path, roots, max_work_items: 256 };
    let evidence;
    try {
      evidence = await invoke("discover-snes-code", input);
    } catch (error) {
      throw new Error(`${item.name}: ${error.message}`, { cause: error });
    }
    workflows++;
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 256);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted", item.name);
    const call = decoded(graph, at);
    if (item.blocked) {
      assert.equal(call, undefined);
      assert.ok(
        graph.states.some(
          (s) =>
            s.status === "frontier" &&
            s.address === at &&
            s.reason === "unmapped-source",
        ),
      );
      assert.equal(
        graph.edges.some((e) => e.kind === "call"),
        false,
      );
    } else {
      assert.ok(call, item.name);
      assert.equal(call.instruction.mnemonic, "JSR");
      assert.equal(call.facts.sp_value, null);
      assert.equal(call.ram_writes.length, 0);
      assert.equal(call.io_writes.length, 0);
      assert.equal(call.dma_invalidation, null);
      assert.ok(
        decoded(graph, 0x700),
        `${item.name}: another physical page lost its same-low-byte code`,
      );
      if (item.mixed) {
        const calls = graph.states.filter(
          (s) => s.status === "decoded" && s.address === at,
        );
        assert.deepEqual(
          calls.map((s) => [s.context.e, s.facts_after.frame_index]),
          [
            [false, 0],
            [true, 1],
          ],
        );
        assert.deepEqual(calls[0].ram_invalidations[0].domain, {
          known_mask: 0x1ff0e,
          offset: 0xff,
          span: 0,
        });
        assert.deepEqual(calls[1].ram_invalidations[0].page_01_domain, {
          known_mask: 14,
          offset: 15,
          span: 0,
        });
        assert.deepEqual(
          graph.call_frames.map((f) => [
            f.model,
            f.parent_frame,
            f.return_address,
          ]),
          [
            ["opaque-native", null, continuation],
            ["opaque-emulation", null, continuation],
          ],
        );
        assert.equal(graph.stack_bytes.length, 4);
        assert.deepEqual(
          graph.states
            .filter((s) => s.status === "decoded" && s.address === 0x10c)
            .map((s) => [s.context.e, s.facts.frame_index]),
          [
            [false, 0],
            [true, 1],
          ],
        );
      } else if (item.write && item.retained !== undefined) {
        const store = graph.states.find(
          (s) =>
            s.status === "decoded" &&
            s.address >= 0x700 &&
            s.address < 0x800 &&
            s.instruction.mnemonic === "STA",
        );
        assert.ok(store, item.name);
        assert.equal(store.facts_after.stack_height, item.retained, item.name);
        assert.equal(
          store.facts_after.frame_index,
          item.retained === 2 ? 1 : null,
        );
        assert.equal(!!decoded(graph, continuation), item.retained === 2);
        assert.equal(
          graph.edges.some(
            (e) =>
              e.kind === "return" &&
              e.frame_index === 0 &&
              e.admission === "followed",
          ),
          false,
        );
        if (item.interrupt) assert.equal(!!decoded(graph, checkpoint), false);
      } else if (item.pointerAlias || item.fresh) {
        assert.equal(!!decoded(graph, continuation), false);
        assert.ok(
          graph.edges.some(
            (e) =>
              e.from_state === call.index &&
              e.kind === "call-continuation" &&
              e.admission === "unresolved",
          ),
        );
        if (item.pointerAlias) {
          assert.equal(graph.indirect_pointers[0].target_address, null);
          assert.equal(decoded(graph, 0x900), undefined);
        } else {
          assert.ok(
            graph.edges.some(
              (e) =>
                e.kind === "return" &&
                e.frame_index !== null &&
                e.admission === "followed",
            ),
          );
          assert.ok(graph.call_frames.some((f) => f.model === "physical-wram"));
        }
      } else {
        assert.equal(
          !!decoded(graph, continuation),
          !item.alias,
          `${item.name}: wrong continuation coverage`,
        );
        assert.ok(
          graph.edges.some(
            (e) =>
              e.kind === "return" &&
              e.target_address === continuation &&
              e.admission === "followed" &&
              e.frame_index !== null,
          ),
        );
        if (item.alias)
          assert.ok(
            graph.states.some(
              (s) =>
                s.status === "frontier" &&
                s.address === continuation &&
                s.reason === "unmapped-source",
            ),
          );
      }
      if (item.interrupt && item.retained === undefined) {
        assert.ok(
          graph.edges.some(
            (e) =>
              e.kind === "return" &&
              e.target_address === checkpoint &&
              e.admission === "followed" &&
              e.frame_index === 0,
          ),
        );
        const rti = graph.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        );
        assert.equal(rti.facts_after.interrupt_disable, false);
        assert.equal(rti.facts_after.decimal_mode, true);
        assert.ok(decoded(graph, checkpoint));
      }
      if (item.write) {
        assert.ok(graph.stack_bytes.every((b) => b.physical_address === null));
        const rts = graph.states.find(
          (s) =>
            s.status === "decoded" &&
            s.address >= 0x700 &&
            s.address < 0x800 &&
            s.instruction.mnemonic === "RTS",
        );
        assert.ok(rts, item.name);
        assert.equal(rts.facts.sp_value, null);
        assert.equal(
          rts.facts.stack_height,
          item.retained ?? (item.interrupt ? 5 : 2),
          item.name,
        );
        assert.equal(
          rts.facts.frame_index,
          item.retained === undefined || item.retained === 2
            ? item.interrupt
              ? 1
              : 0
            : null,
          item.name,
        );
        if (item.retained === undefined || item.retained === 2) {
          const frame = graph.call_frames[item.interrupt ? 1 : 0];
          const returned = graph.edges.find(
            (e) =>
              e.from_state === rts.index &&
              e.kind === "return" &&
              e.target_address === continuation &&
              e.frame_index === frame.index &&
              e.admission === "followed",
          );
          assert.ok(returned, item.name);
          assert.deepEqual(
            returned.stack_reads,
            [...frame.stack_indices].reverse(),
          );
        }
        if (item.write === "sparse" || item.write === "domain")
          assert.ok(
            graph.states.some(
              (s) =>
                s.address >= 0x700 &&
                s.address < 0x800 &&
                s.ram_invalidations?.some((f) =>
                  item.write === "sparse" ? "known_mask" in f : "domain" in f,
                ),
            ),
            item.name,
          );
        if (item.write === "dma" || item.write === "hdma")
          assert.ok(
            graph.ram_writes.some(
              (w) =>
                w.ram_offset === 0x128 &&
                w.value === 0x55 &&
                graph.states[w.state_index].status ===
                  (item.write === "dma" ? "dma-transfer" : "hdma-step"),
            ),
            item.name,
          );
      }
      if (item.dma || item.hdma)
        assert.equal(
          graph.states[
            graph.ram_writes[call.instruction.source_bytes[0].write_index]
              .state_index
          ].status,
          item.dma ? "dma-transfer" : "hdma-step",
        );
      if (item.port) {
        const read = decoded(graph, 0x700).data_reads[0];
        assert.equal(read.source, "wram-port");
        assert.equal(read.ram_offset, 0x300);
        assert.ok(decoded(graph, 0x900));
      }
    }
    const affected = item.interrupt
      ? (graph.states.find((s) => s.status === "interrupt-entry") ??
        graph.states.find(
          (s) => s.status === "decoded" && s.software_interrupt !== null,
        ))
      : call;
    assert.ok(affected, item.name);
    const footprints = affected.ram_invalidations.map(
      ({ reason: _reason, write_position: _position, ...f }) => f,
    );
    if (item.mask === 0)
      assert.deepEqual(footprints, [{ start: 0x100, end: 0x200 }]);
    else if (item.mask === 0xfe)
      assert.deepEqual(footprints, [
        { start: 0x100, end: 0x102 },
        { start: 0x1ff, end: 0x200 },
      ]);
    else if (item.value === 8)
      assert.ok(footprints.some((f) => f.domain && !f.page_01_domain));
    else if (!item.mixed && !item.mask)
      assert.deepEqual(footprints, [
        {
          page_01_domain: {
            known_mask: 14,
            offset: item.interrupt ? 14 : 15,
            span: item.interrupt ? 1 : 0,
          },
        },
      ]);
    assert.ok(
      graph.call_frames.every(
        (f) =>
          f.model === "opaque-emulation" ||
          item.fresh ||
          (item.mixed &&
            f.model === "opaque-native" &&
            graph.states[f.call_state].context.e === false),
      ),
    );
    if (item.name === "jsr") base = { input, graph };
    if (item.name === "nmi") interruptBase = { input, graph };
    if (item.name === "opaque-cpu") opaqueBase = { input, graph };
    if (item.name === "opaque-nmi") opaqueInterruptBase = { input, graph };
  }
  const call = decoded(base.graph, 0x108);
  const returned = base.graph.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTS",
  );
  for (const limit of [call.index, call.index + 1, returned.index + 1]) {
    const evidence = await invoke("discover-snes-code", {
      ...base.input,
      max_work_items: limit,
    });
    workflows++;
    assert.equal(evidence.parameters.max_work_items, limit);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, limit);
    assert.ok(graph.states.some((s) => s.status === "pending"));
    assert.equal(!!decoded(graph, 0x10b), false);
    assert.equal(graph.call_frames.length, limit > call.index ? 1 : 0);
  }
  const entry = interruptBase.graph.states.find(
    (s) => s.status === "interrupt-entry",
  );
  const rti = interruptBase.graph.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  for (const limit of [entry.index, entry.index + 1, rti.index]) {
    const evidence = await invoke("discover-snes-code", {
      ...interruptBase.input,
      max_work_items: limit,
    });
    workflows++;
    assert.equal(evidence.parameters.max_work_items, limit);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, limit);
    assert.equal(
      graph.states.some(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
      ),
      false,
    );
    assert.equal(
      graph.call_frames.length,
      limit <= entry.index ? 0 : limit <= entry.index + 1 ? 1 : 2,
    );
    assert.ok(graph.states.some((s) => s.status === "pending"));
  }
  for (const selected of [opaqueBase, opaqueInterruptBase]) {
    const boundary = selected.graph.states.find(
      (s) =>
        s.status === "decoded" &&
        (selected === opaqueBase
          ? s.address === 0x702
          : s.instruction.mnemonic === "RTI"),
    );
    assert.ok(boundary);
    const target =
      selected === opaqueBase
        ? 0x10b
        : selected.graph.edges.find(
            (e) =>
              e.from_state === boundary.index &&
              e.kind === "return" &&
              e.admission === "followed",
          ).target_address;
    for (const limit of [boundary.index, boundary.index + 1]) {
      const evidence = await invoke("discover-snes-code", {
        ...selected.input,
        max_work_items: limit,
      });
      workflows++;
      const graph = evidence.normalized_result.discovery;
      assert.equal(evidence.parameters.max_work_items, limit);
      assert.equal(graph.termination, "work-limit");
      assert.equal(graph.coverage.examined_states, limit);
      assert.ok(graph.states.some((s) => s.status === "pending"));
      assert.equal(!!decoded(graph, target), false);
      if (limit > boundary.index)
        assert.deepEqual(
          graph.states[boundary.index].facts_after,
          boundary.facts_after,
        );
    }
  }
  return { ok: true, workflows, original_unchanged: true };
}
