#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""数据源2抓取：2027届校招信息汇总表（腾讯文档普通表格 /sheet/）
接口（匿名）: https://docs.qq.com/dop-api/get/sheet?padId=300000000$ACqttWrwdxqJ&subId=986nx3
数据 = base64(zlib(protobuf))，文本 cell = 0x0a <len> 0x0a <len> <utf8>（外层 len = l1 + varint字节 + 1）
输出: data_source2.js (window.SOURCE2_DATA = {generatedAt, count, records:[...]})
"""
import base64
import json
import re
import urllib.request
import zlib

from fetch_common import OUT_DIR, timestamp, write_js

PAD = '300000000%24ACqttWrwdxqJ'
SUBID = '986nx3'
DOC_URL = 'https://docs.qq.com/sheet/DQUNxdHRXcndkeHFK?tab=986nx3'
BASE = 'https://docs.qq.com/dop-api/get/sheet?padId=%s&subId=%s&startrow=0&endrow=4443&outformat=1&normal=1&nowb=1' % (PAD, SUBID)

# 这是共享文本的启发式归列，缺失的链接和日期不从其他公司推断。
DATE_RE = re.compile(r'^\d{4}[./]\d{1,2}[./]\d{1,2}')
STATUS_W = ['招聘中', '已截止', '暂停', '暂缓', '停止', '结束', '进行中', '未开始', '网申']
NATURE_W = ['民营企业', '国有企业', '中央企业', '央国企', '央企', '国企', '外企', '合资企业',
            '上市公司', '事业单位', '民营', '国有', '合资', '私营', '民企', '集体', '股份制']
OBJ_W = ['本科', '硕士', '博士', '大专', '留学生', '全日制']
CITY_W = ['北京', '上海', '广州', '深圳', '杭州', '成都', '武汉', '南京', '苏州', '天津', '西安', '合肥',
          '长沙', '重庆', '青岛', '大连', '厦门', '福州', '郑州', '济南', '无锡', '宁波', '东莞', '佛山',
          '珠海', '嘉兴', '洛阳', '烟台', '莱阳', '格尔木', '永康', '武义', '蓬溪', '黄石', '常州', '淮安',
          '横琴', '金华', '沈阳', '长春', '潍坊', '临沂', '徐州', '温州', '绍兴', '南通', '泉州', '南昌',
          '贵阳', '昆明', '兰州', '太原', '石家庄', '南宁', '呼和浩特', '哈尔滨', '海外', '全国',
          '凯里', '萍乡', '新加坡', '防城港', '漳州', '威海', '湘潭', '泰州', '江门', '绵阳', '横峰', '弋阳',
          '赣州', '莱芜', '枣庄', '济宁', '菏泽', '义乌', '余姚', '慈溪', '昆山', '常熟', '张家港', '江阴',
          '宜兴', '太仓', '海宁', '桐乡', '德清', '安吉', '临海', '温岭', '乐清', '瑞安', '湛江', '惠州',
          '中山', '肇庆', '汕头', '揭阳', '柳州', '桂林', '北海', '三亚', '海口', '西宁', '银川',
          '乌鲁木齐', '拉萨', '吉林', '南阳', '新乡', '安阳', '襄阳', '宜昌', '荆州', '株洲',
          '芜湖', '马鞍山', '安庆', '阜阳', '滁州', '连云港', '盐城', '扬州', '镇江', '泰兴',
          '莆田', '龙岩', '三明', '南平', '宁德', '台州', '湖州', '丽水', '衢州',
          '舟山', '诸暨', '上虞', '嵊州', '永嘉', '平阳', '苍南', '云南', '贵州', '陕西', '山西',
          '甘肃', '青海', '内蒙古', '黑龙江', '福建', '广西', '新疆', '宁夏', '海南', '四川', '重庆']
POST_TAIL = ['工程师', '管培生', '培训生', '专员', '助理', '顾问', '技师', '设计师', '造价师',
             '会计师', '经理', '主管', '督导', '店长', '教员', '讲师', '研究员', '技术员', '分析师',
             '采购员', '销售员', '操作员', '作业员', '储备干部', '管理培训生']
ORG_TAIL = ('科技', '公司', '集团', '电子', '通信', '软件', '网络', '技术', '信息', '股份', '大学',
            '学院', '研究院', '研究所', '设计院', '有限', '控股', '银行', '证券', '保险', '基金',
            '汽车', '电力', '能源', '光电', '材料', '生物', '医药', '环境', '航空', '工业', '建筑',
            '机器人', '半导体', '数据', '数字', '智能', '激光', '矿业', '铁路', '工程局',
            '规划院', '广电', '传媒', '实业', '发展', '中心', '总行', '分行', '事务所', '联盟')


def fetch():
    req = urllib.request.Request(BASE, headers={
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': DOC_URL,
    })
    with urllib.request.urlopen(req, timeout=60) as response:
        return json.load(response)


def read_length(raw, pos):
    """读一个 protobuf 长度，返回字段内容的起止位置；截断时返回 None。"""
    length = 0
    for i in range(5):
        if pos >= len(raw):
            break
        byte = raw[pos]
        pos += 1
        length |= (byte & 0x7f) << (7 * i)
        if byte < 0x80:
            if pos + length <= len(raw):
                return pos, pos + length
            break
    return None


def extract_text_cells(raw, start):
    cells = []
    pos = start
    while (tag := raw.find(b'\x0a', pos)) != -1:
        outer = read_length(raw, tag + 1)
        if not outer:
            pos = tag + 1
            continue
        inner, pos = outer
        if inner == pos or raw[inner] != 0x0a:
            continue
        text = read_length(raw, inner + 1)
        if not text or text[1] != pos or text[0] == pos:
            continue
        try:
            cells.append(raw[text[0]:pos].decode('utf-8'))
        except UnicodeDecodeError:
            continue  # 非文本字段
    return cells


def is_org_name(t):
    if len(t) > 20:
        return False
    return t.endswith(ORG_TAIL) or '有限公司' in t


def classify(cell):
    t = cell.strip()
    if not t:
        return 'empty'
    if t == '\\' or t.startswith('http'):
        return 'url'
    if DATE_RE.match(t):
        return 'date'
    if re.match(r'^\d+$', t):
        return 'num'
    if len(t) <= 8 and any(s in t for s in STATUS_W):
        return 'status'
    if '招满即止' in t or t == '尽快' or '长期' in t or t == '随时':
        return 'deadline'
    if len(t) <= 8 and any(t.startswith(b) for b in ['秋招', '春招', '暑期', '日常', '提前批', '补录', '校招']):
        return 'batch'
    if re.match(r'^[（(]?\d{4}[）)]?$', t):
        return 'batch'
    if len(t) <= 16 and any(n in t for n in NATURE_W):
        return 'nature'
    if any(o in t for o in OBJ_W) or re.match(r'^20\d{2}/\d{4}届', t) or re.match(r'^\d{2,4}届', t):
        if len(t) <= 24 and not any(p in t for p in POST_TAIL):
            return 'obj'
    if len(t) <= 50 and re.match(r'^[\u4e00-\u9fff ]+$', t):
        hits = [c for c in CITY_W if c in t]
        if len(hits) >= 2 or (t in CITY_W) or (' ' in t and len(hits) >= 1 and not any(p in t for p in POST_TAIL)):
            return 'loc'
    if 4 <= len(t) <= 60 and any(p in t for p in POST_TAIL) and not is_org_name(t):
        return 'post'
    if '/' in t and len(t) > 6:
        return 'industry'
    if len(t) >= 14:
        return 'post'
    return 'name'


def norm_date(s):
    """2026.09.08 / 2026/09/08 -> 2026-09-08；招满即止 等原样"""
    m = re.match(r'^(\d{4})[./](\d{1,2})[./](\d{1,2})', s.strip())
    if m:
        return '%s-%02d-%02d' % (m.group(1), int(m.group(2)), int(m.group(3)))
    return s.strip()


COLUMNS = ('公司名称', '招聘岗位', '工作地点', '行业', '企业性质', '批次', '招聘对象',
           '更新日期', '截止日期', '网申状态', '官方公告', '投递方式', '内推码')
FIRST_VALUE = {
    'nature': '企业性质', 'batch': '批次', 'obj': '招聘对象',
    'deadline': '截止日期', 'status': '网申状态',
}


def split_rows(data_cells):
    """每个单元格只分类一次，保留分类结果供归列使用。"""
    row = []
    for cell in data_cells:
        kind = classify(cell)
        if kind == 'name' and row and (len(row) >= 2 or row[-1][0] in {'status', 'deadline', 'url', 'date'}):
            yield row
            row = []
        row.append((kind, cell))
    if row:
        yield row


def build_records(data_cells):
    records = []
    for row in split_rows(data_cells):
        name = row[0][1].strip()
        if not name or len(name) > 30:
            continue
        rec = dict.fromkeys(COLUMNS, '')
        rec['公司名称'] = name
        posts, locs, dates, urls, extras = [], [], [], [], []
        for kind, cell in row[1:]:
            if kind in FIRST_VALUE:
                field = FIRST_VALUE[kind]
                if not rec[field]:
                    rec[field] = cell.strip() if kind == 'deadline' else cell
            elif kind == 'industry' and not rec['行业']:
                rec['行业'] = cell
            elif kind in ('post', 'industry'):
                posts.append(cell)
            elif kind == 'loc':
                locs.append(cell)
            elif kind == 'date':
                dates.append(cell)
            elif kind == 'url':
                urls.append(cell)
            elif kind != 'num' and cell.strip():
                extras.append(cell)
        rec['招聘岗位'] = ' '.join(posts)
        rec['工作地点'] = ' '.join(locs)
        rec['内推码'] = ' '.join(extras)
        for field, value in zip(('更新日期', '截止日期'), dates):
            rec[field] = norm_date(value)
        for field, value in zip(('官方公告', '投递方式'), urls):
            rec[field] = value
        records.append(rec)
    return records


def main():
    d = fetch()
    rs = d['data']['initialAttributedText']['text'][0]['related_sheet']
    raw = zlib.decompress(base64.b64decode(rs))
    idx = raw.find('序号'.encode('utf-8'))
    cells = extract_text_cells(raw, max(0, idx - 20))
    if '内推码/备注' in cells:
        cells = cells[cells.index('内推码/备注') + 1:]
    records = build_records(cells)
    if not any(r['招聘岗位'] for r in records):
        raise ValueError('数据源 2 未解析到岗位，保留上次数据')
    write_js(OUT_DIR / 'data_source2.js', 'SOURCE2_DATA', {
        'generatedAt': timestamp(), 'count': len(records), 'records': records,
    })


if __name__ == '__main__':
    main()
