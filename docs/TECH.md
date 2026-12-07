# HomeBook · 技术选型与开发方案（TECH）

> 文档版本：下一版开发中（基线 1.0.0）
> 文档状态：开发中
> 最后更新：2026-12-07
> 基线：[release/1.0.0/TECH.md](release/1.0.0/TECH.md)
> 关联文档：同目录的 PRD.md、DESIGN.md、IA.md、DATAMODEL.md
> 用途：下一版的技术开发文档。正文从 1.0.0 已发布记录复制而来，后续只在这里继续修改。

---

## 1. 技术决策背景

- **目标平台**：iOS 26.0 及以上。最低版本由 `app.json` 的 `expo.ios.deploymentTarget` 设置，使用 iOS prebuild 后由 Xcode 写入构建产物的 `MinimumOSVersion`。发包时同时核对 App Store Connect 的构建元数据。
- **用户与区域**：首版仅面向海外用户；App Store 不选择中国大陆 storefront，不再把中国大陆网络可达性作为产品目标。
- **核心约束**：记账需联网写入；断网可暂时查看本机只读缓存。家庭多端协作、数据归家防串账（见 PRD §2.3、DATAMODEL §6）、海外数据处理披露与可恢复性（见 §7.6）。
- **团队背景**：个人开发者，前端 React + TypeScript 为主，会用 Node/TS 写服务端逻辑，以 Cursor 为主要编程工具，重度依赖 AI 辅助（规则见根目录 AGENTS.md）。
- **关键取舍**：
  - 客户端选 RN 换取**最大化复用 React/TS 技能 + 跨平台潜力 + JS 层 OTA 热更新**；视觉走 **native-first**（`@expo/ui/swift-ui` 原生件）。
  - 后端选 **Supabase Cloud（Postgres + RLS + RPC + Auth + Storage + Edge Functions）**，保留既有数据模型与安全边界，并获得 Apple Auth、托管计算与 Cron 能力（见 §7）。

> 结论：客户端 **React Native（Expo）+ TypeScript**；后端 **Supabase Cloud + 第三方生产 SMTP + Expo Push/APNs**。

---

## 2. 技术选型总览

| 层              | 选型                                                           | 说明                                                                                                                                                                                                                                      |
| --------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 框架            | **Expo（React Native）+ TypeScript**                           | 对 React + TS 背景最友好，工具链成熟                                                                                                                                                                                                      |
| 路由 / 导航     | **expo-router** + **NativeTabs**（`expo-router/native-tabs`） | 文件式路由；原生 Tab Bar，对齐 IA §2 / DESIGN §5.2：iOS 26 标准四 Tab（首页 / 报表 / 家庭 / 我的）+「➕ 记一笔」悬浮圆钮（首页 Tab Bar 上方，默认靠右，可拖至左侧并在本机记忆）+ 顶栏右上搜索图标（系统 chrome 顺应 iOS 26 Liquid Glass） |
| 状态管理        | **Zustand**（本地 UI 态）+ **TanStack Query**（服务端态/缓存） | 轻量，契合中小型应用                                                                                                                                                                                                                      |
| 本地缓存        | **加密的 React Query 快照**                                 | 服务端是数据源。iOS 用 Expo Crypto AES-GCM 加密已成功加载的查询，密钥放 SecureStore，密文存 AsyncStorage。不提供离线写队列（见 §6）                                                                                                      |
| 网络            | **fetch + TanStack Query** + **Supabase JS SDK**               | 客户端用 publishable key 直连 Supabase Cloud，API 暴露与行级权限分别由 Data API grants 和 RLS 控制                                                                                                                                        |
| 二维码          | 扫码 **expo-camera**；生成 **react-native-qrcode-svg**         | 流程 3 / 4                                                                                                                                                                                                                                |
| 动画 / 手势     | **react-native-reanimated** + **react-native-gesture-handler** | 滑动确认控件、庆祝动效                                                                                                                                                                                                                    |
| 图表            | **react-native-svg 自绘**（见 §3）                             | 报表环形 / 条形 / 折线 / 双柱 / 瀑布 / 热力图，全部手绘覆盖                                                                                                                                                                               |
| 安全存储        | **expo-secure-store**                                          | Token / 登录态                                                                                                                                                                                                                            |
| 推送            | **Expo Push → APNs**                                           | iOS。客户端登记令牌，Cloud `push-dispatch` 按个人偏好投递                                                                                                                                                                                |
| 界面语言        | **expo-localization + i18next + react-i18next**                | 简体中文 / English；本机偏好对齐深色模式；缺 key 回落中文。`expo-localization` plugin 需新二进制                                                                                                                                          |
| OTA 热更新      | **EAS Update（expo-updates）**                                 | JS 层 bug 免审核直推                                                                                                                                                                                                                      |
| 后端基座        | **Supabase Cloud Free**                                        | Postgres + Auth + Data API + Realtime + Storage + Edge Functions + Cron；达到容量、备份、日志或可用性门槛后升级 Pro/Team（见 §7）                                                                                                         |
| 外部服务        | **自定义 SMTP + Expo Push/APNs**                               | 认证邮件费用由 SMTP 服务商承担。1.0.0 不提供短信验证码                                                                                                                                                                                    |

