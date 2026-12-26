"""各数据源共用的时间、输出目录和原子文件写入。"""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile

OUT_DIR = Path(os.environ.get('QIUZHAO_OUT_DIR') or Path(__file__).resolve().parent)
BEIJING = timezone(timedelta(hours=8))


def timestamp():
    return datetime.now(BEIJING).strftime('%Y-%m-%d %H:%M:%S')


def write_text(path, text):
    """在同一文件系统中写好再替换，避免刷新时读到半个 JS 文件。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = NamedTemporaryFile(dir=path.parent, mode='w', encoding='utf-8', newline='\n',
                             delete=False)
    try:
        with tmp:
            tmp.write(text)
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def write_js(path, variable, payload):
    """保留内容不变时的 generatedAt，避免每次轮询都触发 Pages 重建。"""
    prefix = f'window.{variable} = '
    try:
        source = path.read_text(encoding='utf-8').strip()
        if source.startswith(prefix) and source.endswith(';'):
            old = json.loads(source[len(prefix):-1])
            if (isinstance(old, dict) and old.get('generatedAt')
                    and old == {**payload, 'generatedAt': old['generatedAt']}):
                print(f'[skip] {path.name} 内容无变化')
                return old
    except (FileNotFoundError, ValueError):
        pass  # 初次生成或上一次文件已损坏

    data = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
    write_text(path, f'{prefix}{data};\n')
    print(f'[ok] {path.name} 已更新')
    return payload
