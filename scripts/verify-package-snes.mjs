import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { json, run, runWithStatus } from "./lib/verify-package-core.mjs";
import { verifyPackageSnesCartridge } from "./verify-package-snes-cartridge.mjs";
import { verifyPackageSnesCode } from "./verify-package-snes-code.mjs";
import { verifyPackageSnesDiscovery } from "./verify-package-snes-discovery.mjs";
import { verifyPackageSnesXbaCopy } from "./verify-package-snes-xba-copy.mjs";
import { verifyPackageSnesXbaSlices } from "./verify-package-snes-xba-slices.mjs";
import { verifyPackageSnesLogicalCopy } from "./verify-package-snes-logical-copy.mjs";
import { verifyPackageSnesBytePair } from "./verify-package-snes-byte-pair.mjs";
import { verifyPackageSnesStackAllocation } from "./verify-package-snes-stack-allocation.mjs";
import { verifyPackageSnesXceStack } from "./verify-package-snes-xce-stack.mjs";
import { verifyPackageSnesStackPivot } from "./verify-package-snes-stack-pivot.mjs";
import { verifyPackageSnesMultiAnchor } from "./verify-package-snes-multi-anchor.mjs";
import { verifyPackageSnesReturnPredicates } from "./verify-package-snes-return-predicates.mjs";
import { verifyPackageSnesPartialCompare } from "./verify-package-snes-partial-compare.mjs";
import { verifyPackageSnesPartialValue } from "./verify-package-snes-partial-value.mjs";
import { verifyPackageSnesValueSnapshot } from "./verify-package-snes-value-snapshot.mjs";
import { verifyPackageSnesJointFlags } from "./verify-package-snes-joint-flags.mjs";
import { verifyPackageSnesNzStatus } from "./verify-package-snes-nz-status.mjs";
import { verifyPackageSnesArithmeticFlags } from "./verify-package-snes-arithmetic-flags.mjs";
import { verifyPackageSnesInputPredicate } from "./verify-package-snes-input-predicate.mjs";
import { verifyPackageSnesRamOperands } from "./verify-package-snes-ram-operands.mjs";
import { verifyPackageSnesReadKnowledge } from "./verify-package-snes-read-knowledge.mjs";
import { verifyPackageSnesLogicalOperands } from "./verify-package-snes-logical-operands.mjs";
import { verifyPackageSnesComparisonOperands } from "./verify-package-snes-comparison-operands.mjs";
import { verifyPackageSnesBitExpressions } from "./verify-package-snes-bit-expressions.mjs";
import { verifyPackageSnesValueDomains } from "./verify-package-snes-value-domains.mjs";
import { verifyPackageSnesValueImages } from "./verify-package-snes-value-images.mjs";
import { verifyPackageSnesShiftImages } from "./verify-package-snes-shift-images.mjs";
import { verifyPackageSnesLogicalImages } from "./verify-package-snes-logical-images.mjs";
import { verifyPackageSnesCompareImages } from "./verify-package-snes-compare-images.mjs";
import { verifyPackageSnesArithmeticDomains } from "./verify-package-snes-arithmetic-domains.mjs";
import { verifyPackageSnesBitTestDomains } from "./verify-package-snes-bit-test-domains.mjs";
import { verifyPackageSnesHiddenAhBit } from "./verify-package-snes-hidden-ah-bit.mjs";
import { verifyPackageSnesBitHistoryCoordinates } from "./verify-package-snes-bit-history-coordinates.mjs";
import { verifyPackageSnesQualifiedFetch } from "./verify-package-snes-qualified-fetch.mjs";
import { verifyPackageSnesSplitConditions } from "./verify-package-snes-split-conditions.mjs";
import { verifyPackageSnesByteProjection } from "./verify-package-snes-byte-projection.mjs";
import { verifyPackageSnesFlagBytes } from "./verify-package-snes-flag-bytes.mjs";
import { verifyPackageSnesRegisterAliases } from "./verify-package-snes-register-aliases.mjs";
import { verifyPackageSnesRegisterRestore } from "./verify-package-snes-register-restore.mjs";
import { verifyPackageSnesPlpPredicates } from "./verify-package-snes-plp-predicates.mjs";
import { verifyPackageSnesControlFlow } from "./verify-package-snes-control-flow.mjs";
import { verifyPackageSnesRam } from "./verify-package-snes-ram.mjs";
import { verifyPackageSnesData } from "./verify-package-snes-data.mjs";
import { verifyPackageSnesRamCode } from "./verify-package-snes-ram-code.mjs";
import { verifyPackageSnesWramPort } from "./verify-package-snes-wram-port.mjs";
import { verifyPackageSnesDma } from "./verify-package-snes-dma.mjs";
import { verifyPackageSnesHdma } from "./verify-package-snes-hdma.mjs";
import { verifyPackageSnesInterrupts } from "./verify-package-snes-interrupts.mjs";
import { verifyPackageSnesSoftwareInterrupts } from "./verify-package-snes-software-interrupts.mjs";
import { verifyPackageSnesEvidence } from "./verify-package-snes-evidence.mjs";
import { verifyPackageSnesBitOperations } from "./verify-package-snes-bit-operations.mjs";
import { verifyPackageSnesArithmetic } from "./verify-package-snes-arithmetic.mjs";
import { verifyPackageSnesConditions } from "./verify-package-snes-conditions.mjs";
import { verifyPackageSnesStatus } from "./verify-package-snes-status.mjs";
import { verifyPackageSnesStackReturns } from "./verify-package-snes-stack-returns.mjs";
import { verifyPackageSnesRamStack } from "./verify-package-snes-ram-stack.mjs";
import { verifyPackageSnesStatusFlow } from "./verify-package-snes-status-flow.mjs";
import { verifyPackageSnesRegisterStatus } from "./verify-package-snes-register-status.mjs";
import { verifyPackageSnesKnownBits } from "./verify-package-snes-known-bits.mjs";
import { verifyPackageSnesDecimalBits } from "./verify-package-snes-decimal-bits.mjs";
import { verifyPackageSnesBinaryFlags } from "./verify-package-snes-binary-flags.mjs";
import { verifyPackageSnesValuePredicate } from "./verify-package-snes-value-predicate.mjs";
import { verifyPackageSnesLiveWidth } from "./verify-package-snes-live-width.mjs";
import { verifyPackageSnesMode } from "./verify-package-snes-mode.mjs";
import { verifyPackageSnesStackPointer } from "./verify-package-snes-stack-pointer.mjs";
import { verifyPackageSnesBlockMove } from "./verify-package-snes-block-move.mjs";
import { verifyPackageSnesPointerReads } from "./verify-package-snes-pointer-reads.mjs";
import { verifyPackageSnesPortFootprint } from "./verify-package-snes-port-footprint.mjs";
import { verifyPackageSnesIrqCondition } from "./verify-package-snes-irq-condition.mjs";
import { verifyPackageSnesECondition } from "./verify-package-snes-e-condition.mjs";
import { verifyPackageSnesWidthCondition } from "./verify-package-snes-width-condition.mjs";
import { verifyPackageSnesApuIo } from "./verify-package-snes-apu-io.mjs";
import { verifyPackageSnesDataFootprint } from "./verify-package-snes-data-footprint.mjs";
import { verifyPackageSnesBlockFootprint } from "./verify-package-snes-block-footprint.mjs";
import { verifyPackageSnesStackWindow } from "./verify-package-snes-stack-window.mjs";
import { verifyPackageSnesReturnBanks } from "./verify-package-snes-return-banks.mjs";
import { verifyPackageSnesCallProof } from "./verify-package-snes-call-proof.mjs";
import { verifyPackageSnesWriteFootprint } from "./verify-package-snes-write-footprint.mjs";
import { verifyPackageSnesAddressRegisters } from "./verify-package-snes-address-registers.mjs";
import { verifyPackageSnesPortDomains } from "./verify-package-snes-port-domains.mjs";
import { verifyPackageSnesWriteOrder } from "./verify-package-snes-write-order.mjs";
import { verifyPackageSnesOperandModes } from "./verify-package-snes-operand-modes.mjs";
import { verifyPackageSnesValueReuse } from "./verify-package-snes-value-reuse.mjs";
import { verifyPackageSnesControlOutcomes } from "./verify-package-snes-control-outcomes.mjs";
import { verifyPackageSnesStackBus } from "./verify-package-snes-stack-bus.mjs";
import { verifyPackageSnesStackDma } from "./verify-package-snes-stack-dma.mjs";
import { verifyPackageSnesPrefetch } from "./verify-package-snes-prefetch.mjs";
import { verifyPackageSnesDmaGrace } from "./verify-package-snes-dma-grace.mjs";
import { verifyPackageSnesCallPrefix } from "./verify-package-snes-call-prefix.mjs";
import { verifyPackageSnesStackFootprint } from "./verify-package-snes-stack-footprint.mjs";
import { verifyPackageSnesCallInterleave } from "./verify-package-snes-call-interleave.mjs";
import { verifyPackageSnesPageStack } from "./verify-package-snes-page-stack.mjs";
import { verifyPackageSnesRelativeStack } from "./verify-package-snes-relative-stack.mjs";
import { verifyPackageSnesStackReads } from "./verify-package-snes-stack-reads.mjs";
import { verifyPackageSnesNativeStack } from "./verify-package-snes-native-stack.mjs";
import { verifyPackageSnesStackWidth } from "./verify-package-snes-stack-width.mjs";
import { verifyPackageSnesModeStack } from "./verify-package-snes-mode-stack.mjs";
import { verifyPackageSnesStackCopy } from "./verify-package-snes-stack-copy.mjs";
import { verifyPackageSnesAccumulatorCopy } from "./verify-package-snes-accumulator-copy.mjs";
import { verifyPackageSnesStackUnwind } from "./verify-package-snes-stack-unwind.mjs";
import { verifyPackageSnesStackArithmetic } from "./verify-package-snes-stack-arithmetic.mjs";
import { verifyPackageSnesStackBinding } from "./verify-package-snes-stack-binding.mjs";
import { verifyPackageSnesRelativeValues } from "./verify-package-snes-relative-values.mjs";
import { verifyPackageSnesStackConditions } from "./verify-package-snes-stack-conditions.mjs";
import { verifyPackageSnesHighStack } from "./verify-package-snes-high-stack.mjs";
import { verifyPackageSnesBitPredicates } from "./verify-package-snes-bit-predicates.mjs";
import { verifyPackageSnesComparison } from "./verify-package-snes-comparison.mjs";
import { verifyPackageSnesMemoryWidth } from "./verify-package-snes-memory-width.mjs";
import { verifyPackageSnesAccumulatorWidth } from "./verify-package-snes-accumulator-width.mjs";
import { verifyPackageSnesRegisterWidth } from "./verify-package-snes-register-width.mjs";
import { verifyPackageSnesIndexWidth } from "./verify-package-snes-index-width.mjs";
import { verifyPackageSnesDirectPage } from "./verify-package-snes-direct-page.mjs";
import { verifyPackageSnesDecimalMode } from "./verify-package-snes-decimal-mode.mjs";
import { verifyPackageSnesCarryInput } from "./verify-package-snes-carry-input.mjs";
import { verifyPackageSnesStackAccessMode } from "./verify-package-snes-stack-access-mode.mjs";
import { verifyPackageSnesStatusMask } from "./verify-package-snes-status-mask.mjs";
import { verifyPackageSnesStackCollision } from "./verify-package-snes-stack-collision.mjs";
import { verifyPackageSnesStackBacking } from "./verify-package-snes-stack-backing.mjs";
import { verifyPackageSnesLocatedMode } from "./verify-package-snes-located-mode.mjs";
import { verifyPackageSnesUnownedPull } from "./verify-package-snes-unowned-pull.mjs";
import { verifyPackageSnesPullHigh } from "./verify-package-snes-pull-high.mjs";
import { verifyPackageSnesRegisterHigh } from "./verify-package-snes-register-high.mjs";
import { verifyPackageSnesHighArithmetic } from "./verify-package-snes-high-arithmetic.mjs";
import { verifyPackageSnesStatusPointerMode } from "./verify-package-snes-status-pointer-mode.mjs";
import { verifyPackageSnesExchange } from "./verify-package-snes-exchange.mjs";