> 备注：内容层不主动施加 `glassEffect`（保持实心，保金额清晰）；系统 chrome（导航 / Tab / 原生 Sheet）顺应 iOS 26 系统材质（含 Liquid Glass），由 NativeTabs 和原生件提供（见 DESIGN.md §3）。

---

## 3. 报表图表方案

报表需求见 PRD §11.5、DESIGN §5.7 / 附录 A.5：环形、横向条形、折线、面积、双柱（双轴）、结余瀑布、记账热力图，且当前未结束周期须有「进行中」斜纹语义。设计稿远超标准单序列图表，需要逐像素可控的自绘能力。

**决策**：报表图表统一用 **`react-native-svg` 手绘**，不引入任何新原生图表库。`react-native-svg` 已因二维码（`react-native-qrcode-svg`）在依赖里，**零新增原生模块、零额外 Dev Build 触发**，且能 100% 还原设计稿的所有样式与交互。

被评估但放弃的方案：

| 方案                               | 渲染        | 为何不选 / 选用                                                                                      |
| ---------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------- |
| **react-native-svg 自绘（选用）**  | SVG         | 已装（qrcode 依赖）、零新原生模块、逐像素可控，双轴 / 堆叠 / 瀑布 / 热力 / 斜纹预计柱全能画          |
| Victory Native (XL, v40+)          | Skia（GPU） | 需引入 Skia 原生模块 → 又一次 Dev Build 重编（本项目刻意规避）；瀑布 / 热力仍要自拼，收益不抵成本    |
| react-native-gifted-charts         | SVG         | 覆盖标准柱 / 线 / 饼，但瀑布 / 热力 / 双轴 / 斜纹 / 自定义标注仍得落回 svg，多养一个依赖只换部分覆盖 |
| `@expo/ui` `Chart`（Swift Charts） | 原生        | SDK 56 起已内置，但仅单序列、无分组 / 堆叠 / 双轴 / 瀑布 / 热力 / 扇区回调，表达不了报表设计         |

**落地现状**：环形图（`donut.tsx`：`Circle`+`strokeDasharray`、点按扇区取值）、收支双柱 + 结余折线、结余瀑布、斜纹「进行中」预计柱（`Defs`+`Pattern`）、记账热力图、储蓄率面积趋势均已用 `react-native-svg` 落地（见 `src/features/report/`、`src/app/(tabs)/report.tsx`）。手势 / 动效复用已装的 `react-native-reanimated` + `react-native-gesture-handler`，不新增依赖。原「待解分歧」（报表图表用 Victory/Skia 还是自绘）已关闭：实现使用 `react-native-svg`。

> 口径提醒：储蓄类流水（`source != normal`）计入收支/结余，但**不进**分类占比与消费趋势图（见 PRD §11.6、DATAMODEL §3.4）。

**统计数据访问**：报表、月度总结、预算和家庭活跃度不从客户端最近流水缓存累计。服务端 RPC 依据当前认证用户的家庭、家庭时区及完整目标范围完成聚合，仅返回数值、分桶、分组与展示需要的 Top N；流水详情、分类下钻、搜索结果使用 `(occurred_at, id)` 复合游标分页。这样统计全集不受页面大小影响，同时避免把大批原始流水传输、保存在 JS 内存或在渲染期反复遍历。索引按真实查询的 `EXPLAIN ANALYZE` 与 Query Performance / Index Advisor 证据演进；不为猜测的筛选条件预先堆叠索引，避免增加记账写入成本。

