import { err, ok, type Result } from "./result.js";

/** Only the status facts needed to determine 65C816 instruction widths. */
export interface SnesCpuDecodeContext {
  readonly e: boolean | null;
  readonly m: boolean | null;
  readonly x: boolean | null;
  readonly c: boolean | null;
}

export type SnesCpuInitialContext = Partial<SnesCpuDecodeContext>;

/** Architectural closure: emulation forces byte widths; either word width proves native mode. */
export const normalizeSnesDecodeContext = (
  context: SnesCpuDecodeContext,
): SnesCpuDecodeContext => {
  const e =
    context.e === true
      ? true
      : context.m === false || context.x === false
        ? false
        : context.e;
  const m = e === true ? true : context.m;
  const x = e === true ? true : context.x;
  return e === context.e && m === context.m && x === context.x
    ? context
    : { ...context, e, m, x };
};

export const SNES_ADDRESSING_MODES = [
  "implied",
  "accumulator",
  "immediate-m",
  "immediate-x",
  "immediate-byte",
  "immediate-word",
  "signature-byte",
  "direct",
  "direct-x",
  "direct-y",
  "direct-indirect",
  "direct-indexed-indirect",
  "direct-indirect-y",
  "direct-indirect-long",
  "direct-indirect-long-y",
  "stack-relative",
  "stack-relative-indirect-y",
  "absolute",
  "absolute-x",
  "absolute-y",
  "absolute-long",
  "absolute-long-x",
  "absolute-indirect",
  "absolute-indexed-indirect",
  "absolute-indirect-long",
  "relative-byte",
  "relative-word",
  "block-move",
] as const;
type SnesAddressingMode = (typeof SNES_ADDRESSING_MODES)[number];

interface SnesOpcode {
  readonly mnemonic: string;
  readonly mode: SnesAddressingMode;
}

// WDC W65C816S datasheet, March 13, 2024, Tables 5-4/5-5 and section 3.5.
// These are encoding facts, not the Ricoh 5A22's timing or device semantics.
// https://www.westerndesigncenter.com/wdc/documentation/w65c816s.pdf
const modes = {
  i: "implied",
  A: "accumulator",
  m: "immediate-m",
  x: "immediate-x",
  b: "immediate-byte",
  w: "immediate-word",
  s: "signature-byte",
  d: "direct",
  dx: "direct-x",
  dy: "direct-y",
  di: "direct-indirect",
  dix: "direct-indexed-indirect",
  diy: "direct-indirect-y",
  dl: "direct-indirect-long",
  dly: "direct-indirect-long-y",
  sr: "stack-relative",
  sry: "stack-relative-indirect-y",
  a: "absolute",
  ax: "absolute-x",
  ay: "absolute-y",
  l: "absolute-long",
  lx: "absolute-long-x",
  ai: "absolute-indirect",
  aix: "absolute-indexed-indirect",
  ail: "absolute-indirect-long",
  r: "relative-byte",
  rl: "relative-word",
  mv: "block-move",
} as const satisfies Readonly<Record<string, SnesAddressingMode>>;

