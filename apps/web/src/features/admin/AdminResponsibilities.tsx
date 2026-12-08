'use client';

import { Button } from '@/components/ui/Button';
import type { AdminSection } from './adminNav';
import styles from './Admin.module.css';

const responsibilities = [
  {
    data: '學校接入與服務開通',
    owner: '校方申請窗口與平台管理員',
    student: '依學校開通狀態使用服務',
    platform: '新增學校或審核申請、編輯學校資料與服務、開通或關閉學校',
  },
  {
    data: '校方人員',
    owner: '該校的學校管理員',
    student: '使用本人獲准的功能',
    platform: '指派第一位學校管理員，必要時協助新增、停用或恢復人員；已開通的學校須先開始代操作',
  },
  {
    data: '店家接入與公開目錄',
    owner: '店家申請人與校方店家管理人員',
    student: '查看已公開店家，依服務狀態點餐',
    platform: '審核合作意向與正式申請、調整店家服務方式、公開或下架',
  },
  {
    data: '課班與學校的掛靠關係',
    owner: '建立課班的教師與申請學校',
    student: '使用已加入的課班',
    platform: '核對課班、目標學校與理由後，核准或拒絕掛靠申請',
  },
  {
    data: '公開交流看板與內容檢舉',
    owner: '公開看板管理者與內容作者',
    student: '閱讀、發文、提出檢舉',
    platform: '建立公開看板，核對被檢舉內容後隱藏貼文或駁回檢舉',
  },
  {
    data: '平台營運操作紀錄',
    owner: '執行操作的管理員',
    student: '依各項服務查看自己的處理結果',
    platform: '查看誰在什麼時候對哪所學校做了什麼，以及當時的理由',
  },
];

export function AdminResponsibilities({
  onNavigate,
}: {
  onNavigate: (section: AdminSection) => void;
}) {
  return (
    <details className={styles.disclosure}>
      <summary>
        <h2>管理範圍與權責</h2>
      </summary>
      <div className={styles.disclosureBody}>
        <p className={styles.notice}>
          平台管理員負責讓學校與店家順利上線；學校上線後的日常工作由該校的學校管理員處理。
          每項操作都會留下紀錄。
        </p>
        <div
          className={styles.tableWrap}
          role="region"
          aria-label="管理範圍與權責對照"
          tabIndex={0}
        >
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">資料與工作</th>
                <th scope="col">日常負責人</th>
                <th scope="col">使用者</th>
                <th scope="col">本工作台提供</th>
              </tr>
            </thead>
            <tbody>
              {responsibilities.map((row) => (
                <tr key={row.data}>
                  <th scope="row">{row.data}</th>
                  <td>{row.owner}</td>
                  <td>{row.student}</td>
                  <td>{row.platform}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.muted}>
          學籍、成績、個人案件等私人資料不在這個工作台裡；課班掛靠只建立課班與學校的關係，
          正式選課與學籍仍由校方管理。
        </p>
        <div className={styles.actions}>
          <Button onClick={() => onNavigate('schools')}>查看學校與校方人員</Button>
          <Button onClick={() => onNavigate('audit')}>查看操作紀錄</Button>
        </div>
      </div>
    </details>
  );
}
