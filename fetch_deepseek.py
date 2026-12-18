#!/usr/bin/env python3
"""仅在明确启用时更新 DeepSeek 余额。输出文件会随网页公开。"""
import json
import math
import os
import urllib.request

from fetch_common import OUT_DIR, timestamp, write_js, write_text

BALANCE_API = 'https://api.deepseek.com/user/balance'


def fetch_balance(api_key):
    request = urllib.request.Request(BALANCE_API, headers={
        'Authorization': 'Bearer ' + api_key,
        'Accept': 'application/json',
    })
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)
    except (OSError, ValueError):
        # 错误正文可能含账户信息，不应写进公开文件或 Actions 日志。
        raise RuntimeError('DeepSeek 获取余额失败，保留上次数据') from None


def balance_details(data, cfg):
    infos = data.get('balance_infos')
    if not infos or 'total_balance' not in infos[0]:
        raise ValueError('DeepSeek 未返回余额，保留上次数据')
    first = infos[0]
    remaining = float(first['total_balance'])
    granted = float(first.get('granted_balance', 0))
    topped = float(first.get('topped_up_balance', 0))

    # 环境变量 > 本地配置 > 本地持久化的首次余额。
    configured = os.environ.get('DEEPSEEK_TOTAL_AMOUNT', '').strip() or cfg.get('total_amount')
    total = float(configured or cfg.get('_baseline_total') or (granted + topped) or remaining)
    if not all(map(math.isfinite, (remaining, granted, topped, total))):
        raise ValueError('DeepSeek 余额格式无效，保留上次数据')
    if not configured and cfg.get('_baseline_total') is None and not os.environ.get('QIUZHAO_OUT_DIR'):
        cfg['_baseline_total'] = total
        write_text(OUT_DIR / 'deepseek_config.json', json.dumps(cfg, ensure_ascii=False, indent=2))

    used = max(0.0, round(total - remaining, 4))
    return {
        'configured': True, 'error': '',
        'total': round(total, 2),
        'remaining': round(remaining, 2),
        'used': used,
        'percent': round(used / total * 100, 1) if total > 0 else 0,
        'currency': first.get('currency', 'CNY'),
        'is_available': data.get('is_available', False),
        'total_set': bool(configured),
        'granted': round(granted, 2),
        'topped_up': round(topped, 2),
    }


def main():
    config = OUT_DIR / 'deepseek_config.json'
    cfg = json.loads(config.read_text(encoding='utf-8')) if config.exists() else {}
    key = os.environ.get('DEEPSEEK_API_KEY', '').strip() or cfg.get('api_key', '')
    flag = os.environ.get('DEEPSEEK_ENABLED', '').strip()
    enabled = flag == '1' if flag else cfg.get('enabled') is True
    if enabled and key:
        details = balance_details(fetch_balance(key), cfg)
    else:
        details = {
            'configured': False,
            'error': '未配置 API Key（环境变量 DEEPSEEK_API_KEY 或 deepseek_config.json）',
            'total': None, 'remaining': None, 'used': None, 'percent': 0,
            'currency': 'CNY', 'is_available': False, 'total_set': False,
        }
    write_js(OUT_DIR / 'deepseek_usage.js', 'DEEPSEEK_USAGE', {
        'generatedAt': timestamp(), **details,
    })


if __name__ == '__main__':
    main()