**月度总结**：故事 RPC 在客户端边界校验字段、金额安全整数、标识符、日期和 Top 3 上限，非法载荷进入错误状态而非默认转换为零。总额与故事查询消费 React Query 的取消信号；查询键继续归属 analytics 前缀以复用现有家庭缓存失效。身份与家庭缓存隔离沿用 QueryCacheProvider；不以移除页面无用订阅为由取消身份校验。

---

## 4. 开发工具链（macOS / Apple Silicon · Cursor）

设备：MacBook Pro M4，编程以 Cursor 为主。以下工具 M 系列芯片均原生支持。

### 4.1 命令行工具（按顺序安装）

```bash
# 1. Homebrew（若未安装）
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# 2. Node（建议用 nvm 管理，装 Node 22 LTS）
brew install nvm
nvm install 22 && nvm use 22

# 3. Watchman（文件监听，RN 必备）
brew install watchman

# 4. CocoaPods（iOS 原生依赖管理）
brew install cocoapods

# 5. EAS CLI（云构建 / OTA / 提交商店）
npm install -g eas-cli

# 6. Supabase CLI（迁移 / 本地栈 / 类型生成 / Edge Functions）
brew install supabase/tap/supabase

# 7. Git（确认存在）
git --version
```

### 4.2 图形界面 / 账号

| 工具                           | 说明                                                                                                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Xcode 26**（Mac App Store）  | 约 12GB+；装完打开一次接受协议，再执行 `xcode-select --install` 与 `sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer`；在 Xcode 内下载 **iOS 26 模拟器** |
| **Cursor**                     | 已在用。建议扩展：ESLint、Prettier；接 Supabase MCP（仅连开发库，生产加 `?read_only=true`）；装 supabase / postgres-best-practices agent-skills                               |
| **Supabase + SMTP 服务商账号** | Cloud 项目、Auth、Storage、Edge/Cron 与生产认证邮件；两者均启用 MFA，凭据存密码管理器，不写入仓库                                                                             |
| **Apple Developer Program**    | 99 美元/年。**仅在需要真机调试或上架时购买**，模拟器阶段无需                                                                                                                  |

> Expo CLI 无需全局安装：项目内 `npx expo` 自动使用项目版本。

---

## 5. 开发与构建

本仓库的日常开发与发版：

```bash
npx expo start --dev-client
npm run ios:prebuild:dev   # 原生配置变更后
npm run ios:sim            # 模拟器；纯 xcodebuild，不会重新跑 config 插件
pnpm exec eas build --platform ios --profile production
pnpm exec eas submit -p ios
eas update                 # 只热更新 JS 层
```

新增或修改原生模块、权限和 config plugin 时，先 prebuild，再编译。`npm run ios`（`expo run:ios`）在当前 Xcode 26 / iOS 26 模拟器上会被误判成真机并索要签名，模拟器重编使用 `npm run ios:sim`。发布操作见 `docs/release/`。

---

## 6. 在线数据与本机只读缓存

对应 PRD §2.3 与 DATAMODEL §5.10 / §6。

服务端是数据源。React Query 缓存已成功加载的查询。iOS 以 Expo Crypto AES-GCM 加密快照，密钥放 SecureStore，密文存入 AsyncStorage；按账号和最后确认的家庭隔离，退出或家庭切换时清除。缓存采用白名单，保留首页等核心查询，分页查询只保留第一页，最多 40 条查询且序列化数据约 25 万字符；写入合并并延迟 1.5 秒，未完成的写操作不会持久化。认证信息、待执行 mutation 和关键通知门禁不放入该缓存。家庭查询及个人资料先联网确认，其他家庭数据随后刷新。断网可暂时显示旧缓存。1.0.0 不提供离线写队列，记账、编辑和删除都要联网完成。

家庭共享表写入后由触发器递增 `family_data_revisions.revision`。客户端订阅该行和本人通知，并在回前台、网络恢复或 Realtime 重连后重拉。

分类快照仅在完整分类筛选结果与子集内容、顺序和更新时间完全一致时省略子集数据，并保留查询键及更新时间供恢复；旧快照仍可读取。图片压缩产物、已结束的选图副本及已导入相册的邀请二维码按操作回收，反馈与封面草稿在使用和失败重试期间保留。清理只覆盖本次产生的已知缓存路径，不扫描启动目录。

