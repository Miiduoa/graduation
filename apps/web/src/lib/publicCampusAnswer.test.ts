import { describe, expect, it } from 'vitest';
import { publicBusBoard, resolvePublicCampusQuestion } from './publicCampusAnswer';
import type { TransitArrival } from './transit';

const now = Date.parse('2026-12-07T00:40:00Z'); // 08:40 in Taipei
const iso = (offsetMs = 0) => new Date(now + offsetMs).toISOString();

function arrival(
  patch: Partial<TransitArrival> & Pick<TransitArrival, 'id' | 'route'>,
): TransitArrival {
  return {
    direction: 0,
    destination: '沙鹿',
    status: 0,
    seconds: null,
    updatedAt: iso(),
    stopName: '靜宜大學（校門）',
    scheduledAt: null,
    ...patch,
  };
}

describe('resolvePublicCampusQuestion', () => {
  it.each(['公車什麼時候來？', '查公車', '下一班公車幾點'])(
    'answers "%s" with the next buses at the campus stop',
    (phrase) => {
      expect(resolvePublicCampusQuestion(phrase, 'pu')).toEqual({
        kind: 'bus',
        schoolId: 'pu',
        stopName: '靜宜大學',
      });
    },
  );

  it('leaves bus questions alone for a campus without next-bus data', () => {
    expect(resolvePublicCampusQuestion('公車什麼時候來？', 'ncku')).toBeNull();
  });

  it('keeps the room number in the map link when a building is named', () => {
    expect(resolvePublicCampusQuestion('主顧樓405在哪', 'pu')).toEqual({
      kind: 'place',
      schoolId: 'pu',
      query: '主顧樓405',
      places: [
        {
          id: 'pu-zhugu',
          name: '主顧樓',
          category: '教學',
          walkMinutes: 8,
          mapHref: `/map?schoolId=pu&query=${encodeURIComponent('主顧樓405')}`,
        },
      ],
    });
  });

  it('finds a building from the kind of place asked for', () => {
    const answer = resolvePublicCampusQuestion('圖書館在哪', 'pu');
    expect(answer?.kind).toBe('place');
    if (answer?.kind !== 'place') return;
    expect(answer.places.map((place) => place.name)).toEqual(['蓋夏圖書館']);
    expect(answer.places[0].mapHref).toBe(
      `/map?schoolId=pu&query=${encodeURIComponent('蓋夏圖書館')}`,
    );
  });

  it('lists the candidates when several places fit, without bus stops', () => {
    const dorms = resolvePublicCampusQuestion('宿舍在哪', 'pu');
    expect(dorms?.kind === 'place' && dorms.places.map((place) => place.name)).toEqual([
      '希嘉學苑',
      '思高學苑',
    ]);
    // The 靜宜大學靜園餐廳 bus stop also mentions a restaurant; it is not a place to eat.
    const food = resolvePublicCampusQuestion('餐廳在哪', 'pu');
    expect(food?.kind === 'place' && food.places.map((place) => place.name)).toEqual([
      '至善樓',
      '宜園餐廳',
      '靜園餐廳',
    ]);
  });

  it('does not answer place questions for a campus without verified places', () => {
    expect(resolvePublicCampusQuestion('圖書館在哪', 'nthu')).toBeNull();
  });

  it('points opening-hours questions at the official library page', () => {
    expect(resolvePublicCampusQuestion('圖書館幾點關？', 'pu')).toEqual({
      kind: 'library-hours',
      schoolId: 'pu',
      libraryName: '蓋夏圖書館',
      hoursUrl: 'https://library.pu.edu.tw/p/426-1054-32.php?Lang=zh-tw',
    });
  });

  it.each(['這週有哪些作業？', '幫我請假', '今天學餐有什麼', '找校園活動', '', '  '])(
    'has no public answer for "%s"',
    (phrase) => {
      expect(resolvePublicCampusQuestion(phrase, 'pu')).toBeNull();
    },
  );

  it('needs a selected campus and a bounded question', () => {
    expect(resolvePublicCampusQuestion('公車什麼時候來？', null)).toBeNull();
    expect(resolvePublicCampusQuestion('公車什麼時候來？', '')).toBeNull();
    expect(resolvePublicCampusQuestion(`${'公車'.repeat(90)}什麼時候來`, 'pu')).toBeNull();
    expect(resolvePublicCampusQuestion(undefined, 'pu')).toBeNull();
  });
});

