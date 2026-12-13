'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { PersonalImportCenter } from '@/components/imports/PersonalImportCenter';
import { TimetableImport } from '@/components/imports/TimetableImport';

export default function ImportPage() {
  const params = useSearchParams();
  const campus = params.get('campus');
  // 課表先從 TronClass 自動帶入；截圖、檔案與成績／活動仍用完整匯入工具。
  if (params.get('kind') === 'timetable' && params.get('source') !== 'files')
    return (
      <SiteShell title="匯入課表" compactHeading>
        <TimetableImport />
      </SiteShell>
    );
  return (
    <SiteShell title="匯入我的資料">
      {params.get('kind') === 'timetable' && (
        <Link
          className="btn"
          href={`/import?kind=timetable${campus ? `&campus=${encodeURIComponent(campus)}` : ''}`}
        >
          返回匯入課表
        </Link>
      )}
      <PersonalImportCenter />
    </SiteShell>
  );
}
