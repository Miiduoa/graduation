// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { getAssistantLibraryCatalog } from '@campus/shared/src/assistantLibraryCatalog';
import { getOfficialCampusMapUrl } from '@campus/shared/src/campusMapLookup';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { parsePublicLibraryRequest } from './publicLibraryRequest';
import { crossServiceRequest } from './crossServiceRequest';
import { runCrossService } from './crossService';
import { createTools } from './tools';
import { campusMapHref, type CampusMapRead } from './campusMap';
import { fixtureAdapter, fixtureBinding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';

const locationFirst = '請查靜宜大學圖書館的位置與公開服務連結。';
const linksFirst = '請查靜宜大學圖書館的公開服務連結與位置。';
const restrictions = '這次只讀取公開校園資料，不讀取個人課表、訂單或帳號記憶。';

describe('bound-school public library requests', () => {
  it.each([
    ['pu', locationFirst], ['tw-pu', locationFirst], ['pu', linksFirst], ['tw-pu', linksFirst],
    ['pu', '請幫我查本校圖書館的位置與公開服務連結'],
    ['pu', '請查所選校園的圖書館公開服務連結和位置'],
    ['pu', ' 請查 靜宜大學 圖書館 的 位置 與 公開服務連結 ？'],
  ])('recognizes both complete public requests for %s: %s', (schoolId, question) => {
    expect(parsePublicLibraryRequest(question, schoolId)).toBe(true);
  });

  it.each(['nthu', 'nchu', 'fixture-school', 'personal', 'pu-unverified', ''])
    ('does not reinterpret the named school using a %s binding', schoolId => {
      expect(parsePublicLibraryRequest(locationFirst, schoolId)).toBe(false);
      expect(crossServiceRequest(locationFirst, now, schoolId)).toBeNull();
    });

  it.each([
    '請查清大圖書館的位置與公開服務連結',
    '請查國立清華大學圖書館的位置與公開服務連結',
    '請查靜宜大學附屬圖書館的位置與公開服務連結',
    '請查靜宜大學與清大圖書館的位置與公開服務連結',
    '不要查靜宜大學圖書館的位置與公開服務連結',
    '請翻譯「請查靜宜大學圖書館的位置與公開服務連結」',
    '如果我問靜宜大學圖書館的位置與公開服務連結',
    '昨天查靜宜大學圖書館的位置與公開服務連結',
    '請查靜宜大學圖書館的位置',
    '請查靜宜大學圖書館的公開服務連結',
    '請查靜宜大學圖書館的位置與開館時間',
    '請查靜宜大學圖書館的位置與我的借閱紀錄',
    '請查靜宜大學圖書館的位置與公開服務連結並預約座位',
  ])('does not widen an unsupported or incomplete request: %s', question => {
    expect(parsePublicLibraryRequest(question, 'pu')).toBe(false);
  });

  it.each([
    '順便查我的借閱紀錄', '幫我預約座位', '查其他學校的資料', '查公車', '公開連結以外還有其他要求',
  ])('does not consume an unknown trailing request: %s', trailing => {
    const question = locationFirst + trailing;
    expect(parsePublicLibraryRequest(question, 'pu')).toBe(false);
    expect(crossServiceRequest(question, now, 'pu')).toBeNull();
  });

  it.each(['\n', '\u0000', '\u202e', '\u2028', '\u2029'])('rejects control/separator character %j', control => {
    const question = locationFirst + control;
    expect(parsePublicLibraryRequest(question, 'pu')).toBe(false);
    expect(crossServiceRequest(question, now, 'pu')).toBeNull();
  });

  it('keeps raw input limits and restriction parsing outside the public recognizer', () => {
    expect(parsePublicLibraryRequest(locationFirst + restrictions, 'pu')).toBe(false);
    expect(parsePublicLibraryRequest(locationFirst + ' '.repeat(1000), 'pu')).toBe(false);
    expect(crossServiceRequest(locationFirst + ' '.repeat(1000), now, 'pu')).toBeNull();
    expect(crossServiceRequest(locationFirst, Number.NaN, 'pu')).toBeNull();
  });
});

describe('public library catalog-to-map dependency', () => {
  it.each([
    ['pu', locationFirst], ['tw-pu', locationFirst], ['pu', linksFirst], ['tw-pu', linksFirst],
    ['pu', locationFirst + restrictions], ['tw-pu', linksFirst + restrictions],
  ])('keeps the verified catalog first for %s: %s', (schoolId, question) => {
    const request = crossServiceRequest(question, now, schoolId)!;
    expect(request).not.toBeNull();
    expect(request.operations).toHaveLength(2);
    const [catalog, map] = request.operations;
    expect(catalog).toMatchObject({ kind: 'read', tool: 'get_library_catalog', serviceId: 'library',
      args: {}, dependsOn: [] });
    expect(map).toMatchObject({ kind: 'map-location', serviceId: 'map', args: {},
      mapSource: { kind: 'library' }, dependsOn: [catalog.id] });
    expect(map).not.toHaveProperty('tool');
  });

  it.each(['pu', 'tw-pu'])('looks up the verified library name while preserving the %s binding', async schoolId => {
    const question = locationFirst + restrictions;
    const binding = { ...fixtureBinding, schoolId };
    const fixture = fixtureAdapter();
    const privateReaders = ['ledger', 'orders', 'order', 'transit'] as const;
    const spies = privateReaders.map(name => vi.spyOn(fixture.adapter, name));
    fixture.adapter.campusMap = vi.fn(async args => ({
      version: 1, kind: 'map', schoolId, ...args, checkedAt: new Date(now).toISOString(),
      source: 'school-pois', sourcePath: `schools/${schoolId}/pois`, status: 'ready', partial: false,
      officialMapUrl: getOfficialCampusMapUrl(toPublicSchoolId(schoolId)!) ?? undefined,
      resolution: 'matched', href: campusMapHref(schoolId, args.query), items: [{
        id: 'fixture-library', schoolId, name: '蓋夏圖書館', category: '圖書館',
        description: '合成公開地圖資料', lat: 24.22, lng: 120.58, facilities: [],
        source: 'school-pois', sourcePath: `schools/${schoolId}/pois`, verification: 'published',
        match: 'place', href: campusMapHref(schoolId, args.query, 'fixture-library'),
      }],
    } satisfies CampusMapRead));
    const tools = createTools(fixture.adapter, binding, secret, now, false, false, question);
    const result = await runCrossService({ request: crossServiceRequest(question, now, schoolId)!,
      tools, binding, now, signal: new AbortController().signal });
    expect(result.steps.map(step => [step.name, step.status])).toEqual([
      ['get_library_catalog', 'ok'], ['get_campus_map', 'ok'],
    ]);
    expect(fixture.adapter.campusMap).toHaveBeenCalledExactlyOnceWith({
      query: getAssistantLibraryCatalog(schoolId)!.name, limit: 5,
    });
    expect(result.taskPlan.steps[0].href).toBe('/library?schoolId=' + schoolId);
    expect(result.taskPlan.steps[1].href).toContain('schoolId=' + schoolId);
    expect(result.taskPlan.steps.map(step => step.status)).toEqual(['completed', 'completed']);
    spies.forEach(spy => expect(spy).not.toHaveBeenCalled());
    expect(result.cards).toEqual([]);
    expect(fixture.writes).toEqual([]);
  });
});
