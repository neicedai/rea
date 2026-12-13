import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const mainInstructions = [
  [0x8000, 0x78, "SEI", "implied", "", [0x78]],
  [0x8001, 0x18, "CLC", "implied", "", [0x18]],
  [0x8002, 0xfb, "XCE", "implied", "", [0xfb]],
  [0x8003, 0xc2, "REP", "immediate-byte", "#$30", [0xc2, 0x30]],
  [0x8005, 0xa9, "LDA", "immediate-m", "#$1234", [0xa9, 0x34, 0x12]],
  [0x8008, 0xa2, "LDX", "immediate-x", "#$5678", [0xa2, 0x78, 0x56]],
  [0x800b, 0xe2, "SEP", "immediate-byte", "#$20", [0xe2, 0x20]],
  [0x800d, 0xa9, "LDA", "immediate-m", "#$AB", [0xa9, 0xab]],
  [0x800f, 0xe2, "SEP", "immediate-byte", "#$10", [0xe2, 0x10]],
  [0x8011, 0xa2, "LDX", "immediate-x", "#$CD", [0xa2, 0xcd]],
  [0x8013, 0x60, "RTS", "implied", "", [0x60]],
];
const context = (e, m, x, c) => ({ e, m, x, c });
const mainContexts = [
  context(true, true, true, null),
  context(true, true, true, null),
  context(true, true, true, false),
  context(false, true, true, true),
  context(false, false, false, true),
  context(false, false, false, true),
  context(false, false, false, true),
  context(false, true, false, true),
  context(false, true, false, true),
  context(false, true, true, true),
  context(false, true, true, true),
  context(false, true, true, true),
];

