#!/usr/bin/env python3
"""根据公开接口生成 OfferShow 薪资榜和 955/WLB 公司榜。"""
import json
import time
import urllib.parse
import urllib.request

from fetch_common import OUT_DIR, timestamp, write_js

API = 'https://offershow.cn/offershow/uuid/get_top_salary_web'
HDRS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    'Referer': 'https://offershow.cn/',
    'appVersion': '2',
    'Content-Type': 'application/x-www-form-urlencoded',
}

WLB_API = 'https://offershow.cn/offershow/v5/search_wlb_955_web'
PAGE_SIZE = 50


def fetch_page(url, params, field, retries=3):
    request = urllib.request.Request(url, data=urllib.parse.urlencode(params).encode(), headers=HDRS)
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(request, timeout=12) as response:
                result = json.load(response)
            if not isinstance(result, dict) or result.get('result') != 1:
                raise ValueError('接口返回失败')
            items = result['data'][field]
            if not isinstance(items, list):
                raise ValueError('接口未返回列表')
            return items
        except (OSError, ValueError, KeyError, TypeError) as exc:
            if attempt == retries - 1:
                raise RuntimeError(f'OfferShow 请求失败 {params}，保留上次数据') from exc
            time.sleep(2)


def main():
    # 不修改原始响应，同一 ID 只保留排名最靠前的分类。
    salaries = {}
    for category in (1, 2, 3):
        params = {'hot_type': category, 'offset': 0, 'limit': PAGE_SIZE}
        for item in fetch_page(API, params, 'list'):
            if item.get('id') and item['id'] not in salaries:
                salaries[item['id']] = {**item, 'hot_type': category}

    jobs = {}
    for offset in range(0, 200, PAGE_SIZE):
        params = {'search_content': '', 'filter_type': '1', 'offset': offset, 'limit': PAGE_SIZE}
        for item in fetch_page(WLB_API, params, 'data'):
            if item.get('topic_id'):
                jobs.setdefault(item['topic_id'], item)
    if not salaries or not jobs:
        raise ValueError('OfferShow 薪资榜或公司榜为空，保留上次数据')

    write_js(OUT_DIR / 'offershow_data.js', 'OFFERSHOW_DATA', {
        'generatedAt': timestamp(),
        'total': len(salaries),
        'jobsTotal': len(jobs),
        'source': 'offershow.cn',
        'list': list(salaries.values()),
        'jobs': list(jobs.values()),
    })


if __name__ == '__main__':
    main()
