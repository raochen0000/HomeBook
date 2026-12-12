# HomeBook · 数据模型文档（DATAMODEL）

> 文档版本：下一版开发中（基线 1.0.0）
> 文档状态：开发中
> 最后更新：2026-12-07
> 基线：[release/1.0.0/DATAMODEL.md](release/1.0.0/DATAMODEL.md)
> 关联文档：同目录的 PRD.md、TECH.md
> 用途：下一版的数据模型开发文档。正文从 1.0.0 已发布记录复制而来，后续只在这里继续修改。结构以 `supabase/migrations/` 为准。

---

## 1. 约定

### 1.1 通用字段约定

- 所有实体均含 `created_at` / `updated_at`（timestamp，UTC 存储）。
- 主键 `id` 统一使用 UUID。
- 外键命名为 `<实体>_id`。

### 1.2 金额约定（重要）

- **所有金额字段统一以所选家庭货币的百分之一为单位，类型 `bigint`**，避免浮点误差。首版支持的货币均保留两位小数。
  - 例：`¥123.45` 或 `$123.45` 均存为 `12345`，货币由所属家庭决定。
- 前端负责最小单位与展示金额的换算；改变家庭货币不会换算或修改已有整数。

### 1.3 删除约定

- **一律采用软删除**：通过状态字段（如 `status`、`is_deleted`）标记，不做物理删除。
  - 便于审计、纠纷追溯、离线冲突恢复。
  - 「家庭解散」「账号注销」等永久删除场景由后端按合规要求另行物理清理（见 §7）。

### 1.4 时区约定

- 时间戳以 UTC 存储；账期（预算月、月度总结、目标截止日）的「归属月/日」按 `FAMILY.timezone` 计算（见 PRD §2.5）。

---

## 2. 实体关系总览（ER 图）

```mermaid
erDiagram
    USER ||--o{ MEMBERSHIP : "属于"
    FAMILY ||--o{ MEMBERSHIP : "包含"
    FAMILY ||--o{ TRANSACTION : "拥有"
    USER ||--o{ TRANSACTION : "记账人"
    FAMILY ||--o{ CATEGORY : "拥有"
    CATEGORY ||--o{ TRANSACTION : "归类"
    FAMILY ||--o{ FAMILY_HIDDEN_CATEGORY : "隐藏系统分类"
    CATEGORY ||--o{ FAMILY_HIDDEN_CATEGORY : "被某家庭隐藏"
    FAMILY ||--o{ SAVINGS_GOAL : "拥有"
    SAVINGS_GOAL ||--o{ SAVINGS_ENTRY : "存取记录"
    SAVINGS_ENTRY ||--|| TRANSACTION : "对应流水"
    FAMILY ||--o{ BUDGET : "月度预算"
    BUDGET ||--o{ BUDGET_CATEGORY : "分类预算"
    FAMILY ||--o{ INVITATION : "邀请码"
    FAMILY ||--o{ SUCCESSION_REQUEST : "继任申请"
    USER ||--o{ NOTIFICATION : "接收"
    FAMILY ||--o{ MONTHLY_SUMMARY : "月度总结"
    FAMILY ||--|| FAMILY_DATA_REVISION : "协作版本号"
```

---

## 3. 核心实体

### 3.1 USER（用户）

`USER` 是领域概念，物理上拆为 Supabase Auth 管理的 `auth.users` / `auth.identities` 与业务表 `public.profiles`。邮箱、密码 hash、Apple identity 和 session 不复制进 `public.profiles`，客户端也不能直接读取 Auth 管理表。

**认证侧（Supabase Auth 管理）**

| 字段/关系                       | 约束                      | 说明                                                |
| ------------------------------- | ------------------------- | --------------------------------------------------- |
| `auth.users.id`                 | UUID, PK                  | 与 `public.profiles.id` 一对一                      |
| `auth.users.email`              | nullable, Auth 侧唯一     | 邮箱密码账号；Apple-only 用户可能暂时为空           |
| `auth.users.encrypted_password` | Auth 管理                 | 仅保存 hash，不进入业务导出或客户端                 |
| `auth.identities.provider`      | `email` / `apple`（首版） | 一个账号可绑定邮箱与 Apple；identity 不得跨账号重复 |

**业务侧（`public.profiles`）**

| 字段                        | 类型        | 约束                | 说明                                                             |
| --------------------------- | ----------- | ------------------- | ---------------------------------------------------------------- |
| `id`                        | UUID        | PK, FK→`auth.users` | 用户唯一标识                                                     |
| `nickname`                  | string      | not null            | 昵称。客户端限制视觉宽度 ≤ 20 后写入；可重复、可改，不是登录凭据 |
| `avatar_url`                | string      | null                | 头像                                                             |
| `current_family_id`         | UUID        | FK→FAMILY           | 当前所属家庭（一人仅一个）                                       |
| `last_login_at`             | timestamptz |                     | 用于户主 30 天继任判定                                           |
| `status`                    | enum        |                     | `active` / `deactivated`（注销墓碑）                             |
| `created_at` / `updated_at` | timestamptz |                     |                                                                  |

### 3.2 FAMILY（家庭）