弱网下 Auth 会话恢复不应阻塞本机缓存展示：只从当前 Supabase 项目的已有会话记录解析不含凭据的本机展示身份，真实会话仍由 Supabase SDK 恢复；展示身份不用于服务端授权，账号安全页面等待真实会话。明确登出或服务端确认会话失效后清除本机业务缓存。远端认证失败、Keychain 或本地缓存不可用时，不得把旧快照当成服务端新数据。

根导航、缓存恢复和各页面共享同一会话状态与 Auth 订阅，避免首页在独立会话初始化期间误显示登录提示。认证恢复报错且没有可用本机身份时保留未确认状态，显示无可用数据及重试；设备断网后恢复连接会重新尝试。

设备报告断网时，App 仅在前台按退避间隔对当前配置的 Supabase 服务发起不携带凭据的轻量连通性请求；收到 HTTP 响应后仍须重新确认身份和家庭，才恢复业务请求。用于兜底 iOS 模拟器可能漏发 Wi‑Fi 重连通知的情况；网络正常时不运行该探测，退到后台时停止。

写入约束：

- 流水创建时绑定 `family_id`，之后不可改。
- 储蓄目标的 `saved_amount` 由服务端根据存入和取出记录重算，不用最后写入覆盖累计值。储蓄目标用 `version` 做乐观锁。
- 金额全程以所选货币的最小单位（bigint）传输，只在展示时换算（DATAMODEL §1.2）。

---

## 7. 后端架构（Supabase Cloud · 海外首版）

### 7.0 决策背景

- **市场范围**：只服务海外用户，不要求中国大陆无 VPN 可达。
- **迁移路径**：采用路径 A，从 Cloud 空项目重建，不迁移源端测试账号、测试业务数据和测试图片。
- **套餐基线**：先使用 Free。Free 的容量、日志、备份与低活跃暂停风险必须监控，不能把免费套餐视为生产 SLA。
- **兼容原则**：数据库业务结构仍以标准 Postgres + RLS + RPC 为核心；Cloud 管理的 `auth`、`storage`、`realtime` schema 不得按自托管方式盲目覆盖。

### 7.1 目标部署

- **测试项目**：可丢弃的 Cloud 项目，用于 migration、Auth、Storage、RLS、账号注销和 Edge/Cron 演练。
- **生产项目**：测试项目所有步骤可重复后再创建/配置；只接受正式 EAS production 二进制。
- **客户端凭据**：只使用 publishable key（旧 anon key 仅兼容）；`secret` / `service_role` 只进入受信服务端 Secret。
- **连接地址**：App 使用 Supabase 默认 HTTPS URL；不购买 Cloud 自定义域名或证书。`homebook-app.com` 继续承载隐私政策、支持页和 SMTP 域名验证。
- **发布身份**：保留 Bundle ID `com.raochen.homebook-app`、scheme `homebook`、现有 EAS project ID 和 App Store Connect App。

### 7.2 能力映射

| 能力        | 首版实现                                       | 迁移说明                                                                                |
| ----------- | ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| 数据库      | Supabase Cloud Postgres                        | 以 `supabase/migrations/` 中的版本化 migration 从空项目重放 |
| 鉴权        | Supabase Auth：邮箱密码 + Apple                | 生产邮件走自定义 SMTP；phone provider 关闭                                              |
| 行级安全    | RLS + grants                                   | Data API 暴露与 RLS 分别验收，不能只验证其中一个                                        |
| 服务端逻辑  | Postgres RPC + Edge Functions                  | 事务不变式留在 RPC；外部网络调用放 Edge Function                                        |
| 定时任务    | Supabase Cron → Edge Function                  | `push-dispatch` 由 Cron 每 2 分钟调用                                           |
| 实时        | Supabase Realtime                              | 已发布 `family_data_revisions` + `notifications`；客户端作缓存门铃                      |
| 对象存储    | Supabase Storage                               | 三个公开媒体桶 + 一个私有反馈桶                                                         |
| 认证邮件    | 第三方 SMTP                                    | 发信费用、额度与投递由 SMTP 服务商承担                                                  |
| 短信验证码  | 不提供                                         | 登录方式是邮箱密码和 Apple                                                      |
| 推送        | `notifications` + Expo Push → APNs             | App 内通知始终兜底；系统推送可关闭                                                      |
| 备份 / 恢复 | 自维护加密逻辑备份；达到恢复目标要求后升级套餐 | Free 不依赖 Dashboard 可下载备份                                                        |
| 日志 / 监控 | Cloud 日志 + 客户端/外部错误监控               | Free 日志保留短，关键错误需另行留存                                                     |

