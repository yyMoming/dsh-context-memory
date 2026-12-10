# DSH 项目记忆插件

把飞书对话和 Agent 工作记录保存到本机，按项目整理成有来源的记忆。白天可以直接检索刚收录的资料，晚上用 Dreaming 提取候选，第二天按具体任务生成交接上下文。

**这台电脑已安装。** 重载 DSH Desktop 后，打开「记忆中心」。在飞书里私聊专用的「记忆助手」，发送 `/memory status` 可以看到当前对话写入哪个项目，以及你能读取哪些项目。本机对话绑定到 `toolbox`，另有 `feishu-inbox` 接收个人相关群消息。换电脑或首次部署时，按下面的步骤操作。

## 1. 安装到 DSH Desktop

准备已安装的 DSH Desktop、可用的 `dsh` 命令，以及支持 `node:sqlite` 的 Node.js 22.13 或更高版本。在插件源码根目录执行：

```sh
node --version
npm ci --legacy-peer-deps --ignore-scripts
npm run build
dsh plugin --profile desktop add "link:$PWD"
```

重启 DSH Desktop，在「Plugins」确认 `dsh-context-memory` 已启用，侧栏应出现「记忆中心」。本地链接依赖这个源码目录，以后更新代码后在原目录重新构建并重载 DSH。使用 Web 宿主时，将安装命令中的 `desktop` 换成对应的 profile。

**先验证最小流程。** 在「记忆中心 → 新建项目」创建标识为 `toolbox` 的项目，工作目录选实际项目根目录。点「添加资料」，输入一条容易辨认的项目决定，选择「直接保存为候选记忆」，再点「查看来源」。到这里已经验证了本地保存、展示和溯源。

## 2. 配置整理模型和本地检索

桌面版配置位于 `~/.dsh/profiles/desktop/cordis.patch.yml`。找到 `id: context-memory` 的现有条目，把下面的字段合并到它的 `config` 中，保留原有项目和权限。这里以本机已登录的模型路由为例；其他环境填写 DSH 已注册且可用的一对 provider 和 model。

```yaml
- id: context-memory
  config:
    provider: deepseek-account
    model: deepseek-flash
    timezone: Asia/Shanghai
    autoDream: true
    dreamTime: '03:00'
    autoTaskFollowup: true
```

保存后重载 DSH。点「添加资料」，保存方式选「先收录资料，由 dreaming 整理」，再到「Dreaming → 立即整理」。在「最近的整理记录」检查处理条数，回到「项目记忆」核对候选及来源。每日自动整理需要 DSH 保持运行。

要让 Bot 或右侧交接栏按语义检索项目，请在插件源码根目录下载本地检索模型并为已创建的项目建立索引：

```sh
node dist/cli.js model-install
node dist/cli.js index toolbox
```

默认数据库是 `~/.dsh/context-memory/memory.sqlite`。如果在 DSH 中改过 `databasePath`，运行 CLI 时把 `DSH_MEMORY_DB` 设为同一个数据库的绝对路径。生成答案和 Dreaming 使用 DSH 的生成模型，本地检索使用单独下载的 embedding 模型。

## 3. 连接专用飞书 Bot

1. 准备支持插件指令、MCP 和 TurnResult 的 botmux。本机验证过的版本是 `3.59.39`。运行 `botmux setup` 创建专用 Bot，按提示完成飞书授权，选择 Coding Agent、默认工作目录和管理员。记下这个 Bot 的 App ID 及管理员在**该应用下**的 open_id。
2. 在插件源码根目录运行以下命令，将示例 App ID 替换为真实值。脚本为目标 Bot 注册消息事件、启用最终答复采集并启动适配服务。随后通过 botmux 重新加载该 Bot 的 daemon。

   ```sh
   botmux plugin install "$PWD"
   node scripts/configure-botmux.mjs cli_你的专用Bot应用ID
   ```