| 字段                        | 类型      | 约束     | 说明                                                                                                            |
| --------------------------- | --------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| `id`                        | UUID      | PK       |                                                                                                                 |
| `name`                      | string    | not null | 家庭名（解散二次确认凭据）                                                                                      |
| `cover_url`                 | string    | null     | Supabase Storage 家庭封面 URL；无封面时前端用暖色默认底 / 插画占位（加入预览卡、家庭页头用，PRD §3.5 / 流程 4） |
| `owner_user_id`             | UUID      | FK→USER  | 户主，**每家唯一**                                                                                              |
| `timezone`                  | string    | not null | 账期时区（创建时落定，见 PRD §2.5）                                                                             |
| `currency_code`             | text      | not null | 家庭统一货币代码，旧家庭默认 CNY；仅户主可修改（PRD §2.6）                                                      |
| `member_count`              | int       | ≤ 5      | 冗余计数，便于上限校验                                                                                          |
| `status`                    | enum      |          | `active` / `dissolved`                                                                                          |
| `created_at` / `updated_at` | timestamp |          |                                                                                                                 |

`currency_code` 受数据库支持列表约束。1.0.0 支持 CNY、USD、GBP、CAD、AUD、NZD、SGD、HKD、TWD、MYR，不支持 EUR。新建家庭使用 `create_family_with_currency` 在一个事务内写入初始货币。金额写入携带货币草稿，服务端锁定家庭记录后比对；后台定时作业沿用当时的家庭货币。

### 3.3 MEMBERSHIP（成员关系）

| 字段                    | 类型      | 约束 | 说明                                                                                                         |
| ----------------------- | --------- | ---- | ------------------------------------------------------------------------------------------------------------ |
| `id`                    | UUID      | PK   |                                                                                                              |
| `family_id`             | UUID      | FK   |                                                                                                              |
| `user_id`               | UUID      | FK   |                                                                                                              |
| `role`                  | enum      |      | `owner` / `member`                                                                                           |
| `status`                | enum      |      | `active` / `left` / `removed`                                                                                |
| `nickname`              | string    | null | 离开当前家庭时冻结的昵称。`active` 时为空，展示用 `profiles.nickname`；`left` / `removed` 后家庭账本用此名称 |
| `joined_at` / `left_at` | timestamp |      |                                                                                                              |

> **约束**：`(family_id, user_id)` 唯一；一个用户同时只能有一条 `status=active` 的成员关系（落地「一人一家」）。退出/移除时置 `left`/`removed` 而非删除，并把当时的 `profiles.nickname` 冻结到 `memberships.nickname`（对应 PRD 流程 9）。`left` / `removed` 的 `nickname` 不能为空。界面在这个名称后显示「（已退出）」；账号注销仍把 `profiles.nickname` 改成「已注销用户」，不覆盖已经冻结的家庭名称。

### 3.4 TRANSACTION（流水）—— 模型核心

| 字段                        | 类型      | 约束                       | 说明                                              |
| --------------------------- | --------- | -------------------------- | ------------------------------------------------- |
| `id`                        | UUID      | PK                         |                                                   |
| `family_id`                 | UUID      | FK，**创建即绑定，不可变** | 归属家庭（PRD §2.3 防串账核心）                   |
| `type`                      | enum      |                            | `expense` / `income`                              |
| `amount`                    | bigint    | > 0                        | 金额（单位：分）                                  |
| `category_id`               | UUID      | FK→CATEGORY                | 分类                                              |
| `note`                      | string    | null                       | 备注                                              |
| `occurred_at`               | timestamp |                            | 记账时间（按家庭时区归月）                        |
| `recorder_user_id`          | UUID      | FK→USER                    | 记账人                                            |
| `source`                    | enum      |                            | `normal` / `savings_deposit` / `savings_withdraw` |
| `is_recurring`              | boolean   | 默认 false                 | 是否可确认由定时收支生成；删除规则后保留          |
| `savings_goal_id`           | UUID      | FK，null                   | 储蓄类流水关联目标                                |
| `sync_status`               | enum      |                            | `synced` / `pending`（离线队列）                  |
| `is_deleted`                | bool      | default false              | 软删除标记                                        |
| `created_at` / `updated_at` | timestamp |                            |                                                   |

> **派生规则**：`source != normal` 即「储蓄类流水」——计入收支/结余对账，但**排除于分类占比、消费趋势、预算「已用」统计**（对应 PRD 流程 7/8/9 口径）。

> **分析访问边界**：`TRANSACTION` 是唯一事实来源。统计接口在数据库内按调用者当前家庭、家庭时区与完整时间范围聚合；不得把客户端已加载的最近流水当作统计全集。列表型查询按 `(occurred_at, id)` 复合游标分页，聚合型查询只返回总额、分桶、分组与展示所需 Top N。所有分析 RPC 使用 `security invoker`、由 `auth.uid()` 解析当前家庭，并保持底表 RLS 生效。

### 3.5 CATEGORY（分类）

