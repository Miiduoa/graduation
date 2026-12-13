'use client';

import Link from 'next/link';
import type { MouseEvent } from 'react';
import { CampusIcon, type CampusIconName } from '@/components/CampusIcon';
import { campusServiceHref } from '@/lib/campusNavigation';
import styles from './CampusServiceList.module.css';

/** aliases：舊名稱和常見說法，讓同一頁的搜尋也找得到這一列。 */
type CampusServiceLink = { name: string; href: string; icon: CampusIconName; aliases?: string };
type CampusServiceSection = { id: string; title: string; services: readonly CampusServiceLink[] };

/**
 * 校園分頁（Figma M20）的入口，分成「生活」和「校務」兩組清單。
 * 原本 10 個方塊的入口都還在；另外加上 Figma 的「請假」和通往完整目錄的「全部服務」。
 */
export const CAMPUS_HOME_SECTIONS: readonly CampusServiceSection[] = [
  {
    id: 'life',
    title: '生活',
    services: [
      { name: '校園餐飲', href: '/cafeteria', icon: 'cafeteria', aliases: '附近餐廳 餐廳 餐飲 吃飯' },
      { name: '圖書館', href: '/library', icon: 'library' },
      { name: '校園地圖', href: '/map', icon: 'map', aliases: '地圖' },
      { name: '公車', href: '/bus', icon: 'bus' },
      { name: '宿舍', href: '/dormitory', icon: 'home' },
      { name: '失物招領', href: '/lost-found', icon: 'lost-found' },
    ],
  },
  {
    id: 'school',
    title: '校務',
    services: [
      { name: '活動', href: '/events', icon: 'calendar', aliases: '校園活動' },
      { name: '請假', href: '/leave', icon: 'course', aliases: '假單 病假 事假' },
      { name: '社團', href: '/clubs', icon: 'people', aliases: '社團活動' },
      { name: '職涯與實習', href: '/career', icon: 'course', aliases: '職涯 實習 工讀' },
      { name: '學校資訊', href: '/school-info', icon: 'services' },
      { name: '全部服務', href: '/life/services', icon: 'search', aliases: '所有服務 查看所有服務 搜尋校園服務' },
    ],
  },
];

/** 這一頁每一列的名稱（依網址），搜尋結果用同一個名字。 */
export const CAMPUS_HOME_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  CAMPUS_HOME_SECTIONS.flatMap((section) => section.services.map((service) => [service.href, service.name])),
);

/** 用名稱和舊名稱找這一頁的入口；每個詞都要出現。 */
export function searchCampusHome(query: string) {
  const terms = query.normalize('NFKC').trim().toLocaleLowerCase('zh-TW').split(/\s+/u).filter(Boolean);
  if (!terms.length) return [];
  return CAMPUS_HOME_SECTIONS.flatMap((section) => section.services).filter((service) => {
    const searchable = `${service.name} ${service.aliases ?? ''}`.toLocaleLowerCase('zh-TW');
    return terms.every((term) => searchable.includes(term));
  });
}

export type CampusServiceVisit = (event: MouseEvent<HTMLAnchorElement>, serviceHref: string) => void;

/** `onVisit` lets the 校園 directory remember the row so browser Back returns focus to it. */
export function CampusServiceList({
  scope,
  label = '校園服務',
  onVisit,
}: {
  scope: string;
  label?: string;
  onVisit?: CampusServiceVisit;
}) {
  return (
    <nav className={styles.sections} aria-label={label}>
      {CAMPUS_HOME_SECTIONS.map((section) => (
        <section key={section.id} className={styles.section} aria-labelledby={`campus-section-${section.id}`}>
          <h3 id={`campus-section-${section.id}`} className={styles.title}>
            {section.title}
          </h3>
          <ul className={styles.list}>
            {section.services.map((service) => (
              <li key={service.href}>
                <Link
                  className={styles.row}
                  href={campusServiceHref(service.href, scope)}
                  data-service-href={service.href}
                  onClick={onVisit ? (event) => onVisit(event, service.href) : undefined}
                >
                  <span className={styles.icon} aria-hidden="true">
                    <CampusIcon name={service.icon} size={24} />
                  </span>
                  <span className={styles.name}>{service.name}</span>
                  <CampusIcon name="arrow" size={20} className={styles.arrow} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