const rows = [
  "BRK:s ORA:dix COP:s ORA:sr TSB:d ORA:d ASL:d ORA:dl PHP:i ORA:m ASL:A PHD:i TSB:a ORA:a ASL:a ORA:l",
  "BPL:r ORA:diy ORA:di ORA:sry TRB:d ORA:dx ASL:dx ORA:dly CLC:i ORA:ay INC:A TCS:i TRB:a ORA:ax ASL:ax ORA:lx",
  "JSR:a AND:dix JSL:l AND:sr BIT:d AND:d ROL:d AND:dl PLP:i AND:m ROL:A PLD:i BIT:a AND:a ROL:a AND:l",
  "BMI:r AND:diy AND:di AND:sry BIT:dx AND:dx ROL:dx AND:dly SEC:i AND:ay DEC:A TSC:i BIT:ax AND:ax ROL:ax AND:lx",
  "RTI:i EOR:dix WDM:s EOR:sr MVP:mv EOR:d LSR:d EOR:dl PHA:i EOR:m LSR:A PHK:i JMP:a EOR:a LSR:a EOR:l",
  "BVC:r EOR:diy EOR:di EOR:sry MVN:mv EOR:dx LSR:dx EOR:dly CLI:i EOR:ay PHY:i TCD:i JML:l EOR:ax LSR:ax EOR:lx",
  "RTS:i ADC:dix PER:rl ADC:sr STZ:d ADC:d ROR:d ADC:dl PLA:i ADC:m ROR:A RTL:i JMP:ai ADC:a ROR:a ADC:l",
  "BVS:r ADC:diy ADC:di ADC:sry STZ:dx ADC:dx ROR:dx ADC:dly SEI:i ADC:ay PLY:i TDC:i JMP:aix ADC:ax ROR:ax ADC:lx",
  "BRA:r STA:dix BRL:rl STA:sr STY:d STA:d STX:d STA:dl DEY:i BIT:m TXA:i PHB:i STY:a STA:a STX:a STA:l",
  "BCC:r STA:diy STA:di STA:sry STY:dx STA:dx STX:dy STA:dly TYA:i STA:ay TXS:i TXY:i STZ:a STA:ax STZ:ax STA:lx",
  "LDY:x LDA:dix LDX:x LDA:sr LDY:d LDA:d LDX:d LDA:dl TAY:i LDA:m TAX:i PLB:i LDY:a LDA:a LDX:a LDA:l",
  "BCS:r LDA:diy LDA:di LDA:sry LDY:dx LDA:dx LDX:dy LDA:dly CLV:i LDA:ay TSX:i TYX:i LDY:ax LDA:ax LDX:ay LDA:lx",
  "CPY:x CMP:dix REP:b CMP:sr CPY:d CMP:d DEC:d CMP:dl INY:i CMP:m DEX:i WAI:i CPY:a CMP:a DEC:a CMP:l",
  "BNE:r CMP:diy CMP:di CMP:sry PEI:di CMP:dx DEC:dx CMP:dly CLD:i CMP:ay PHX:i STP:i JML:ail CMP:ax DEC:ax CMP:lx",
  "CPX:x SBC:dix SEP:b SBC:sr CPX:d SBC:d INC:d SBC:dl INX:i SBC:m NOP:i XBA:i CPX:a SBC:a INC:a SBC:l",
  "BEQ:r SBC:diy SBC:di SBC:sry PEA:w SBC:dx INC:dx SBC:dly SED:i SBC:ay PLX:i XCE:i JSR:aix SBC:ax INC:ax SBC:lx",
] as const;

/** Every 8-bit opcode has a 65C816 encoding, including WDM's signature byte. */
const SNES_OPCODES: readonly SnesOpcode[] = rows.flatMap((row) =>
  row.split(" ").map((entry) => {
    const [mnemonic, short] = entry.split(":");
    if (mnemonic === undefined || short === undefined || !(short in modes))
      throw new Error("Invalid 65C816 opcode definition");
    return { mnemonic, mode: modes[short as keyof typeof modes] };
  }),
);

const addressIndices: Partial<Record<SnesAddressingMode, "x" | "y">> = {
  "direct-x": "x",
  "direct-y": "y",
  "direct-indexed-indirect": "x",
  "direct-indirect-y": "y",
  "direct-indirect-long-y": "y",
  "stack-relative-indirect-y": "y",
  "absolute-x": "x",
  "absolute-y": "y",
  "absolute-long-x": "x",
  "absolute-indexed-indirect": "x",
};
/** Address indices use the physical X/Y word; byte X supplies its architectural zero high byte. */
export const snesAddressIndex = (mode: SnesAddressingMode): "x" | "y" | null =>
  addressIndices[mode] ?? null;