| 字段        | 类型   | 约束     | 说明                                                                                                             |
| ----------- | ------ | -------- | ---------------------------------------------------------------------------------------------------------------- |
| `id`        | UUID   | PK       |                                                                                                                  |
| `family_id` | UUID   | FK，null | null 表示系统预设全局分类                                                                                        |
| `name`      | string |          | 同家庭、同收支类型、同一级内不重复；不同一级的二级可同名                                                         |
| `icon`      | string |          | 图标                                                                                                             |
| `color_key` | text   | null     | 颜色。系统分类为空并按原名解析。支出一级保存预设令牌或 `#RRGGBB`，二级保存所属一级的颜色。收入为 `incomeGeneric` |
| `type`      | enum   |          | `expense` / `income`                                                                                             |
| `is_system` | bool   |          | 系统预设不可删，仅可隐藏                                                                                         |
| `status`    | enum   |          | `active` / `archived`（停用）/ `hidden`（隐藏）                                                                  |

> 删除走软删除（`archived`），历史流水仍显示原分类名（PRD 流程 11）。预设「储蓄·目标存入 / 取出」「其他」作为系统分类内置。

### 3.5.1 FAMILY_HIDDEN_CATEGORY（家庭隐藏的系统分类 · PRD 流程 11）

系统预设分类是全局单行（`CATEGORY.family_id = null`），无法用 `CATEGORY.status='hidden'` 做「按家庭隐藏」——置全局行 `hidden` 会对所有家庭生效。故用本覆盖表：一行 = 「该家庭在记账/预算选择器中隐藏了该系统分类」，全局分类行保持 `active`，**历史流水仍能解析其名称/图标（显示零回归）**。

| 字段          | 类型        | 约束                               | 说明                                       |
| ------------- | ----------- | ---------------------------------- | ------------------------------------------ |
| `family_id`   | UUID        | PK, FK→FAMILY(on delete cascade)   | 哪个家庭                                   |
| `category_id` | UUID        | PK, FK→CATEGORY(on delete cascade) | 被隐藏的系统分类（触发器校验须为系统分类） |
| `created_at`  | timestamptz | default now()                      |                                            |

> 仅系统分类可入此表（`before insert` 触发器校验 `family_id is null and is_system`）；自定义分类的删除仍走 `CATEGORY.status='archived'`。「其他支出 / 其他收入」作兜底不可隐藏；「储蓄·\*」从分类管理列表过滤。RLS：家庭成员可读，只有户主可增删本家庭覆盖行。

### 3.5.2 FAMILY_CATEGORY_LAYOUT（家庭分类层级）

每行表示当前家庭中一个一级分类或一个二级分类；没有覆盖行的旧分类保留为可记账的单层分类。系统分类是全局行，其分组关系只能存于本表，不能改全局分类。`(family_id, category_id)` 为主键，`parent_category_id` 通过同家庭复合外键指向一级；仅支持两级且父子收支类型一致。

- `is_group=true` 表示一级；`legacy_entry=true` 标记由原单层分类细分而来的一级。记一笔和新增定时收支中，无二级分类的一级可直接选择；已有二级分类时只提供二级分类。原流水与定时规则的 `category_id` 不变，旧客户端继续写原分类时也按未细分统计。
- 子分类记录 `parent_category_id`。同一家庭的分类层级受 RLS 隔离；同级名称在事务提交时校验并按家庭串行化。层级变更敲 `family_data_revisions` 门铃。
- 归组会影响已有预算时由户主确认；本月或未来周期有预算的分类不能移为二级，过去周期的预算记录保留。隐藏或停用一级不删除其下级和历史流水；删除家庭时其层级关系按家庭级联清理。

---

## 4. 储蓄与预算

### 4.1 SAVINGS_GOAL（储蓄目标）

| 字段            | 类型      | 约束     | 说明                                    |
| --------------- | --------- | -------- | --------------------------------------- |
| `id`            | UUID      | PK       |                                         |
| `family_id`     | UUID      | FK       | 每家 ≤ 5 个 `active`                    |
| `name`          | string    | not null | 目标名称                                |
| `target_amount` | bigint    | > 0      | 目标金额（分）                          |
| `deadline`      | date      | null     | 截止日期，可空（无期限）                |
| `cover_url`     | string    | null     | 封面图                                  |
| `note`          | string    | null     | 备注                                    |
| `saved_amount`  | bigint    | ≥ 0      | 已存（= 存入合计 − 取出合计，单位：分） |
| `achieved_at`   | timestamp | null     | 首次达成时间（控制庆祝只触发一次）      |
| `status`        | enum      |          | `active` / `deleted`                    |
| `version`       | int       |          | 乐观锁，解决并发存取（PRD §9.7）        |

### 4.2 SAVINGS_ENTRY（存取记录）

| 字段             | 类型   | 约束            | 说明                                          |
| ---------------- | ------ | --------------- | --------------------------------------------- |
| `id`             | UUID   | PK              |                                               |
| `goal_id`        | UUID   | FK→SAVINGS_GOAL |                                               |
| `direction`      | enum   |                 | `deposit` / `withdraw`                        |
| `amount`         | bigint | > 0             | 金额（分）                                    |
| `note`           | string | null            | 用途备注                                      |
| `transaction_id` | UUID   | FK→TRANSACTION  | **对应生成的那笔流水**（方案 B 资金闭环关键） |

