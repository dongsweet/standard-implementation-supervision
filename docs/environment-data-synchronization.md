# 17006 / 17007 双向数据同步标准

## 定义

这里的“双向同步”不是把 17007 的数据库整库覆盖到 17006，也不是把 17006 整库覆盖到 17007。它指在保留各环境独立配置和审计记录的前提下，把两边的业务数据拉齐：

- **业务数据**：哪边有业务变更，就把变更按表同步到另一边。当前实际操作中通常是 17007 → 17006。
- **身份数据**：缺什么补什么。当前实际操作中通常是 17006 → 17007，例如生产独有的用户及角色。
- **环境数据**：保持两边独立，不复制。

先比较，确定每类差异的权威来源，再按类别合并；不要先入为主地整库复制。

## 必须遵守

1. 任何对 17006 的数据库写入，都必须先通过“Production database backup gate”，创建并验证生产备份。备份是前置条件，不是同步完成后的补救措施。
2. 禁止把 17007 的测试数据库、数据卷或整个 Docker 数据目录复制到 17006；禁止用测试数据覆盖生产。
3. 禁止截断表、清空生产唯一数据或删除生产独有记录。同步只应执行定向新增和更新，不得删除生产数据。
4. 同步脚本不能提交到 Git 仓库，放在仓库外，例如 `/home/dq/data-sync-scripts/<日期>-17007-17006/`。
5. 包含密码散列、密钥等敏感内容的临时 SQL/CSV 文件，使用后删除或将权限收紧到 `600`。

## 哪些数据同步，哪些不同步

### 需要同步的业务数据

当前已经确认的业务表包括：

- `evidence_categories`
- `evidence_materials`
- `evidence_versions`
- `evidence_aliases`
- `standard_items`
- `project_standard_items`
- `project_standard_versions`
- `evidence_preview_assets`
- `evidence_preview_jobs`
- `answer_evidence_descriptors`

其他业务表（例如 `projects`、`project_standard_answers`、`supervision_*` 等）如果实际比较后发现差异，也按同样原则处理：先确认差异，再决定是否同步，不能因为不在上述列表中就默认忽略。

业务同步要带齐同一业务对象的依赖数据。例如新增证据时，同时处理对应的 `evidence_versions` 和 `evidence_aliases`；修改标准项时，同时处理项目标准项快照。

### 需要补齐的身份数据

- `users`
- `user_roles`

身份数据只补齐缺失项，不覆盖已有用户。复制用户时需要保留原密码散列、显示名、启用状态等字段；复制角色时保留角色 ID 和项目范围。

### 保持独立的数据

- `system_settings`：包含 AI、S3、密钥、前缀等环境配置，必须各自独立。
- `audit_logs`：记录各自环境发生过的操作，保持独立。
- `.env`、Docker 数据卷、存储桶配置、会话和运行日志等环境数据。

## 推荐执行流程

### 1. 全表比较

先比较两张库的表级行数和行内容哈希，找出所有差异，并区分：

- 只在 17007 存在；
- 只在 17006 存在；
- 两边都有但内容不同。

不能只看行数；行数相同也可能是内容变化。只读比较不需要同步脚本，但一旦准备改生产，就必须先做生产备份。

### 2. 备份

- 生产备份必须按生产备份门禁执行，保存到生产备份目录并验证 `pg_restore --list`。
- 建议同时备份 17007，便于失败时回退测试环境。

### 3. 补齐身份数据

按“缺什么补什么”的方向处理。例如 2026-12-21 这次：

- 17006 独有 `zhanght`（张海涛）及 `system_admin` 角色；
- 将用户行和角色绑定复制到 17007；
- 不复制 `audit_logs`。

### 4. 同步业务数据

推荐使用“临时 staging + 事务 upsert”的方式，而不是整表覆盖：

1. 从源环境导出目标表的 CSV。
2. 在目标环境建立临时 schema，建立只有列结构的 staging 表，并 `COPY` 导入。
3. 在一个事务中执行 `INSERT ... ON CONFLICT (...) DO UPDATE`：
   - 对只有新增行的表，可以 `ON CONFLICT DO NOTHING`；
   - 对存在修改行的表，使用 `DO UPDATE` 更新非主键列；
   - 有唯一约束的表按实际主键/唯一键处理。
4. 在事务内做行数断言，例如预期行数与源环境一致；任何断言失败即回滚。
5. 提交后比较全表内容哈希，确认没有遗漏。
6. 删除 staging schema，清理包含敏感信息的临时文件。

### 5. 验证

- 两边业务表的行数和内容哈希一致。
- 剩下不同只应是明确允许独立的数据，例如 `system_settings` 和 `audit_logs`。
- 验证 17006、17007 的 `/health`。
- 如果同步了标准项、证据或预览任务，确认对应依赖表（版本、别名、快照、预览资产等）也一致。

## 2026-12-21 已执行案例

- 17006 → 17007：同步 `zhanght` 用户及 `system_admin` 角色。
- 17007 → 17006：同步证据、标准项、项目标准项快照、预览任务、答案证据描述符。
- 未同步：`system_settings`、`audit_logs`。
- 同步后全表校验只剩 `system_settings`、`audit_logs` 不同，符合预期。
- 生产备份：`/home/dq/backups/standard-implementation-supervision-production/standard-implementation-supervision-production-20261221T060721Z-before-07ca488.dump`
- 测试备份：`/home/dq/backups/standard-implementation-supervision-test/standard-implementation-supervision-test-20261221T060726Z-before-5dd44a4.dump`
- 同步脚本：`/home/dq/data-sync-scripts/20261221-17007-17006/`

后续如再做同步，沿用这套原则，但以当时的实际比较结果为准。
