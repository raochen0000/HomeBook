/** 家庭 / profile 数据访问 + 家庭相关 RPC（创建、邀请、加入）。 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getCalendars, getLocales } from 'expo-localization';

import {
  pickAndUploadAvatar,
  pickAndUploadFamilyAvatar,
  pickAndUploadFamilyCover,
  uploadCroppedFamilyCover,
  type FamilyCoverCrop,
  type PickedFamilyCover,
} from '@/adapters/storage';
import { t } from '@/i18n';
import type { Tables } from '@/lib/database.types';
import { initialCurrencyForDevice, type CurrencyCode } from '@/lib/currency';
import { buildLedgerMembers, type LedgerMember } from '@/lib/member-name';
import { validateNickname } from '@/lib/profile';
import { supabase } from '@/lib/supabase';

import { queryKeys } from './keys';

export type Profile = Tables<'profiles'>;
export type Family = Tables<'families'>;
export type Invitation = Tables<'invitations'>;
export { defaultFamilyCoverCrop, pickFamilyCoverImage } from '@/adapters/storage';
export type { FamilyCoverCrop, PickedFamilyCover } from '@/adapters/storage';

/** 当前登录用户的 profile；未登录返回 null。 */
export async function fetchMyProfile(): Promise<Profile | null> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!sessionData.session) return null;
  // 必须按自己过滤：profiles 的 RLS 是「自己或同家庭成员」，多人家庭下 select('*') 会返回多行，
  // .single() 遇多行会报错。显式 .eq('id', 自己) 才能稳定只取本人这一行。
  const { data, error } = await supabase.from('profiles').select('*').eq('id', sessionData.session.user.id).single();
  if (error) throw error;
  return data;
}

export function useMyProfile() {
  return useQuery({ queryKey: queryKeys.profile, queryFn: fetchMyProfile, networkMode: 'always' });
}

export type FamilyMember = LedgerMember;

/**
 * 当前家庭账本里要显示的人：仍在家庭中的成员，以及已经退出或被移出的人。
 * 名单来自本家庭的成员关系，不把其他家庭的注销账号算进来。
 */
export async function fetchFamilyMembers(): Promise<FamilyMember[]> {
  const { data: memberships, error } = await supabase
    .from('memberships')
    .select('user_id, status, nickname, role, joined_at, left_at');
  if (error) throw error;
  const rows = memberships ?? [];
  const ids = [...new Set(rows.map((row) => row.user_id))];
  if (ids.length === 0) return [];

  const { data: profiles, error: profileError } = await supabase
    .from('profiles')
    .select('id, nickname, avatar_url')
    .in('id', ids);
  if (profileError) throw profileError;

  return buildLedgerMembers(
    rows.map((row) => ({
      userId: row.user_id,
      status: row.status,
      nickname: row.nickname,
      role: row.role,
      joinedAt: row.joined_at,
      leftAt: row.left_at,
    })),
    profiles ?? [],
  );
}

export function useFamilyMembers() {
  return useQuery({
    queryKey: queryKeys.familyMembers,
    queryFn: fetchFamilyMembers,
  });
}

/** 家庭成员（含身份 owner/member）。memberships 与 profiles 分开取后在 JS 合并（生成类型未含外键嵌入）。 */
export type FamilyMembership = {
  /** membership id */
  id: string;
  userId: string;
  role: 'owner' | 'member';
  nickname: string;
  avatarUrl: string | null;
  /** 加入家庭时间（ISO 字符串）。 */
  joinedAt: string;
};

export async function fetchMemberships(): Promise<FamilyMembership[]> {
  const [memRes, profRes] = await Promise.all([
    supabase.from('memberships').select('id, user_id, role, joined_at').eq('status', 'active'),
    supabase.from('profiles').select('id, nickname, avatar_url'),
  ]);
  if (memRes.error) throw memRes.error;
  if (profRes.error) throw profRes.error;
  const profById = new Map((profRes.data ?? []).map((p) => [p.id, p]));
  return (memRes.data ?? [])
    .sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : a.joined_at.localeCompare(b.joined_at)))
    .map((m) => ({
      id: m.id,
      userId: m.user_id,
      role: m.role === 'owner' ? 'owner' : 'member',
      nickname: profById.get(m.user_id)?.nickname ?? '成员',
      avatarUrl: profById.get(m.user_id)?.avatar_url ?? null,
      joinedAt: m.joined_at,
    }));
}

