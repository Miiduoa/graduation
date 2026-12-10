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
        let removed: boolean;
        try {
          await unblockUser(myUid, otherUid);
          removed = true;
        } catch {
          // 這筆封鎖可能已經在別的裝置移除，再刪一次會被拒絕：
          // 再問一次伺服器，確定沒有封鎖才當作完成；問不到就算沒成功。
          removed = await hasBlockedUser(myUid, otherUid).then(
            (blocked) => !blocked,
            () => false,
          );
        }
        if (!removed) Alert.alert('移除封鎖失敗', '這次沒有移除成功，請確認網路後再試一次。');
        onDone(removed);
      },
    },
  ]);
}
