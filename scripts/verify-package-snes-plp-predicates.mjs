import { verifySnesRegisterFlow } from "./lib/snes-register-flow.mjs";
const profiles = [
  { name: "native-compare-only", reg: "x", middle: [0xe0, 0x20] },
  { name: "native-flags-only", reg: "x", middle: [0xe2, 0x83] },
  { name: "emulation-compare-only", reg: "y", emu: true, middle: [0xc0, 0x20] },
  { name: "native-value-clobbered", reg: "a", value: true, middle: [0xc9, 1] },
  {
    name: "native-nested-compare",
    reg: "x",
    nested: true,
    middle: [0xe0, 0x20],
  },
  {
    name: "native-handler-compare",
    reg: "x",
    interrupt: true,
    handler: [0xe0, 0x20, 0x40],
  },
  {
    name: "native-handler-flags",
    reg: "x",
    interrupt: true,
    handler: [0xe2, 0x83, 0x40],
  },
  { name: "native-word-flags", reg: "x", word: true, middle: [0xe2, 0x83] },
  {
    name: "native-handler-php-compare",
    reg: "x",
    interrupt: true,
    handler: [0x08, 0xe0, 0x20, 0x28, 0x40],
  },
  {
    name: "emulation-irq-compare",
    reg: "y",
    emu: true,
    interrupt: true,
    kind: "irq",
    handler: [0xc0, 0x20, 0x40],
  },
  {
    name: "native-reload-x",
    reg: "x",
    lost: true,
    middle: [0xae, 0x40, 0x21, 0xe2, 0x83],
  },
  {
    name: "native-reload-a",
    reg: "a",
    value: true,
    lost: true,
    middle: [0xaf, 0x40, 0x21, 0, 0x29, 1, 0xc9, 1],
  },
  {
    name: "native-word-flags-truncated",
    reg: "x",
    word: true,
    relation_reg: null,
    relation_bytes: { low: "x_low", high: null },
    middle: [0xe2, 0x10, 0xe2, 0x83],
  },
  {
    name: "native-handler-reload",
    reg: "x",
    interrupt: true,
    lost: true,
    handler: [0xae, 0x40, 0x21, 0xe2, 0x83, 0x40],
  },
  { name: "native-control", reg: "x", plain: true },
  { name: "native-cpx", reg: "x" },
  { name: "emulation-cpy", reg: "y", emu: true },
  { name: "native-cmp", reg: "a" },
  { name: "native-zero", reg: "a", value: true },
  { name: "native-partial-flags", reg: "x", middle: [0xaf, 0x40, 0x21, 0] },
  { name: "native-nested-php", reg: "x", nested: true },
  { name: "native-handler-php", reg: "x", interrupt: true },
  {
    name: "native-word-truncated",
    reg: "x",
    relation_reg: null,
    relation_bytes: { low: "x_low", high: null },
    word: true,
    middle: [0xe2, 0x10],
  },
  {
    name: "native-status-alias",
    reg: "x",
    lost: true,
    alias: true,
    middle: [0xa9, 0x32, 0x8f, 0xed, 0x1f, 0],
  },
  { name: "native-raw-repush", reg: "x", lost: true, middle: [0x68, 0x48] },
  { name: "native-unbalanced", reg: "x", unbalanced: true },
  { name: "native-interrupt-status", reg: "x", consume: true },
  { name: "native-word", reg: "x", word: true },
  { name: "native-opaque", reg: "x", opaque: true },
  { name: "emulation-opaque", reg: "x", emu: true, opaque: true },
  { name: "emulation-interrupt-status", reg: "x", emu: true, consume: true },
  {
    name: "native-interrupt-decimal",
    reg: "x",
    consume: true,
    decimal: true,
    unreturned: true,
  },
  { name: "native-data-status", reg: "x", data: true, lost: true },
  { name: "emulation-handler-php", reg: "x", emu: true, interrupt: true },
  {
    name: "native-value-split",
    reg: "a",
    value: "split",
    middle: [0x89, 0x0f],
  },
];

export function verifyPackageSnesPlpPredicates(invoke, workspace) {
  return verifySnesRegisterFlow(
    invoke,
    workspace,
    profiles,
    "literal-plp-predicates",
    (p, c) =>
      p.name === "native-cpx" || p.name === "native-compare-only"
        ? [c.plps[0], c.indirect, c.code]
        : p.name === "native-handler-php" ||
            p.name === "native-handler-php-compare"
          ? [c.plps[0], c.rtiAt]
          : p.name === "native-interrupt-status"
            ? [c.plps[0], c.code, c.dropAt]
            : p.name === "native-handler-flags"
              ? [c.rtiAt]
              : p.name === "native-opaque" || p.name === "native-reload-x"
                ? [c.plps[0]]
                : [],
  );
}
