"""Check the nuni redesign index offline. This does not execute any product action."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path
import re
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
FIGMA = 'https://www.figma.com/design/l5GePZdpZrAys3RtbKIWSc'
COUNTS = {'M': 74, 'D': 16, 'LA': 1095, 'R': 889, 'SV': 871, 'NX': 210}
LABELS = {'partial': '部分來源', 'gap': '功能差距', 'blocked': '受限狀態',
          'handoff': '外部交接', 'legacy': '舊入口', 'demo': '預覽或示範'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def records(file, header):
    lines = file.read_text(encoding='utf-8').splitlines()
    columns = header.split()
    require(lines and lines[0].split('\t') == columns, f'{file.name} 表頭有誤')
    for i, line in enumerate(lines[1:], 2):
        fields = line.split('\t')
        require(len(fields) == len(columns) and all(s.strip() for s in fields), f'{file.name}:{i} 欄位有誤')
        yield fields


def expand(selector):
    match = re.fullmatch(r'(M|D|LA|R|SV|NX)([0-9,-]+)', selector)
    require(match, f'找不到系列 {selector}')
    prefix, ranges = match.groups()
    for part in ranges.split(','):
        require(re.fullmatch(r'\d{1,4}(-\d{1,4})?', part), f'無效區間 {selector}')
        numbers = part.split('-')
        lo, hi = int(numbers[0]), int(numbers[-1])
        require(0 < lo <= hi, f'無效區間 {selector}')
        for n in range(lo, hi + 1):
            yield prefix + str(n).zfill(2 if prefix in ('M', 'D') else 3)


def load_frames(file):
    frames, seen = {}, set()
    series = Counter()
    for base, mobile, desktop, title in records(file, 'code mobile desktop title'):
        require(re.fullmatch(r'[A-Z]+\d+', base) and list(expand(base)) == [base], f'畫板代碼有誤 {base}')
        prefix = re.match('[A-Z]+', base)[0]
        series[prefix] += 1
        desktop_only = prefix == 'D' or (prefix == 'SV' and 1037 <= int(base[2:]) <= 1070)
        require((mobile == '-') == desktop_only and (desktop == '-') == (prefix == 'M'),
                f'{base} 裝置配對有誤')
        names = title.split('|')
        require(1 <= len(names) <= 2 and all(names) and (len(names) == 1 or '-' not in (mobile, desktop)),
                f'{base} 缺少名稱或裝置配對')
        for is_desktop, node in enumerate([mobile, desktop]):
            if node == '-':
                continue
            code = base + ('D' if is_desktop and prefix != 'D' else '')
            require(re.fullmatch(r'\d+:\d+', node) and node not in seen and code not in frames,
                    f'{code} 節點或代碼無效、重複')
            seen.add(node)
            frames[code] = (base, '桌面' if is_desktop else '手機', node, names[-1 if is_desktop else 0])
    require(series == COUNTS, f'設計系列或數量變動 {series}')
    require(len(frames) == 6186, '畫板數量變動')
    return frames


def load_rules(file, bases, root=ROOT):
    rules, checked = {}, set()
    for selector, status, sources, check in records(file, 'selector status sources check'):
        require(status in LABELS, f'{selector} 分類錯誤')
        paths = sources.split()
        require(len(paths) == len(set(paths)), f'{selector} 重複來源')
        for path in set(paths) - checked:
            require(re.fullmatch(r'apps/(web|mobile)/src/[\w./\[\]-]+\.tsx?', path)
                    and '..' not in Path(path).parts and '.test.' not in path and '__tests__' not in path,
                    f'{selector} 須指定產品來源 {path}')
            actual = root / path
            require(actual.is_file() and actual.stat().st_size, f'{selector} 找不到來源 {path}')
            checked.add(path)
        for base in expand(selector):
            require(base in bases and base not in rules, f'{selector} 畫板不存在或重複 {base}')
            rules[base] = (status, paths, check)
    require(bases == rules.keys(), f'尚未對應 {sorted(bases - rules.keys())[:12]}')
    return rules


def compare(file, frames):
    """Compare the original Figma list in memory, without writing sample names or account data."""
    seen = set()
    for i, line in enumerate(file.read_text(encoding='utf-8').splitlines(), 1):
        node, code, name = line.replace(' · ', ' ', 1).split(' ', 2)
        require(code in frames and code not in seen, f'設計清單第 {i} 行代碼重複或未知')
        seen.add(code)
        _, _, expected_node, expected_title = frames[code]
        # Replace example personal, order and room identifiers from the design.
        title = name
        if '成員' in expected_title:
            title = re.sub(r'小[一-龥]|[一-龥]同學', '成員', name)
        if code.rstrip('D') in {'R135', 'R137', 'R463'}:
            title = re.sub(r' [A-Z]\d{3}$|[A-Z]\d{3} ', '', title)
        require((node, title) == (expected_node, expected_title), f'{code} 節點或標題變更')
    require(seen == frames.keys(), '原始畫板清單不完整')


def boundary(platform, paths):
    if all(p.startswith('apps/mobile/') for p in paths):
        return '缺桌面對應' if platform == '桌面' else 'App'
    if all(p.startswith('apps/web/') for p in paths):
        return '手機網頁，未列原生' if platform == '手機' else 'Web'
    return 'Web 與 App'


def load_controls(file, frames):
    controls = {}
    for code, node, roles, reactions in records(file, 'code node controls reactions'):
        require(code in frames and code not in controls and frames[code][2] == node,
                f'{code} 的控制項畫板節點不符或重複')
        if roles != '-':
            require(all(re.fullmatch(r'[A-Za-z ]+=[1-9]\d*', role) for role in roles.split(',')),
                    f'{code} 的圖層類別或數量格式有誤')
        if reactions != '-':
            edges = reactions.split('|')
            require(len(edges) == len(set(edges)) and
                    all(re.fullmatch(r'[I\d:;]+,[A-Z_]+,[A-Z_]+,(?:[A-Z_]+|-),(?:[I\d:;]+|-)', e)
                        for e in edges), f'{code} 的原型綁定格式有誤')
        controls[code] = (roles, reactions)
    require(controls, '控制項資料沒有可查核的畫板')
    return controls


def load_overview(file):
    items, seen = [], set()
    for node, kind, name, variants, actions in records(file, 'node kind name variants url_actions'):
        require(kind in {'FRAME', 'COMPONENT', 'COMPONENT_SET'}, f'{node} 設計項目類型有誤')
        require(bool(re.fullmatch(r'0|[1-9]\d*', actions)), f'{node} 外部連結數有誤')
        members = [] if variants == '-' else variants.split('|')
        require(bool(members) == (kind == 'COMPONENT_SET'), f'{node} 元件組的變體有誤')
        identifiers = [node]
        for member in members:
            match = re.fullmatch(r'(\d+:\d+),([\w -]+=[\w -]+)', member)
            require(match, f'{node} 變體格式有誤')
            identifiers.append(match[1])
        for identifier in identifiers:
            require(re.fullmatch(r'\d+:\d+', identifier) and identifier not in seen,
                    f'{identifier} 節點格式有誤或重複')
            seen.add(identifier)
        items.append((node, kind, name, variants, int(actions)))
    return items


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('code', nargs='*', help='畫板代碼或節點，例如 M19 LA014D 6:24')
    parser.add_argument('--compare', type=Path, help='比對 Figma 畫板清單')
    parser.add_argument('--search', help='搜尋標題、核對項目或相對檔案路徑')
    parser.add_argument('--gaps', action='store_true', help='列出差距、受限、交接、預覽、舊入口和缺桌面對應')
    parser.add_argument('--all', action='store_true', help='將展開的 TSV 輸出至標準輸出')
    parser.add_argument('--controls', action='store_true', help='一併列出 Figma 可見控制項類別和原型綁定')
    parser.add_argument('--missing-controls', action='store_true', help='列出尚未讀取 Figma 控制項的畫板')
    parser.add_argument('--overview', action='store_true', help='列出設計總覽頁的說明畫板、元件與變體')
    args = parser.parse_args()
    if args.overview:
        if args.code or args.compare or args.gaps or args.all or args.controls or args.missing_controls:
            parser.error('--overview 可搭配 --search，以名稱或節點篩選設計總覽')
        items = load_overview(HERE / 'overview.tsv')
        print('節點', '類型', '名稱', '變體節點與名稱', '開啟網址動作數', sep='\t')
        for item in items:
            if not args.search or args.search.casefold() in ' '.join(item[:4]).casefold():
                print(*item, sep='\t')
        return
    frames = load_frames(HERE / 'frames.tsv')
    rules = load_rules(HERE / 'coverage.tsv', {f[0] for f in frames.values()})
    controls = load_controls(HERE / 'controls.tsv', frames) if args.controls or args.missing_controls else {}
    if args.compare:
        compare(args.compare, frames)

    requested = {s.upper() for s in args.code}
    missing = requested - frames.keys() - {f[2] for f in frames.values()}
    require(not missing, f'未知畫板或節點 {sorted(missing)}')
    summary = defaultdict(Counter)
    listing = args.all or requested or args.search or args.gaps or args.controls or args.missing_controls
    count = 0
    for code, (base, platform, node, title) in frames.items():
        status, paths, check = rules[base]
        scope = boundary(platform, paths)
        summary[platform][LABELS[status]] += 1
        summary['來源'][scope] += 1
        if not listing or (requested and not requested.intersection([code, node])):
            continue
        if args.search and args.search.lower() not in ' '.join([code, title, check, *paths]).lower():
            continue
        if args.gaps and status == 'partial' and scope != '缺桌面對應':
            continue
        if args.missing_controls and code in controls:
            continue
        if count == 0:
            extra_headers = ('控制項圖層', '原型綁定') if args.controls else ()
            print('代碼', '畫板', '標題', '來源範圍', '分類', '仍需核對', '相關程式', 'Figma', *extra_headers, sep='\t')
        extra = controls.get(code, ('未讀取', '未讀取')) if args.controls else ()
        print(code, platform, title, scope, LABELS[status], check, ' '.join(paths),
              FIGMA + '?node-id=' + node.replace(':', '-'), *extra, sep='\t')
        count += 1
    if listing:
        if not count and args.missing_controls:
            print('沒有缺少控制項索引的畫板。')
        else:
            require(count, '沒有符合條件的畫板')
    else:
        unique = {p for _, paths, _ in rules.values() for p in paths}
        print(f'{len(frames)} 張畫板，{len(rules)} 組代碼，{len(unique)} 個相關程式檔')
        for label in ['手機', '桌面', '來源']:
            counts = summary[label]
            print(label, sum(counts.values()), '、'.join(f'{key} {n}' for key, n in counts.items()))
        print('已檢查來源索引完整性。互動、畫面、服務與正式環境均未在此驗收。')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError) as error:
        sys.exit(str(error))