### 4.3 BUDGET（月度总预算）

| 字段            | 类型    | 约束         | 说明                                       |
| --------------- | ------- | ------------ | ------------------------------------------ |
| `id`            | UUID    | PK           |                                            |
| `family_id`     | UUID    | FK           |                                            |
| `period`        | string  | `YYYY-MM`    | 生效月                                     |
| `continues`     | bool    | default true | 从生效月起每月沿用；false 时只作用于该月   |
| `revision`      | integer | > 0          | 该行保存版本，打开编辑时带回，防止互相覆盖 |
| `total_amount`  | bigint  | > 0          | 总预算（分）                               |
| `alert_enabled` | bool    | default true | 是否启用 80% 预警                          |

> 某月生效的预算是不晚于该月、且 `continues` 或正好等于该月的最后一条。已有记录在迁移时视为从该月起沿用。设预算之前的月份没有生效额度。沿用保存会去掉生效月之后的旧记录；只改一个月时，若该月原来向后沿用，旧额度会锚到之后第一个空月。

> 「已用」金额为实时聚合，= 当期 `type=expense AND source=normal AND is_deleted=false` 流水合计（排除储蓄类流水）。剩余不滚入下月。

> 预算总额和分类预算执行均使用上述完整账期聚合；分类执行条由服务端按当前家庭一级分类聚合其下二级及未细分流水，不得由最近流水列表在客户端累加。

### 4.4 BUDGET_CATEGORY（分类预算）

| 字段          | 类型   | 约束        | 说明           |
| ------------- | ------ | ----------- | -------------- |
| `id`          | UUID   | PK          |                |
| `budget_id`   | UUID   | FK→BUDGET   |                |
| `category_id` | UUID   | FK→CATEGORY |                |
| `amount`      | bigint | > 0         | 分类预算（分） |

> 分类预算可选，仅允许一级或未归组单层支出分类；合计可超总预算（仅警告，PRD §10.6）。`save_family_budget` 校验户主身份并在单一事务中保存总预算和分类预算。家庭启用分类层级后，旧版客户端直接写预算会收到升级提示，避免旧版多请求保存造成部分覆盖。

---

## 5. 辅助实体

### 5.1 INVITATION（邀请码）

| 字段         | 类型      | 约束   | 说明                                                                        |
| ------------ | --------- | ------ | --------------------------------------------------------------------------- |
| `id`         | UUID      | PK     |                                                                             |
| `family_id`  | UUID      | FK     |                                                                             |
| `code`       | string    | unique | 邀请码：**6 位，大写 A–Z + 数字 0–9，排除易混 `0/O/1/I`**；手输与二维码同源 |
| `expires_at` | timestamp |        | 24 小时有效期                                                               |
| `status`     | enum      |        | `valid` / `revoked` / `expired`                                             |

> 凭 `code` 换取家庭预览（`preview_family_by_code`，只读、在线、限频）与执行加入（`join_family_by_code`）；户主权限变更 / 刷新即令旧码 `revoked`（PRD §5、TECH §7.3）。

### 5.2 succession_requests

数据库里保留 `succession_requests` 表。1.0.0 不提供户主继任申请、异议期或自动转让，客户端没有入口，也没有对应 RPC。通知类型枚举里仍有 `succession`，但 1.0.0 不会生成这类通知。

### 5.3 NOTIFICATION（通知）

| 字段                   | 类型      | 约束                | 说明                                                                                                           |
| ---------------------- | --------- | ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `id`                   | UUID      | PK                  |                                                                                                                |
| `user_id`              | UUID      | FK→USER             | 接收者                                                                                                         |
| `type`                 | enum      |                     | `removed` / `transfer` / `member_joined` / `succession` / `goal_achieved` / `budget_alert` / `monthly_summary` |
| `channel`              | enum      |                     | `in_app` / `push`                                                                                              |
| `payload`              | json      | null                | 事件附加数据                                                                                                   |
| `read_at`              | timestamp | null                | 接收者标成已读的时间；空表示未读。客户端只能写入此字段，不能改回未读                                           |
| `pushed_at`            | timestamp | null                | Expo 已接受系统推送或该消息被明确跳过后的终态时间；不代表手机已展示                                            |
| `push_attempts`        | smallint  | not null, default 0 | Expo/API 临时失败次数（迁移 0042）                                                                             |
| `push_claim_token`     | UUID      | null                | Edge Function 原子领取批次的 claim；终态或释放后清空                                                           |
| `push_claimed_at`      | timestamp | null                | Edge Function 领取时间；用于回收超时 claim                                                                     |
| `push_next_attempt_at` | timestamp | null                | 下次允许 Edge Function 重试的时间；指数退避最长 1 小时                                                         |

