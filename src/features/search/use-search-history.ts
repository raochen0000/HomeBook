/**
 * 搜索历史（流程 14 / PRD §16.3）：本地保留最近若干条关键词，
 * 支持点击回填、单条删除、一键清空。存于 AsyncStorage，跨重启保留、仅本机。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import { readPersonalSearchHistory, updatePersonalSearchHistory } from '@/features/personal-ledger/storage';

const KEY = 'search.history.v1';
const MAX = 10;

export function useSearchHistory(personalAccount?: string | null) {
  const [items, setItems] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    const read =
      personalAccount === undefined
        ? AsyncStorage.getItem(KEY).then((raw) => {
            const value: unknown = raw ? JSON.parse(raw) : [];
            return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
          })
        : readPersonalSearchHistory(personalAccount);
    void read
      .then((saved) => {
        if (active) setItems(saved.slice(0, MAX));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [personalAccount]);

  const edit = useCallback(
    (update: (previous: string[]) => string[]) => {
      if (personalAccount !== undefined) {
        void updatePersonalSearchHistory(personalAccount, update)
          .then(setItems)
          .catch(() => {});
        return;
      }
      setItems((previous) => {
        const next = update(previous);
        void AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
        return next;
      });
    },
    [personalAccount],
  );

  const push = useCallback(
    (keyword: string) => {
      const value = keyword.trim();
      if (value) edit((previous) => [value, ...previous.filter((item) => item !== value)].slice(0, MAX));
    },
    [edit],
  );

  const remove = useCallback(
    (keyword: string) => edit((previous) => previous.filter((item) => item !== keyword)),
    [edit],
  );
  const clear = useCallback(() => edit(() => []), [edit]);

  return { items, push, remove, clear };
}