/** Literal W65C816 encodings and status transitions, never executing the program. */
export async function verifyPackageSnesCode(invoke, workspace) {
  const sources = new Map();
  let workflows = 0;
  const run = async (query = {}, kind = "code") => {
    let source = sources.get(kind);
    if (source === undefined) {
      const bytes = snesCartridgeFixture(kind);
      const path = join(workspace, `literal-${kind}.sfc`);
      await writeFile(path, bytes);
      source = {
        bytes,
        path,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      };
      sources.set(kind, source);
    }
    const evidence = await invoke("disassemble-snes-code", {
      path: source.path,
      ...query,
    });
    workflows++;
    assert.equal(evidence.subject.digest.sha256, source.sha256);
    const report = evidence.normalized_result;
    assert.deepEqual(report.cartridge.artifact, {
      path: source.path,
      bytes: source.bytes.length,
      sha256: source.sha256,
    });
    return report.disassembly;
  };
  const checkMain = (decoded, prefix) => {
    assert.equal(decoded.status, "derived");
    assert.equal(decoded.start_address, 0x8000);
    assert.equal(decoded.entry_source, "reset-vector");
    assert.equal(decoded.termination, "control-flow-boundary");
    assert.equal(decoded.instructions.length, 11);
    for (let index = 0; index < mainInstructions.length; index++) {
      const [address, opcode, mnemonic, mode, text, bytes] =
        mainInstructions[index];
      assert.deepEqual(decoded.instructions[index], {
        address,
        opcode,
        mnemonic,
        addressing_mode: mode,
        operand_text: text,
        length: bytes.length,
        source_bytes: bytes.map((value, position) => ({
          cpu_address: address + position,
          file_offset: prefix + address - 0x8000 + position,
          value,
        })),
        context_before: mainContexts[index],
        context_after: mainContexts[index + 1],
        flow: {
          kind: index === 10 ? "return" : "fallthrough",
          targets: [],
          indirect: index === 10,
        },
        next_address: address + bytes.length,
      });
    }
    assert.deepEqual(decoded.initial_cpu, mainContexts[0]);
    assert.deepEqual(decoded.final_cpu, mainContexts[11]);
    assert.equal(decoded.frontier.address, 0x8013);
    assert.deepEqual(decoded.frontier.source_bytes, [
      { cpu_address: 0x8013, file_offset: prefix + 19, value: 0x60 },
    ]);
  };
  checkMain(await run(), 0);
  checkMain(await run({}, "code-headered"), 512);
  for (const [address, mnemonic, bytes, flow, text] of [
    [
      0x8100,
      "JSR",
      [0x20, 0x34, 0x92],
      { kind: "call", targets: [0x009234], indirect: false },
      "$9234",
    ],
    [
      0x8110,
      "JSL",
      [0x22, 0x78, 0x56, 0xc0],
      { kind: "call", targets: [0xc05678], indirect: false },
      "$C05678",
    ],
    [
      0x8120,
      "BNE",
      [0xd0, 0xfc],
      { kind: "branch", targets: [0x00811e, 0x008122], indirect: false },
      "$00811E",
    ],
    [
      0x8130,
      "JMP",
      [0x6c, 0, 0x20],
      { kind: "jump", targets: [], indirect: true },
      "($2000)",
    ],
  ]) {
    const decoded = await run({
      start_address: address,
      initial_cpu: { e: true },
    });
    assert.equal(decoded.entry_source, "caller");
    assert.equal(decoded.termination, "control-flow-boundary");
    assert.equal(decoded.instructions.length, 1);
    const instruction = decoded.instructions[0];
    assert.equal(instruction.mnemonic, mnemonic);
    assert.equal(instruction.operand_text, text);
    assert.equal(instruction.length, bytes.length);
    assert.deepEqual(instruction.flow, flow);
    assert.deepEqual(
      instruction.source_bytes,
      bytes.map((value, index) => ({
        cpu_address: address + index,
        file_offset: address - 0x8000 + index,
        value,
      })),
    );
    assert.equal(decoded.frontier.address, address);
  }
  for (const [address, required, opcode, initial] of [
    [0x8005, "m", 0xa9, { e: false, x: false }],
    [0x8150, "x", 0xa2, { e: false, m: false }],
  ]) {
    const decoded = await run({ start_address: address, initial_cpu: initial });
    assert.equal(decoded.termination, "unknown-width");
    assert.deepEqual(decoded.instructions, []);
    assert.equal(decoded.frontier.address, address);
    assert.equal(decoded.frontier.required_flag, required);
    assert.deepEqual(decoded.frontier.source_bytes, [
      { cpu_address: address, file_offset: address - 0x8000, value: opcode },
    ]);
    assert.equal(decoded.final_cpu[required], null);
  }
  const pulled = await run({
    start_address: 0x8140,
    initial_cpu: { e: false, m: false, x: false, c: true },
  });
  assert.equal(pulled.termination, "unknown-width");
  assert.deepEqual(
    pulled.instructions.map((instruction) => instruction.mnemonic),
    ["PLP"],
  );
  assert.deepEqual(pulled.final_cpu, context(false, null, null, null));
  assert.equal(pulled.frontier.address, 0x8141);
  assert.equal(pulled.frontier.required_flag, "m");
  assert.deepEqual(pulled.frontier.source_bytes, [
    { cpu_address: 0x8141, file_offset: 0x141, value: 0xa9 },
  ]);
  for (const address of [0x7e8000, 0x002100]) {
    const decoded = await run({
      start_address: address,
      initial_cpu: { e: true },
    });
    assert.equal(decoded.termination, "unmapped-source");
    assert.deepEqual(decoded.instructions, []);
    assert.equal(decoded.frontier.address, address);
    assert.deepEqual(decoded.frontier.source_bytes, []);
  }
  const wrapped = await run({
    start_address: 0x01ffff,
    initial_cpu: { e: true },
  });
  assert.equal(wrapped.termination, "unmapped-source");
  assert.deepEqual(wrapped.instructions, []);
  assert.equal(wrapped.frontier.address, 0x01ffff);
  assert.deepEqual(wrapped.frontier.source_bytes, [
    { cpu_address: 0x01ffff, file_offset: 0xffff, value: 0xa9 },
  ]);
  assert.match(wrapped.frontier.message, /\$010000/u);
  const limited = await run({ instruction_count: 4 });
  assert.equal(limited.termination, "instruction-limit");
  assert.deepEqual(
    limited.instructions.map((instruction) => instruction.mnemonic),
    ["SEI", "CLC", "XCE", "REP"],
  );
  assert.equal(limited.frontier.address, 0x8005);
  assert.deepEqual(limited.final_cpu, context(false, false, false, true));
  for (const kind of ["ambiguous", "special"]) {
    const unavailable = await run({}, kind);
    assert.equal(unavailable.status, "unavailable");
    assert.ok(unavailable.reason);
    assert.equal("instructions" in unavailable, false);
  }
  for (const source of sources.values())
    assert.deepEqual(await readFile(source.path), source.bytes);
  assert.equal(workflows, 15);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Literal static 65C816 width transitions, byte/offset provenance, explicit unknown-width and unmapped frontiers, call/branch/indirect boundaries, copier prefixes and caller instruction limits. No execution, full CFG, decompilation or provider claim.",
  };
}
