import { isValidDormDate } from '@campus/shared/src/dormitory';
import type { DormWorkflowRows } from '@campus/shared/src/dormWorkflow';
import { taipeiDayKey } from '@campus/shared/src/taipeiTime';

export type DormReview = {
  title: string;
  message: string;
  confirmText: string;
  destructive?: boolean;
};

/** Show the same record and fields that will be sent. No roster IDs or private photo paths. */
export function dormReview(data: Record<string, unknown>, rows: DormWorkflowRows): DormReview | null {
  switch (data.action) {
    case 'requestLeave': {
      const date = String(data.date ?? '');
      const reason = String(data.reason ?? '').trim();
      if (!isValidDormDate(date) || date < (taipeiDayKey(Date.now()) ?? '')) {
        throw new Error('請選擇今天或之後的有效日期。');
      }
      if (!reason || reason.length > 500) throw new Error('請填寫 500 字以內的外宿原因。');
      return {
        title: '確認外宿申請',
        message: [date, reason, '棟別與寢室依校方住宿名冊帶入。'].join('\n'),
        confirmText: '確認送出申請',
      };
    }
    case 'decideLeave': {
      const leave = rows.leaves.find((item) => item.id === data.id && item.status === 'pending');
      if (!leave) throw new Error('這筆申請已變更，請重新整理。');
      const approved = data.status === 'approved';
      return {
        title: approved ? '確認核可外宿申請' : '確認不核可外宿申請',
        message: [
          [leave.applicantName, leave.maskedStudentId].filter(Boolean).join(' '),
          [leave.building, leave.room].join(' '), leave.date, leave.reason,
        ].join('\n'),
        confirmText: approved ? '確認核可' : '確認不核可',
        destructive: !approved,
      };
    }
    case 'submitRepair': {
      if (!String(data.building ?? '').trim() || !String(data.room ?? '').trim()) {
        throw new Error('請填寫棟別與房間。');
      }
      if (!String(data.title ?? '').trim() || !String(data.description ?? '').trim()) {
        throw new Error('請填寫問題名稱與位置或描述。');
      }
      return {
        title: '確認送給輔導員',
        message: [data.title, [data.building, data.room].join(' '), data.description,
          Array.isArray(data.images) && data.images.length ? '附上 ' + data.images.length + ' 張照片' : '',
        ].filter(Boolean).join('\n'),
        confirmText: '確認送出報修',
      };
    }
    case 'repairStatus': {
      if (data.status !== 'closed' && data.status !== 'fixed') return null;
      const ticket = rows.repairs.find((item) => item.id === data.id);
      if (!ticket) throw new Error('工單已變更，請重新整理。');
      return {
        title: data.status === 'closed' ? '確認報修結案' : '確認通知住戶驗收',
        message: [ticket.title, [ticket.dormitory, ticket.room].join(' '), ticket.description].join('\n'),
        confirmText: data.status === 'closed' ? '確認結案' : '通知住戶驗收',
      };
    }
    case 'collectPackages': {
      const student = String(data.studentId ?? '').trim();
      if (!student || student.includes('*')) throw new Error('請輸入完整學號。');
      return {
        title: '確認核對身分並領取包裹',
        message: '請核對本人與證件。將核銷此學號（末碼 ' + student.slice(-3) + '）在負責棟別的全部待領包裹。',
        confirmText: '確認核銷',
      };
    }
    case 'returnPackage': {
      const parcel = rows.packages.find((item) => item.id === data.id && item.status === 'waiting');
      if (!parcel) throw new Error('包裹狀態已變更，請重新整理。');
      return {
        title: '確認標記包裹退件',
        message: [parcel.studentId, parcel.description, parcel.location].join('\n'),
        confirmText: '確認退件',
        destructive: true,
      };
    }
    case 'importResidents': {
      if (!Array.isArray(data.rows) || !data.rows.length || data.rows.length > 400) {
        throw new Error('每批請提供 1 至 400 筆住宿名冊。');
      }
      const buildings = Array.from(new Set(data.rows.map((row) => row.building)));
      return {
        title: '確認匯入住宿名冊',
        message: [buildings.join('、'), '即將匯入 ' + data.rows.length + ' 筆住宿資料。'].join('\n'),
        confirmText: '確認匯入',
      };
    }
    case 'deactivateResident': {
      const resident = rows.residents.find((item) => item.id === data.studentId);
      if (!resident) throw new Error('住宿名冊已變更，請重新整理。');
      return {
        title: '確認移出住宿名冊',
        message: [resident.name, resident.studentId, resident.building, resident.room, resident.bed].join(' '),
        confirmText: '確認移出',
        destructive: true,
      };
    }
    default:
      return null;
  }
}

export function dormSuccess(data: Record<string, unknown>) {
  switch (data.action) {
    case 'submitRepair': return '報修已送給輔導員。';
    case 'requestLeave': return '外宿申請已送出，待核可。';
    case 'decideLeave': return data.status === 'approved' ? '外宿申請已核可。' : '外宿申請未核可。';
    case 'withdrawLeave': return '外宿申請已撤回。';
    case 'repairDetails': return '維修安排已儲存。';
    case 'repairStatus':
      if (data.status === 'fixed') return '已通知住戶確認。';
      if (data.status === 'scheduled') return '工單已標記安排維修。';
      if (data.status === 'received') return '報修工單已受理。';
      if (data.status === 'closed') return '報修已結案。';
      return '已重新回報未修好。';
    case 'deactivateResident': return '住宿生已移出名冊。';
    case 'importResidents': return '住宿名冊已匯入。';
    default: return '紀錄已更新。';
  }
}