3. 在上一步 DSH 插件的同一个 `config` 内合并以下字段。示例授权管理员读取 `toolbox` 并更新该项目的待办。需要读取飞书收件箱时，先创建 `feishu-inbox` 项目，再把它加入相应的 `projectIds`。Bot 的工作目录和这些项目权限分别配置。

   ```yaml
   botmuxEnabled: true
   feishuEnabled: false
   botmuxReadAccess:
     - appId: cli_你的专用Bot应用ID
       ownerOpenId: ou_本人在该Bot应用下的标识
       projectIds: [toolbox]
   botmuxTaskAccess:
     - appId: cli_你的专用Bot应用ID
       ownerOpenId: ou_本人在该Bot应用下的标识
       projectIds: [toolbox]
   ```

4. 重载 DSH，由管理员在飞书**私聊专用 Bot**，依次发送 `/memory bind toolbox` 和 `/memory status`。前者确定这段对话的写入项目，后者核对绑定和可读范围。再发一条普通文字，到「记忆中心 → toolbox」右栏核对最近收到消息和最近成功入库的时间。已有 Agent 会话需要冷启动才会加载新加入的 MCP 工具。

**个人群聊收件箱需要单独配置。** Bot 对话绑定只覆盖那段对话。个人群消息通过 lark-cli 的用户授权采集，需要固定登录身份，并为 `feishu-inbox` 导入允许检索的普通群清单。目前群清单通过 `LarkUserGroups.bindPlan` 导入，插件界面和 CLI 尚未提供首次枚举导入入口。已有绑定的用户可以在「飞书接入 → 同步一批」查看检索进度。具体配置和最近 24 小时的筛选范围见[用户授权群聊收件箱](#用户授权群聊收件箱)。

## 4. 日常使用

| 想做的事 | 在哪里操作 | 看什么结果 |
|---|---|---|
| 留下项目资料 | 在已绑定的 Bot 私聊发送 `/memory capture 接口切换后保留旧版本两周` | 原文进入绑定项目，等待整理 |
| 回顾今天的变化 | 私聊发送 `/memory dream`，整理后发送 `/memory insights` | 在 DSH 查看候选记忆、洞察及原始证据 |
| 问昨天的决定 | 发送 `/memory ask 旧版本要保留多久？` | 回答附来源，也能检索尚未整理的资料 |
| 更新工作进度 | 「待办跟进」里选择「我已完成」，或在授权私聊明确指出完成了哪一项 | 待办移到「已结束」；列表中的「确认记忆」只确认记录准确 |
| 交接给另一个 Agent | 右侧「交接给下一个 Agent」输入下一步任务，点「生成上下文 → 复制上下文」 | 把当前项目相关的上下文粘贴给新会话 |
| 在 Obsidian 阅读或接收其他 Agent 产物 | 按 [Vault 绑定说明](docs/obsidian.md) 绑定已有目录 | 在 Vault 阅读项目记忆，按约定提交 Markdown 产物 |

**遇到问题时看哪里。** 没有侧栏入口，检查安装 profile、插件启用状态及构建产物 `dist/client.js`。整理按钮不可用，检查 DSH 模型登录及 provider/model 配对。Bot 没有收到新资料，先在右栏看「本机桥接」和「botmux daemon」，再看当前项目的收信、入库时间。个人群消息的采集进度在「飞书接入」查看。更换项目后检索为空，先用 `/memory status` 核对项目授权。

以下按功能列出详细行为、可选配置与命令。

## 待办可以持续跟进

“待办跟进”页面分为待处理、待核实和已结束。记忆确认与完成状态分开：含糊请求只作为线索；明确本人完成可关联消息更新，其他人或 Agent 的完成报告先形成核实建议。已完成和已取消的事项退出活跃清单，证据撤回后重新核实。你可以直接确认完成、取消、补充阻塞或延期，无需填写来源 ID。

在插件配置中开启 `autoTaskFollowup: true` 后，DSH 运行时每分钟增量核对一批最近二十四小时的资料；每批至多六条相关消息和二万四千字符，失败保留进度并延迟五分钟重试。模型仅关联已有待办，不会据此执行任务。一条消息可能对应多个事项、含否定或条件、存在分片时，不自动关单。可以用“核对新增消息”手动继续处理积压。

Bot 新增 `memory_tasks` 和 `memory_task_update`。读权限沿用原项目范围；更新权限需在 `botmuxTaskAccess` 中单独列出应用、本人标识和项目，格式与 `botmuxReadAccess` 相同，且必须是其子集。用户明确说“SSOT 部署已完成”或“这项取消”时，Bot 先读取当前状态与最新本人消息，再发起更新；服务端核对来源、唯一关联、版本与轮次幂等。普通问题和 Agent 自报完成不等于本人确认。新工具对下次冷启动或新建的 Bot 会话生效。

## Bot 读取范围

BotMux 插件提供 `memory_status`、`memory_search`、`memory_context` 和 `memory_source` 四个 MCP 工具。专用 Bot 回答个人工作问题前，按问题检索明确授权的项目，包含已整理记忆和尚未 Dreaming 的原文。结果保留项目、来源、时间与确认状态。工作目录只用于运行任务，读取范围由 DSH 插件配置决定。

在 DSH 插件的 `config` 下设置读取范围，例如：

```yaml
botmuxReadAccess:
  - appId: cli_memory_bot
    ownerOpenId: ou_owner_under_memory_bot
    projectIds: [toolbox, feishu-inbox]
```

`ownerOpenId` 必须由该 Bot 的应用签发，不能拿飞书采集应用下的用户标识替代。MCP 只接受 BotMux Gateway 注入的本轮真人身份，缺少身份、其他 Bot、其他用户或未授权项目均拒绝。自动任务和无群会话不继承私聊权限。MCP 检查只约束工具调用，不会改变 Coding Agent 原有的操作系统文件权限。

需要定时总结时，在同一配置内增加独立的 `botmuxScheduledReadAccess`。每条授权固定 Bot、创建者、任务 ID 和项目子集，项目必须已经属于该用户的 `botmuxReadAccess`：

```yaml
botmuxScheduledReadAccess:
  - appId: cli_memory_bot
    ownerOpenId: ou_owner_under_memory_bot
    taskId: 4afad446
    projectIds: [toolbox, feishu-inbox]
```

定时入口仅信任 Gateway 的 `_meta.botmuxTrustedCaller`，要求 `source: schedule_creator`、真人创建者、任务 ID 和当前轮次 ID。模型参数或提示词不能提供身份；其他任务、失败自动重试、无身份轮次仍拒绝。定时授权仅允许记忆检索和待办列表，不返回用于状态更新的最新本人消息，`memory_task_update` 始终拒绝自动轮次。读取审计记录定时来源和任务 ID；撤销配置并重载后立即停止该任务的后续读取。首次配置需要重载 DSH，并冷启动使用旧 MCP 产物的会话。

`/memory search`、`/memory context 当前任务` 和 `/memory ask 问题` 沿用同一授权范围。资料写入仍按原对话绑定项目保存，不会因跨项目读取而迁移历史。通过记忆中心启动的智能体任务会在启动前取得授权范围的 RAG 上下文。普通对话由插件 Skill 引导模型按需调用 MCP；BotMux 的同步 hook 仅支持放行或拒绝，不支持把检索结果追加到消息。

更新插件后，旧 CLI 会话不会热加载 MCP。可以用 `botmux suspend 会话ID` 保留历史并挂起，下条飞书消息会冷启动并续接原上下文；新会话会直接加载工具。DSH 必须保持运行。没有命中或桥接不可用时，Bot 应说明证据不足，不改用直接查库绕过范围。

## 已实现的行为

- 侧栏“记忆中心”：查看和搜索项目记忆、添加资料、确认候选、归档与恢复、读取原始来源、生成交接上下文，并查看 dreaming 记录和飞书配置状态。
- 原始来源、项目记忆、变更历史和整理记录保存在本地 SQLite，数据库文件权限为 `0600`。
- 记忆类型为 `fact`、`decision`、`todo`、`preference`、`note`，确认状态为 `candidate` 或 `confirmed`。
- Bot 的明确“记住”指令可以保存确认记忆。Agent 写入和 dreaming 新增的信息始终为候选，需要用户确认。
- dreaming 使用 DSH 已配置的模型，必须引用本批次原始来源；不会用旧摘要作为新事实的依据。替代建议在用户确认后才使旧记忆失效。
- 候选临时 `note` 默认 30 天过期并归档，待办和确认记忆不会按时间自动遗忘。归档可以恢复，历史保留。
- Bot 仅接受配置的所有者私聊指令，群聊只收录配置白名单中的会话，不回复群内消息。
- 群聊实时事件和历史拉取按消息及内容版本去重，保留话题关系。分页失败时不推进同步检查点。
- DSH Agent 按工作目录精确绑定项目，首次进入任务或记忆版本变化时注入上下文，默认预算为 6000 字符。
- 其他 coding agent 可通过 CLI 读取上下文、写入候选记忆，或导入 JSONL 原始记录。

## botmux 接入与洞察

0.2.0 增加 botmux 接入、智能体角色配置和项目洞察。0.2.1 修复子进程标准输入未关闭导致 CLI 一直等待的问题，并增加独立启动预算和安全的失败提示。botmux 负责飞书收发，DSH 负责本地记忆、dreaming 与洞察；两者通过权限为 `0600` 的本机 Unix socket 通信，不共用飞书长连接。

- “洞察”根据最近最多 80 条、32000 字符原始资料分析进展、风险、冲突、待核实问题和下一步建议，每条发现必须引用本批原始来源。结果保留观察范围和生成时间，不会自动成为已确认事实。
- “智能体与对话”支持绑定 Bot 和飞书对话、配置智能体名称与角色、启动具体任务。任务使用项目绑定目录，先读取上下文，再通过 `botmux session start` 执行，最终答复按来源收录。
- 普通飞书会话通过官方 TurnResult 接口读取最终答复；该接口不包含思考过程。必须为专用 Bot 开启 `turnResults.enabled`，开启前的历史轮次不能补读。接口不支持的会话或过期结果会保留明确状态，不退回终端抓取。
- `prompt.submit` 收录绑定对话的输入文字，`outbound.*` 仅收录文字，卡片结构不进入记忆。`turn.finished` 保留执行状态，再尝试读取最终答复；完成状态不代表成果已验证。
- 已绑定对话的事件先写入本机收件箱。DSH 离线时保留事件，恢复后重放并去重；普通会话最终答复仍受 botmux 的内存缓存和过期时间限制，无法承诺离线补齐全文。
- 手动 dreaming 完成新资料整理后触发洞察；每日 dreaming 成功处理新资料后也会触发。所有候选仍需要用户确认。

安装与配置：

```sh
npm run build
botmux plugin install "$PWD"
# 通过 botmux setup 创建专用 Bot 后，仅配置它的 AppID：
node scripts/configure-botmux.mjs cli_专用Bot的AppID
```

脚本会先检查当前 botmux 是否已注册飞书插件指令，未满足条件时不修改配置。随后备份 Bot 配置和已有 hooks，仅为指定 Bot 启用记忆插件、异步事件和最终答复采集。不要用其他 Bot 签发的 open_id 充当新 Bot 管理员；创建时使用管理员企业邮箱或 union_id。

DSH 插件需配置 `botmuxEnabled: true`。可选项 `botmuxExecutable` 指定 CLI 绝对路径，`bridgeSocket` 指定本机 socket；使用非默认 socket 时，hook 和适配服务还需设置同一个 `DSH_MEMORY_SOCKET`。

在专用 Bot 的飞书对话中使用：

```text
/memory help
/memory bind toolbox
/memory capture 这次讨论的资料
/memory dream
/memory insight
/memory insights
/memory context 继续完成飞书接入
/memory agents
/memory run toolbox-research 检查当前实现并报告未完成项
```

所有 `/memory` 读写都要求宿主确认发送者同时具有 `canTalk` 和 `canOperate` 权限。群中其他可聊天成员不能据此读取项目记忆。未绑定对话不收录、不返回其他项目上下文。

本机联调状态：DSH 侧栏、本机桥接和 botmux 适配服务已加载；宿主真实模型已完成 dreaming 并生成可核对证据的洞察。botmux 已按用户确认升级到 `3.59.39`，原版本、配置和 9 条会话记录已有备份。专用“记忆助手”Bot 已创建并连接飞书，专用私聊已绑定工具箱项目；用户发送的 hello 已收到并回补到原始资料。新 Bot 的原生指令入库仍待最后一次用户消息验证。已通过真实 botmux 会话验证上下文注入和最终答复收录，修复后约 1.5 秒取得会话 ID。一次普通 Codex TUI 会话的最终正文返回 `output_unavailable`，界面保留该状态，不把执行完成冒充正文已收录。没有采集 lindan 的对话或历史会话，也未向其发送测试消息。

## 侧栏使用

“记忆中心”提供项目记忆、Dreaming、洞察和智能体与对话入口。客户端模块需要随已安装的插件重新加载；进入后可以选择项目：

- “项目记忆”：添加原始资料或直接保存记忆，搜索候选、确认、归档和恢复，展开原始来源，生成可复制的交接上下文。
- “Dreaming”：查看每日整理时间和最近记录，手动运行整理，查看执行状态及失败提示。
- “飞书接入”：查看应用凭据是否已配置、Bot 是否启用、目标群聊和同步检查点。此页不展示或编辑密钥。

没有资料时会显示空状态，不生成演示记忆。手动录入默认先保存原始资料，也可以明确选择保存为候选或已确认记忆。

## 洞察统计

0.4.0 在“洞察”页增加本地统计，不需要先调用模型生成报告：

- 最近 24 小时的个人相关消息、涉及群聊和发送者数量，以及本人发言、直接 @、回复的构成。
- 按群聊展示的堆叠条形图和每小时消息趋势，可点击关联类型筛选。
- 当前记忆状态：可用资料片段、待整理片段、已确认和待确认记忆、活跃待办记忆。
- 最近 24 小时提交的智能体任务状态与总耗时。新任务从提交计至结果核验，包含等待；历史缺少计时显示“未记录”。模型、工具和重跑暂无独立计时，不生成估计值。

统计只读本地已有数据，按消息 ID 合并分片和修订，排除已撤回来源与其他项目；不会为了图表扩大飞书采集范围。消息数与资料片段数口径不同，空项目显示零值和空状态。文字洞察仍使用原有模型与证据核对流程。

## 用户授权群聊收件箱

0.3.1 将用户授权采集改为“最近 24 小时、与我相关”。复用本机 lark-cli 的已有用户授权，固定 profile、应用 ID 和用户 open_id，每批读取前后核验身份，不复制 token 或改变默认 profile。

本机的 `feishu-inbox` 项目位于 `/Users/bytedance/Documents/basement/toolbox/feishu-inbox`。1010 个非话题群的绑定保留，其中 1009 个正常群作为检索范围，1 个已解散群仅保留绑定，80 个话题群排除。绑定清单是已枚举快照，新加入的群需要重新枚举。不会把记忆 Bot 拉进群或向群发消息。

采集先调用飞书消息搜索，以空关键词配合发送者或“@我”条件和时间范围筛选；每组查询最多包含 50 个已绑定普通群，再读取命中消息的原始详情。不会遍历群聊正文，也不自动展开话题全文、下载附件或读取私聊。

只有以下信息进入原始资料：本人发送的消息；消息中的 @ 身份确实是本人；回复的父消息可以核实为本人发送。只 @ 所有人、同名文字、语义相似或无法核实的关系不算个人关联。回复还必须被飞书搜索召回；未被召回或无法关联父消息的回复不会自动收录。

首次运行检索当前时刻之前 24 小时，之后从检查点重叠 5 分钟，每个查询完成后至少间隔 10 分钟再读。分页固定查询时间窗口，失败保留游标；过期未完成窗口会重新限定为最近 24 小时，详情读取和入库时再次校验时间，避免追读更早的积压历史。DSH 每 15 秒尝试启动一批，最多 4 个并发进程，运行时持续更新。查询未完成或失败时，自动 dreaming 等待检索恢复。

“最近 24 小时”限制消息读取范围，不代表自动删除已经确认的长期记忆。旧的全群采集资料保留原文并暂停用于整理，随后按新规则重新检索。新资料保存为 `lark-user-personal` 来源，经过 dreaming 提取候选记忆，确认前不当作已验证事实。每条来源保留消息 ID、群 ID、作者、毫秒时间、筛选理由和回复关系；交互卡片不保存原始卡片结构，媒体正文不解析。

进入“记忆中心 → 飞书收件箱 → 飞书接入”，可以看到“最近 24 小时 · 与我相关”、检索进度、个人相关资料数和已知接口限制。点击“同步一批”可提前处理到期查询。DSH 配置仍使用 `larkUserEnabled`、`larkUserExecutable`、`larkUserProfile`、`larkUserAppId`、`larkUserOpenId`、`larkUserName`；需要固定 Node 路径时使用 `larkUserNodeExecutable`。群绑定、查询游标和筛选理由保存在本地 SQLite，凭据续期由 lark-cli 管理，授权异常时不切换账号或数据源。

## 本地验证

需要 Node.js 22.13 或更高版本，并支持 `node:sqlite`。Node 22 可能打印 SQLite 实验性功能提示。

```sh
npm install --legacy-peer-deps --ignore-scripts
npm run typecheck
npm test
npm run build
npm run demo
```

本机默认 Node 路径存在动态库缺失，验证时使用 Homebrew 的 Node 22，未修改全局安装。遇到同样问题时，可在命令前加 `PATH="/opt/homebrew/opt/node@22/bin:$PATH"`。

`demo` 使用虚构消息和固定测试模型，不访问飞书或真实模型。演示会创建临时数据库，依次执行收录、整理、确认，再重启存储并读取交接上下文。

插件以 DSH SDK `0.1.2-rc.1` 和 Cordis `4.0.2` 开发。插件测试使用真实 Cordis，工具注册表和模型由测试替身提供。已在本机 DSH `0.2.1-rc.3` 验证侧栏入口、保存候选、确认记忆、查看来源和生成交接上下文。真实模型洞察已完成一次本机调用，飞书收发尚未完成联调；peer 范围不表示范围内所有版本均已验证。

## 可选配置：使用独立飞书 Bot 直连

构建后可安装为本地 bundle。以下命令会修改指定 profile；本机已通过本地链接安装到 `desktop` profile，无需重复安装。

```sh
dsh plugin --profile desktop add "link:$PWD"
```

也可执行 `npm pack --ignore-scripts` 生成本地安装包。包内包含构建产物、`dsh.bundle` 清单和 `cordis.patch.yml`。

默认关闭飞书和自动 dreaming。准备启用时，在所用 profile 的 patch 中覆盖插件行。DSH patch 替换整个 `config`，需要保留所需设置。

```yaml
- id: context-memory
  config:
    databasePath: ~/.dsh/context-memory/memory.sqlite
    timezone: Asia/Shanghai
    autoContext: true
    contextMaxChars: 6000
    autoDream: true
    dreamTime: '03:00'
    provider: '填写宿主已注册的 provider ID'
    model: '填写该路由可用的模型 ID'
    feishuEnabled: true
    ownerOpenId: '填写你的飞书 open_id'
    appIdEnv: FEISHU_APP_ID
    appSecretEnv: FEISHU_APP_SECRET
    projects:
      - id: toolbox
        name: 工具箱
        cwd: /Users/bytedance/Documents/basement/toolbox
    watchedChats: []
```

应用 ID、密钥通过上述环境变量传入，不写进仓库或插件配置。桌面启动进程需要能读取这些变量。dreaming 复用宿主模型路由，不读取宿主凭据，不自动切换模型或鉴权身份。

`projects.cwd` 与 Agent 会话工作目录精确匹配。已有项目尚无工作目录时可以通过配置补上；已有不同绑定时会拒绝启动，避免静默改变项目归属。

要收录群聊，先确保 Bot 可见该群并取得对应权限，再显式添加映射：

```yaml
watchedChats:
  - chatId: oc_目标群ID
    projectId: toolbox
```

同一个群只应映射到一个项目。首次同步拉取最近 24 小时，之后从成功检查点提前 5 分钟重叠拉取；后台每分钟检查一次。失败会在 `/状态` 中保留错误，重试时沿用旧检查点。使用长连接接收事件，需要在飞书应用中启用机器人并配置 `im.message.receive_v1`；群聊历史、所有群消息和回复能力分别需要相应权限。接入仅使用机器人身份，不能据此读取你的全部个人私聊。

## 独立直连 Bot 的指令

| 指令 | 行为 |
|---|---|
| `/项目 项目ID 项目名称` | 创建项目并切换 |
| `/切换 项目ID` | 切换当前项目 |
| `/项目列表` | 查看项目 |
| 直接发送文字 | 收录原始资料，等待 dreaming |
| `/记住 decision 内容` | 保存已确认记忆，类型可换为其他记忆类型 |
| `/dream` | 整理当前项目未处理的来源 |
| `/查找 关键词` | 查看活跃记忆及完整 ID |
| `/确认 记忆ID` | 确认候选记忆及替代关系 |
| `/上下文 当前任务` | 生成受长度预算约束的交接内容 |
| `/来源 记忆ID` | 查看原始来源 |
| `/归档 记忆ID` | 停止默认使用，保留历史 |
| `/恢复 记忆ID` | 恢复归档记忆 |
| `/整理记录` | 查看最近的整理记录 |
| `/状态` | 查看项目、同步状态和待处理数量 |
| `/帮助` | 查看指令 |

群聊内容始终是资料，群内的“记住”等文字不会作为管理指令执行。私聊管理指令仅对配置的所有者生效。

## dreaming 和上下文

开启 `autoDream` 后，在指定时区到达 `dreamTime` 时执行。DSH 关闭期间不会准时运行，重启后会在已到当天时间时处理积压。当天成功完成后不会因新消息再次自动触发，新资料留待次日或手动 `/dream`。如果历史同步失败，则暂缓该项目的自动整理。

每批最多 20 条来源、32000 字符来源正文及 24000 字符已有记忆，每次最多 50 批。仍有积压时不标记当天完成，后续后台检查继续处理。模型输出格式、来源引用或并发版本检查失败时，本批次不写入，也不推进整理进度。

上下文包含确认状态、来源 ID 和更新时间，以资料形式注入。插件提供 `memory_context`、`memory_search`、`memory_record` 和 `memory_source` 工具；它们只访问当前工作目录绑定的项目。`memory_record` 始终保存候选记忆。

## 其他 coding agent 接入

构建后可调用 CLI。实际数据库路径需与插件配置一致。

```sh
export DSH_MEMORY_DB="$HOME/.dsh/context-memory/memory.sqlite"
node dist/cli.js context toolbox '继续昨天的任务'
node dist/cli.js record toolbox note '完成了接口实现，集成验证尚未执行'
node dist/cli.js import toolbox ./agent-records.jsonl
```

`record` 保存候选，`remember` 表示用户明确确认，不应配置成 Agent 的默认写入方式。JSONL 每行格式为：

```json
{"id":"agent-session-123:turn-4","origin":"agent-export","locator":"session:123/turn:4","actor":"agent","occurredAt":"2026-11-30T14:00:00+08:00","body":"完成了接口实现，集成验证尚未执行"}
```

重复来源 ID 不会重复写入；同一 ID 对应不同内容会拒绝导入，修订记录需使用新版本 ID。单次导入上限为 8 MiB，解析或写入失败会整体回滚。只导入必要工作记录，不导入凭据和原始思维链。

## 本地语义检索与问答

源码新增本地 E5 embedding、中文全文与语义混合检索、历史时点查询，以及“问答与跟进”页面。第一次使用前下载公开模型权重；后续推理只读本机模型缓存，不调用云端 embedding API。模型未安装时明确报错，不自动切换服务。

```sh
node dist/cli.js model-install
node dist/cli.js index toolbox
node dist/cli.js retrieve toolbox '上次为什么放弃容器部署'
node dist/cli.js at toolbox '2026-11-30T12:00:00+08:00' '当时采用什么方案'
```

DSH 中的 `memory_search` 和 `memory_context` 使用相同的检索服务，新增 `memory_ask`。Bot 私聊支持 `/问 问题` 或直接发送问题；botmux 支持 `/memory ask 问题`。问答综合结论使用已配置的 DSH 生成模型，可能是云端路由；没有生成模型时仅展示相关原文，不把检索命中当成已得到答案。回答必须引用本批来源并提供可匹配的引文，引用校验不等于语义正确性保证。

更多入口：

- 页面可导入文件或公开网页、登记 Codex/Claude Code 会话目录、共享选中的已确认记忆、设置待办、提炼候选经验和导出资料。完整来源保持原项目权限。
- PDF 使用本地 `pdftotext`；图片 OCR 需要本地 `tesseract` 与 `chi_sim+eng` 数据；音视频需 `ffmpeg`/`ffprobe`，先运行 `node dist/cli.js speech-model-install` 下载本地模型，单个媒体限制为 5 分钟。识别质量需单独核对。
- 本机通知与每日简报默认关闭，可在“问答与跟进”开启。DSH 关闭期间不保证准时；不自动发给其他人。
- CLI `backup` 生成一致性快照，`restore` 只恢复到新文件；`forget-preview` 给出范围摘要，`forget` 必须提供该摘要才执行。外部导出、上游消息和旧备份不在遗忘范围内。

设计、交付状态和验收方法分别见 [存储与检索方案](docs/memory-architecture.md)、[交付记录](docs/implementation-status.md)、[检索质量](docs/retrieval-quality.md)。以上是源码新增行为，实际安装的插件是否包含这些功能取决于构建产物和加载版本，本轮不自动安装或发布。

## 当前限制

- 不自动回复其他人；生成式问答与拒答效果仍需实际模型和用户问题验证。
- 未自动监听所有 coding agent 会话；Codex、Claude Code 只采集明确登记且归属可核验的目录，其他工具仍通过 botmux、DSH 工具及 CLI/JSONL 接入。
- 本地 embedding 已接入，但固定合成集的检索命中率不能当作生产准确率。
- 飞书附件和合并转发尚未自动下载解析；本地文件、图片 OCR、音视频及网页提供独立导入入口。
- 不保证完整覆盖旧消息编辑、撤回及离线期间的 Bot 私聊。重叠窗口内发现的编辑作为新版本保留，尚未实现完整撤回失效链路。
- 归档保留原始资料和历史。物理遗忘清理数据库中的已知派生内容，不能替代上游平台及外部备份的删除。
- 目前仅供个人使用，一个运行实例管理一份数据库和一个 Bot。未验证多个插件实例共同调度或生产规模负载。

## 接口依据

- [DSH 插件打包说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)
- [飞书 Node SDK](https://github.com/larksuite/node-sdk)
- [飞书接收消息事件](https://open.feishu.cn/document/server-docs/im-v1/message/events/receive)
- [飞书会话历史消息](https://open.feishu.cn/document/server-docs/im-v1/message/list)

- [Botmux 插件扩展](https://deepcoldy.github.io/botmux/plugins.html)
- [Botmux 生命周期事件](https://deepcoldy.github.io/botmux/hooks.html)
- [Botmux 单轮结果](https://deepcoldy.github.io/botmux/turn-results.html)

## Obsidian 与多个个人 Agent

支持项目级 Markdown 增量同步与 Agent 产物回流。用 `obsidian-bind` 绑定已有 Vault，`obsidian-daemon` 每 30 秒同步；DSH 后台也会处理绑定。共享记忆 Skill 位于 `skills/shared-memory/SKILL.md`，Dots 和 Codex 使用同一文件格式。详见 [同步、冲突及接入说明](docs/obsidian.md)。
