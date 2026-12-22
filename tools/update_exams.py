"""從考選部「考試期日計畫表」抓醫師二階的考試日期，寫成 exams.json。

用法：python tools/update_exams.py            更新 exams.json
      python tools/update_exams.py --print 2025 2026   只印出指定西元年，不寫檔
任何一步對不上就丟例外、不寫檔：寧可沿用舊日期，也不要給考生錯的日期。
"""
import html
import json
import re
import subprocess
import sys
from datetime import date, timedelta, timezone, datetime
from pathlib import Path
from urllib.parse import urlencode

URL = 'https://wwwc.moex.gov.tw/main/exam/wFrmExamInformation.aspx?menu_id=145'
OUT = Path(__file__).resolve().parent.parent / 'exams.json'
WEEK = '一二三四五六日'


def curl(*args, body=None):
    r = subprocess.run(['curl', '-sSfL', '--max-time', '40', '--retry', '2', *args, URL], input=body, capture_output=True, check=True)
    return r.stdout.decode('utf-8')


def years(page):
    return {int(v): 'selected' in tag for tag, v in re.findall(r'(<option[^>]*value="(\d{4})"[^>]*>)', page)}


def fetch(year, first):
    """年度要用網頁表單查；還沒公布的年度回傳 None。"""
    ys = years(first)
    if not ys:
        raise ValueError('找不到年度選單，網頁可能改版')
    if year not in ys:
        return None
    if ys[year]:
        return first
    form = {n: html.unescape(v) for n, v in re.findall(r'<input type="hidden" name="(__\w+)"[^>]*value="([^"]*)"', first)}
    form |= {'ctl00$holderContent$wUctlExamYearF1$ddlExamYear': str(year), 'ctl00$holderContent$btnQuery': '查詢'}
    page = curl('--data-binary', '@-', body=urlencode(form).encode())
    if not years(page).get(year):
        raise ValueError(f'查詢 {year} 卻沒有切換過去')
    return page


def day(y, m, d, w):
    v = date(int(y) + 1911, int(m), int(d))
    if WEEK[v.weekday()] != w:
        raise ValueError(f'星期對不上：{y}.{m}.{d}({w})')
    return v


def span(text, label):
    m = re.search(label + r'\s*[:：]\s*(\d{3})\.(\d\d)\.(\d\d)\s*[(（](.)[)）](?:\s*[-–~至]\s*(?:(\d{3})\.)?(\d\d)\.(\d\d)\s*[(（](.)[)）])?', text)
    if not m:
        raise ValueError(f'找不到{label}')
    a = day(*m.group(1, 2, 3, 4))
    b = day(m[5] or m[1], m[6], m[7], m[8]) if m[6] else a
    if not 0 <= (b - a).days <= 30:
        raise ValueError(f'{label}起訖不合理：{a}–{b}')
    return a, b


def parse(page):
    text = re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', re.sub(r'(?s)<(script|style).*?</\1>', ' ', page))))
    out = []
    # 每筆以六碼考試代碼開頭，後面接「NNN年…考試」
    for code, body in re.findall(r'(?<!\d)(1\d{5}) (1\d\d年.*?)(?=(?<!\d)1\d{5} 1\d\d年|備註|$)', text):
        t = re.sub(r'\s', '', body)
        m = re.match(r'(\d{3})年第([一二三])次專門職業及技術人員高等考試[^、]*?醫師[^、]*?分階段考試([（(]第[一二]階段考試[）)])?', t)
        # 只有一階的場次不列：題庫是二階的醫學（三）到（六）
        if not m or (m[3] and '第一階段' in m[3]) or '醫師' not in t[:45]:
            continue
        rs, re_ = span(body, '預定報名日期')
        es, ee = span(body, '預定考試日期')
        if not re_ < es:
            raise ValueError(f'{code} 報名晚於考試')
        n = '一二三'.index(m[2]) + 1
        out.append({'id': f'{m[1]}-{n}', 'name': f'{m[1]} 年第{m[2]}次', 'start': es.isoformat(), 'end': ee.isoformat(), 'regStart': rs.isoformat(), 'regEnd': re_.isoformat()})
    ids = [e['id'] for e in out]
    if len(ids) != len(set(ids)):
        raise ValueError(f'場次重複：{ids}')
    return out


def main():
    first = curl()
    if sys.argv[1:2] == ['--print']:
        for y in map(int, sys.argv[2:]):
            page = fetch(y, first)
            print(y, page and [(e['id'], e['start'], e['end'], e['regStart'], e['regEnd']) for e in parse(page)])
        return
    today = (datetime.now(timezone.utc) + timedelta(hours=8)).date()
    found = {}
    for y in (today.year, today.year + 1):
        page = fetch(y, first)
        for e in parse(page) if page else []:
            found[e['id']] = e
    exams = sorted((e for e in found.values() if e['end'] >= today.isoformat()), key=lambda e: e['start'])
    old = json.loads(OUT.read_text('utf-8')) if OUT.exists() else {'exams': []}
    # 已公布的未來場次不會憑空消失；消失多半是網頁改版、抓漏了
    lost = [e['id'] for e in old['exams'] if e['end'] >= today.isoformat() and e['id'] not in found]
    if lost or not exams and old['exams'] and any(e['end'] >= today.isoformat() for e in old['exams']):
        raise ValueError(f'原有場次不見了：{lost}')
    if exams == old['exams']:
        print('沒有變動')
        return
    OUT.write_text(json.dumps({'source': URL, 'checked': today.isoformat(), 'exams': exams}, ensure_ascii=False, indent=1) + '\n', 'utf-8', newline='\n')
    print('已更新：', exams)


if __name__ == '__main__':
    main()