### 7.3 鉴权与认证邮件

- **用户模型**：`auth.users` 托管邮箱、Apple identity、密码与 session；`public.profiles` 只存业务资料，不冗余登录凭据。新用户由 `handle_new_user()` 创建 profile。
- **邮箱密码**：登录页保持“登录即注册、无独立注册页”，但 Cloud 生产项目必须完成邮箱确认；找回密码、换绑和确认邮件均走自定义 SMTP。邮箱登录整次尝试最多等待 8 秒；断网、可重试的 fetch 失败或超时提示「网络异常，请稍后重试」，并且不把传输失败当成未注册邮箱继续 `signUp`。等待结束后不取消已发出的请求，会话随后建立时仍进入已登录状态。
- **Apple**：iOS 原生 `identityToken` → `signInWithIdToken`；账号绑定使用 manual linking。Apple provider、Bundle ID 与密钥轮换必须在 Cloud 测试项目真机验证。
- **手机号**：首版关闭 Cloud phone provider；客户端不含手机号登录或管理代码，原阿里云短信 Hook（`services/sms-hook-fc`）已移除。
- **密码防爆破**：1.0.0 使用 Cloud 基础限流与风控，不提供「连续错误 5 次锁定 24 小时」。Password Verification Attempt Hook 仅 Teams / Enterprise 可用，客户端计数不能作为安全边界。早期留下的 `password_login_attempts` 表和 `password_verification_attempt` 函数已删除。
- **敏感操作**：换绑邮箱、解绑 Apple、改密、注销前要求近期重新认证；邮箱密码账号使用当前密码，仅 Apple 账号重新完成 Apple 授权。Cloud Auth 负责凭据校验和新会话签发；`delete_account` 在服务端限制当前 session 创建时间不超过 10 分钟。更换邮箱在重新认证后只向新邮箱发送 6 位验证码，客户端以 `verifyOtp(type=email_change)` 完成更换；Cloud 关闭 Secure email change。更换成功后启用 Email address changed 通知，发给旧邮箱，不含验证码或链接。改密仍依赖 Cloud Secure password change。
- **风控**：认证邮件遵守 Cloud rate limit 与 SMTP 供应商额度；邀请码仍为 6 位大写字母数字、24h 有效，`preview_family_by_code` 必须限频防枚举。
- **密钥边界**：客户端只持 publishable key；secret/service-role key 绝不进入客户端、仓库、日志或 `EXPO_PUBLIC_*`。

### 7.4 服务端必须强制的约束

与 AGENTS.md §4/§5 与 DATAMODEL §6 一致，**在数据库层用 RLS + 唯一约束 + RPC 事务真正强制**（规则文件管「AI 别写错」，DB 约束管「写错也拦得住」）：

- 一人一家、户主唯一、成员上限 5、储蓄目标 ≤5。
- `TRANSACTION.family_id` 创建后不可变（规则/触发器拒绝 UPDATE）。
- 储蓄存取、户主转让、解散、加入家庭、删除目标余额回吐 → **单事务 RPC**（见 AGENTS.md §7）。
- 关键家庭与账务行为有 pgTAP 测试，文件在 `supabase/tests/`。不是每条 RLS policy 都有独立测试。
- 新 Cloud 项目可能不会自动把 `public` 表暴露给 Data API；必须同时核对 Data API schema 设置、`anon`/`authenticated` grants 与 RLS。RLS 正确不代表 API 已授权，API 可达也不代表行级安全正确。

> 落地状态：上述约束已在 `supabase/migrations/` 实现（建表 + 部分唯一索引 + 触发器 + RLS + 核心 RPC），清单见 §7.8。

### 7.5 推送通道（第一版 iOS）

