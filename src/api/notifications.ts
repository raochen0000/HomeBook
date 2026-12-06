/**
 * 通知（流程 13）：通知中心保留最新 100 条 App 内消息，已读和未读都展示。
 * 点按和「一键已读」只写入 read_at；「全部清除」删除当前这 100 条。
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { Tables } from '@/lib/database.types';
import { supabase } from '@/lib/supabase';

import { queryKeys } from './keys';

export type Notification = Tables<'notifications'>;

const NOTIFICATION_LIST_LIMIT = 100;

/** 本人尚未阅读的 App 内通知，供红点和被移出全屏提示使用。 */
export async function fetchUnreadNotifications(): Promise<Notification[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('channel', 'in_app')
    .is('read_at', null)
    .order('created_at', { ascending: false })
    .limit(NOTIFICATION_LIST_LIMIT);
  if (error) throw error;
  return data;
}

export function useUnreadNotifications() {
  return useQuery({
    queryKey: queryKeys.notifications,
    queryFn: fetchUnreadNotifications,
    refetchOnWindowFocus: true,
  });
}

/** 通知中心：本人最新 100 条 App 内通知，包含已读和未读。 */
export async function fetchAllNotifications(): Promise<Notification[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('channel', 'in_app')
    .order('created_at', { ascending: false })
    .limit(NOTIFICATION_LIST_LIMIT);
  if (error) throw error;
  return data;
}

export function useAllNotifications() {
  return useQuery({
    queryKey: queryKeys.notificationsAll,
    queryFn: fetchAllNotifications,
    refetchOnWindowFocus: true,
  });
}

/** 把当前列表里的未读标成已读。服务端会改成自己的时间，并拒绝改回未读。 */
export async function markNotificationsRead(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await supabase
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .in('id', ids)
    .eq('channel', 'in_app')
    .is('read_at', null);
  if (error) throw error;
}

/** 仅删除当前通知中心展示的消息，不会误删未显示的较早通知。 */
export async function deleteNotifications(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await supabase.from('notifications').delete().in('id', ids).eq('channel', 'in_app');
  if (error) throw error;
}

function useInvalidateNotifications() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: queryKeys.notifications });
}

export function useMarkNotificationsRead() {
  const invalidate = useInvalidateNotifications();
  return useMutation({
    mutationFn: markNotificationsRead,
    onSuccess: invalidate,
  });
}

export function useDeleteNotifications() {
  const invalidate = useInvalidateNotifications();
  return useMutation({
    mutationFn: deleteNotifications,
    onSuccess: invalidate,
  });
}
