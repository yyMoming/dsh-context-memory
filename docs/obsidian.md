# Obsidian 共享记忆

SQLite 管理原始来源、记忆状态和索引；Vault 提供 Markdown 阅读和 Agent 产物提交入口。仅绑定的项目会导出，原有项目共享授权不会扩大为其他项目全部原文。Vault 读者能读取其中全部文件，目录本身不提供权限隔离。

## 本机使用

`dsh-memory obsidian-bind <项目ID> <已有Vault目录>` 绑定并首次同步。`obsidian-sync` 手动同步，`obsidian-status` 查看上轮计数、冲突、缺失和失败文件，`obsidian-pause` 停止该项目后续同步。暂停不删除已有副本。

DSH 后台 tick 会轮询绑定项目。也可以运行 `dsh-memory obsidian-daemon`，独立于 DSH 每 30 秒处理全部启用的绑定；两种进程通过 SQLite 写事务串行化。离线或休眠期间不承诺实时同步。新功能直接读取绑定表，不需要把 Vault 路径写入 DSH 配置。

独立 Vault 使用 `共享记忆/<project_id>/{概览.md,记忆/,来源/,产物收据.md,使用说明.md}`。来源和记忆文件名由稳定 ID 哈希生成，标题变化不会生成另一份文件。内容哈希未变时不重写。同步清单在本地数据库内，不信任 Vault 内的控制文件。

`Agent产物/<project_id>/<agent>/<artifact_id>.md` 是回流入口。格式和交付流程以 [共享记忆 Skill](../skills/shared-memory/SKILL.md) 为准。Skill 可由 Codex 本机加载，也可由已获本机文件访问权限的 Dots 读取。官方 Obsidian 插件是可选的格式、CLI 辅助，不是本实现的依赖。

## 状态与冲突

- Agent 产物按项目和 artifact_id 幂等入库，保留 agent 身份、引用来源和可选 task_id。同一 ID 内容修改报错；修订需新 ID。
- 产物作为 `obsidian-artifact` 原始来源进入全文/本地向量检索与 Dreaming；写入本身不确认事实、不关闭待办。source_ids 可为空；有引用时必须属于同一项目且当前可用。Agent 名称是产物声明，不是经过认证的身份。
- 共享记忆笔记手工改动产生冲突，保留文件；删除产生 missing，保持数据库且不自动重建笔记。第一阶段不把这类编辑回写为已确认记忆。
- 撤回、归档、有效期变化或遗忘使未修改的托管笔记变成无正文的 unavailable 占位；引用失效来源的 Agent 报告递归撤回。手改冲突文件保留，因此可能仍含过期内容；处理冲突前不能视作完整撤回同步。
- 遗忘不保证清理 Obsidian 历史、云同步、Agent 工作区及人工复制件；不自动删除这些文件。导出 Vault 应按个人资料管理。
- 同步器拒绝托管路径或产物中的符号链接。它不防御拥有同等本机权限、故意并发替换文件的恶意程序；文件指纹用于正常编辑冲突保护，不是操作系统沙箱。

## 验收

聚焦测试：`node --import tsx --test test/obsidian.test.ts`。包括增量更新、双 Agent 产物回流、重复扫描、项目边界、人工编辑/删除、来源失效、递归失效、符号链接和持久化状态复用。

真实 Dots 验收需要该 Dot 连接当前电脑，在 Vault 提交一条独立产物，并从 Codex 查询到其 source_id；仅用测试中的 agent="dots" 不代表真实 Dot 已运行。

## macOS 后台访问

独立 LaunchAgent 首次访问 Documents 内的源码和 Vault 时，macOS 可能弹出 Node 访问文稿的授权。需用户在系统提示中允许；进程 running 不等于同步已执行。以 obsidian-status 的 syncedAt 持续推进及 report 为验收依据。
