#!/usr/bin/env python3
"""生成腾讯文档招聘数据和日报，同时尝试更新辅助数据源。"""
import argparse
import html
import json
import re
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta

import fetch_deepseek
import fetch_sheet2
from fetch_common import BEIJING, OUT_DIR, timestamp, write_js, write_text

DOC_ID = 'DTkRMUVhoUWJXZEhJ'
BASE = 'https://docs.qq.com/dop-api/opendoc'
TABS = (
    ('tvVDZj', '27秋招每日更新'),
    ('tTNjGc', '27届内推汇总'),
)
HDRS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    'Referer': f'https://docs.qq.com/smartsheet/{DOC_ID}',
}


def fetch_opendoc(tab, startrow=0, endrow=5000):
    params = {
        'tab': tab, 'id': DOC_ID, 'normal': '1', 'outformat': '1',
        'startrow': str(startrow), 'endrow': str(endrow),
        'wb': '1', 'callback': 'clientVarsCallback',
    }
    url = BASE + '?' + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers=HDRS)
    with urllib.request.urlopen(req, timeout=90) as r:
        raw = r.read().decode('utf-8-sig')
    match = re.fullmatch(r'clientVarsCallback\((.*)\)\s*;?\s*', raw.strip(), re.S)
    data = json.loads(match[1] if match else raw)
    return json.loads(html.unescape(data)) if isinstance(data, str) else data


def extract_smartsheet(data):
    text = data['clientVars']['collab_client_vars']['initialAttributedText']['text']
    for entry in text:
        if entry.get('smartsheet'):
            return json.loads(entry['smartsheet'])
    raise ValueError('腾讯文档未返回智能表格')


def parse_fields(meta_elem):
    fields = {}
    for fid, field in meta_elem['c']['3']['3'].items():
        options = {}
        for key in ('17', '9'):
            group = field.get(key)
            if isinstance(group, dict):
                items = group.get('3') or group.get('2') or []
                for item in items:
                    if isinstance(item, dict) and '1' in item and '2' in item:
                        options[item['1']] = item['2']
        fields[fid] = {
            'name': field.get('30', ''), 'type': field.get('31', 1), 'options': options,
        }
    return fields


def parse_cell(cell, options):
    if '1' in cell:
        return ' '.join(item.get('2', '') for item in cell['1'] if isinstance(item, dict))
    if '4' in cell:
        try:
            return datetime.fromtimestamp(int(cell['4']) / 1000, BEIJING).date().isoformat()
        except (TypeError, ValueError, OSError, OverflowError):
            return str(cell['4'])
    if '8' in cell:
        return [
            {'text': item.get('2') or item.get('3', ''), 'url': item.get('3', '')}
            for item in cell['8'] if isinstance(item, dict)
        ]
    for key in ('9', '17'):
        if key in cell:
            values = cell[key]
            if isinstance(values, list):
                return '、'.join(str(options.get(i, i)) for i in values)
            return str(values)
    return json.dumps(cell, ensure_ascii=False)


def parse_records(rec_elem, fields):
    records = []
    for rid, row in rec_elem['c']['2']['1'].items():
        values = {}
        for fid, cell in row.get('1', {}).items():
            field = fields.get(fid, {})
            values[field.get('name', fid)] = parse_cell(cell, field.get('options', {}))
        records.append({'id': rid, 'v': values})
    return records


def process_tab(tab, title):
    sheet = extract_smartsheet(fetch_opendoc(tab))[0]
    fields = parse_fields(sheet[0])
    records = parse_records(sheet[1], fields)
    if not any(row['v'].get('公司名称') and row['v'].get('更新日期') for row in records):
        raise ValueError(f'{title} 无有效记录，保留上次数据')
    print(f'[fetch] {title} {len(records)} 条')
    return {'tab': tab, 'title': title, 'fields': fields, 'records': records}


def first_link(value):
    if isinstance(value, list) and value and isinstance(value[0], dict):
        return value[0].get('url', '')
    return value if isinstance(value, str) else ''


def daily_report(data, today):
    records = data['tabs'][0]['records']
    report_date = date.fromisoformat(today)
    cohort = (report_date.year + 1) % 100
    start = (report_date - timedelta(days=6)).isoformat()
    by_date = {}
    for row in records:
        values = row['v']
        day = values.get('更新日期') or ''
        if start <= day <= today:
            by_date.setdefault(day, []).append(values)
    for group in by_date.values():
        group.sort(key=lambda v: v.get('公司名称', ''))

    new = by_date.get(today, [])
    lines = [
        f'# 🚀 {cohort:02d}届秋招日报 · {today}', '',
        f'> 数据来源：{data.get("docTitle", "秋招信息汇总")}（腾讯文档）· 数据更新时间 {data["generatedAt"]} · 共 {len(records)} 家公司', '',
        f'## 🆕 今日新开（{len(new)} 家）', '',
    ]
    if not new:
        lines.extend(['今日暂无新开公司。', ''])
    for v in new:
        url = first_link(v.get('投递链接'))
        pub_url = first_link(v.get('官方公告'))
        lines.append(f'### {v.get("公司名称", "")} · {v.get("批次", "")}')
        lines.append(f'- 🎯 岗位：{v.get("招聘岗位", "—")}')
        lines.append(f'- 📍 地点：{v.get("工作地点", "—")}　🏭 行业：{v.get("行业", "—")}')
        lines.append(f'- ⏰ 截止：{v.get("招聘截止日期", "—")}')
        if v.get('内推码'):
            lines.append(f'- 🎁 内推码：{v["内推码"]}')
        if url:
            lines.append(f'- 🔗 投递：{url}')
        if pub_url:
            lines.append(f'- 📄 公告：{pub_url}')
        lines.append('')

    total = sum(map(len, by_date.values()))
    lines.extend([f'## 📅 近7天新开（{total} 家）', ''])
    for day in sorted(by_date, reverse=True):
        lines.append(f'### {day}（{len(by_date[day])} 家）')
        for v in by_date[day]:
            url = first_link(v.get('投递链接'))
            code = f'　🎁 {v["内推码"]}' if v.get('内推码') else ''
            lines.append(f'- **{v.get("公司名称", "")}**（{v.get("批次", "")}）：{v.get("招聘岗位", "")[:50]}{code}')
            if url:
                lines.append(f'  - 🔗 {url}')
        lines.append('')
    return '\n'.join(lines)


def write_if_changed(path, text):
    if not path.exists() or path.read_text(encoding='utf-8') != text:
        write_text(path, text)


def main(*, skip_deepseek=False):
    # 两个标签页共用一个文件，全部解析成功才允许发布。
    tabs = [process_tab(tab, title) for tab, title in TABS]
    now = timestamp()
    data = write_js(OUT_DIR / 'data.js', 'QIUZHAO_DATA', {
        'generatedAt': now, 'docTitle': '27届秋招信息汇总', 'tabs': tabs,
    })
    snapshot = OUT_DIR / '.tmp' / 'latest_data.json'
    write_if_changed(snapshot, json.dumps(data, ensure_ascii=False, indent=1))
    write_if_changed(OUT_DIR / '秋招日报.md', daily_report(data, now[:10]))

    optional = [fetch_sheet2]
    if not skip_deepseek:
        optional.append(fetch_deepseek)
    for source in optional:
        try:
            source.main()
        except Exception as exc:
            print(f'[warn] {source.__name__} 更新失败，保留上次数据：{exc}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--skip-deepseek', action='store_true', help='由独立步骤更新 DeepSeek')
    main(**vars(parser.parse_args()))
