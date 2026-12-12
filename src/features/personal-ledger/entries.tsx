import { useRef, useState } from 'react';
import { Alert } from 'react-native';

import { toast } from '@/components/toast';
import { TransactionDetailSheet } from '@/features/home/transaction-detail-sheet';
import { RecordSheet } from '@/features/record/record-sheet';
import { alertOk, displayCategoryName, t } from '@/i18n';
import { categorySearchNames } from '@/i18n/category-name';

import { personalCategories, personalRecordForEditor, type PersonalEntry } from './model';
import { usePersonalLedger } from './provider';

export function personalCategoryName(id: string) {
  const category = personalCategories.find((item) => item.id === id);
  return category ? displayCategoryName(category.name) : t('common.uncategorized');
}

export function personalCategorySearchNames(id: string) {
  const category = personalCategories.find((item) => item.id === id);
  return category ? categorySearchNames(category.name, true) : [];
}

export function useEntrySheets() {
  const ledger = usePersonalLedger();
  const [detail, setDetail] = useState<PersonalEntry | null>(null);
  const [editor, setEditor] = useState<{ open: boolean; entry: PersonalEntry | null }>({ open: false, entry: null });
  const deleting = useRef(false);
  const draftDestination = ledger.cloudEnabled;
  const close = () => setEditor((previous) => ({ ...previous, open: false }));
  function beginCreate() {
    if (ledger.canWrite) setEditor({ open: true, entry: null });
  }
  const removeSelected = (entry: PersonalEntry) => {
    Alert.alert(t('personal.deleteTitle'), t('personal.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () => {
          if (deleting.current) return;
          deleting.current = true;
          void ledger
            .remove(entry)
            .then(() => setDetail(null))
            .catch(() => {
              Alert.alert(t('common.loadFailed'), t('personal.writeError'), alertOk());
            })
            .finally(() => {
              deleting.current = false;
            });
        },
      },
    ]);
  };
  return {
    open: setDetail,
    edit: (entry: PersonalEntry) => {
      if (ledger.canWrite) setEditor({ open: true, entry });
    },
    confirmDelete: (entry: PersonalEntry) => {
      if (ledger.canWrite) removeSelected(entry);
    },
    beginCreate,
    sheets: (
      <>
        <TransactionDetailSheet
          personal
          timeZone={ledger.book?.timezone}
          visible={!!detail}
          transaction={detail ? personalRecordForEditor(detail) : null}
          onClose={() => setDetail(null)}
          hidden={ledger.preferences.amount_privacy}
        />
        <RecordSheet
          key={String(draftDestination)}
          visible={editor.open}
          editing={editor.entry ? personalRecordForEditor(editor.entry) : null}
          familyId=""
          recorderId=""
          destinationLabel={t(draftDestination ? 'personal.syncedBook' : 'personal.deviceBook')}
          onClose={close}
          onSaved={({ updated }) => {
            if (!updated) toast.success(t('home.savedToast'));
          }}
          personal={{
            writable: ledger.canWrite,
            offline: !draftDestination,
            preferences: ledger.preferences,
            save: (input, id) => ledger.save(input, id, editor.entry ?? undefined),
          }}
        />
      </>
    ),
  };
}
