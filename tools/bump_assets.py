#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""随心流 Flowin · 资源指纹与离线清单工具（借鉴 SAT-Math tools/bump_assets.py）

用法:
  python3 tools/bump_assets.py                 # 按版本号重写 index.html 引用 + 生成 offline-manifest.json + 更新 sw.js 缓存版本
  python3 tools/bump_assets.py --check         # 只校验不写入：index 引用带版本、离线清单覆盖所有静态资源、缓存版本一致
  python3 tools/bump_assets.py --version 2.0.1 # 指定版本

做的事:
  1. index.html 里 css/*.css 与 js/**/*.js 引用统一追加 ?v=<version>（已带 ?v= 的先去掉再写）
  2. 生成 offline-manifest.json：{ version, generatedAt, assets: [...] }
  3. sw.js 中 CACHE_VERSION 更新为 flowin-v<version>
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INDEX = os.path.join(ROOT, 'index.html')
SW = os.path.join(ROOT, 'sw.js')
MANIFEST = os.path.join(ROOT, 'offline-manifest.json')

STATIC_EXTS = ('.css', '.js')
EXTRA_ASSETS = ['index.html', 'offline.html', 'manifest.webmanifest', 'assets/logo.png', '.nojekyll']


def read(p):
    with open(p, 'r', encoding='utf-8') as f:
        return f.read()


def write(p, s):
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(s)


def version_from_sw():
    try:
        s = read(SW)
    except OSError:
        return None
    m = re.search(r"CACHE_VERSION\s*=\s*'flowin-v([0-9][^']*)'", s)
    return m.group(1) if m else None


def list_assets():
    out = []
    for base in ('css', 'js', 'assets'):
        d = os.path.join(ROOT, base)
        if not os.path.isdir(d):
            continue
        for dirpath, _dirs, files in os.walk(d):
            for fn in sorted(files):
                if fn.startswith('.'):
                    continue
                rel = os.path.relpath(os.path.join(dirpath, fn), ROOT).replace(os.sep, '/')
                out.append(rel)
    out.extend(EXTRA_ASSETS)
    seen, result = set(), []
    for a in out:
        a = a.replace('\\', '/')
        if a in seen:
            continue
        if not os.path.exists(os.path.join(ROOT, a)):
            continue
        seen.add(a)
        result.append(a)
    # 入口优先
    priority = ['index.html', 'offline.html', 'manifest.webmanifest']
    result.sort(key=lambda p: (priority.index(p) if p in priority else 99, p))
    return result


REF_RE = re.compile(r'((?:href|src)=")((?:css|js)/[^"?#]+)(?:\?v=[^"#]*)?(")')


def rewrite_index(html, version):
    def repl(m):
        return m.group(1) + m.group(2) + '?v=' + version + m.group(3)
    return REF_RE.sub(repl, html)


def check(version):
    problems = []
    html = read(INDEX)
    refs = re.findall(r'(?:href|src)="((?:css|js)/[^"?#]+)(?:\?v=([^"#]+))?"', html)
    for path, ver in refs:
        if ver is None:
            problems.append('index.html 引用缺少版本号: ' + path)
        elif ver != version:
            problems.append('index.html 引用版本不一致: %s (v=%s, want %s)' % (path, ver, version))
        if not os.path.exists(os.path.join(ROOT, path)):
            problems.append('index.html 引用的文件不存在: ' + path)
    referenced = {p for p, _ in refs}
    for p in list_assets():
        if p.startswith(('css/', 'js/')) and p not in referenced:
            problems.append('静态资源未被 index.html 引用: ' + p)
    try:
        man = json.loads(read(MANIFEST))
    except Exception as e:  # noqa
        problems.append('offline-manifest.json 无法解析: %s' % e)
        man = {}
    if man:
        if str(man.get('version')) != str(version):
            problems.append('offline-manifest.json version=%s 与预期 %s 不一致' % (man.get('version'), version))
        assets = set(man.get('assets') or [])
        for p in list_assets():
            if p not in assets:
                problems.append('offline-manifest.json 缺少资源: ' + p)
        for p in assets:
            if not os.path.exists(os.path.join(ROOT, p)):
                problems.append('offline-manifest.json 列出不存在的资源: ' + p)
    sw = read(SW)
    if ("'flowin-v" + version + "'") not in sw:
        problems.append('sw.js CACHE_VERSION 不是 flowin-v' + version)
    return problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--version', default=None)
    ap.add_argument('--check', action='store_true')
    args = ap.parse_args()

    version = args.version or version_from_sw()
    if not version:
        print('无法确定版本：请传 --version', file=sys.stderr)
        return 2

    if args.check:
        problems = check(version)
        if problems:
            print('资源校验失败（%d 项）：' % len(problems))
            for p in problems:
                print(' - ' + p)
            return 1
        print('资源校验通过：版本 %s，%d 个资源' % (version, len(list_assets())))
        return 0

    html = read(INDEX)
    new_html = rewrite_index(html, version)
    if new_html != html:
        write(INDEX, new_html)
        print('index.html 引用版本 → ?v=%s' % version)

    sw = read(SW)
    new_sw = re.sub(r"CACHE_VERSION\s*=\s*'flowin-v[^']*'", "CACHE_VERSION = 'flowin-v%s'" % version, sw)
    if new_sw != sw:
        write(SW, new_sw)
        print('sw.js CACHE_VERSION → flowin-v%s' % version)

    assets = list_assets()
    now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    man = {
        'app': 'Flowin',
        'version': version,
        'generatedAt': now,
        'assets': assets,
    }
    write(MANIFEST, json.dumps(man, ensure_ascii=False, indent=2) + '\n')
    digest = hashlib.sha256(read(MANIFEST).encode('utf-8')).hexdigest()[:12]
    print('offline-manifest.json 已生成：%d 个资源，sha256=%s' % (len(assets), digest))
    problems = check(version)
    if problems:
        print('警告：')
        for p in problems:
            print(' - ' + p)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())