/** Opcode admission shares the decoder's ISA table without fetching an operand. */
export const snesOpcodeIndex = (opcode: number): "x" | "y" | null => {
  const definition = SNES_OPCODES[opcode];
  return definition === undefined ? null : snesAddressIndex(definition.mode);
};

interface SnesRomByte {
  readonly file_offset: number;
  readonly value: number;
}

export type SnesCpuByte =
  | SnesRomByte
  | {
      readonly source: "ram";
      readonly ram_offset: number;
      readonly write_index: number;
      readonly value: number;
    }
  | {
      readonly source: "stack";
      readonly access: "ram";
      readonly ram_offset: number;
      readonly stack_index: number;
      readonly value: number;
    };
type SnesCpuSourceByte<Byte extends SnesCpuByte> = Byte & {
  readonly cpu_address: number;
};

/** Sequential disassembly admits ROM; discovery can supply path-qualified WRAM witnesses. */
export type SnesCpuByteReader<Byte extends SnesCpuByte = SnesRomByte> = (
  address: number,
) => Result<Byte, string>;

export const SNES_FLOW_KINDS = [
  "fallthrough",
  "branch",
  "jump",
  "call",
  "return",
  "interrupt",
  "wait",
  "stop",
] as const;
type SnesFlowKind = (typeof SNES_FLOW_KINDS)[number];

export interface SnesInstruction<Byte extends SnesCpuByte = SnesCpuByte> {
  readonly address: number;
  readonly opcode: number;
  readonly mnemonic: string;
  readonly addressing_mode: SnesAddressingMode;
  readonly operand_text: string;
  readonly length: number;
  readonly source_bytes: readonly SnesCpuSourceByte<Byte>[];
  readonly context_before: SnesCpuDecodeContext;
  readonly context_after: SnesCpuDecodeContext;
  readonly flow: {
    readonly kind: SnesFlowKind;
    readonly targets: readonly number[];
    readonly indirect: boolean;
  };
  readonly next_address: number;
}

type SnesInstructionFrontier<Byte extends SnesCpuByte> = {
  readonly address: number;
  readonly message: string;
  readonly source_bytes: readonly SnesCpuSourceByte<Byte>[];
} & (
  | { readonly reason: "unknown-width"; readonly required_flag: "m" | "x" }
  | { readonly reason: "unmapped-source"; readonly required_flag: null }
);

/** Instruction fetch and relative branches wrap PC within the current program bank. */
export const advanceSnesProgramCounter = (
  address: number,
  offset: number,
): number => (address & 0xff0000) | ((address + offset) & 0xffff);

/** A supplied context is independent of a reset entry's default decode assumptions. */
export const initialSnesDecodeContext = (
  entry: "reset-vector" | "caller",
  input?: SnesCpuInitialContext,
): SnesCpuDecodeContext => {
  const reset = input === undefined && entry === "reset-vector";
  const e = input?.e ?? (reset ? true : null);
  return normalizeSnesDecodeContext({
    e,
    m: input?.m ?? (reset ? true : null),
    x: input?.x ?? (reset ? true : null),
    c: input?.c ?? null,
  });
};

const oneByteModes = new Set<SnesAddressingMode>(["implied", "accumulator"]);
const twoByteModes = new Set<SnesAddressingMode>([
  "immediate-byte",
  "signature-byte",
  "direct",
  "direct-x",
  "direct-y",
  "direct-indirect",
  "direct-indexed-indirect",
  "direct-indirect-y",
  "direct-indirect-long",
  "direct-indirect-long-y",
  "stack-relative",
  "stack-relative-indirect-y",
  "relative-byte",
]);
const fourByteModes = new Set<SnesAddressingMode>([
  "absolute-long",
  "absolute-long-x",
]);
const carryWriters = new Set([
  "ADC",
  "SBC",
  "ASL",
  "LSR",
  "ROL",
  "ROR",
  "CMP",
  "CPX",
  "CPY",
]);
const conditionalBranches = new Set([
  "BPL",
  "BMI",
  "BVC",
  "BVS",
  "BCC",
  "BCS",
  "BNE",
  "BEQ",
]);
const hex = (value: number, digits: number): string =>
  `$${value.toString(16).toUpperCase().padStart(digits, "0")}`;