> 通知中心查询本人最新 100 条 `in_app` 消息，包含已读和未读。点按或「一键已读」只写入 `read_at`。「全部清除」删除当前这 100 条。家庭页红点和被移出全屏只看 `read_at is null`。没有分页或归档。
> 事件去重键保存在仅服务端可访问的 `private.notification_event_keys`：预算每账期的 80% / 超支各一次，月度总结每家庭每月一次；它不保存用户可见消息内容。预算预警的 payload 只记 `level`（`warning` 为 80%，`danger` 为超支）。通知中心和系统推送按这个字段选择中英文文案，不在库里保存中文句子。
> `member_joined` 由 `join_family_by_code` 在新成员变为 active 之前写入。接收者是当时仍在家的 active 成员，不含加入者。payload 为 `family_id`、`family_name`、`member_user_id`，昵称去首尾空格后非空时另含 `member_name`。每次成功加入各写一次，包括退出后再次加入。系统推送归 `member_change`。

### 5.4 MONTHLY_SUMMARY（月度总结，快照存储）

> 采用**生成时快照存储**，避免成员变动后重算导致口径漂移。
> **当前实现**：月度总结通过服务端实时聚合完整流水；本快照表及已结算月「保存图片」仍未接入页面。

新版月度总结使用独立的 `get_monthly_summary_story` RPC 返回前三分类、分类增长、大额流水前三及参与人数；原 `get_monthly_summary` 保留以兼容旧客户端。两者基于家庭时区和完整流水实时计算。该接口通过版本化 migration 部署，部署前客户端无法读取新增数据。

| 字段                 | 类型      | 约束      | 说明                                             |
| -------------------- | --------- | --------- | ------------------------------------------------ |
| `id`                 | UUID      | PK        |                                                  |
| `family_id`          | UUID      | FK        |                                                  |
| `period`             | string    | `YYYY-MM` | 所属月份                                         |
| `total_expense`      | bigint    |           | 总支出（分，排除储蓄类流水的消费口径见 PRD §11） |
| `total_income`       | bigint    |           | 总收入（分）                                     |
| `balance`            | bigint    |           | 结余（分）                                       |
| `max_single_expense` | json      |           | 最大单笔（金额 / 分类 / 日期 快照）              |
| `top_category`       | json      |           | 支出最高分类（名称 / 金额 / 占比 快照）          |
| `top_recorder`       | json      |           | 记账最积极的人（昵称 / 笔数 快照）               |
| `mom_compare`        | json      |           | 环比上月（支出 / 收入 增减 快照）                |
| `warm_text`          | string    |           | 暖心文案（生成时随机落定）                       |
| `generated_at`       | timestamp |           | 生成时间                                         |

### 5.5 FEEDBACK（意见反馈 · PRD §18.3.7）

> 用户提交的问题或建议。客户端只通过 `submit_feedback` 插入，不读取历史，也不展示处理状态。运营侧使用服务端权限查看。

| 字段                        | 类型      | 约束                                                     | 说明                                                                                      |
| --------------------------- | --------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `id`                        | UUID      | PK                                                       |                                                                                           |
| `user_id`                   | UUID      | FK→USER, not null                                        | 提交者（服务端由 `auth.uid()` 落定，客户端不可传）                                        |
| `family_id`                 | UUID      | FK→FAMILY, null                                          | 提交时的当前家庭快照（便于复现家庭态问题）                                                |
| `type`                      | enum      | `feature`/`bug`/`suggestion`/`other`                     | 反馈类型（对应 UI「功能 / Bug / 建议 / 其它」）                                           |
| `content`                   | string    | not null, `trim` 后 5–200 字                             | 问题描述                                                                                  |
| `image_paths`               | text[]    | default `{}`，≤ 5                                        | `homebook-feedback-images` 桶内对象路径（`{userId}_{uuid}.jpg`）                          |
| `contact_ok`                | bool      | default true                                             | 是否同意通过账号邮箱回访；仅 Apple 隐藏邮箱无法投递时不保证站外回访                       |
| `device`                    | jsonb     |                                                          | 诊断信息：`app_version`/`build`/`platform`/`os_version`/`device_model`/`brand`/`timezone` |
| `status`                    | enum      | `open`/`in_progress`/`resolved`/`closed`，default `open` | 运营侧流转态。客户端不展示                                                                |
| `created_at` / `updated_at` | timestamp |                                                          |                                                                                           |

**防刷**：`submit_feedback` RPC 服务端校验相邻两条最短间隔 30s、每人每日 ≤ 20 条。

### 5.6 NOTIFICATION_PREFERENCE（通知偏好 · PRD §18.3.3）

> 每用户一行、六列布尔的通知分类开关。客户端直读 + `upsert`（`onConflict = user_id`），RLS 仅本人可读写。行不存在（老用户 / 从未改过）→ 客户端回落**全开**默认。本表只落用户「愿不愿收该类系统推送」的意愿，App 内通知中心不受影响；系统推送落地后由投递侧读取本表决定是否推送对应分类。

| 字段                        | 类型      | 约束                           | 说明                                         |
| --------------------------- | --------- | ------------------------------ | -------------------------------------------- |
| `user_id`                   | UUID      | PK, FK→USER, on delete cascade | 接收者（注销时随账号级联删除）               |
| `family_activity`           | bool      | not null, default true         | 家庭动态（被移出 / 户主变更等，见 §15 事件） |
| `budget_alert`              | bool      | not null, default true         | 预算超支预警                                 |
| `savings_progress`          | bool      | not null, default true         | 储蓄目标进展                                 |
| `monthly_summary`           | bool      | not null, default true         | 月度总结提醒                                 |
| `member_change`             | bool      | not null, default true         | 成员与邀请变动（含新成员加入的系统推送）     |
| `account_security`          | bool      | not null, default true         | 账号安全                                     |
| `created_at` / `updated_at` | timestamp |                                |                                              |

