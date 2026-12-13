import {
  gameplayValueTupleText as tupleText,
  gameplayValueMachineStatement as machine,
  gameplayValueOperationNames,
  gameplayValueUnaryNames,
} from "./gameplayValueNarrativeFormat.js";
import { gameplayValueComparisonNarratives } from "./gameplayValueComparisonNarrative.js";
import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import {
  gameplayValueOperationFlag,
  type GameplayValueNode,
  type GameplayValueStore,
  type GameplayValueCondition,
  type GameplayValueComparison,
  type GameplayAddressSelection,
  type GameplayValueRegisterResult,
  type GameplayMemoryRegisterOperand,
  type GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import {
  controlDescription,
  technicalName,
  variableLabel,
  type Labels,
} from "./gameplayDraftLabels.js";
import { gameplayAccessValueText } from "./gameplayStateChangeStatements.js";
import {
  gameplayInputId,
  gameplayMemoryWriteId,
  gameplayValueId,
  gameplayEffectId,
} from "./gameplayMechanicGraph.js";
import { gameplayInputUse } from "./gameplayInputConditionNarrative.js";
import { gameplayRegisterResultNarratives } from "./gameplayRegisterResultNarrative.js";
import { gameplayAddressSelectionNarratives } from "./gameplayAddressSelectionNarrative.js";
import { gameplayMemoryTestId } from "./gameplayValueProvenanceGraph.js";
import { gameplayBitTestOnlyInputRefs } from "./gameplayValueInputRoles.js";

type Query = {
  nodes: readonly GameplayValueNode[];
  stores: readonly GameplayValueStore[];
  inputs: readonly GameplayAccess[];
  accesses: ReadonlyMap<string, GameplayAccess>;
  labels: Labels;
  conditions?: readonly GameplayValueCondition[];
  comparisons?: readonly GameplayValueComparison[];
  register_results?: readonly GameplayValueRegisterResult[];
  memory_register_operands?: readonly GameplayMemoryRegisterOperand[];
  memory_tests?: readonly GameplayValueMemoryTest[];
  address_selections?: readonly GameplayAddressSelection[];
  address_inputs?: readonly GameplayAccess[];
  address_node_ids?: ReadonlySet<string>;
  data_node_ids?: ReadonlySet<string>;
  scope?: ReadonlySet<string>;
};
const indirectAddress = (query: Query) =>
  query.address_selections?.some(
    (selection) => selection.addressing_mode === "indirect",
  ) === true;
const byteName = (position: number) => (position === 0 ? "低字节" : "高字节");

function operationText(
  node: Extract<GameplayValueNode, { kind: "arithmetic" | "logical" }>,
  labels: Labels,
) {
  const operation = gameplayValueOperationNames[node.operator];
  const mode =
    node.kind === "arithmetic"
      ? gameplayText(
          labels.allocation,
          "draft-value-mode",
        )`；进位输入 ${node.carry_in === null ? "未知" : Number(node.carry_in)}，源 D 标志 ${node.decimal_mode === null ? "未知" : node.decimal_mode ? "开启" : "关闭"}${node.model === "nes-2a03" ? "；NES 2A03 的 ADC/SBC 按二进制执行，D 标志不会启用十进制运算" : "；SFC 65C816 按源记录的 D 模式执行"}`
      : "";
  return gameplayText(
    labels.allocation,
    "draft-value-operation",
  )`${node.width_bits} 位${operation}（${node.operator}）：原寄存器用值 ${tupleText(node.before, labels)}，原始操作数 ${tupleText(node.operand, labels)}，源记录结果 ${tupleText(node.result, labels)}${mode}。这里保留值依赖，不证明某个输入位会改变结果或胜负。`;
}

function unaryText(
  node: Extract<GameplayValueNode, { kind: "unary" }>,
  labels: Labels,
) {
  const carry =
    node.operator === "ROL" || node.operator === "ROR"
      ? gameplayText(
          labels.allocation,
          "draft-value-unary-carry",
        )`；进位输入 ${node.carry_in === null ? "未知" : Number(node.carry_in)}`
      : "；该运算不读取进位输入";
  return gameplayText(
    labels.allocation,
    "draft-value-unary-operation",
  )`${node.width_bits} 位寄存器 ${node.register.toUpperCase()} ${gameplayValueUnaryNames[node.operator]}（${node.operator}）：原寄存器用值 ${tupleText(node.before, labels)}，源记录结果 ${tupleText(node.result, labels)}${carry}。这是寄存器值的来源记录，不表示读取了随后存储目标的旧值；不证明某个输入位会改变结果或胜负。`;
}

function readNarratives(
  node: Extract<GameplayValueNode, { kind: "read" }>,
  query: Query,
) {
  const read = query.accesses.get(node.read_ref);
  if (
    read?.kind !== "read" ||
    read.point_id !== node.point_id ||
    read.purpose !== "data"
  )
    throw new TypeError("Value narrative has no actual source read");
  const name =
      read.address !== null &&
      (read.space === "nes-ram" || read.space === "snes-wram")
        ? technicalName(read.space, read.address)
        : `实际读取 ${read.source_ref}`,
    address = query.address_node_ids?.has(node.id) === true,
    data =
      query.data_node_ids === undefined || query.data_node_ids.has(node.id),
    statement = machine(
      gameplayText(
        query.labels.allocation,
        "draft-value-read",
      )`${address ? (indirectAddress(query) ? (data ? "数值与选址共用的实际读取" : "选址来源实际读取") : data ? "数值与选址索引共用的实际读取" : "选址索引来源实际读取") : "值来源实际读取"}：${name}，原始值 ${gameplayAccessValueText(read)}；${address ? "该读取保留其选址用途，稍后存储目标的操作前值由对应真实操作记录给出。" : "该读取作为所列寄存器值的来源，不将它当作稍后存储目标的操作前值。"}`,
      node.source_refs,
      [gameplayValueId(node.id, query.labels.allocation)],
      query.labels,
    );
  if (
    read.address === null ||
    (read.space !== "nes-ram" && read.space !== "snes-wram")
  )
    return { statement, meaning: undefined };
  const label = variableLabel(
    query.labels,
    read.space,
    read.address,
    read.point_id,
  );
  if (label.annotations.length === 0) return { statement, meaning: undefined };
  query.labels.allocation?.reserve(256, "draft-value-caller-meaning");
  const meaning: GameplayStatement = {
    ...statement,
    text: gameplayText(
      query.labels.allocation,
      "draft-value-read-meaning",
    )`此值来源实际读取的调用者标签：${label.text}；仅适用于该次实际读取的分析点，含义待验证。`,
    basis: "caller-interpretation",
    verification: "unverified-meaning",
    annotation_ids: label.annotations,
  };
  return { statement, meaning };
}

function inputNarratives(query: Query, values: GameplayStatement[]) {
  query.labels.allocation?.reserve(
    128 + (query.inputs.length + (query.address_inputs?.length ?? 0)) * 256,
    "draft-value-inputs",
  );
  const statements: GameplayStatement[] = [],
    uses = [],
    tested = gameplayBitTestOnlyInputRefs(query, query.labels.allocation);
  for (const [reads, address] of [
    [query.inputs, false],
    [query.address_inputs ?? [], true],
  ] as const)
    for (const read of reads) {
      if (!address && tested?.has(read.source_ref)) {
        query.labels.allocation?.reserve(
          128 + read.source_ref.length * 2,
          "draft-bit-test-source-id",
        );
        values.push(
          machine(
            gameplayText(
              query.labels.allocation,
              "draft-bit-test-input-source",
            )`原 BIT 测试来源读取：输入读取 ${read.source_ref} 的原字节保留在所列 A 或测试操作数来源中；这是读取与来源证据，不由此登记该输入对条件的参与掩码、按键解释或影响。`,
            [read.source_ref],
            [gameplayInputId(read.source_ref)],
            query.labels,
          ),
        );
        continue;
      }
      const control = controlDescription(
          { access_ref: read.source_ref, mask: null },
          query.labels,
          address
            ? indirectAddress(query)
              ? "选址来源字节掩码"
              : "索引来源字节掩码"
            : "运算输入字节掩码",
        ),
        statement: GameplayStatement = {
          topic: "controls",
          text: gameplayText(
            query.labels.allocation,
            "draft-value-input",
          )`${address ? (indirectAddress(query) ? "选址来源输入" : "选址索引来源输入") : "运算值来源输入"}：${control.text} 的实际读取字节${address ? (indirectAddress(query) ? "参与所列指针或索引地址来源；表项数值另由实际数据读取给出" : "参与所列索引值的生成与 ROM 地址选择；表项数值另由实际读取给出") : "参与所列寄存器值的生成"}；这里只证明来源依赖，不证明输入位对结果的贡献或按键对判断、胜负的反事实作用。`,
          basis:
            control.annotations.length === 0
              ? "static-derivation"
              : "caller-interpretation",
          verification:
            control.annotations.length === 0
              ? "machine-evidence"
              : "unverified-meaning",
          source_refs: gameplayReferences(
            query.labels.allocation,
            "draft-value-input-proof",
            [read.source_ref],
            control.source_refs,
          ),
          annotation_ids: control.annotations,
          mechanic_node_ids: [gameplayInputId(read.source_ref)],
        };
      statements.push(statement);
      uses.push(
        gameplayInputUse(
          { access_ref: read.source_ref, mask: null },
          statement,
          query.labels.allocation,
        ),
      );
    }
  return { inputs: statements, input_uses: uses };
}

/** Describe each admitted original node once; never expand an operand's prefix into text. */
export function gameplayValueProvenanceNarratives(query: Query) {
  const { labels } = query;
  labels.allocation?.reserve(
    768 +
      (query.nodes.length +
        query.stores.length +
        (query.memory_register_operands?.length ?? 0) +
        (query.memory_tests?.length ?? 0) +
        (query.conditions?.length ?? 0)) *
        256,
    "draft-value-narratives",
  );
  const values: GameplayStatement[] = [],
    meanings: GameplayStatement[] = [];
  for (const node of query.nodes) {
    if (node.kind === "unary")
      values.push(
        machine(
          unaryText(node, labels),
          node.source_refs,
          [gameplayValueId(node.id, labels.allocation)],
          labels,
        ),
      );
    else if (node.kind === "arithmetic" || node.kind === "logical")
      values.push(
        machine(
          operationText(node, labels),
          node.source_refs,
          [gameplayValueId(node.id, labels.allocation)],
          labels,
        ),
      );
    else if (node.kind === "unknown")
      values.push(
        machine(
          gameplayText(
            labels.allocation,
            "draft-value-unknown",
          )`该寄存器字节的更早值来源未保留；原始值记录为 ${gameplayAccessValueText(node.value)}。相同数值不恢复旧读取或寄存器身份。`,
          node.source_refs,
          [gameplayValueId(node.id, labels.allocation)],
          labels,
        ),
      );
    else if (node.kind === "read") {
      const read = readNarratives(node, query);
      values.push(read.statement);
      if (read.meaning !== undefined) meanings.push(read.meaning);
    }
  }
  for (const statement of storeNarratives(query)) values.push(statement);
  for (const statement of memoryRegisterOperandNarratives(query))
    values.push(statement);
  for (const statement of memoryTestNarratives(query)) values.push(statement);
  for (const statement of conditionNarratives(query)) values.push(statement);
  values.push(...useNarratives(query));
  const inputs = inputNarratives(query, values);
  return { values, meanings, ...inputs };
}

function* memoryTestNarratives(query: Query): Generator<GameplayStatement> {
  const { labels } = query;
  for (const test of query.memory_tests ?? []) {
    const text = gameplayText(labels.allocation, "draft-memory-test");
    yield machine(
      "operator" in test
        ? text`原 ${test.width_bits} 位 BIT 相交测试使用原 A 与${"operand_sources" in test ? "原编码立即数字节" : "原实际读取操作数"}；原生标志记录为 Z=${test.flags_after.z.value === null ? "未知" : Number(test.flags_after.z.value)}。BIT 不写回寄存器或内存，此记录只拥有 Z；N/V 另循原标志来源，不按分支选择补齐原生记录。`
        : text`原 ${test.width_bits} 位相交测试使用写回前的原内存操作数与原 A；原生标志记录为 Z=${test.flags_after.z.value === null ? "未知" : Number(test.flags_after.z.value)}。这是写回前的判断，不以写回结果是否为零或分支选择补齐原生记录。`,
      test.source_refs,
      [gameplayMemoryTestId(test.id, labels.allocation)],
      labels,
    );
  }
}

function* memoryRegisterOperandNarratives(
  query: Query,
): Generator<GameplayStatement> {
  const { labels } = query;
  labels.allocation?.reserve(
    128 + (query.memory_tests?.length ?? 0) * 192,
    "draft-memory-test-register-index",
  );
  const tests = new Map(
    query.memory_tests?.map((test) => [test.point_id, test]),
  );
  for (const record of query.memory_register_operands ?? [])
    for (const [position, source] of record.sources.entries()) {
      labels.allocation?.reserve(
        384 + record.point_id.length * 2,
        "draft-memory-register-operand",
      );
      const test = tests.get(record.point_id);
      yield machine(
        test === undefined
          ? gameplayText(
              labels.allocation,
              "draft-memory-register-operand",
            )`原内存更新指令在运算前取用寄存器 A 的${byteName(position)}，来源为所列原值的${byteName(source.byte_position)}（原操作位宽 ${record.width_bits} 位）。此寄存器操作数与原内存操作数分别保留，不将它解释为目标 RAM 的旧值、写回结果或标志来源。`
          : "operator" in test
            ? gameplayText(
                labels.allocation,
                "draft-bit-test-register",
              )`原 BIT 相交测试取用 A 的${byteName(position)}，来源为所列原值的${byteName(source.byte_position)}（原操作位宽 ${record.width_bits} 位）。此寄存器操作数与测试操作数分别保留，不是写回结果，也不单独决定 Z；BIT 本身不写回寄存器或内存。`
            : gameplayText(
                labels.allocation,
                "draft-memory-test-register",
              )`原写回前相交测试取用 A 的${byteName(position)}，来源为所列原值的${byteName(source.byte_position)}（原操作位宽 ${record.width_bits} 位）。此寄存器操作数与写回前内存分别保留，它本身不是写回结果，也不单独决定 Z。`,
        record.source_refs,
        [
          test === undefined
            ? gameplayEffectId(record.point_id)
            : gameplayMemoryTestId(test.id, labels.allocation),
          gameplayValueId(source.node_id, labels.allocation),
        ],
        labels,
      );
    }
}

function useNarratives(query: Query) {
  const { labels } = query,
    values: GameplayStatement[] = [];
  for (const statement of gameplayValueComparisonNarratives(
    query.comparisons ?? [],
    query.conditions ?? [],
    labels,
  ))
    values.push(statement);
  for (const statement of gameplayRegisterResultNarratives(
    query.register_results ?? [],
    query.conditions ?? [],
    labels,
  ))
    values.push(statement);
  if (query.address_selections !== undefined) {
    labels.allocation?.reserve(
      128 + query.nodes.length * 192,
      "draft-address-node-index",
    );
    const nodes = new Map(query.nodes.map((node) => [node.id, node]));
    values.push(
      ...gameplayAddressSelectionNarratives(query.address_selections, {
        labels,
        accesses: query.accesses,
        scope: query.scope,
        node: (id) => nodes.get(id),
      }),
    );
  }
  return values;
}

function* conditionNarratives(query: Query): Generator<GameplayStatement> {
  if (query.conditions === undefined || query.conditions.length === 0) return;
  const { labels } = query;
  labels.allocation?.reserve(
    256 + query.nodes.length * 192,
    "draft-value-condition-index",
  );
  const nodes = new Map(query.nodes.map((node) => [node.id, node]));
  for (const condition of query.conditions) {
    if (!("operation_id" in condition)) continue;
    const operation = nodes.get(condition.operation_id);
    if (
      operation === undefined ||
      (operation.kind !== "arithmetic" &&
        operation.kind !== "logical" &&
        operation.kind !== "unary")
    )
      continue;
    const fact = gameplayValueOperationFlag(operation, condition.flag);
    if (fact === undefined) continue;
    const predicate =
      condition.flag === "c" || condition.flag === "v"
        ? "也不把该标志解释为结果字节中的某一位。"
        : "原结果谓词保留其原有位宽与资格。";
    yield machine(
      gameplayText(
        labels.allocation,
        "draft-value-condition",
      )`本分支直接测试原 ${operation.operator} 运算产生的 ${condition.flag.toUpperCase()} 标志；该运算的原生标志记录为 ${fact.value === null ? "未知" : Number(fact.value)}。分支所选条件不替代此原生记录，${predicate}`,
      condition.source_refs,
      [gameplayValueId(operation.id, labels.allocation)],
      labels,
    );
  }
}

function* storeNarratives(query: Query): Generator<GameplayStatement> {
  const { labels } = query;
  for (const store of query.stores)
    for (const write of store.writes) {
      const access = query.accesses.get(write.write_ref),
        target =
          access?.address !== undefined &&
          access.address !== null &&
          (access.space === "nes-ram" || access.space === "snes-wram")
            ? technicalName(access.space, access.address)
            : "所列 RAM 目标";
      yield machine(
        "source_kind" in store
          ? gameplayText(
              labels.allocation,
              "draft-value-store",
            )`STZ 的原字面零提供 ${target} 本次存储的${byteName(write.byte_position)}；这是指令定义的写值来源，不宣称读取了存储目标的旧值，也不确认重置或胜负含义。`
          : gameplayText(
              labels.allocation,
              "draft-value-store",
            )`寄存器 ${store.register.toUpperCase()} 提供 ${target} 本次存储的${byteName(write.byte_position)}，取用所列值来源的${byteName(write.source.byte_position)}；这是本次写值来源，不宣称读取了存储目标的旧值。`,
        store.source_refs,
        [
          gameplayMemoryWriteId(write.write_ref),
          gameplayValueId(write.source.node_id, labels.allocation),
        ],
        labels,
      );
    }
}