const changedContext = (
  before: SnesCpuDecodeContext,
  mnemonic: string,
  operand: number,
): SnesCpuDecodeContext => {
  let { e, m, x, c } = before;
  if (mnemonic === "CLC") c = false;
  else if (mnemonic === "SEC") c = true;
  else if (mnemonic === "XCE") {
    e = before.c;
    c = before.e;
    if (e === null) {
      if (m !== true) m = null;
      if (x !== true) x = null;
    }
  } else if (mnemonic === "PLP" || mnemonic === "RTI") {
    m = null;
    x = null;
    c = null;
  } else if (mnemonic === "REP" || mnemonic === "SEP") {
    const set = mnemonic === "SEP";
    if ((operand & 1) !== 0) c = set;
    if ((operand & 0x20) !== 0)
      m = set || e === true ? true : e === false || m === false ? false : null;
    if ((operand & 0x10) !== 0)
      x = set || e === true ? true : e === false || x === false ? false : null;
  } else if (carryWriters.has(mnemonic)) c = null;
  return normalizeSnesDecodeContext({ e, m, x, c });
};

const instructionFlow = (
  mnemonic: string,
  mode: SnesAddressingMode,
  address: number,
  next: number,
  operand: number,
): SnesInstruction["flow"] => {
  if (
    conditionalBranches.has(mnemonic) ||
    mnemonic === "BRA" ||
    mnemonic === "BRL"
  ) {
    const bits = mode === "relative-byte" ? 8 : 16;
    const signed = operand >= 2 ** (bits - 1) ? operand - 2 ** bits : operand;
    const target = advanceSnesProgramCounter(next, signed);
    return {
      kind: "branch",
      targets: conditionalBranches.has(mnemonic) ? [target, next] : [target],
      indirect: false,
    };
  }
  if (
    mnemonic === "JSR" ||
    mnemonic === "JSL" ||
    mnemonic === "JMP" ||
    mnemonic === "JML"
  ) {
    const indirect =
      mode === "absolute-indirect" ||
      mode === "absolute-indexed-indirect" ||
      mode === "absolute-indirect-long";
    return {
      kind: mnemonic === "JSR" || mnemonic === "JSL" ? "call" : "jump",
      targets: indirect
        ? []
        : [mode === "absolute-long" ? operand : (address & 0xff0000) | operand],
      indirect,
    };
  }
  if (["RTS", "RTL", "RTI"].includes(mnemonic))
    return { kind: "return", targets: [], indirect: true };
  if (mnemonic === "BRK" || mnemonic === "COP")
    return { kind: "interrupt", targets: [], indirect: true };
  if (mnemonic === "WAI") return { kind: "wait", targets: [], indirect: false };
  if (mnemonic === "STP") return { kind: "stop", targets: [], indirect: false };
  return { kind: "fallthrough", targets: [], indirect: false };
};