**RLS**：`select` / `insert` / `update` 三条本人策略（`user_id = auth.uid()`）；无 delete 策略（随账号级联）。

### 5.7 DEVICE_TOKEN（推送设备令牌）

> 每台设备一行的推送令牌，供服务端按 `notification_preferences` 决定是否向该用户的设备发系统推送。`token` 是主键：同一台设备更换登录用户时，这一行改挂到新的 `user_id`。客户端登录后注册，登出或注销时注销，都走 `register_device_token` / `unregister_device_token`。1.0.0 的客户端会获取 Expo Push 令牌并登记；投递由 `push-dispatch` 完成。

| 字段                        | 类型      | 约束                                  | 说明                                             |
| --------------------------- | --------- | ------------------------------------- | ------------------------------------------------ |
| `token`                     | text      | PK                                    | Expo push token 或 APNs device token（设备唯一） |
| `user_id`                   | UUID      | FK→USER, not null, on delete cascade  | 当前登录者（注销随账号级联删除）                 |
| `platform`                  | text      | `ios` / `android`                     | 设备平台                                         |
| `provider`                  | text      | `expo` / `apns`，default `expo`       | 令牌类型（Expo 推送服务 / 直连 APNs）            |
| `locale`                    | text      | not null, default `zh`, in(`zh`,`en`) | 该设备界面语言；`push-dispatch` 按此选中/英模板  |
| `created_at` / `updated_at` | timestamp |                                       |                                                  |

**RLS**：仅 `select` 本人策略（`user_id = auth.uid()`，便于客户端自查）；写（注册/注销）只走上述两个 RPC，投递读走 `service_role`。

### 5.8 ACCOUNTING_PREFERENCE（记账偏好 · PRD §18.3.1）

> 每用户一行的**个人级**记账偏好（仅影响本人视角，不涉及全家共享数据）。客户端直读 + 整行 `upsert`（`onConflict = user_id`），RLS 仅本人可读写；行不存在（老用户 / 从未改过）→ 客户端回落默认。收纳：默认记账类型、记一笔后行为、金额隐私、报表卡片显隐 / 排序。

| 字段                         | 类型      | 约束                                            | 说明                                                                                         |
| ---------------------------- | --------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `user_id`                    | UUID      | PK, FK→USER, on delete cascade                  | 归属用户（注销随账号级联删除）                                                               |
| `default_txn_type`           | text      | not null, default `expense`, in(expense,income) | 打开记账面板默认选中类型                                                                     |
| `after_record_behavior`      | text      | not null, default `close`, in(close,continue)   | 记一笔后：保存即关 / 继续记下一笔                                                            |
| `amount_privacy`             | bool      | not null, default false                         | 开启后首页 / 报表金额显示 `****`（防窥屏）                                                   |
| `report_card_order`          | text[]    | not null, default `{}`                          | 按页排序。元素为 `expense:budget` 这类 `页:卡片id`。某页没有该前缀时用默认序；无前缀旧值忽略 |
| `report_card_hidden`         | text[]    | not null, default `{}`                          | 按页隐藏，元素格式同上。`overview` 写入也会被忽略。各页互不影响                              |
| `show_monthly_summary_entry` | bool      | not null, default true                          | 首页「上月总结来啦」月度总结入口横幅显隐（迁移 0030 增列）                                   |
| `created_at` / `updated_at`  | timestamp |                                                 |                                                                                              |

**RLS**：`select` / `insert` / `update` 三条本人策略（`user_id = auth.uid()`）；无 delete（随账号级联）。卡片显隐 / 排序的合并语义（按页前缀、未知卡兜底、锁定卡置顶、新卡补在该页末尾）由客户端 `@/lib/report-cards` 的 `resolveScopeCardLayout` 负责。无前缀的历史测试值直接忽略，不迁移。

### 5.9 RECURRING_TRANSACTION / RECURRING_RUN（定时收支 · PRD 流程 17）

> **家庭共享**的日、月、年自动记账规则，RLS 复用 `private.is_family_member`。生成的流水记入家庭账本，记账人使用规则的 `recorder_user_id`。服务端每分钟处理到期规则，按家庭时区的所选时间判断到期；客户端保留当前家庭补记 RPC。周期和到期日唯一约束防止并发和频率切换造成重复。

**RECURRING_TRANSACTION（规则）**