- **当前实现**：客户端获取 Expo Push Token；Cloud `push-dispatch` Edge Function 由 Supabase Cron 每 2 分钟调用，向 Expo Push API 投递，再由 Expo 转交 APNs。
- **并发与重试**：函数用数据库原子 claim 防止重叠调度重复投递；一轮最多处理 100 条消息。Expo 接受或按个人偏好跳过后写终态；临时失败按 1 分钟至 1 小时退避，`DeviceNotRegistered` 会删除失效令牌。
- **范围**：iOS 客户端使用 Expo Push 到 APNs；注册设备令牌时提交平台 `ios`。1.0.0 已开启推送登记和 `push-dispatch` 投递。
- **可靠性**：授权后立即登记 token（含当前界面 `locale`），前台恢复、token 轮换与切语言会同步；Edge Function 按令牌 `locale` 选中/英模板。推送点按（含冷启动）仅跳转 App 内白名单路由。

### 7.6 合规（需专业确认，非法律意见）

> 以下描述 1.0.0 已启用的数据处理边界，不构成法律意见。

- 隐私政策与 App Store App Privacy 披露 Supabase、SMTP、Expo/APNs 等处理方、用途和数据区域。
- 生产邮件使用已验证域名，配置 SPF/DKIM/DMARC，并提供可用的隐私与支持联系地址。
- 用户可在 App 内自助注销；删除、匿名化、共享家庭历史数据的边界与 PRD 一致。
- App Store 选择海外 storefront，不选择中国大陆。TestFlight 使用同一 Bundle ID 与 App 记录。

### 7.7 数据库变更

- 1.0.0 运行在 Supabase Cloud。数据库结构以仓库里的版本化 migration 为准，可以从空项目重放。
- 之后的结构变更继续新增 migration，不在控制台手工改已发布项目的表结构。

### 7.8 数据库迁移与 RLS / RPC 清单（已落地）

> 迁移位于 `supabase/migrations/`。下面是最早一批文件；1.0.0 的完整结构以该目录的全部文件为准，后续文件补上了退出、移除、转让、解散、注销、推送、定时收支和收入目标。

**关键落地决策（相对初稿的修正）：**

| 项       | 初稿                      | 落地方案                                     | 理由                                 |
| -------- | ------------------------- | -------------------------------------------- | ------------------------------------ |
| 用户主表 | 自建 `USER`，`phone` 主键 | `auth.users` + `public.profiles`（见 §7.3）  | 复用 Supabase Auth，避免手机号冗余   |
| 枚举     | 仅列取值                  | `text` + `CHECK` 约束                        | 比原生 enum 灵活（加值不受事务限制） |
| 时间类型 | `timestamp (UTC)`         | 一律 `timestamptz`                           | 避免时区歧义                         |
| 主键     | UUID                      | `uuid default gen_random_uuid()`             | PG13+ 内置，无需扩展                 |
| 软删除   | 文字约定                  | `status` / `is_deleted` 字段 + 仅开放 update | —                                    |

**RLS 模型：** 全部 `public` 表启用 RLS，策略遵循官方四要点——`(select auth.uid())` 包裹、一律 `TO authenticated`（anon 不授权）、每操作独立策略、跨表归属判断走 `private.*` 的 `SECURITY DEFINER` 辅助函数以避免递归。家庭隔离统一由 `private.is_family_member(family_id)` / `private.is_family_owner(family_id)` 等判定；`profiles` 可见性由 `private.shares_family()` 控制；`notifications` 仅本人可见。

**核心 RPC（单事务，`SECURITY DEFINER` + 内部鉴权）：** `create_family`、`create_invitation`、`join_family_by_code`、`leave_family`、`remove_member`、`transfer_ownership`、`dissolve_family`、`delete_account`、`savings_deposit`、`savings_withdraw`。储蓄存取在同一事务里写流水、存取记录并更新目标，使用 `version` 乐观锁。1.0.0 没有户主继任 RPC。

**迁移文件清单：**

