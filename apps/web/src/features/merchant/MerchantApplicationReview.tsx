import type { NuniMerchantApplicationInput } from '@campus/shared/src/nuniMerchant';
import styles from './MerchantApplicationReview.module.css';

export type ApplicationReview = {
  payload: NuniMerchantApplicationInput;
  programName: string;
  campusName: string;
  programNote: string;
};

export const businessKinds = {
  company: '公司',
  'sole-proprietor': '商號／行號',
  'campus-stall': '校園攤商或餐廳櫃位',
  other: '其他合作單位',
} satisfies Record<NuniMerchantApplicationInput['businessKind'], string>;

export const serviceModes = {
  pickup: '外帶自取',
  'dine-in': '內用',
  delivery: '外送',
} satisfies Record<NuniMerchantApplicationInput['serviceModes'][number], string>;

export function ApplicationSteps({ reviewing }: { reviewing: boolean }) {
  return (
    <ol className={styles.steps} aria-label="申請步驟">
      <li aria-current={!reviewing ? 'step' : undefined}>1　基本資料</li>
      <li aria-current={reviewing ? 'step' : undefined}>2　核對申請</li>
    </ol>
  );
}

export function MerchantApplicationReview({ review }: { review: ApplicationReview }) {
  const { payload, programName, campusName, programNote } = review;
  const rows = [
    ['進駐學校', programName],
    ['校區／營運區域', campusName],
    ['營業型態', businessKinds[payload.businessKind]],
    ['登記名稱／負責單位', payload.legalName],
    ['對外品牌名稱', payload.brandName],
    ['統一編號或商業登記號', payload.businessRegistrationNumber],
    ['食品業者登錄字號', payload.foodBusinessRegistrationNumber],
    ['門市／櫃位名稱', payload.locationName],
    ['實際營業地址或校內位置', payload.operatingAddress],
    ['聯絡人', payload.contactName],
    ['聯絡電話', payload.contactPhone],
    ['聯絡信箱', payload.contactEmail],
    ['預計服務方式', payload.serviceModes.map((mode) => serviceModes[mode]).join('、')],
  ];
  return (
    <>
      <dl className={styles.summary} aria-label="申請內容">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value || '未填寫'}</dd>
          </div>
        ))}
      </dl>
      {programNote && <p>受理場域說明：{programNote}</p>}
    </>
  );
}
