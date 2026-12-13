'use client';

import Link from 'next/link';
import { CampusIcon, type CampusIconName } from '@/components/CampusIcon';
import { campusServiceHref } from '@/lib/campusNavigation';
import styles from './CampusServiceList.module.css';

type CampusServiceLink = { name: string; href: string; icon: CampusIconName };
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
      { name: '校園餐飲', href: '/cafeteria', icon: 'cafeteria' },
      { name: '圖書館', href: '/library', icon: 'library' },
      { name: '校園地圖', href: '/map', icon: 'map' },
      { name: '公車', href: '/bus', icon: 'bus' },
      { name: '宿舍', href: '/dormitory', icon: 'home' },
      { name: '失物招領', href: '/lost-found', icon: 'lost-found' },
    ],
  },
  {
    id: 'school',
    title: '校務',
    services: [
      { name: '活動', href: '/events', icon: 'calendar' },
      { name: '請假', href: '/leave', icon: 'course' },
      { name: '社團', href: '/clubs', icon: 'people' },
      { name: '職涯與實習', href: '/career', icon: 'course' },
      { name: '學校資訊', href: '/school-info', icon: 'services' },
      { name: '全部服務', href: '/life/services', icon: 'search' },
    ],
  },
];

export function CampusServiceList({ scope, label = '校園服務' }: { scope: string; label?: string }) {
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