| 文件                               | 内容                                                                                                                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `…0001_extensions.sql`             | `private` schema、`set_updated_at()` 通用函数                                                                                                                                          |
| `…0002_core_tables.sql`            | `profiles` / `families` / `memberships`（含交叉外键、一人一家 / 户主唯一部分索引）                                                                                                     |
| `…0003_ledger_savings_tables.sql`  | `categories` / `savings_goals` / `transactions` / `savings_entries`                                                                                                                    |
| `…0004_budget_tables.sql`          | `budgets` / `budget_categories`                                                                                                                                                        |
| `…0005_aux_tables.sql`             | `invitations` / `succession_requests` / `notifications` / `monthly_summaries`                                                                                                          |
| `…0006_constraints_triggers.sql`   | `handle_new_user`、`updated_at` 触发器、`family_id` 不可变、成员 / 目标计数触发器                                                                                                      |
| `…0007_rls_helpers.sql`            | `private.*` RLS 辅助函数                                                                                                                                                               |
| `…0008_rls_policies.sql`           | 各表 RLS 策略 + 表权限 GRANT                                                                                                                                                           |
| `…0009_rpc_functions.sql`          | `create_family` / `join_family_by_code` / `savings_deposit` / `savings_withdraw`                                                                                                       |
| `…0010_seed_system_categories.sql` | 系统预设分类种子（含储蓄存入/取出，资金闭环依赖）                                                                                                                                      |
| `…0011_create_invitation_rpc.sql`  | `create_invitation`（户主生成邀请码：仅户主 / 满员拦截 / 24h / 复用或刷新，PRD §5）                                                                                                    |
| `…0012_preview_family_rpc.sql`     | `preview_family_by_code`（只读：校验码同 `join_family_by_code`；返回家庭名 / 封面 / 户主昵称+头像 / 成员头像列表 / 人数 / 对当前用户的加入影响；**不返回成员昵称**；限频，PRD 流程 4） |

**迁移执行方式：** 源端仍通过只读审计与备份留存；目标 Cloud 项目使用 Supabase CLI `link` 后按版本化 migration 执行。禁止只在 Studio 手工补 DDL；若为 Cloud 兼容性修复，创建新的 migration 并提交。客户端 publishable key 无 DDL 权限。

### 7.9 开发与验收账号

开发与验收通过 App 的正常认证流程登录。开发环境使用独立测试身份，测试账号不得迁入生产项目。生产项目启用邮箱确认与自定义 SMTP，生产验收使用专用测试身份，完成后按保留策略清理。

---

## 8. 工程结构

```
src/app/                  # expo-router 页面
src/features/             # 按功能切分的界面与流程
src/components/           # 通用组件
src/api/                  # Supabase 查询与变更
src/lib/                  # 认证、格式化和领域工具
supabase/migrations/      # 版本化 SQL
supabase/functions/       # Edge Functions，含 push-dispatch
```

---

## 9. 发布

1.0.0 已发布到 App Store，只选择海外 storefront，不选择中国大陆。构建、TestFlight 和提交流程见 `docs/release/`。

---

## 10. 实现注意点

1. **Cloud Free 生产边界**：容量、短日志保留、无可下载 Dashboard 备份与低活跃暂停风险都需要监控；达到运行门槛后升级套餐。
2. **认证邮件**：生产使用自定义 SMTP，不用 Supabase 默认 SMTP。
3. **流水归属**：`family_id` 在创建后不可改。1.0.0 没有离线写队列，编辑和删除都在联网后按当前家庭权限完成。
4. **储蓄累计值**：`saved_amount` 由服务端按存取记录重算，不用最后写入覆盖。
5. **被移除者**：确认家庭变化后停止展示旧家庭数据，并给出全屏提示（PRD §8.5）。
6. **账期时区**：归月 / 归日按家庭时区计算（PRD §2.5），不随成员所在地变化。
7. **图表**：报表图表为 `react-native-svg` 自绘，不使用 Skia 或 Victory。
8. **OTA 边界**：EAS Update 只能热更新 JS 层；改动原生模块需要重新提交二进制。
9. **原生配置**：`app.json` 的 plugins、权限和原生配置只在 `npx expo prebuild` 时写入 `ios/`。`npm run ios:sim` 是纯 `xcodebuild`，不会重跑 config plugin。改原生配置后要先 prebuild，再 `npm run ios:sim`。
10. **SwiftUI ScrollView 安全区**：SwiftUI `ScrollView` 会按安全区自动内缩。不要再手动叠加同一套顶部或底部 inset，否则会出现双倍留白。首页的折叠头部把 `contentOffsetY` 加上顶部 inset 后再计算。React Native 的 `ScrollView` 不会自动避开悬浮 Tab Bar，报表和家庭页仍要自己留底部间距。