describe('publicBusBoard', () => {
  it('lists the departures still ahead, soonest first, and skips routes that have ended', () => {
    const board = publicBusBoard(
      [
        arrival({ id: 'a', route: '162', destination: '沙鹿', seconds: 190 }),
        arrival({ id: 'b', route: '301', destination: '臺中車站', seconds: 70 }),
        arrival({
          id: 'c',
          route: '368',
          destination: '新民高中',
          status: 1,
          scheduledAt: iso(24 * 60_000),
        }),
        arrival({ id: 'd', route: '326', destination: '臺中榮總', status: 3 }),
      ],
      now,
    );
    expect(board).toEqual({
      status: 'rows',
      rows: [
        { key: '301:台中車站', route: '301', heading: '往市區', eta: '進站中', kind: 'soon' },
        { key: '162:沙鹿', route: '162', heading: '往沙鹿', eta: '4 分', kind: 'live' },
        {
          key: '368:新民高中',
          route: '368',
          heading: '往市區',
          eta: '表定 09:04',
          kind: 'scheduled',
        },
      ],
    });
  });

  it('caps the list at the requested length', () => {
    const board = publicBusBoard(
      [
        arrival({ id: 'a', route: '162', seconds: 190 }),
        arrival({ id: 'b', route: '301', destination: '臺中車站', seconds: 400 }),
        arrival({ id: 'c', route: '368', destination: '新民高中', seconds: 700 }),
        arrival({ id: 'd', route: '326', destination: '臺中榮總', seconds: 900 }),
      ],
      now,
      2,
    );
    expect(board.status === 'rows' && board.rows.map((row) => row.route)).toEqual(['162', '301']);
  });

  it('keeps the unknown answer when one route has ended and another has no arrival data', () => {
    expect(
      publicBusBoard(
        [
          arrival({ id: 'a', route: '162', status: 3 }),
          arrival({
            id: 'b',
            route: '301',
            destination: '臺中車站',
            status: 1,
            seconds: null,
            scheduledAt: null,
          }),
        ],
        now,
      ),
    ).toEqual({ status: 'empty' });
  });

  it('does not treat missing routes filled by pickCampusNext as the day having ended', () => {
    expect(publicBusBoard([arrival({ id: 'a', route: '162', status: 3 })], now)).toEqual({
      status: 'empty',
    });
    expect(publicBusBoard([], now)).toEqual({ status: 'empty' });
  });

  it('says the day has ended only when every relevant route is confirmed ended', () => {
    expect(
      publicBusBoard(
        [
          arrival({ id: 'a', route: '162', status: 3 }),
          arrival({ id: 'b', route: '301', destination: '臺中車站', status: 3 }),
          arrival({ id: 'c', route: '368', destination: '新民高中', status: 3 }),
          arrival({ id: 'd', route: '326', destination: '臺中榮總', status: 3 }),
        ],
        now,
      ),
    ).toEqual({ status: 'ended' });
  });

  it('sorts realtime and scheduled departures by expected time before capping the list', () => {
    const board = publicBusBoard(
      [
        arrival({ id: 'a', route: '162', seconds: 20 * 60 }),
        arrival({ id: 'b', route: '301', destination: '臺中車站', seconds: 30 * 60 }),
        arrival({ id: 'c', route: '368', destination: '新民高中', seconds: 40 * 60 }),
        arrival({
          id: 'd',
          route: '326',
          destination: '臺中榮總',
          status: 1,
          scheduledAt: iso(5 * 60_000),
        }),
      ],
      now,
    );
    expect(board.status === 'rows' && board.rows.map((row) => row.route)).toEqual([
      '326',
      '162',
      '301',
    ]);
    expect(board).toEqual({
      status: 'rows',
      rows: [
        {
          key: '326:臺中榮總',
          route: '326',
          heading: '往市區',
          eta: '表定 08:45',
          kind: 'scheduled',
        },
        { key: '162:沙鹿', route: '162', heading: '往沙鹿', eta: '20 分', kind: 'live' },
        { key: '301:台中車站', route: '301', heading: '往市區', eta: '30 分', kind: 'live' },
      ],
    });
  });
});