export function useMemberships() {
  return useQuery({ queryKey: queryKeys.memberships, queryFn: fetchMemberships });
}

/** 当前用户所属家庭；无则返回 null（RLS 只返回本人家庭）。 */
export async function fetchMyFamily(): Promise<Family | null> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!sessionData.session) throw new Error('A verified session is required to refresh family data');
  const { data, error } = await supabase.from('families').select('*').maybeSingle();
  if (error) throw error;
  return data;
}

export function useMyFamily(enabled = true) {
  return useQuery({ queryKey: queryKeys.family, queryFn: fetchMyFamily, networkMode: 'always', enabled });
}

export async function createFamily(name: string, timezone?: string): Promise<Family> {
  const familyTimezone = timezone ?? getCalendars()[0]?.timeZone;
  if (!familyTimezone) throw new Error(t('family.timezoneUnavailable'));
  const { data, error } = await supabase.rpc('create_family_with_currency', {
    p_name: name,
    p_timezone: familyTimezone,
    p_currency_code: initialCurrencyForDevice(getLocales()[0]?.currencyCode),
  });
  if (error) throw error;
  return data;
}

/** 户主生成邀请码（forceNew=true 强制刷新换新码）。 */
export async function createInvitation(forceNew = false): Promise<Invitation> {
  const { data, error } = await supabase.rpc('create_invitation', { p_force_new: forceNew });
  if (error) throw error;
  return data;
}

export async function joinFamilyByCode(code: string): Promise<Family> {
  const { data, error } = await supabase.rpc('join_family_by_code', { p_code: code });
  if (error) throw error;
  return data;
}

// ── 加入家庭预览（流程 4：满码 → 预览卡 + 加入影响，确认后才 join）──────────────

/** 加入对调用者当前家庭的影响（preview_family_by_code 返回，对应 PRD §6.3 四分支）。 */
export type JoinImpact =
  | 'none' // 无家庭 / 单人无记账 → 直接加入
  | 'delete_origin' // 单人家庭且有记账 → ⚠ 原家庭+数据将删除，需二次确认
  | 'auto_leave' // 多人家庭普通成员 → ⚠ 自动退出当前家庭
  | 'blocked_owner'; // 多人家庭户主 → ⛔ 禁用加入，先转让/解散

/** preview_family_by_code 的返回契约（jsonb，手动解析）。 */
export type FamilyPreview = {
  status: 'ok' | 'invalid' | 'expired' | 'full' | 'already_member';
  impact?: JoinImpact;
  family?: {
    id: string;
    name: string;
    slogan: string;
    avatar_url: string | null;
    cover_url: string | null;
    member_count: number;
    max_members: number;
    owner: { nickname: string; avatar_url: string | null };
    member_avatars: (string | null)[];
  };
};

/** 满码后拉取家庭预览 + 加入影响（只读，不改任何状态）。 */
export async function previewFamilyByCode(code: string): Promise<FamilyPreview> {
  const { data, error } = await supabase.rpc('preview_family_by_code', { p_code: code });
  if (error) throw error;
  return data as unknown as FamilyPreview;
}

/** 预览为只读、不写缓存，故用裸 useMutation（不做失效）。 */
export function usePreviewFamily() {
  return useMutation({ mutationFn: (code: string) => previewFamilyByCode(code) });
}

/** 创建/加入家庭后，profile 与 family 都需刷新。 */
function useFamilyMutation<TArgs>(fn: (args: TArgs) => Promise<Family>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (family) => {
      // A successful join/create must not keep showing the previous family's cached queries.
      qc.setQueryData(queryKeys.family, family);
      qc.invalidateQueries({ queryKey: queryKeys.profile });
      qc.invalidateQueries({ queryKey: queryKeys.family });
      qc.invalidateQueries({ queryKey: queryKeys.memberships });
      qc.invalidateQueries({ queryKey: queryKeys.familyMembers });
    },
  });
}

export function useCreateFamily() {
  return useFamilyMutation(({ name, timezone }: { name: string; timezone?: string }) => createFamily(name, timezone));
}

export function useJoinFamily() {
  return useFamilyMutation((code: string) => joinFamilyByCode(code));
}

