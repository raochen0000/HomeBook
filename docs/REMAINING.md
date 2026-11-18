# HomeBook · 剩余开发清单（按阶段）

> 生成：2026-06-22；迁移决策更新：2026-08-31。依据 PRD.md 逐流程核对**实际代码**得出（非 MVP.md 的 ✅ 自述）。
> 用途：作为后续分阶段开发的执行清单。完成一项勾一项。

## 决策基线（2026-08-31 更新）

1. **离线能力**（WatermelonDB / 本地同步队列）→ **留到远期**，MVP 保持纯在线（Supabase + React Query）。
2. **转让 / 移除二次确认** → 不用「手机号后 4 位」（MVP 无手机号），改为**输入对方昵称**；解散仍为**输入家庭名**。
3. **优先级** → 先做「阶段一·数据安全」，再做「阶段二·体验完整度」。
4. **后端与登录** → 路径 A 迁移到 Supabase Cloud；海外首版为邮箱密码 + Apple，手机号 OTP 暂停。
5. **图片存储** → 统一使用 Supabase Storage；迁移期验证三个公开媒体桶与一个私有反馈桶。

## ⚠️ 先行技术债（阻塞下列功能，需先处理）

- [x] **`families` 表缺 `cover_url` 列** → 已由 `0017_preview_family_by_code_rpc.sql` 幂等补列并在 Studio 执行。家庭封面（阶段二 #5/#6）的 UI 仍待做。
- [x] **邀请码与 PRD 不符** → 已由 `0018_invitation_code_6char.sql` 改为 6 位排除易混（阶段二 #7）。
- [x] **解散家庭报 `families_member_count_check`** → `dissolve_family` 置 `member_count=0` 违反列级 `between 1 and 8` 约束；已由 [`0019_fix_dissolved_family_member_count.sql`](../supabase/migrations/20260622120019_fix_dissolved_family_member_count.sql) 放宽为「dissolved 家庭允许 0」（**需 Studio 执行**）。
- [ ] **头像/家庭封面上传报 `new row violates row-level security policy`** → `storage.objects` 默认启用 RLS，但缺写入策略。已由 [`0020_storage_policies.sql`](../supabase/migrations/20260622120020_storage_policies.sql) 补 insert/update/delete 策略（头像=本人 uid 文件夹、家庭图像=户主），家庭背景图独立桶由 [`0033_family_background_bucket.sql`](../supabase/migrations/20260724120033_family_background_bucket.sql) 补策略。**需 Studio 执行**；并确认 public 桶 `homebook-user-avatars`、`homebook-family-covers`、`homebook-family-background` 已创建。（原文件与 0019 撞了版本号，已改名 0020 避免 `db push` 漏跑）

---

## 阶段一 · 数据安全与正确性（P0 缺口，最高优先级）

> 都关系到「误操作 → 丢数据 / 误入家庭」，PRD 列为核心，目前均为简化版。

- [x] **#1 流程 4 加入家庭：预览卡 + 加入影响确认** ✅ 2026-06-22（tsc/eslint 通过，待真机/模拟器验证）
  - 后端：`preview_family_by_code` RPC（[0017 migration](../supabase/migrations/20260622120017_preview_family_by_code_rpc.sql)，已在 Studio 执行）。
  - 前端：[scan-sheet.tsx](../src/features/family/scan-sheet.tsx) 已改为「扫码/手输 → 拉预览卡 → 确认后才 join」；API [usePreviewFamily](../src/api/families.ts)。
  - 预览卡：封面 / 家庭名 / 户主（昵称+头像）/ 成员头像堆叠 / X·5 人。
  - 影响四分支：`none` 直接加入；`delete_origin`（⚠ 删原家庭+二次确认弹窗）；`auto_leave`（⚠ 自动退出当前家庭，直接加入）；`blocked_owner`（⛔ 禁用加入）。
  - 遗留小项：`blocked_owner` 暂只给文字引导，未做「直接跳转转让/解散」按钮（依赖阶段一 #3/#4）；防枚举限频按决策暂不做。
- [x] **#2 流程 6 移除成员二次确认** ✅ 2026-06-22：[family.tsx](../src/app/family.tsx) 改为「输入对方昵称 + 滑动确认」。
- [x] **#3 流程 5 转让户主二次确认** ✅ 2026-06-22：[transfer-sheet.tsx](../src/features/family/transfer-sheet.tsx) 选中成员 →「输入对方昵称 + 滑动确认」+ 转让成功后追问「是否顺便退出家庭」。
- [x] **#4 流程 5 解散家庭二次确认** ✅ 2026-06-22：[family.tsx](../src/app/family.tsx) 改为「输入家庭名 + 滑动确认」。

