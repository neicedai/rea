const reasons: Readonly<Record<string, string>> = {
  "invalid-root": "原配方或来源身份未能匹配",
  "missing-or-unscoped": "来源缺失或超出原范围",
  "original-unknown": "原来源没有完整表达式",
  "invalid-byte": "原字节坐标未能匹配",
  cyclic: "原来源含未解析循环",
  "unknown-carry": "原进位参数未知且仍影响条件函数",
  "unknown-decimal-mode": "原十进制模式未知且仍影响条件函数",
  "unsupported-operation": "原操作没有合格的数学表达式",
  "incomplete-word-source": "原字操作的来源字节不完整",
  "unsupported-predicate": "原谓词没有合格的数学定义",
  "incomplete-assignment": "未保留完整的成对形式赋值",
  "unqualified-flow": "原写读关系的来源、范围或资格未能匹配",
  "ambiguous-supplier": "同一原读取或结果位的供值证据存在冲突",
  "missing-write-source": "原写入没有完整来源方程",
};

/** Keep the original diagnostic when a new formula owner supplies an unfamiliar reason. */
export function gameplaySensitivityReasonText(reason: string): string {
  return Object.hasOwn(reasons, reason) ? reasons[reason]! : reason;
}