/** Focused shipped-CLI SFC checks, independent of a disassembler installation. */
export async function verifyPackageSnes({ cli, workspace, environment }) {
  const invoke = async (command, input) =>
    json(
      await run(cli, [command, JSON.stringify(input), "--json"], environment, {
        maxBuffer: 32 * 1024 * 1024,
      }),
    );
  const cartridge = await verifyPackageSnesCartridge(invoke, workspace);
  const code = await verifyPackageSnesCode(invoke, workspace);
  const discovery = await verifyPackageSnesDiscovery(invoke, workspace);
  const controlFlow = await verifyPackageSnesControlFlow(invoke, workspace);
  const ram = await verifyPackageSnesRam(invoke, workspace);
  const data = await verifyPackageSnesData(invoke, workspace);
  const ramCode = await verifyPackageSnesRamCode(invoke, workspace);
  const wramPort = await verifyPackageSnesWramPort(invoke, workspace);
  const dma = await verifyPackageSnesDma(invoke, workspace);
  const hdma = await verifyPackageSnesHdma(invoke, workspace);
  const interrupts = await verifyPackageSnesInterrupts(invoke, workspace);
  const softwareInterrupts = await verifyPackageSnesSoftwareInterrupts(
    invoke,
    workspace,
  );
  const evidence = await verifyPackageSnesEvidence(invoke, workspace);
  const bitOperations = await verifyPackageSnesBitOperations(invoke, workspace);
  const arithmetic = await verifyPackageSnesArithmetic(invoke, workspace);
  const conditions = await verifyPackageSnesConditions(invoke, workspace);
  const status = await verifyPackageSnesStatus(invoke, workspace);
  const stackReturns = await verifyPackageSnesStackReturns(invoke, workspace);
  const ramStack = await verifyPackageSnesRamStack(invoke, workspace);
  const statusFlow = await verifyPackageSnesStatusFlow(invoke, workspace);
  const registerStatus = await verifyPackageSnesRegisterStatus(
    invoke,
    workspace,
  );
  const knownBits = await verifyPackageSnesKnownBits(invoke, workspace);
  const decimalBits = await verifyPackageSnesDecimalBits(invoke, workspace);
  const binaryFlags = await verifyPackageSnesBinaryFlags(invoke, workspace);
  const valuePredicate = await verifyPackageSnesValuePredicate(
    invoke,
    workspace,
  );
  const liveWidth = await verifyPackageSnesLiveWidth(invoke, workspace);
  const mode = await verifyPackageSnesMode(invoke, workspace);
  const stackPointer = await verifyPackageSnesStackPointer(invoke, workspace);
  const blockMove = await verifyPackageSnesBlockMove(invoke, workspace);
  const pointerReads = await verifyPackageSnesPointerReads(invoke, workspace);
  const portFootprint = await verifyPackageSnesPortFootprint(invoke, workspace);
  const irqCondition = await verifyPackageSnesIrqCondition(invoke, workspace);
  const eCondition = await verifyPackageSnesECondition(invoke, workspace);
  const widthCondition = await verifyPackageSnesWidthCondition(
    invoke,
    workspace,
  );
  const apuIo = await verifyPackageSnesApuIo(invoke, workspace);
  const dataFootprint = await verifyPackageSnesDataFootprint(invoke, workspace);
  const blockFootprint = await verifyPackageSnesBlockFootprint(
    invoke,
    workspace,
  );
  const stackWindow = await verifyPackageSnesStackWindow(invoke, workspace);
  const returnBanks = await verifyPackageSnesReturnBanks(invoke, workspace);
  const callProof = await verifyPackageSnesCallProof(invoke, workspace);
  const writeFootprint = await verifyPackageSnesWriteFootprint(
    invoke,
    workspace,
  );
  const addressRegisters = await verifyPackageSnesAddressRegisters(
    invoke,
    workspace,
  );
  const unknown = join(workspace, "unidentified.sfc");
  const portDomains = await verifyPackageSnesPortDomains(invoke, workspace);
  const writeOrder = await verifyPackageSnesWriteOrder(invoke, workspace);
  const operandModes = await verifyPackageSnesOperandModes(invoke, workspace);
  const valueReuse = await verifyPackageSnesValueReuse(invoke, workspace);
  const controlOutcomes = await verifyPackageSnesControlOutcomes(
    invoke,
    workspace,
  );
  const stackBus = await verifyPackageSnesStackBus(invoke, workspace);
  const stackDma = await verifyPackageSnesStackDma(invoke, workspace);
  const prefetch = await verifyPackageSnesPrefetch(invoke, workspace);
  const dmaGrace = await verifyPackageSnesDmaGrace(invoke, workspace);
  const callPrefix = await verifyPackageSnesCallPrefix(invoke, workspace);
  const stackFootprint = await verifyPackageSnesStackFootprint(
    invoke,
    workspace,
  );
  const callInterleave = await verifyPackageSnesCallInterleave(
    invoke,
    workspace,
  );
  const pageStack = await verifyPackageSnesPageStack(invoke, workspace);
  const relativeStack = await verifyPackageSnesRelativeStack(invoke, workspace);
  const stackReads = await verifyPackageSnesStackReads(invoke, workspace);
  const nativeStack = await verifyPackageSnesNativeStack(invoke, workspace);
  const stackWidth = await verifyPackageSnesStackWidth(invoke, workspace);
  const modeStack = await verifyPackageSnesModeStack(invoke, workspace);
  const stackCopy = await verifyPackageSnesStackCopy(invoke, workspace);
  const accumulatorCopy = await verifyPackageSnesAccumulatorCopy(
    invoke,
    workspace,
  );
  const stackUnwind = await verifyPackageSnesStackUnwind(invoke, workspace);
  const stackArithmetic = await verifyPackageSnesStackArithmetic(
    invoke,
    workspace,
  );
  const stackBinding = await verifyPackageSnesStackBinding(invoke, workspace);
  const relativeValues = await verifyPackageSnesRelativeValues(
    invoke,
    workspace,
  );
  const stackConditions = await verifyPackageSnesStackConditions(
    invoke,
    workspace,
  );
  const highStack = await verifyPackageSnesHighStack(invoke, workspace);
  const bitPredicates = await verifyPackageSnesBitPredicates(invoke, workspace);
  const comparison = await verifyPackageSnesComparison(invoke, workspace);
  const memoryWidth = await verifyPackageSnesMemoryWidth(invoke, workspace);
  const accumulatorWidth = await verifyPackageSnesAccumulatorWidth(
    invoke,
    workspace,
  );
  const registerWidth = await verifyPackageSnesRegisterWidth(invoke, workspace);
  const indexWidth = await verifyPackageSnesIndexWidth(invoke, workspace);
  const directPage = await verifyPackageSnesDirectPage(invoke, workspace);
  const decimalMode = await verifyPackageSnesDecimalMode(invoke, workspace);
  const carryInput = await verifyPackageSnesCarryInput(invoke, workspace);
  const exchange = await verifyPackageSnesExchange(invoke, workspace);
  const statusPointerMode = await verifyPackageSnesStatusPointerMode(
    invoke,
    workspace,
  );
  const stackAccessMode = await verifyPackageSnesStackAccessMode(
    invoke,
    workspace,
  );
  const statusMask = await verifyPackageSnesStatusMask(invoke, workspace);
  const stackCollision = await verifyPackageSnesStackCollision(
    invoke,
    workspace,
  );
  const stackBacking = await verifyPackageSnesStackBacking(invoke, workspace);
  const locatedMode = await verifyPackageSnesLocatedMode(invoke, workspace);
  const unownedPull = await verifyPackageSnesUnownedPull(invoke, workspace);
  const pullHigh = await verifyPackageSnesPullHigh(invoke, workspace);
  const registerHigh = await verifyPackageSnesRegisterHigh(invoke, workspace);
  const highArithmetic = await verifyPackageSnesHighArithmetic(
    invoke,
    workspace,
  );
  const xbaCopy = await verifyPackageSnesXbaCopy(invoke, workspace);
  const xbaSlices = await verifyPackageSnesXbaSlices(invoke, workspace);
  const logicalCopy = await verifyPackageSnesLogicalCopy(invoke, workspace);
  const bytePair = await verifyPackageSnesBytePair(invoke, workspace);
  const stackAllocation = await verifyPackageSnesStackAllocation(
    invoke,
    workspace,
  );
  const xceStack = await verifyPackageSnesXceStack(invoke, workspace);
  const stackPivot = await verifyPackageSnesStackPivot(invoke, workspace);
  const multiAnchor = await verifyPackageSnesMultiAnchor(invoke, workspace);
  const returnPredicates = await verifyPackageSnesReturnPredicates(
    invoke,
    workspace,
  );
  const plpPredicates = await verifyPackageSnesPlpPredicates(invoke, workspace);
  const registerRestore = await verifyPackageSnesRegisterRestore(
    invoke,
    workspace,
  );
  const registerAliases = await verifyPackageSnesRegisterAliases(
    invoke,
    workspace,
  );
  const flagBytes = await verifyPackageSnesFlagBytes(invoke, workspace);
  const byteProjection = await verifyPackageSnesByteProjection(
    invoke,
    workspace,
  );
  const splitConditions = await verifyPackageSnesSplitConditions(
    invoke,
    workspace,
  );
  const partialCompare = await verifyPackageSnesPartialCompare(
    invoke,
    workspace,
  );
  const partialValue = await verifyPackageSnesPartialValue(invoke, workspace);
  const valueSnapshot = await verifyPackageSnesValueSnapshot(invoke, workspace);
  const jointFlags = await verifyPackageSnesJointFlags(invoke, workspace);
  const nzStatus = await verifyPackageSnesNzStatus(invoke, workspace);
  const arithmeticFlags = await verifyPackageSnesArithmeticFlags(
    invoke,
    workspace,
  );
  const inputPredicate = await verifyPackageSnesInputPredicate(
    invoke,
    workspace,
  );
  const ramOperands = await verifyPackageSnesRamOperands(invoke, workspace);
  const readKnowledge = await verifyPackageSnesReadKnowledge(invoke, workspace);
  const logicalOperands = await verifyPackageSnesLogicalOperands(
    invoke,
    workspace,
  );
  const comparisonOperands = await verifyPackageSnesComparisonOperands(
    invoke,
    workspace,
  );
  const bitExpressions = await verifyPackageSnesBitExpressions(
    invoke,
    workspace,
  );
  const valueDomains = await verifyPackageSnesValueDomains(invoke, workspace);
  const valueImages = await verifyPackageSnesValueImages(invoke, workspace);
  const shiftImages = await verifyPackageSnesShiftImages(invoke, workspace);
  const logicalImages = await verifyPackageSnesLogicalImages(invoke, workspace);
  const compareImages = await verifyPackageSnesCompareImages(invoke, workspace);
  const arithmeticDomains = await verifyPackageSnesArithmeticDomains(
    invoke,
    workspace,
  );
  const bitTestDomains = await verifyPackageSnesBitTestDomains(
    invoke,
    workspace,
  );
  const hiddenAhBit = await verifyPackageSnesHiddenAhBit(invoke, workspace);
  const bitHistoryCoordinates = await verifyPackageSnesBitHistoryCoordinates(
    invoke,
    workspace,
  );
  const qualifiedFetch = await verifyPackageSnesQualifiedFetch(
    invoke,
    workspace,
  );
  const short = join(workspace, "truncated.smc");
  await writeFile(unknown, Buffer.alloc(32768));
  await writeFile(short, Buffer.alloc(1024));
  for (const [input, code] of [
    [{ path: unknown }, "invalid_request"],
    [{ path: short }, "invalid_request"],
    [
      { path: join(workspace, "literal-lorom.sfc"), max_file_bytes: 32768 },
      "resource_constraint",
    ],
  ]) {
    const rejected = await runWithStatus(
      cli,
      ["inspect-snes-cartridge", JSON.stringify(input), "--json"],
      environment,
    );
    assert.equal(rejected.status, 1);
    const error = json(rejected.stdout);
    assert.equal(error.code, code);
    assert.equal(error.details.operation, "inspect_snes_cartridge");
    if (code === "resource_constraint") {
      assert.equal(error.details.resource, "file-size");
      assert.deepEqual(error.details.reported_limits, {
        max_file_bytes: 32768,
      });
    }
  }
  assert.deepEqual(await readFile(unknown), Buffer.alloc(32768));
  assert.deepEqual(await readFile(short), Buffer.alloc(1024));
  return {
    ok: true,
    workflows:
      cartridge.workflows +
      code.workflows +
      discovery.workflows +
      controlFlow.workflows +
      ram.workflows +
      data.workflows +
      ramCode.workflows +
      wramPort.workflows +
      dma.workflows +
      hdma.workflows +
      interrupts.workflows +
      softwareInterrupts.workflows +
      evidence.workflows +
      bitOperations.workflows +
      arithmetic.workflows +
      conditions.workflows +
      status.workflows +
      stackReturns.workflows +
      ramStack.workflows +
      statusFlow.workflows +
      registerStatus.workflows +
      knownBits.workflows +
      decimalBits.workflows +
      binaryFlags.workflows +
      valuePredicate.workflows +
      liveWidth.workflows +
      mode.workflows +
      stackPointer.workflows +
      blockMove.workflows +
      pointerReads.workflows +
      portFootprint.workflows +
      irqCondition.workflows +
      eCondition.workflows +
      widthCondition.workflows +
      apuIo.workflows +
      dataFootprint.workflows +
      blockFootprint.workflows +
      stackWindow.workflows +
      returnBanks.workflows +
      callProof.workflows +
      writeFootprint.workflows +
      addressRegisters.workflows +
      portDomains.workflows +
      writeOrder.workflows +
      operandModes.workflows +
      valueReuse.workflows +
      controlOutcomes.workflows +
      stackBus.workflows +
      stackDma.workflows +
      prefetch.workflows +
      dmaGrace.workflows +
      callPrefix.workflows +
      stackFootprint.workflows +
      callInterleave.workflows +
      pageStack.workflows +
      relativeStack.workflows +
      stackReads.workflows +
      nativeStack.workflows +
      stackWidth.workflows +
      modeStack.workflows +
      stackCopy.workflows +
      accumulatorCopy.workflows +
      stackUnwind.workflows +
      stackArithmetic.workflows +
      stackBinding.workflows +
      relativeValues.workflows +
      stackConditions.workflows +
      highStack.workflows +
      bitPredicates.workflows +
      comparison.workflows +
      memoryWidth.workflows +
      accumulatorWidth.workflows +
      registerWidth.workflows +
      indexWidth.workflows +
      directPage.workflows +
      decimalMode.workflows +
      carryInput.workflows +
      exchange.workflows +
      statusPointerMode.workflows +
      stackAccessMode.workflows +
      statusMask.workflows +
      stackCollision.workflows +
      stackBacking.workflows +
      locatedMode.workflows +
      unownedPull.workflows +
      pullHigh.workflows +
      registerHigh.workflows +
      highArithmetic.workflows +
      xbaCopy.workflows +
      xbaSlices.workflows +
      logicalCopy.workflows +
      bytePair.workflows +
      stackAllocation.workflows +
      xceStack.workflows +
      stackPivot.workflows +
      multiAnchor.workflows +
      returnPredicates.workflows +
      plpPredicates.workflows +
      registerRestore.workflows +
      registerAliases.workflows +
      flagBytes.workflows +
      byteProjection.workflows +
      splitConditions.workflows +
      partialCompare.workflows +
      partialValue.workflows +
      valueSnapshot.workflows +
      jointFlags.workflows +
      nzStatus.workflows +
      arithmeticFlags.workflows +
      inputPredicate.workflows +
      ramOperands.workflows +
      readKnowledge.workflows +
      logicalOperands.workflows +
      comparisonOperands.workflows +
      bitExpressions.workflows +
      valueDomains.workflows +
      valueImages.workflows +
      shiftImages.workflows +
      logicalImages.workflows +
      compareImages.workflows +
      arithmeticDomains.workflows +
      bitTestDomains.workflows +
      hiddenAhBit.workflows +
      bitHistoryCoordinates.workflows +
      qualifiedFetch.workflows,
    rejections: 3,
    original_unchanged: true,
    scope:
      "Focused installed CLI cartridge, static 65C816 and rooted discovery checks; no Ghidra, emulation or full package gate claim.",
  };
}
