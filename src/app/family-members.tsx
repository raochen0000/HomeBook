import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';

import { InviteSheet } from '@/features/family/invite-sheet';
import { MemberManageScreen } from '@/features/family/member-manage-sheet';
import { t, useLocalePreference } from '@/i18n';

export default function FamilyMembersScreen() {
  const router = useRouter();
  const [inviteOpen, setInviteOpen] = useState(false);
  useLocalePreference();

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('family.members') }} />
      <MemberManageScreen onClose={() => router.back()} onRequestInvite={() => setInviteOpen(true)} />
      <InviteSheet visible={inviteOpen} onClose={() => setInviteOpen(false)} />
    </>
  );
}