// ── 家庭生命周期（流程 5：转让 / 退出 / 解散，必须在线）─────────────────────────

/** 户主转让给本家庭某成员。 */
export async function transferOwnership(newOwnerUserId: string): Promise<Family> {
  const { data, error } = await supabase.rpc('transfer_ownership', { p_new_owner: newOwnerUserId });
  if (error) throw error;
  return data;
}

/** 户主移除某成员（流程 6，成员变更走 RPC）。 */
export async function removeMember(userId: string): Promise<void> {
  const { error } = await supabase.rpc('remove_member', { p_user_id: userId });
  if (error) throw error;
}

/** 普通成员退出家庭（户主须先转让/解散）。 */
export async function leaveFamily(): Promise<void> {
  const { error } = await supabase.rpc('leave_family');
  if (error) throw error;
}

/** 户主解散家庭。 */
export async function dissolveFamily(): Promise<void> {
  const { error } = await supabase.rpc('dissolve_family');
  if (error) throw error;
}

/** 生命周期操作会改变「当前家庭」，影响面广，成功后全量失效缓存。 */
function useLifecycleMutation<TArgs>(fn: (args: TArgs) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries() });
}

export function useTransferOwnership() {
  return useLifecycleMutation((newOwnerUserId: string) => transferOwnership(newOwnerUserId));
}

export function useRemoveMember() {
  return useLifecycleMutation((userId: string) => removeMember(userId));
}

/** 无参生命周期操作（退出/解散），mutateAsync() 不带参数。 */
function useVoidLifecycleMutation(fn: () => Promise<void>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.setQueryData(queryKeys.family, null);
      void qc.invalidateQueries();
    },
  });
}

export function useLeaveFamily() {
  return useVoidLifecycleMutation(leaveFamily);
}

export function useDissolveFamily() {
  return useVoidLifecycleMutation(dissolveFamily);
}

// ── 头像 / 家庭封面上传（在线操作，不进离线队列；图片上传走 StorageAdapter）──────

/** 把头像公开 URL 写回当前用户 profile（RLS：仅本人可改）。 */
export async function updateMyAvatarUrl(url: string): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) throw new Error('未登录');
  const { error } = await supabase.from('profiles').update({ avatar_url: url }).eq('id', sessionData.session.user.id);
  if (error) throw error;
}

/** 把家庭封面（hero 背景大图）公开 URL 写回家庭（RLS：仅户主可改）。 */
export async function updateFamilyCoverUrl(familyId: string, url: string): Promise<void> {
  const { error } = await supabase.from('families').update({ cover_url: url }).eq('id', familyId);
  if (error) throw error;
}

/** 把家庭头像（方块小图）公开 URL 写回家庭（RLS：仅户主可改）。 */
export async function updateFamilyAvatarUrl(familyId: string, url: string): Promise<void> {
  const { error } = await supabase.from('families').update({ avatar_url: url }).eq('id', familyId);
  if (error) throw error;
}

/** 修改家庭名（RLS：families_update_owner 仅户主可改）。调用方需先 trim。 */
export async function updateFamilyName(familyId: string, name: string): Promise<void> {
  const { error } = await supabase.from('families').update({ name }).eq('id', familyId);
  if (error) throw error;
}

/** 家庭资料显式保存：名称、口号与两张家庭图片在一次数据库更新中生效（仅户主）。 */
export type FamilySettingsInput = {
  name: string;
  slogan: string;
  avatarUrl: string | null;
  coverUrl: string | null;
  currencyCode: CurrencyCode;
  expectedCurrencyCode: CurrencyCode;
};

export async function updateFamilySettings(familyId: string, input: FamilySettingsInput): Promise<void> {
  const { data, error } = await supabase
    .from('families')
    .update({
      name: input.name,
      slogan: input.slogan,
      avatar_url: input.avatarUrl,
      cover_url: input.coverUrl,
      currency_code: input.currencyCode,
    })
    .eq('id', familyId)
    .eq('currency_code', input.expectedCurrencyCode)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('HOUSEHOLD_SETTINGS_CHANGED');
}

/** 改家庭名（仅户主）。成功后刷新 family 缓存。 */
export function useUpdateFamilyName() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ familyId, name }: { familyId: string; name: string }) => updateFamilyName(familyId, name),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.family }),
  });
}