| 字段                        | 类型      | 约束                                   | 说明                                                                 |
| --------------------------- | --------- | -------------------------------------- | -------------------------------------------------------------------- |
| `id`                        | UUID      | PK, default gen_random_uuid()          |                                                                      |
| `family_id`                 | UUID      | FK→FAMILY, not null, on delete cascade | 归属家庭                                                             |
| `type`                      | text      | not null, in(expense,income)           | 收支类型                                                             |
| `amount`                    | bigint    | not null, > 0                          | 单位：分                                                             |
| `category_id`               | UUID      | FK→CATEGORY, not null                  | 分类                                                                 |
| `note`                      | text      |                                        | 备注（如「工资」「Apple Music」）                                    |
| `recorder_user_id`          | UUID      | FK→USER, not null                      | 生成流水的记账人 = 规则创建者                                        |
| `created_by`                | UUID      | FK→USER, not null                      | 规则创建者（RLS insert 校验 = auth.uid()）                           |
| `day_of_month`              | int       | not null                               | 月频率限 1–31，短月按月末；年频率为所选月的有效日期；日频率固定为 1  |
| `month_of_year`             | int       | 年频率为 1–12，其他频率为 null         | 每年记账月份，2 月 29 日在平年按 2 月 28 日                          |
| `frequency`                 | text      | not null, default `monthly`            | `daily` / `monthly` / `yearly`                                       |
| `start_date`                | date      | not null                               | 起始日期（含）；日、年新规则由服务端落家庭时区次日，月规则保留原语义 |
| `scheduled_minute`          | int       | not null, default 360                  | 家庭时区零点起的分钟数，范围 0–1439                                  |
| `next_due_date`             | date      | not null                               | 下一待处理到期日，供定时任务批量查询                                 |
| `end_date`                  | date      |                                        | 可选结束（含）；null = 长期有效                                      |
| `enabled`                   | bool      | not null, default true                 | 关闭 = 暂停自动记账（不删规则）                                      |
| `created_at` / `updated_at` | timestamp |                                        |                                                                      |

**RECURRING_RUN（幂等台账，每规则每期至多一行）**

| 字段             | 类型      | 约束                                        | 说明                                                 |
| ---------------- | --------- | ------------------------------------------- | ---------------------------------------------------- |
| `id`             | UUID      | PK, default gen_random_uuid()               |                                                      |
| `rule_id`        | UUID      | FK→RECURRING_TRANSACTION, on delete cascade | 所属规则                                             |
| `period_key`     | text      | not null, `unique(rule_id, period_key)`     | 月：`2026-07`；日：`day:2026-07-01`；年：`year:2026` |
| `scheduled_date` | date      | 同规则非空日期唯一                          | 到期日；避免频率切换时同一天重复生成                 |
| `transaction_id` | UUID      | FK→TRANSACTION（可空）                      | 该期生成的流水；先占位 run 抢 unique 再回填          |
| `created_at`     | timestamp |                                             |                                                      |

**RLS**：`RECURRING_TRANSACTION` 家庭成员可 select/insert/update/delete（`private.is_family_member(family_id)`，insert 另校验 `created_by = auth.uid()`）；`RECURRING_RUN` 经所属规则的家庭做只读。私有服务端函数按到期日锁定规则，先占位 run，再写流水并推进下一到期日；每次最多处理 1,000 个周期，单条规则失败不影响其他规则。`pg_cron` 每分钟执行一批；原 `generate_due_recurring_transactions()` RPC 仅为已认证用户的当前家庭调用同一函数。

### 5.10 FAMILY_DATA_REVISION（家庭协作门铃 · 在线同步）

> 客户端以 Supabase 为数据源，并用 React Query 做只读缓存。此表不是离线同步游标，只给仍开着的 App 一个「这户账本变了」的信号。1.0.0 不提供离线写队列。

| 字段         | 类型        | 约束                             | 说明                                      |
| ------------ | ----------- | -------------------------------- | ----------------------------------------- |
| `family_id`  | UUID        | PK, FK→FAMILY, on delete cascade | 一户一行                                  |
| `revision`   | bigint      | not null, ≥ 1                    | 共享表写入后 +1；客户端不读数值，只听变更 |
| `updated_at` | timestamptz | not null                         | 最近一次敲门铃时间                        |

**写入**：仅 `private.touch_family_revision()`（`SECURITY DEFINER`，不授予客户端）。由 `families` / `memberships` / `transactions` / 家庭分类 / 预算 / 储蓄 / 定时规则 / 成员资料等写触发器调用。系统分类（`categories.family_id is null`）不敲门铃。

**读取**：家庭成员 `SELECT`（`private.is_family_member`）。无 INSERT/UPDATE/DELETE policy。

**Realtime**：`supabase_realtime` 发布本表与 `notifications`。客户端订本户 `family_id` 与本人 `notifications`；事件到达后失效家庭相关 React Query。被移出后订不到本表，改靠本人通知 + 回前台重拉。

---

### 5.11 个人账本与首传回执

| 存储                      | 数据与约束                                                                                                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 本机账本                  | Expo SQLite 持久化加密账本文档，AES 密钥存放在 iOS Keychain。保存采用串行的原子单行替换，含账本时区、币种、个人偏好、流水与待确认导入标识                                           |
| `personal_ledgers`        | `user_id` 为主键，一账号一本；账本币种和时区首次同步后固定                                                                                                                          |
| `personal_transactions`   | `(user_id, id)` 为主键，ID 首次创建时生成。金额单位为分，流水留存 UTC 时间戳。默认分类使用稳定 code，类型必须与分类匹配。云端软删除，更新使用 `updated_at` 检查是否已被其他设备更改 |
| `personal_ledger_imports` | `(user_id, id)` 为主键，服务端导入记录与回执同时生效；重复请求只处理一次                                                                                                            |
| 云端显示缓存              | 按 Supabase 项目和账号加密保存，查询结果仅供对应身份使用；登出或切换账号时清除旧账号的财务缓存                                                                                      |