const operandText = (
  mode: SnesAddressingMode,
  value: number,
  length: number,
  address: number,
  bytes: readonly { readonly value: number }[],
): string => {
  const direct = hex(value, 2),
    absolute = hex(value, 4),
    long = hex(value, 6);
  switch (mode) {
    case "implied":
      return "";
    case "accumulator":
      return "A";
    case "immediate-m":
    case "immediate-x":
      return `#${hex(value, (length - 1) * 2)}`;
    case "immediate-byte":
    case "signature-byte":
      return `#${direct}`;
    case "immediate-word":
      return `#${absolute}`;
    case "direct":
      return direct;
    case "direct-x":
      return `${direct},X`;
    case "direct-y":
      return `${direct},Y`;
    case "direct-indirect":
      return `(${direct})`;
    case "direct-indexed-indirect":
      return `(${direct},X)`;
    case "direct-indirect-y":
      return `(${direct}),Y`;
    case "direct-indirect-long":
      return `[${direct}]`;
    case "direct-indirect-long-y":
      return `[${direct}],Y`;
    case "stack-relative":
      return `${direct},S`;
    case "stack-relative-indirect-y":
      return `(${direct},S),Y`;
    case "absolute":
      return absolute;
    case "absolute-x":
      return `${absolute},X`;
    case "absolute-y":
      return `${absolute},Y`;
    case "absolute-long":
      return long;
    case "absolute-long-x":
      return `${long},X`;
    case "absolute-indirect":
      return `(${absolute})`;
    case "absolute-indexed-indirect":
      return `(${absolute},X)`;
    case "absolute-indirect-long":
      return `[${absolute}]`;
    case "relative-byte":
    case "relative-word": {
      const bits = mode === "relative-byte" ? 8 : 16;
      const signed = value >= 2 ** (bits - 1) ? value - 2 ** bits : value;
      return hex(advanceSnesProgramCounter(address, length + signed), 6);
    }
    // WDC encodes destination bank first, source bank second. Text uses source,destination.
    case "block-move":
      return `${hex(bytes[2]?.value ?? 0, 2)},${hex(bytes[1]?.value ?? 0, 2)}`;
  }
};

/** Decode one instruction without executing it, reading data pointers, or guessing widths. */
export const decodeSnesInstruction = <Byte extends SnesCpuByte>(
  read: SnesCpuByteReader<Byte>,
  address: number,
  inputContext: SnesCpuDecodeContext,
): Result<SnesInstruction<Byte>, SnesInstructionFrontier<Byte>> => {
  const context = normalizeSnesDecodeContext(inputContext);
  const source: SnesCpuSourceByte<Byte>[] = [];
  const fetch = (
    index: number,
  ): Result<number, SnesInstructionFrontier<Byte>> => {
    const cpuAddress = advanceSnesProgramCounter(address, index);
    const result = read(cpuAddress);
    if (!result.ok)
      return err({
        address,
        reason: "unmapped-source",
        message: `Cannot fetch CPU byte ${hex(cpuAddress, 6)}: ${result.error}`,
        required_flag: null,
        source_bytes: source,
      });
    source.push({ cpu_address: cpuAddress, ...result.value });
    return ok(result.value.value);
  };
  const first = fetch(0);
  if (!first.ok) return first;
  const definition = SNES_OPCODES[first.value];
  if (definition === undefined)
    throw new Error("CPU byte reader returned an invalid opcode");
  const { mnemonic, mode } = definition;
  const required =
    mode === "immediate-m" ? "m" : mode === "immediate-x" ? "x" : null;
  if (required !== null && context[required] === null)
    return err({
      address,
      reason: "unknown-width",
      message: `${mnemonic} immediate width requires a known ${required.toUpperCase()} flag.`,
      required_flag: required,
      source_bytes: source,
    });
  const length =
    required !== null
      ? context[required] === true
        ? 2
        : 3
      : oneByteModes.has(mode)
        ? 1
        : twoByteModes.has(mode)
          ? 2
          : fourByteModes.has(mode)
            ? 4
            : 3;
  let operand = 0;
  for (let index = 1; index < length; index += 1) {
    const part = fetch(index);
    if (!part.ok) return part;
    operand += part.value * 2 ** ((index - 1) * 8);
  }
  const next = advanceSnesProgramCounter(address, length);
  return ok({
    address,
    opcode: first.value,
    mnemonic,
    addressing_mode: mode,
    operand_text: operandText(mode, operand, length, address, source),
    length,
    source_bytes: source,
    context_before: { ...context },
    context_after: changedContext(context, mnemonic, operand),
    flow: instructionFlow(mnemonic, mode, address, next, operand),
    next_address: next,
  });
};