/** 保存完整家庭资料后刷新家庭信息缓存。 */
export function useUpdateFamilySettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ familyId, input }: { familyId: string; input: FamilySettingsInput }) =>
      updateFamilySettings(familyId, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.family }),
  });
}

export type FamilySettingsChange =
  | { field: 'name' | 'slogan'; value: string }
  | { field: 'avatar_url' | 'cover_url'; value: string }
  | { field: 'currency_code'; value: CurrencyCode; expected: CurrencyCode };

export function useUpdateFamilySetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ familyId, change }: { familyId: string; change: FamilySettingsChange }) => {
      const update =
        change.field === 'name'
          ? { name: change.value }
          : change.field === 'slogan'
            ? { slogan: change.value }
            : change.field === 'avatar_url'
              ? { avatar_url: change.value }
              : change.field === 'cover_url'
                ? { cover_url: change.value }
                : { currency_code: change.value };
      const query = supabase.from('families').update(update).eq('id', familyId);
      const guarded = change.field === 'currency_code' ? query.eq('currency_code', change.expected) : query;
      const { data, error } = await guarded.select('id').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('HOUSEHOLD_SETTINGS_CHANGED');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.family }),
  });
}

/**
 * 选图 → 压缩 → 上传 → 写回 profile.avatar_url 的一站式 mutation。
 * 用户取消选图时 data 为 null（UI 静默处理，不当作成功也不报错）。
 */
export function useUpdateMyAvatar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => {
      const url = await pickAndUploadAvatar(userId);
      if (url === null) return null;
      await updateMyAvatarUrl(url);
      return url;
    },
    onSuccess: (url) => {
      if (url === null) return;
      qc.invalidateQueries({ queryKey: queryKeys.profile });
      qc.invalidateQueries({ queryKey: queryKeys.familyMembers });
      qc.invalidateQueries({ queryKey: queryKeys.memberships });
    },
  });
}

/** 家庭封面旧入口：选图后默认居中裁为 3:1 → 压缩 → 上传 → 写回 family.cover_url。 */
export function useUpdateFamilyCover() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (familyId: string) => {
      const url = await pickAndUploadFamilyCover(familyId);
      if (url === null) return null;
      await updateFamilyCoverUrl(familyId, url);
      return url;
    },
    onSuccess: (url) => {
      if (url === null) return;
      qc.invalidateQueries({ queryKey: queryKeys.family });
    },
  });
}

/** 家庭头像：选图（方形裁）→ 压缩 → 上传 → 写回 family.avatar_url（仅户主）。取消时 data 为 null。 */
export function useUpdateFamilyAvatar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (familyId: string) => {
      const url = await pickAndUploadFamilyAvatar(familyId);
      if (url === null) return null;
      await updateFamilyAvatarUrl(familyId, url);
      return url;
    },
    onSuccess: (url) => {
      if (url === null) return;
      qc.invalidateQueries({ queryKey: queryKeys.family });
    },
  });
}

/** 上传家庭头像草稿，不修改 families 表；由家庭设置确认操作统一提交 URL。 */
export function useUploadFamilyAvatar() {
  return useMutation({ mutationFn: (familyId: string) => pickAndUploadFamilyAvatar(familyId) });
}

/** 上传经用户确认的 3:1 家庭封面草稿，不修改 families 表；由家庭设置确认操作统一提交 URL。 */
export function useUploadFamilyCover() {
  return useMutation({
    mutationFn: ({ familyId, image, crop }: { familyId: string; image: PickedFamilyCover; crop: FamilyCoverCrop }) =>
      uploadCroppedFamilyCover(familyId, image, crop),
  });
}

/** 写回本人昵称（账号页个人资料编辑）。 */
export async function updateMyNickname(nickname: string): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const uid = sessionData.session?.user.id;
  if (!uid) throw new Error('未登录');
  const next = nickname.trim();
  const invalid = validateNickname(next);
  if (invalid) throw new Error(invalid);
  const { error } = await supabase.from('profiles').update({ nickname: next }).eq('id', uid);
  if (error) throw error;
}

export function useUpdateMyNickname() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (nickname: string) => updateMyNickname(nickname),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.profile });
      qc.invalidateQueries({ queryKey: queryKeys.familyMembers });
      qc.invalidateQueries({ queryKey: queryKeys.memberships });
    },
  });
}
