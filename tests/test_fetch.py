"""纯离线测试。所有生成文件都写入临时目录。"""
import base64
import html
import io
import json
import os
import unittest
import zlib
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import fetch_common
import fetch_data
import fetch_deepseek
import fetch_offershow
import fetch_sheet2


def smart_sheet(rows):
    fields = {
        'name': {'30': '公司名称'}, 'date': {'30': '更新日期', '31': 4},
        'batch': {'30': '批次', '31': 17, '17': {'3': [{'1': 'a', '2': '秋招'}]}},
        'sector': {'30': '行业', '31': 9, '9': {'2': [{'1': 'b', '2': '软件'}]}},
        'apply': {'30': '投递链接', '31': 8},
    }
    sheet = [[{'c': {'3': {'3': fields}}}, {'c': {'2': {'1': rows}}}]]
    text = [{'smartsheet': json.dumps(sheet)}]
    data = {'clientVars': {'collab_client_vars': {'initialAttributedText': {'text': text}}}}
    inner = json.dumps(html.escape(json.dumps(data)))
    return io.BytesIO(f'clientVarsCallback({inner});'.encode())


def sheet_cell(text):
    def field(value):
        n = len(value)
        length = bytes([n]) if n < 128 else bytes([n % 128 + 128, n // 128])
        return b'\x0a' + length + value
    return field(field(text.encode()))


class FetchTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        for module in (fetch_data, fetch_sheet2, fetch_offershow, fetch_deepseek):
            self.start(patch.object(module, 'OUT_DIR', self.out))
        self.start(patch.dict(os.environ, {'QIUZHAO_OUT_DIR': tmp.name}, clear=True))
        self.http = self.start(patch('urllib.request.urlopen', side_effect=AssertionError('禁止联网')))

    def start(self, mock):
        self.addCleanup(mock.stop)
        return mock.start()

    def read_js(self, name, variable):
        source = (self.out / name).read_text(encoding='utf-8').strip()
        self.assertTrue(source.startswith(f'window.{variable} = '))
        return json.loads(source.split(' = ', 1)[1].removesuffix(';'))

    def test_unchanged_payload_preserves_old_format_and_timestamp(self):
        file = self.out / 'data.js'
        original = 'window.X = {"items": [1], "generatedAt": "before"};\n'
        file.write_text(original, encoding='utf-8')
        with patch('fetch_common.os.replace') as replace:
            result = fetch_common.write_js(file, 'X', {'generatedAt': 'after', 'items': [1]})
            replace.assert_not_called()
            self.assertEqual(result['generatedAt'], 'before')
        self.assertEqual(file.read_text(encoding='utf-8'), original)

    def test_atomic_write_failure_retains_original_and_removes_temporary_file(self):
        file = self.out / 'data.js'
        file.write_text('old', encoding='utf-8')
        with patch('fetch_common.os.replace', side_effect=OSError), self.assertRaises(OSError):
            fetch_common.write_text(file, 'new')
        self.assertEqual(file.read_text(encoding='utf-8'), 'old')
        self.assertEqual(list(self.out.iterdir()), [file])

    def test_smart_sheet_columns_dates_and_optional_sources(self):
        rows = {'r1': {'1': {
            'name': {'1': [{'2': '示例公司'}]}, 'date': {'4': 57600000},
            'batch': {'17': ['a']}, 'sector': {'9': ['b', '未知']},
            'apply': {'8': [{'3': 'https://example.org'}]},
        }}}
        self.http.side_effect = [smart_sheet(rows), smart_sheet(rows)]
        self.start(patch('fetch_data.timestamp', return_value='1970-01-02 12:00:00'))
        self.start(patch('fetch_sheet2.main', side_effect=ValueError('可选源失败')))
        deepseek = self.start(patch('fetch_deepseek.main'))
        fetch_data.main(skip_deepseek=True)
        deepseek.assert_not_called()
        data = self.read_js('data.js', 'QIUZHAO_DATA')
        self.assertEqual([tab['tab'] for tab in data['tabs']], ['tvVDZj', 'tTNjGc'])
        values = data['tabs'][0]['records'][0]['v']
        self.assertEqual(values['更新日期'], '1970-01-02')  # UTC 16:00 为北京时间次日零点
        self.assertEqual(values['批次'], '秋招')
        self.assertEqual(values['行业'], '软件、未知')
        self.assertEqual(values['投递链接'][0]['text'], 'https://example.org')
        self.assertIn('今日新开（1 家）', (self.out / '秋招日报.md').read_text(encoding='utf-8'))

    def test_empty_second_tab_does_not_overwrite_data(self):
        path = self.out / 'data.js'
        path.write_text('previous', encoding='utf-8')
        rows = {'r1': {'1': {'name': {'1': [{'2': '示例'}]}, 'date': {'4': 0}}}}
        self.http.side_effect = [smart_sheet(rows), smart_sheet({})]
        with self.assertRaises(ValueError):
            fetch_data.main()
        self.assertEqual(path.read_text(encoding='utf-8'), 'previous')

    def test_report_counts_seven_calendar_days_including_today(self):
        records = [{'v': {'公司名称': str(day), '更新日期': f'2026-01-{day:02}'}} for day in range(1, 10)]
        data = {'generatedAt': '2026-01-07 23:50:00', 'tabs': [{'records': records}]}
        report = fetch_data.daily_report(data, '2026-01-08')
        self.assertIn('今日新开（1 家）', report)
        self.assertIn('近7天新开（7 家）', report)
        self.assertIn('### 2026-01-02', report)
        self.assertNotIn('### 2026-01-01', report)
        self.assertNotIn('### 2026-01-09', report)

    def test_report_cohort_follows_report_date_without_relabeling_the_source(self):
        data = {'generatedAt': '2026-12-31 22:30:00', 'docTitle': '27届秋招信息汇总', 'tabs': [{'records': []}]}
        for today, label in [('2026-12-31', '27'), ('2027-01-01', '28'), ('2099-01-01', '00')]:
            with self.subTest(today=today):
                report = fetch_data.daily_report(data, today)
                self.assertTrue(report.startswith(f'# 🚀 {label}届秋招日报 · {today}'))
                self.assertIn('数据来源：27届秋招信息汇总', report)

    def test_unchanged_feed_rolls_daily_report_only_at_midnight(self):
        tab = {'records': [{'v': {'公司名称': '示例', '更新日期': '2026-02-01'}}]}
        self.start(patch('fetch_data.process_tab', return_value=tab))
        self.start(patch('fetch_sheet2.main'))
        self.start(patch('fetch_data.timestamp', side_effect=[
            '2026-02-01 23:00:00', '2026-02-01 23:30:00', '2026-02-02 00:00:00',
        ]))
        fetch_data.main(skip_deepseek=True)
        with patch('fetch_common.os.replace', wraps=os.replace) as replace:
            fetch_data.main(skip_deepseek=True)
            replace.assert_not_called()
            fetch_data.main(skip_deepseek=True)
            replace.assert_called_once()
            self.assertEqual(replace.call_args.args[1], self.out / '秋招日报.md')
        self.assertIn('今日新开（0 家）', (self.out / '秋招日报.md').read_text(encoding='utf-8'))

    def test_sheet2_binary_parsing_and_column_order(self):
        cells = ['序号', '内推码/备注', '示例科技', '软件工程师' * 12, '北京 深圳', '2026.9.1',
                 '2026/10/1', 'https://example.org/news', 'https://example.org/apply']
        raw = b''.join(map(sheet_cell, cells)) + b'\x0a\x80'
        text = [{'related_sheet': base64.b64encode(zlib.compress(raw)).decode()}]
        self.http.side_effect = [io.BytesIO(json.dumps({'data': {'initialAttributedText': {'text': text}}}).encode())]
        classify = self.start(patch('fetch_sheet2.classify', wraps=fetch_sheet2.classify))
        fetch_sheet2.main()
        self.assertEqual(classify.call_count, len(cells) - 2)
        result = self.read_js('data_source2.js', 'SOURCE2_DATA')
        self.assertEqual(result['count'], 1)
        item = result['records'][0]
        self.assertEqual(tuple(item), fetch_sheet2.COLUMNS)
        self.assertEqual(item['工作地点'], '北京 深圳')
        self.assertEqual((item['更新日期'], item['截止日期']), ('2026-09-01', '2026-10-01'))
        self.assertEqual(item['投递方式'], 'https://example.org/apply')

    def test_offershow_first_seen_order_and_failed_page(self):
        salary = {'id': '001'}
        responses = [[salary], [salary, {'id': '002'}], []] + [[{'topic_id': 3}]] * 4
        pages = self.start(patch('fetch_offershow.fetch_page', side_effect=responses))
        fetch_offershow.main()
        expected = self.read_js('offershow_data.js', 'OFFERSHOW_DATA')
        self.assertEqual([item['hot_type'] for item in expected['list']], [1, 2])
        self.assertEqual(expected['jobsTotal'], 1)
        self.assertNotIn('hot_type', salary)
        pages.side_effect = responses[:-1] + [RuntimeError('failed')]
        with self.assertRaises(RuntimeError):
            fetch_offershow.main()
        self.assertEqual(self.read_js('offershow_data.js', 'OFFERSHOW_DATA'), expected)

    @patch('fetch_offershow.time.sleep')
    def test_offershow_bad_page_is_retried(self, sleep):
        self.http.side_effect = [
            io.BytesIO(b'{"result":0}'),
            io.BytesIO(b'{"result":1,"data":{"list":[{"id":42}]}}'),
        ]
        rows = fetch_offershow.fetch_page(fetch_offershow.API, {'hot_type': 1}, 'list')
        self.assertEqual(rows, [{'id': 42}])
        sleep.assert_called_once()

    def test_deepseek_opt_in_and_error_handling(self):
        os.environ['DEEPSEEK_API_KEY'] = 'example-key'
        fetch_deepseek.main()
        self.http.assert_not_called()
        self.assertFalse(self.read_js('deepseek_usage.js', 'DEEPSEEK_USAGE')['configured'])
        os.environ.update(DEEPSEEK_ENABLED='1', DEEPSEEK_TOTAL_AMOUNT='100')
        self.http.side_effect = [io.BytesIO(b'{"balance_infos":[{"total_balance":"86.25"}]}'),
                                 OSError('example-key')]
        fetch_deepseek.main()
        result = self.read_js('deepseek_usage.js', 'DEEPSEEK_USAGE')
        self.assertEqual(result['used'], 13.75)
        with self.assertRaises(RuntimeError) as error:
            fetch_deepseek.main()
        self.assertNotIn('example-key', str(error.exception))
        self.assertEqual(self.read_js('deepseek_usage.js', 'DEEPSEEK_USAGE'), result)
        self.assertFalse((self.out / 'deepseek_config.json').exists())


if __name__ == '__main__':
    unittest.main()
