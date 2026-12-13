import { Alert } from 'react-native';
import { hasBlockedUser, unblockUser } from '../services/friends';

/**
 * 先確認再移除封鎖。好友按鈕和設定裡的封鎖名單共用，兩邊的說法和結果判斷才會一致。
 * 成功不另外提示；沒移除成功才跳失敗訊息。按「取消」什麼都不做。
 * onDone(removed)：removed 為 true 表示現在確定沒有封鎖了。
 */
export function confirmUnblock(options: {
  myUid: string;
  otherUid: string;
  onStart: () => void;
  onDone: (removed: boolean) => void;
}): void {
  const { myUid, otherUid, onStart, onDone } = options;
  Alert.alert('移除封鎖', '移除後，對方可以再送好友邀請給你。', [
    { text: '取消', style: 'cancel' },
    {
      text: '移除封鎖',
      onPress: async () => {
        onStart();
        const removed = await removeBlock(myUid, otherUid);
        if (!removed) Alert.alert('移除封鎖失敗', '這次沒有移除成功，請確認網路後再試一次。');
        onDone(removed);
      },
    },
  ]);
}

/**
 * 移除封鎖並回報是否確定已移除。刪除被拒時再問一次伺服器（可能已在別的裝置移除），
 * 確定沒有封鎖才算完成；問不到就算沒成功。
 */
export async function removeBlock(myUid: string, otherUid: string): Promise<boolean> {
  try {
    await unblockUser(myUid, otherUid);
    return true;
  } catch {
    return hasBlockedUser(myUid, otherUid).then(
      (blocked) => !blocked,
      () => false,
    );
  }
}