> #2/#3/#4 共用两个新组件：[SlideToConfirm](../src/components/ui/slide-to-confirm.tsx)（PanResponder 滑动确认，无需 GestureHandlerRootView）+ [DangerConfirmSheet](../src/features/family/danger-confirm-sheet.tsx)（警示 + 文字匹配闸门 + 滑动确认对话框）。tsc/eslint 通过，待真机/模拟器验证。
>
> **阶段一（数据安全与正确性）已全部完成** ✅。`blocked_owner` 一键跳转转让/解散的按钮可在验证阶段一后补（现为文字引导）。

---

## 阶段二 · 体验完整度（P0/P1 被跳过的子功能）

- [x] **#5 流程 1 §3.5 家庭设置页** ✅ 2026-06-24：家庭管理「家庭设置」行 → [FamilySettingsSheet](../src/features/family/settings-sheet.tsx)（户主可改家庭名 + 封面，成员只读）。家庭名走新 `useUpdateFamilyName`（直更 `families`，靠 `families_update_owner` RLS）；封面复用即时上传 `useUpdateFamilyCover`。已模拟器验证。
- [x] **#5b 流程 5/6 成员管理页** ✅ 2026-06-24：家庭管理「成员管理」行 → [MemberManageSheet](../src/features/family/member-manage-sheet.tsx)（成员名册 + 计数/邀请 + 点成员弹「查看资料 / 转让户主给TA / 移除成员」菜单）。移除/转让复用 [DangerConfirmSheet](../src/features/family/danger-confirm-sheet.tsx)，转让保留「顺便退出」追问。收口：首页成员区改为纯统计（去行内移除）、删独立「转让户主」行、删除已被取代的 `transfer-sheet.tsx`；`FamilyMembership` 加 `joinedAt`。已模拟器验证。
- [ ] **#6 流程 1 §3.5 新用户「完善家庭」可选步骤**：注册创建单人家庭后，可选设家庭名+封面，可跳过（默认名+默认占位）。
- [x] **#7 流程 3 邀请页完善**（代码完成 2026-06-22，[invite-sheet.tsx](../src/features/family/invite-sheet.tsx)）
  - [x] 邀请码改 **6 位排除易混**（[0018 migration](../supabase/migrations/20260622120018_invitation_code_6char.sql)，已在 Studio 执行）
  - [x] 文本码 **3+3 分段**展示
  - [x] **有效期倒计时**（实时秒级）
  - [x] **家庭名 / 户主信息**
  - [x] **一键复制**（已复制态）— 用 `expo-clipboard`
  - [x] **保存二维码到相册** — 用 `expo-media-library` + `expo-file-system/legacy` 写 PNG；app.json 已加 media-library 插件（相册权限）
  - ⚠️ **后两项需先重建 dev client**（新增原生模块 `expo-clipboard` / `expo-media-library`）才能生效
- [x] **#8 流程 2 首次记账庆祝** ✅ 2026-06-22：家庭第一笔成功后,**先关闭记账面板、再在父层弹居中庆祝弹窗**（半透明遮罩 + 🎉 + 文案 + 「好的」手动关闭，DESIGN v0.5.0 去礼花），替代顶部 toast。record-sheet 经 `onSaved({firstRecord})` 上报 + `onDismiss` 在面板关闭动画结束后由 [index.tsx](../src/app/index.tsx) 触发 [FirstRecordCelebration](../src/features/record/first-record-celebration.tsx)。判定 = 新建 + 流水列表已加载为空。纯前端，免重建。
- [ ] **#9 横切：Cloud Storage 验收**：家庭头像/背景、用户头像和反馈图片在目标 Supabase Cloud 验证 bucket 可见性、RLS、上传、覆盖、读取与删除。

---

## 阶段二补充 · 报表增强项（2026-07-17 记录）

> 背景：当前「报表」主链路已覆盖支出 / 收入 / 结余、周 / 月 / 年 / 自定义、分类下钻、成员下钻等核心图表与分析。以下为产品说明书 V1 中仍需后续补齐的增强项，暂不阻塞主报表体验验证。

- [ ] **#R1 全局筛选**：成员 / 账户 / 分类 / 标签筛选 Sheet；筛选条件需统一作用于摘要、趋势、构成、下钻与洞察，底部显示命中流水数，支持重置与应用。
  - 依赖：若「账户 / 标签」尚未进入流水数据模型或记账入口，需要先补数据字段与录入 / 编辑逻辑。
