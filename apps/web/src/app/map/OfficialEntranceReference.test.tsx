import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { PROVIDENCE_CAMPUS_PLACES } from '@campus/shared/src/providenceCampus';
import OfficialEntranceReference from './OfficialEntranceReference';

const gelun = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-gelun')!;
const renyuan = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-renyuan')!;
const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;

it('keeps published positions and unknown availability visible while folding source details', () => {
  render(<OfficialEntranceReference schoolId="pu" location={gelun} locations={PROVIDENCE_CAMPUS_PLACES} />);
  const card = within(screen.getByRole('region', { name: '校方出入口參考' }));
  expect(card.getByRole('heading', { name: '校方出入口參考', level: 3 })).toBeTruthy();
  expect(card.getByText('校方設施表的「避難層出入口」：')).toBeTruthy();
  expect(card.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓南側', '3 樓東側']);
  expect(card.getByRole('list').closest('details')).toBeNull();
  const warning = card.getByText(/避難層出入口不代表日常或無障礙通行已確認/);
  expect(warning.closest('details')).toBeNull();
  expect(warning.textContent).toContain('入口座標與當日開放狀態尚未核實');
  expect(warning.textContent).toContain('導航仍以目前的建築標記為目的地');
  const region = screen.getByRole('region', { name: '校方出入口參考' });
  expect(document.getElementById(region.getAttribute('aria-describedby')!)).toBe(warning);
  const summary = card.getByText('來源與說明');
  const details = summary.closest('details')!;
  expect(summary.tagName).toBe('SUMMARY');
  expect(details.open).toBe(false);
  summary.focus();
  expect(document.activeElement).toBe(summary);
  fireEvent.click(summary);
  expect(details.open).toBe(true);
  expect(card.getByText('食營實習大樓(格倫樓)')).toBeTruthy();
  const source = card.getByRole('link', { name: '查看校方原表（PDF 第 3 頁）（另開分頁）' });
  expect(source.getAttribute('href')).toBe('https://osasse.pu.edu.tw/var/file/155/1155/img/9/766567062.pdf#page=3');
  expect(source.getAttribute('target')).toBe('_blank');
  expect(source.getAttribute('rel')?.split(' ')).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));
  expect(card.getAllByRole('link')).toHaveLength(1);
  expect(card.getByText(/入口座標與當日開放狀態尚未核實/)).toBeTruthy();
  expect(card.getByText(/導航仍以目前的建築標記為目的地/)).toBeTruthy();
  fireEvent.click(summary);
  expect(details.open).toBe(false);
});

it('identifies the retrieval date separately from the unknown source update date', () => {
  render(<OfficialEntranceReference schoolId="pu" location={renyuan} locations={PROVIDENCE_CAMPUS_PLACES} headingLevel={4} />);
  expect(screen.getByRole('heading', { name: '校方出入口參考', level: 4 })).toBeTruthy();
  fireEvent.click(screen.getByText('來源與說明'));
  expect(screen.getByText(/原表未註明更新日期/)).toBeTruthy();
  const date = screen.getByText('2026-12-04');
  expect(date.tagName).toBe('TIME');
  expect(date.getAttribute('datetime')).toBe('2026-12-04');
  expect(date.parentElement?.textContent).toContain('查閱日期：');
  expect(screen.queryByText(/已確認開放|無障礙可通行|資料更新：2026/)).toBeNull();
});

it('withdraws the previous campus reference immediately when the school or selected identity changes', () => {
  const view = render(<OfficialEntranceReference schoolId="pu" location={gelun} locations={PROVIDENCE_CAMPUS_PLACES} />);
  expect(screen.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  view.rerender(<OfficialEntranceReference schoolId="other-campus" location={gelun} locations={PROVIDENCE_CAMPUS_PLACES} />);
  expect(screen.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
  view.rerender(<OfficialEntranceReference schoolId="pu" location={gelun} locations={PROVIDENCE_CAMPUS_PLACES} />);
  expect(screen.getByRole('region', { name: '校方出入口參考' })).toBeTruthy();
  fireEvent.click(screen.getByText('來源與說明'));
  view.rerender(<OfficialEntranceReference schoolId="tw-pu" location={gelun} locations={PROVIDENCE_CAMPUS_PLACES} />);
  expect(screen.getByText('來源與說明').closest('details')!.open).toBe(false);
  const replacement = { ...gelun, name: '另一棟校舍', lat: gelun.lat + 0.002 };
  view.rerender(<OfficialEntranceReference schoolId="pu" location={replacement} locations={[replacement]} />);
  expect(screen.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
});

it('updates positions and closes source details for another building, and omits unsupported buildings', () => {
  const view = render(<OfficialEntranceReference schoolId="pu" location={gelun} locations={PROVIDENCE_CAMPUS_PLACES} />);
  fireEvent.click(screen.getByText('來源與說明'));
  expect(screen.getByText('來源與說明').closest('details')!.open).toBe(true);
  view.rerender(<OfficialEntranceReference schoolId="pu" location={renyuan} locations={PROVIDENCE_CAMPUS_PLACES} />);
  expect(screen.queryByText('3 樓東側')).toBeNull();
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['1 樓中央']);
  const summary = screen.getByText('來源與說明');
  expect(summary.closest('details')!.open).toBe(false);
  fireEvent.click(summary);
  expect(screen.getByRole('link', { name: '查看校方原表（PDF 第 4 頁）（另開分頁）' }).getAttribute('href')).toMatch(/#page=4$/);
  view.rerender(<OfficialEntranceReference schoolId="pu" location={library} locations={PROVIDENCE_CAMPUS_PLACES} />);
  expect(screen.queryByRole('region', { name: '校方出入口參考' })).toBeNull();
});

it('associates each entrance region with its own visible limitation', () => {
  render(<>
    <OfficialEntranceReference schoolId="pu" location={gelun} locations={PROVIDENCE_CAMPUS_PLACES} />
    <OfficialEntranceReference schoolId="pu" location={renyuan} locations={PROVIDENCE_CAMPUS_PLACES} />
  </>);
  const regions = screen.getAllByRole('region', { name: '校方出入口參考' });
  expect(regions).toHaveLength(2);
  const ids = regions.map((region) => region.getAttribute('aria-describedby')!);
  expect(new Set(ids).size).toBe(2);
  regions.forEach((region, index) => {
    const warning = within(region).getByText(/入口座標與當日開放狀態尚未核實/);
    expect(document.getElementById(ids[index])).toBe(warning);
    expect(warning.closest('details')).toBeNull();
    expect(region.querySelector('details')?.open).toBe(false);
  });
});