个人云表的 RLS 只允许有效账号访问自己的行。个人查询与家庭 RLS 分开。账户注销使个人资料失效时，删除个人云账本并级联删除流水和回执。同步中的本机文件属于原发起设备，由发起账号确认回执后处理。

创建并导入通过 `create_family_with_personal_ledger` 在同一个事务内创建家庭、建立户主成员关系、复制流水并写入 `private.family_creation_imports`。回执按用户和请求 UUID 唯一，账号须仍有家庭访问权限才可恢复回执。个人云来源由数据库按确认的流水 ID 和版本读取，本机来源由当前设备提交已确认内容。分类稳定代码映射到系统家庭分类，个人账本和加入已有家庭的接口均保持原数据。

## 6. 关键约束清单（落地规则）

| 规则来源            | 约束                                    |
| ------------------- | --------------------------------------- |
| PRD §2.2 一人一家   | 每用户仅一条 `MEMBERSHIP.status=active` |
| PRD §2.3 数据归家   | `TRANSACTION.family_id` 创建后不可变    |
| PRD §2.2 成员上限   | `FAMILY.member_count ≤ 5`               |
| PRD §5 户主唯一     | 每家 `role=owner` 仅一条 active         |
| PRD §9.3 目标上限   | 每家 `status=active` 的 goal ≤ 5        |
| PRD §9.7 并发       | `SAVINGS_GOAL.version` 乐观锁           |
| PRD §7/8/9 储蓄口径 | `source != normal` 排除于消费分析与预算 |

---

## 7. 永久删除场景（合规物理清理）

> 区别于常规软删除，以下场景按合规要求做物理清理（可异步执行）：

| 场景     | 处理                                                                                               |
| -------- | -------------------------------------------------------------------------------------------------- |
| 家庭解散 | 该家庭全部 TRANSACTION / SAVINGS*\* / BUDGET*\* / CATEGORY / MONTHLY_SUMMARY / INVITATION 永久删除 |
| 账号注销 | 删除用户的登录身份和个人资料。其历史流水按「数据归家」留在原家庭，只解除本人继续查看的资格         |

---

## 8. 枚举值汇总

| 枚举                        | 取值                                                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `USER.status`               | `active` / `deactivated`                                                                                       |
| `FAMILY.status`             | `active` / `dissolved`                                                                                         |
| `MEMBERSHIP.role`           | `owner` / `member`                                                                                             |
| `MEMBERSHIP.status`         | `active` / `left` / `removed`                                                                                  |
| `TRANSACTION.type`          | `expense` / `income`                                                                                           |
| `TRANSACTION.source`        | `normal` / `savings_deposit` / `savings_withdraw`                                                              |
| `TRANSACTION.sync_status`   | `synced` / `pending`                                                                                           |
| `CATEGORY.type`             | `expense` / `income`                                                                                           |
| `CATEGORY.status`           | `active` / `archived` / `hidden`                                                                               |
| `SAVINGS_GOAL.status`       | `active` / `deleted`                                                                                           |
| `FEEDBACK.type`             | `feature` / `bug` / `suggestion` / `other`                                                                     |
| `FEEDBACK.status`           | `open` / `in_progress` / `resolved` / `closed`                                                                 |
| `SAVINGS_ENTRY.direction`   | `deposit` / `withdraw`                                                                                         |
| `SUCCESSION_REQUEST.status` | `pending` / `approved` / `rejected` / `cancelled`                                                              |
| `INVITATION.status`         | `valid` / `revoked` / `expired`                                                                                |
| `NOTIFICATION.type`         | `removed` / `transfer` / `member_joined` / `succession` / `goal_achieved` / `budget_alert` / `monthly_summary` |
| `NOTIFICATION.channel`      | `in_app` / `push`                                                                                              |

### 家庭收入目标与收入分类类型

`family_income_targets` 以家庭、周期类型和周期开始日为主键；月度行使用 `continues` 区分仅当月与后续沿用，年度行只适用对应年。金额 0 表示未设置；`revision` 用于并发校验。`save_family_income_target` 在家庭范围串行化，比较用户打开编辑时的有效记录版本后写入。历史目标不回填，旧本机测试目标不导入。

家庭页进度复用 `get_report_analytics` 的家庭时区逐日普通收入：从本年初至明日零点的结果分别按当前月和当前年求和，不写入新的进度表。家庭或流水同步时沿用既有的查询失效与离线缓存机制。

`family_income_category_types` 以家庭及分类为主键，保存 `active` / `passive` / `unclassified`；未保存视为未分类。允许家庭自定义分类及系统收入分类的家庭级覆盖，不允许其他家庭分类或支出分类。新建 / 编辑自定义收入分类通过 `save_income_category` 在同一事务保存属性。两张表使用家庭成员 RLS 并触发家庭同步门铃。