- [ ] **#R2 财务洞察**：异常支出、预算风险、月末结余预测、目标进度预测、行动建议；要求洞察卡解释“为什么”和“下一步怎么做”，避免只给数字。
  - 依赖：至少需要足够历史周期数据；规则阈值需可配置或集中管理。
- [ ] **#R3 更多统计**：年度热力图、工作日 / 周末消费节奏、星期分布、数据完整度等；默认收纳到「更多统计」，避免主报表过载。
- [ ] **#R4 收入目标与目标预测**：收入页补年度 / 自定义收入目标、主动 / 被动收入目标进度、预计完成情况。
  - 依赖：是否新增收入目标模型，或先以前端本地 / 偏好配置承载。
- [ ] **#R5 图表交互与可访问性**：点按柱 / 点 / 扇区显示精确值；为图表提供文本摘要；颜色之外增加纹理 / 标签辅助；完善 VoiceOver 描述。
- [ ] **#R6 报表卡片管理 UI**：设置页按支出 / 收入 / 结余分组，组内显隐 + 拖动排序；当前页有隐藏卡时，报表底部显示「添加数据卡片」入口。顺序与显隐按页写入 `report_card_order` / `report_card_hidden`（`页:卡片id`）。

---

## 阶段三 · 发布前补齐（MVP.md §2.4，已明确推迟，非缺陷）

- [x] **#10 手机号短信 OTP 登录（历史自托管实现）** — ✅ **曾在阿里云自托管环境部署并端到端验证通过**（2026-06-30）；2026-08-31 决定不进入海外首版，待客户端移除入口与 Cloud 关闭 phone provider 后归档。
  - **方案（绕开企业资质）**：弃用 GoTrue 原生 Aliyun SMS provider（走「短信服务」需企业报备签名/模板）。
    改用阿里云**「短信认证服务(PNVS)」`dypnsapi.SendSmsVerifyCode`**——个人开发者免企业资质（仅个人实名 + 系统赠送签名/模板，约 10 元/年）。
    经 Supabase **Send SMS Hook → 阿里云 FC** 接入：**GoTrue 仍自己生成/校验 OTP、签发 session，FC 只当短信下发管道**（不用 CheckSmsVerifyCode、不自签 session）。
  - 已完成：客户端封装（`src/lib/auth.ts`，**无需改动**）+ 登录页 UI（`PHONE_OTP_ENABLED = true`）；**FC 已上线**（`services/sms-hook-fc/`，函数名 `homebooksms`/cn-hangzhou/Web 函数/无需认证）；GoTrue Send SMS hook 已启用并指向 **FC 内网地址**；真机真实短信 + 登录成功。
  - **关键经验**：GoTrue hook URI 必须用 **FC 内网/VPC 地址**（公网会 `hook_timeout`，auth 容器无公网出口）；模板 100001 含 `${code}`+`${min}`；测试号会短路不调 hook。详见 `services/sms-hook-fc/README.md` 与记忆 `supabase-phone-otp-native-aliyun`。
  - **迁移收尾**：确认 Cloud phone provider 关闭、production App 无手机号入口后，撤销 Hook/FC secret 与触发链路；旧代码待迁移观察期结束后再决定删除。
- [ ] **#10A 海外首版认证改造**：
  - [x] 登录页和账号页已移除手机号入口与 `/account/phone` 页面；顶部账号信息改显示邮箱。
  - [x] 注册确认、找回密码与换绑已对齐生产自定义 SMTP：注册用确认链接、找回密码和绑定/更换邮箱用 6 位验证码。更换邮箱的验证码只发新邮箱；旧邮箱在更换成功后收到变更通知。
  - [ ] Apple 登录/绑定/解绑在 Cloud 真机回归；敏感操作补近期重新认证。
- [ ] **#11 iOS 系统推送上线验收**（Expo Push → APNs）：现有 App 内通知中心与 Expo Push/FC 投递代码待真机、APNs 凭据和线上 FC 定时器端到端验证；Android 推送不在第一版范围。
- [ ] **#12 月度总结服务端快照 + 保存图片**（现：客户端实时计算）。

---

## 远期 · 明确不做（PRD 已标注 + 本次决策）

- 离线能力 / WatermelonDB 本地同步（本次决策推迟）
- 流程 7.6 户主继任机制、流程 12 账号注销
- 多家庭、账单导入/导出、周期账单、资产管理、多币种
