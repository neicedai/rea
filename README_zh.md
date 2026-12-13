<div align="center">

[English](README.md) · **简体中文** · [繁體中文](README_zh-TW.md) · [日本語](README_ja.md) · [한국어](README_ko.md) · [Türkçe](README_tr.md) · [Русский](README_ru.md) · [Tiếng Việt](README_vi.md) · [ไทย](README_th.md) · [Deutsch](README_de.md) · [Español](README_es.md) · [Français](README_fr.md) · [Українська](README_uk.md) · [Polski](README_pl.md) · [Português (Brasil)](README_pt-BR.md) · [العربية](README_ar.md) · [فارسی](README_fa.md) · [Bahasa Indonesia](README_id.md) · [Italiano](README_it.md)

# REA：逆向一切

### 通过一个 MCP 服务，逆向分析二进制文件、应用程序和运行时行为。

**看到喜欢的功能，弄清它的工作原理，深入到二进制层面。**

[![npm version](https://img.shields.io/npm/v/rea-agents?style=flat-square&color=cb3837)](https://www.npmjs.com/package/rea-agents)
[![CI](https://img.shields.io/github/actions/workflow/status/morluto/rea/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/morluto/rea/actions/workflows/ci.yml)
[![MCP tool catalog](https://img.shields.io/badge/MCP-tool_catalog-5c4ee5?style=flat-square)](docs/mcp-contracts.md#generated-catalog)
[![Node.js requirements](https://img.shields.io/badge/Node.js-requirements-339933?style=flat-square&logo=nodedotjs&logoColor=white)](#current-status)
[![skills.sh](https://skills.sh/b/morluto/rea?style=flat-square)](https://skills.sh/morluto/rea/reverse-engineer-anything)
[![MIT license](https://img.shields.io/badge/license-MIT-f4c430?style=flat-square)](LICENSE)
[![Discord](https://img.shields.io/discord/1556595354999332884?logo=discord&logoColor=white&label=Discord&color=5865F2)](https://discord.gg/GkcryMnJDM)

<a href="https://trendshift.io/repositories/82054?utm_source=repository-badge&amp;utm_medium=badge&amp;utm_campaign=badge-repository-82054" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/repositories/82054" alt="morluto%2Frea | Trendshift" width="250" height="55"/></a>

**[网站](https://rea.tools/zh-CN/) · [指南](https://rea.tools/zh-CN/guides/) · [案例](https://rea.tools/zh-CN/showcase/)**

[快速开始](#快速开始) · [REA 的工作原理](#rea-的工作原理) · [可以分析什么](#可以分析什么) · [案例](#案例) · [常见问题](#常见问题) · [文档](#文档)

<code>npx rea-agents setup</code>

<br />

<img src="docs/assets/rea-hopper-analysis.png" alt="REA 在 Hopper 中启动分析桥，检查原生二进制文件" width="1200" />

<br /><br />

<table aria-label="REA 社区">
<tr>
<td align="center" width="360">
  <a href="https://discord.gg/GkcryMnJDM">
    <img src="docs/assets/discord.svg" height="42" alt="Discord" /><br />
    <strong>加入逆向工程社区</strong>
  </a><br />
  <sub>Discord · 问答 · 成果分享</sub>
</td>
</tr>
</table>

<br />

</div>

---

在应用中看到一个想加入自己产品的功能？让智能体用 REA 调查它。即使没有源代码，智能体也可以检查应用、解释功能的工作方式、展示证据，并为你的项目实现类似功能。

REA 将智能体连接到分析工具，用于检查原生二进制文件、JavaScript 和 Electron 应用、.NET 程序集以及网站。你也可以在终端中使用同样的工具。分析在本机运行，结果包含支撑各项结论的证据和相关限制。

设置流程会向智能体注册 REA，并安装匹配的工作流指引。原生分析可以使用已有的 Hopper 或 Ghidra；设置流程也可以在你批准后安装 Hopper。静态 JavaScript 分析不需要这两个引擎。

> **[访问 REA 网站](https://rea.tools/zh-CN/)**，查看设置说明、图解指南和真实案例。

## 快速开始

### 设置智能体

安装 Node.js 和 npm 后，运行：

```bash
npx rea-agents setup
```

选择智能体，检查计划中的变更并批准。设置流程会添加 REA 的 MCP 服务和匹配的工作流指引，并备份已有配置。完成后重启智能体。

设置流程支持 Claude Code、Codex、Cursor、Gemini CLI、Grok Build 和[其他智能体](docs/installation.md#supported-agents)。提供方配置和手动注册 MCP 的方法见[安装与设置](docs/installation.md)。

### 询问智能体

```text
弄清 Notes 应用的搜索功能如何工作，展示证据，并为我的项目实现类似功能。
```

把 Notes 替换为目标应用，并描述你想了解的功能。

### 使用终端

检查已解包的 JavaScript/Electron 应用目录或 ASAR 文件：

```bash
npx -y rea-agents@latest analyze-javascript-application /absolute/path/to/app --json
```

结果包含模块、导入、Electron 边界及相关证据。将路径替换为你的目标路径，例如 Windows 上的 `"D:/apps/example"`。

如果需要经常使用，可以安装 `rea` 命令：

```bash
npm install --global rea-agents
rea --help
```

原生分析需要先配置分析提供方。原生命令、提供方选择、快照和脚本用法见 [CLI 与 Evidence 指南](docs/cli.md)。

### 更新 REA

REA 更新较快，新版本经常包含错误修复。请保持安装的版本为最新。

通过 npm 安装的 CLI 使用：

```bash
rea update
```

要更新智能体注册和 skill，请运行更新命令输出的设置命令。

如果使用 `npx`，通过以下命令更新智能体设置：

```bash
npx rea-agents@latest setup
```

检查设置变更并重启智能体。单次 CLI 操作可使用 `npx rea-agents@latest`，后接所需命令。

## REA 的工作原理

智能体通过 MCP 调用 REA，检查目标并追踪相关代码。REA 返回发现及对应证据。智能体据此提出后续问题、解释行为，或编写并测试实现。CLI 命令使用同样的工作流。

![REA 调查流程：智能体询问本地目标的行为，REA 使用分析工具检查和追踪目标，智能体再利用返回的代码、引用和未知项进行解释、实现与测试。](website/public/assets/figures/rea-investigation-flow.svg)

[打开完整尺寸的图示](website/public/assets/figures/rea-investigation-flow.svg)。

<a id="current-status"></a>

## 可以分析什么

REA 需要 Node.js 22.x（>=22.19）、24.x（>=24.11）或 26+，以及 npm。额外工具和主机支持取决于分析目标：

| 目标                  | REA 返回的内容                                                | 要求与指南                                                                                                             |
| --------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 原生二进制文件        | 伪代码、汇编、字符串、符号、调用和引用                        | Hopper、Ghidra 或 IDA；[原生分析](https://rea.tools/zh-CN/guides/native/)                                              |
| 离线 ELF 布局         | 节、段、原始符号/重定位信息及静态防护机制候选项               | Linux x64 上由调用方提供的 pwntools；[二进制诊断](docs/binary-diagnostics.md)                                          |
| EVM 字节码            | 分派选择器、字节偏移、推断的参数和状态可变性                  | Linux x64 上的本地原始字节/十六进制输入载体；[离线 EVM 指南](docs/evm-bytecode.md)                                     |
| 已记录的 Linux 崩溃   | 原始 note 记录、每个已记录线程的寄存器/信号及可选的映射候选项 | Linux x64 上由调用方提供的 pwntools；可选的 GDB/pwndbg；[已记录崩溃](docs/recorded-crashes.md)                         |
| JavaScript / Electron | 模块、导入、source map、路由、IPC 和原生扩展关系              | Node.js 和 npm；[应用分析](https://rea.tools/zh-CN/guides/javascript/)                                                 |
| 网站                  | 页面结构、脚本、网络观察结果和按请求获取的截图                | Chrome 系浏览器；[浏览器分析](https://rea.tools/zh-CN/guides/browser/)                                                 |
| 已保存的网络捕获      | 请求、响应、可访问的载荷和来源位置                            | HAR；原生 mitmproxy 捕获需要 Linux 上的 mitmdump；[捕获指南](docs/web-network-captures.md)                             |
| .NET 程序集           | 元数据、CIL 指令、声明的原生依赖和构建对比                    | 静态检查；[托管代码指南](docs/managed-code-analysis.md)                                                                |
| Android APK           | 清单声明、类、反编译的方法和引用                              | Linux/macOS/Windows x64 上的无界面 JADX 和完整 JDK；[Android 指南](docs/android-analysis.md)                           |
| Android 设备          | 设备、软件包、进程、日志、转储、屏幕截图以及 APK/文件传输     | 调用方提供的 adb（模拟器或实体设备）；[ADB 指南](docs/adb-device-analysis.md)                                          |
| JEB 项目              | 引擎支持的项目单元、工件摘要和类型/方法的伪代码               | 由调用方启动、提供 MCP 的 JEB 客户端，通过 REA_JEB_MCP_URL 选择；[JEB 指南](docs/jeb-analysis.md)                      |
| Android 资源          | 解码后的清单、字符串表、语言区域和版本信息                    | 调用方提供的 Apktool 启动器；[资源指南](docs/apktool-resource-analysis.md)                                             |
| 固件                  | 区域、提取结果和转交原生分析的内容                            | Linux 上的 Binwalk / Unblob；[固件指南](docs/firmware-analysis.md)                                                     |
| 软件包与资源          | 文件清单、摘要、plist、Apple bundle 结构和提取的资源          | [制品与 JavaScript 指南](docs/javascript-artifact-reconstruction.md)、[Apple 应用](docs/apple-application-analysis.md) |
| 进程行为              | 终端输出、交互、退出和文件系统观察结果，以及运行对比          | 支持原生 PTY 的 Linux/macOS；[进程捕获](docs/process-capture.md)                                                       |

静态 JavaScript 和 .NET 检查读取提供的文件，不运行应用。运行时捕获会以你的用户权限运行目标或与之交互；各运行时指南说明了具体影响。

<a id="choosing-a-deep-analysis-provider"></a>

[SFC/SNES 分析](docs/snes.md)提供独立的 LoROM/HiROM/ExHiROM 文件头、向量、CPU 地址与文件偏移检查，以及保留原始字节位置的 65C816 静态反汇编和入口驱动的代码自动发现。可跟进分支、跨 bank 调用、由栈字节证明的 JSR/RTS 与 JSL/RTL 返回，以及 ROM 或已证明 WRAM 指针支持的间接跳转和调用。RAM 写入、镜像、ROM 表复制与分支内存版本保留字节来源；入口可通过 initial_stack_pointer、initial_direct_page 和 initial_data_bank 提供栈、D 与 DBR 假设。内置工具无需分析引擎；未知写入和设备副作用会使旧指针证明失效，未知指令宽度、特殊芯片和不确定板型也会明确保留为未知。

玩法分析可把合格的 RAM 写入沿后续实际读取连接到原条件，也可直接展示官方内存更新所产生的 N/Z/C 标志条件。领先的玩法线索卡保留独立事件、字操作的逻辑字节、原始资格和未知项；按钮含义与候选胜负仍待验证，不由这些关系推定输入作用或完整游戏规则。
“原更新过程”还保留读改写的实际操作数字节与结果，以及普通存储的完整寄存器来源式、位宽、进位和十进制模式。存储来源与目标 RAM 的旧值分别处理；未知值不会补成已知变化。
“原判断依据”区分比较、寄存器运算、加载或传送、内存更新的原标志来源，以及调用者的选路和结果解释。合格的比较可分别代入原前值与结果字节，展示是否满足同一条件；这只是代入计算，不代表实际执行过两次判断或证实游戏结果。
出口的“后续线索”分别保留原区域写入和独立认证的局部门控候选，并保留共享汇合、未知停止与已证明调用前缀的边界。下一原条件只作单步导航，不据此推定游戏动作、必然更新或结果。
原出口已有更新记录时，即使没有后续 RAM 比较，也可进入领先的流程草稿。输入归属可以未知；每个原事件、区域边界和独立门控仍分别保留。
已存结果条件还可区分结构上的参与与原式的数学敏感位，并保留精确来源身份和未知项。数学算例只是形式赋值，不证明实际按键作用、可达的输入变化或游戏结果。

“按输入查看玩法线索”按原实际 `input_ref` 和精确来源掩码分别整理数据、条件、局部门控、出口区域、历史条件及选址关联，并保留未知。候选胜负只属于有原出口支持的调用者解释，仍待验证；这些关联不证明按下、连续帧或已确认玩法。

“原输入条件筛选分析”可直接分析原实际输入读取，或沿合格 RAM 供值证书连接比较、数值运算、寄存器结果和内存更新的原标志条件，分别列出数学敏感位、不敏感位与未知。样值不作字面常量；缺失、冲突或未消去的未知来源保持未知，冻结的操作参数只约束原公式，算例不证明真实按键或胜负。

SFC 的 STZ 可为每条原确定写入保留独立的字面零来源，供合格的后续实际 RAM 读取使用。这不是寄存器原值保存，也不证明重置；TSB/TRB 等运算未保留的寄存器位仍可能使完整条件未知。

SFC 的 TSB/TRB 还可保留执行前完整 A 来源式，并与原内存操作数、结果写入分别处理。合格的写回、重新读取和条件关系可使用这些来源中的字面位与运算；仅有输入掩码不能补全其余位。缺失来源仍未知，也不据此新增 TSB/TRB 的直接 Z 判断解释或确认按键、胜负含义。

独立的 SFC `memory_tests` 记录可将 TSB/TRB 后的直接 Z 出口连接到“原内存值与执行前 A 按位与”的测试，并保留实际读取和原生标志证据。合格的 RAM、ROM 或 IO 读取不要求存在 RAM 写入；写回结果另证。缺失来源和原生 Z 未知仍保持未知，调用者候选胜负仍待验证。

FC/NES 的官方零页、绝对寻址 BIT，以及 SFC 的内存、立即数 BIT，还可保留完整的“原 A 与操作数按位与”零测试。内存形式保留实际读取身份，立即数形式保留原代码字面量；SFC 使用原操作的 8/16 位宽。已有 N/V 证据和未知来源保持独立，数学敏感性不证明真实按键作用或游戏胜利。

“状态行为路线”把合格的先前供值连接到每个独立更新及其原条件或调用者候选结果。独立的 `store_before_reads` 证书可证明实际目标读取一直保持到普通保存前，即使初始数值未知。NES 条件化追踪与 SFC 发现分别保留原路径、调用和汇合资格，中间写入或阶段边界会切断早先读取。保存值来源、字操作的逻辑字节和目标前值分别处理；这些路线不自动命名变量、推定初始化或重置，也不证明输入作用或胜利。

“核查路线”按已有核查任务组织原条件检查点：按键问题锚定实际读取与精确掩码，候选结果问题从其原出口反查已保留的条件续接。只有原续接证书连接检查点，供值证据另列；状态与布局问题只保留导航，不新增按键作用。缺失路径、范围截断和循环明确保留，任务及候选胜负含义仍待验证。

“状态写值分析”独立分析合格最终 RAM 写入的历史保存值，不以之后的判断是否敏感代替写值分析。每个保留输出位分别列出输入敏感位、不敏感位、未知位及成对形式算例；字节汇总只覆盖本次保留结构关联的合格输出。样值不作常量，不同输出位的算例不能拼成一次执行；原写入、标志和未知来源保持不变，也不据此证明当前 RAM、真实按键反事实或游戏结果。

“输入数据关联路线”在草稿前部连接同一次输入读取、合格的历史写入字节、后续实际读取与具体判断，并导航到已有完整公式。数据依赖与条件续接分开，写值敏感性不等于判断敏感性；不同写入版本、逻辑字节和模式假设保持独立，覆盖或合流来源不会按同址补齐。按键名称与候选胜负仍为待验证解释。

“本次目标前值更新关系”在原事件内核对目标前值与最终写值的保留公式，列出已证明的恒等、常量、固定模差和逐位关系。独立读取保持形式参数，较早供值推导的前值只在原来源域解释，不扩成任意旧值规律；缺失字节、来源或范围保持未知。它不把普通保存改称读改写，也不据此命名计数器、生命或分数，或确认游戏结果。

“玩法说明条目”按每个原更新整理四项：关联输入与背景、本次更新、该值的使用，以及候选含义或待查缺口。数据来源、独立门控和原出口区域分别保留资格与方向，条件引出更新不等于写值被后续判断使用。条目导航到原有详情，不复制公式或拼接算例；同址或同名不合并事件，按键名称、变量用途和胜负解释仍待验证。

可选的 `hardware_uses` 把保留的 RAM 写入版本连接到实际 DMA 读取及其硬件消费者。NES 可保留 OAM 表项的 Y、图块、属性或 X 字节用途；SFC 仅标明原 B-bus 端口，不推断精灵坐标。写入与消费阶段都须属于当前游戏范围，目标不完整或传输未验证时继续保留边界。这些硬件用途不等于玩家、生命、分数、实际画面或游戏结果。

NES 受控对照可从原已配对的输入条件，分别导航到每侧自己的更新、后续判断和待验证候选含义。两侧保留各自证据、写入版本和范围，不因之后同址而重新配对。调用者选路仍是假设；输入样本不同不等于操作或游戏结果必然不同。

没有调用者控制标注时，路线也可从来源已认证的输入读取及其原条件或门控开始，保留精确字节掩码、更新、后续读取与判断。候选含义缺失时继续未知；自动来源路线不编造按键名称、变量用途或已验证的玩法效果。

“自动用途线索”不依赖调用者变量名称，按精确 RAM 写入版本及其更新证明、合格消费者生成候选。硬件字段供值、更新后经实际重读进行的字面量比较、已认证位更新与后续读取测试分别保留证据和范围；推导来源域、字节槽及未知边界不合并。它不据此命名玩家、分数、生命计数或确认游戏目标。

“输入用途作用”把数值影响限定到一份原用途：选取该用途实际消费的原写入位，再汇总既有逐位数学结论。OAM 属性有效掩码 `$E3` 可排除仍受输入影响的 RAM 位；门控和区域关联只保留背景，不冒充数值结论。后续条件继续使用自己的原公式与证据，缺失参数不补成不敏感，也不据此验证真实按键操作或游戏结果。

SFC 完整认证的 C/D 检查点可将较早 A 字节的数值来源保留到各原算术分支；检查点本身不执行运算或总线操作，所选进位与十进制模式仍是各公式的明确假设。布尔值复制与控制路径资格保持独立；路径、阶段或来源不完整及后继合流仍保留未知，不能以同值合并公式身份、增加写入次数或确认真实按键作用。

“输入组合条件”区分同一原布尔条件中必要的输入位与单个位充分条件；只有完整输入文字式与原条件等价时才称 ALL／ANY。其他 RAM 来源或未知量可留下部分必要条件，不能据此称这些输入足够。常量条件与无法简化的位函数各保资格；这不证明同时按键、帧边界、可执行操作序列或游戏结果。

“状态判定转换”把同一个原 RAM 判断代入一次更新的认证目标前值与保存值，在同一原公式域中区分四种真假组合；每个已认证数值例使用一组完整的原参数赋值。这是数学代入，不代表判断曾在更新前后各执行一次；推导来源域、未知量、模式假设和实际玩法含义继续保留原资格。

新增的旧值条件区分“存在原参数赋值会产生本转换”和“同一旧值下所有原参数赋值都产生本转换”。两者都限于原域中可取得的比较操作数旧值；未知集合不当作空集，原域之外的值也不因空集全称条件而算作保证。两组完整参数例可以共享同一旧值，却由其他原读取的不同取值产生不同转换；这不证明实际按键可行性或游戏结果。

不同提供方支持的原生格式和主机系统有所不同。请参阅 [Hopper 与 Ghidra 设置](docs/installation.md#hopper)、[IDA 指南](docs/ida-provider.md)和[实验性 Windows Ghidra 支持](docs/windows-ghidra-p0.md)。Ghidra 也支持 [16 位 DOS 分析](docs/ghidra-dos.md)，以及 [FC/NES Mapper 0/1/2/3/4/5/7/9/10/11/16/19/21/22/23/24/25/26/32/33/34/65/66/67/68/69/71/73/75/76/78/87/159/180/206/232 静态逆向分析](docs/ghidra-nes.md)：识别 iNES/NES 2.0，验证程序映射和入口，为可切换 bank 保留独立地址空间；MMC1/MMC2/MMC3/MMC4 可通过 `--nes-prg-views` 选择完整寄存器状态，分析同一状态下的多窗口调用和跨窗口指令。可通过标准手柄输入模型追踪 D0 串行读值、部分按钮事实及输入决定的分支与 bank，并支持事件重放；这些是条件化输入假设，不代表实测游戏行为。VRC2/VRC4 可由明确的 NES 2.0 子 Mapper 区分板型，也可为旧 iNES 或子 Mapper 0 文件显式选择 `wiring` 接线假设，保留原 ROM 和文件头；VRC4 状态和视图需要 `variant: "vrc4"`，以保留地址线与 bank 切换规则。VRC6（Mapper 24/26）支持 16/8 KiB PRG 切换、CHR 与名称表来源、声明的 RAM 权限、显式 IRQ 计算和原始音频寄存器事实。Bandai Mapper 16/159 支持按芯片区分寄存器端口、16 KiB PRG 与 1 KiB CHR 切换、镜像和显式 IRQ 计算；可显式选择 Xicor EEPROM 模型，基于给定字节假设分析串行读取、页缓冲与明确的写完成事件。Sunsoft Mapper 69 支持 `$6000` ROM/RAM 窗口、三个独立 PRG bank、明确的 FME-7/5A/5B 配置、分 bank RAM 来源及条件 IRQ 计算。Namco 163（Mapper 19）支持三个 PRG bank、CHR-ROM/CIRAM 图形与名称表映射、四分区外部 RAM 写保护和显式饱和 IRQ 计算；可显式选择芯片 RAM 模型，追踪端口读写与地址递增；音频运行仍未建模。提供方选择见 [CLI 指南](docs/cli.md#choose-a-provider)。对于最新 npm 版本发布后新增的功能，请查看[发布可用性](docs/installation.md#released-package-and-main)。

## 案例

[![DX-Ball 声音平移、Notion 剪贴板桥接与 TH04 弹幕环案例的插图](docs/assets/rea-showcases.png)](https://rea.tools/zh-CN/showcase/)

### DX-Ball：重建声像计算

沿声音调用追踪到根据位置计算声像的辅助函数，检查指令，将不完整的伪代码转为 C。重建结果通过了 3,205 个原始 x86 测试用例，并复现了编译后函数的全部 63 个字节。

[阅读案例](https://rea.tools/zh-CN/showcase/dx-ball/) ·
[重建项目仓库](https://github.com/N0zoM1z0/dx-ball)

### Notion：追踪 Electron 剪贴板桥

找到渲染进程的剪贴板 API，沿 preload 和 IPC 追踪到主进程，并检查富格式剪贴板数据。

[阅读案例](https://rea.tools/zh-CN/showcase/notion/)

### TH04：恢复 DOS 环形子弹的计算

检查原始 PC-98 游戏的 16 位指令，恢复固定角度和瞄准角度的计算，并将重建的 C++ 与当年的编译器输出进行对比。

[阅读案例](https://rea.tools/zh-CN/showcase/th04/) ·
[重建项目仓库](https://github.com/N0zoM1z0/th04)

如果你用 REA 分析了有趣的目标，我们很想了解。欢迎通过 [issue](https://github.com/morluto/rea/issues) 或 [pull request](https://github.com/morluto/rea/pulls) 分享案例，说明目标、你的问题、REA 如何提供帮助，以及你的发现。

## 常见问题

<details>
<summary><strong>哪些智能体可以使用 REA？</strong></summary>

任何支持本地 MCP 服务的智能体都可以使用。设置流程会配置[受支持的智能体](docs/installation.md#supported-agents)；其他客户端可通过[手动注册 MCP](docs/installation.md#mcp-registry) 使用。

</details>

<details>
<summary><strong>需要 Hopper、Ghidra 或 IDA 吗？</strong></summary>

深入的原生分析需要其中一个引擎。静态 JavaScript 和 .NET 检查不需要原生分析引擎。设置流程可以在你批准后安装 Hopper；Ghidra 和 IDA 则使用已有安装。见[提供方设置](docs/installation.md#hopper)。

</details>

<details>
<summary><strong>需要先启动 Hopper 吗？</strong></summary>

REA 会在操作需要时启动 Hopper。在 macOS 上，首次运行时可能会出现对话框，让你选择演示模式或激活许可证。见 [Hopper 启动与故障排查](docs/installation.md#launcher-paths-and-troubleshooting)。

</details>

<details>
<summary><strong>从 skills.sh 安装 skill 有什么作用？</strong></summary>

skill 为智能体提供调查指引。使用 `npx rea-agents setup` 注册 REA 的 MCP 服务并安装匹配的指引，然后重启智能体。见[仅安装 skill](docs/installation.md#skill-only-installation)。

</details>

<details>
<summary><strong>REA 返回什么代码？</strong></summary>

原生分析返回伪代码和汇编。JavaScript/Electron 分析恢复模块及其关系。智能体利用这些发现编写并测试实现；[案例](#案例)提供了完整示例。

</details>

<details>
<summary><strong>REA 会上传我的应用吗？</strong></summary>

REA 在本机分析目标。智能体会接收工具结果，其模型提供商有自己的数据政策。

</details>

<details>
<summary><strong>遇到错误时该怎么办？</strong></summary>

先更新；最近的版本可能已经修复了问题。

通过 npm 安装的 CLI 使用：

```bash
rea update
```

通过 `npx` 设置智能体时使用：

```bash
npx rea-agents@latest setup
```

如果正在使用智能体，请完成[设置更新](#更新-rea)并重启智能体。重试同一任务。如果问题仍然存在，请[提交 issue](https://github.com/morluto/rea/issues)，附上 REA 版本、目标类型、复现步骤和错误输出。

</details>

## 文档

可以先阅读网站上的[实操指南](https://rea.tools/zh-CN/guides/)。具体选项、前提条件和结果契约见：

- [安装与设置](docs/installation.md)：智能体注册、提供方配置、更新和卸载。
- [就绪检查与故障排查](docs/installation.md#check-readiness-for-your-task)：诊断特定智能体或分析引擎。
- [CLI 与 Evidence](docs/cli.md)：命令、提供方选择、快照、导入/导出和退出状态。
- [MCP 契约](docs/mcp-contracts.md)和[智能体提示词](docs/mcp-prompts.md)：工具结果、会话和引导式调查。
- [工具目录](docs/mcp-contracts.md#generated-catalog)：构建时生成的工具、提供方和 CLI 命令清单。
- [路线图](docs/roadmap.md)：计划中的工作和能力跟踪。

请按照 [SECURITY.md](SECURITY.md) 报告漏洞。

## Star 历史

🎉 **GitHub Star 达到 80,000 个，感谢大家！**

感谢每一位使用 REA、报告错误、提出功能需求、测试构建和贡献修复的朋友。

<a href="https://www.star-history.com/?repos=morluto%2Frea&amp;type=date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=morluto/rea&amp;type=date&amp;theme=dark&amp;legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=morluto/rea&amp;type=date" />
    <img alt="REA 的 GitHub Star 历史" src="https://api.star-history.com/chart?repos=morluto/rea&amp;type=date" />
  </picture>
</a>

## 免责声明

REA 为合法的逆向工程研究、分析和重建提供工具。你有责任取得所需授权并遵守适用法律。项目不支持非法或未经授权的使用。

## 参与贡献

欢迎帮助改进 REA！你可以[提交 issue](https://github.com/morluto/rea/issues) 报告错误或建议功能，也可以[提交 pull request](https://github.com/morluto/rea/pulls) 改进代码或文档。

开发设置和检查见 [CONTRIBUTING.md](CONTRIBUTING.md)，验证流程见[测试指南](docs/testing.md)，项目结构见[架构图](docs/architecture.mermaid)。

## 许可证

[MIT](LICENSE)
