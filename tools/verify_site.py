#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""随心流 Flowin · 站点校验工具（借鉴 SAT-Math verify_site.mjs，纯标准库）

本地校验（默认）:
  python3 tools/verify_site.py
  - 检查 index.html / css / js / manifest / sw / offline 文件齐全
  - 检查 index.html 引用的脚本与样式全部存在，且引用顺序满足依赖（config 在 store 前，store 在 pages 前，pages 在 app 前）
  - 用 node --check 检查所有 js 语法（node 不存在时跳过）
  - 检查 tools/bump_assets.py --check 通过

线上校验（--remote）:
  python3 tools/verify_site.py --remote --base https://phil0215.github.io/Flowin/
  - 逐个资源请求线上 URL（带时间戳绕缓存），与本地文件 SHA-256 比对
  - 失败会自动重试（等待 GitHub Pages 构建完成），最多 --retries 次
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_BASE = 'https://phil0215.github.io/Flowin/'


def read(p):
    with open(p, 'r', encoding='utf-8') as f:
        return f.read()


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for chunk in iter(lambda: f.read(65536), b''):
            h.update(chunk)
    return h.hexdigest()


def local_check():
    problems = []
    html = read(os.path.join(ROOT, 'index.html'))
    scripts = re.findall(r'<script\s+src="([^"]+)"', html)
    styles = re.findall(r'<link\s+rel="stylesheet"\s+href="([^"]+)"', html)
    for ref in scripts + styles:
        path = ref.split('?')[0]
        if not os.path.exists(os.path.join(ROOT, path)):
            problems.append('index.html 引用了不存在的文件: ' + path)

    def idx(name):
        for i, s in enumerate(scripts):
            if s.split('?')[0] == name:
                return i
        return -1

    must = ['js/data/config.js', 'js/core/store.js', 'js/components/ui.js', 'js/pages/focus.js', 'js/app.js']
    for m in must:
        if idx(m) < 0:
            problems.append('index.html 缺少脚本: ' + m)
    order = [
        ('js/data/config.js', 'js/core/store.js'),
        ('js/core/store.js', 'js/components/ui.js'),
        ('js/components/ui.js', 'js/pages/focus.js'),
        ('js/pages/focus.js', 'js/pages/clock.js'),
        ('js/pages/clock.js', 'js/app.js'),
        ('js/pages/settings.js', 'js/app.js'),
    ]
    for a, b in order:
        ia, ib = idx(a), idx(b)
        if ia >= 0 and ib >= 0 and ia > ib:
            problems.append('脚本顺序错误: %s 必须在 %s 之前' % (a, b))

    for rel in ('manifest.webmanifest', 'sw.js', 'offline.html', 'offline-manifest.json', 'assets/logo.png', '.nojekyll'):
        if not os.path.exists(os.path.join(ROOT, rel)):
            problems.append('缺少文件: ' + rel)

    try:
        json.loads(read(os.path.join(ROOT, 'manifest.webmanifest')))
        json.loads(read(os.path.join(ROOT, 'offline-manifest.json')))
    except Exception as e:  # noqa
        problems.append('JSON 解析失败: %s' % e)

    # node --check 语法检查
    node_exe = shutil.which('node')
    if node_exe:
        checked = 0
        for fp in [os.path.join(ROOT, 'sw.js')] + [os.path.join(dp, fn) for dp, _d, fs in os.walk(os.path.join(ROOT, 'js')) for fn in sorted(fs) if fn.endswith('.js')]:
            r = subprocess.run([node_exe, '--check', fp], capture_output=True, text=True)
            checked += 1
            if r.returncode != 0:
                tail = ' '.join((r.stderr or '').strip().splitlines()[-3:])
                problems.append('JS 语法错误 %s: %s' % (os.path.relpath(fp, ROOT), tail))
        print('（node --check 已检查 %d 个脚本）' % checked)
    else:
        print('（未找到 node，跳过 JS 语法检查）')

    # bump_assets --check
    r = subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'bump_assets.py'), '--check'], capture_output=True, text=True)
    if r.returncode != 0:
        problems.append('bump_assets --check 未通过: ' + (r.stdout or r.stderr).strip())

    return problems


def fetch(url, timeout=20):
    req = urllib.request.Request(url, headers={'User-Agent': 'FlowinVerify/2.0', 'Cache-Control': 'no-cache', 'Pragma': 'no-cache'})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read()


def remote_check(base, retries=8, only_html=False, extra_paths=None):
    base = base.rstrip('/') + '/'
    man = json.loads(read(os.path.join(ROOT, 'offline-manifest.json')))
    targets = list(man.get('assets') or [])
    targets = [t for t in targets if t not in ('.nojekyll',)]
    if only_html:
        targets = ['index.html']
    if extra_paths:
        targets = list(extra_paths)
    problems = []
    stamp = str(int(time.time()))
    for attempt in range(1, retries + 1):
        problems = []
        for rel in targets:
            local = os.path.join(ROOT, rel)
            if not os.path.exists(local):
                problems.append('本地不存在，无法比对: ' + rel)
                continue
            url = base + rel + '?t=' + stamp
            try:
                code, body = fetch(url)
            except Exception as e:  # noqa
                problems.append('%s 请求失败: %s' % (rel, e))
                continue
            if code != 200:
                problems.append('%s HTTP %s' % (rel, code))
                continue
            if hashlib.sha256(body).hexdigest() != sha256_file(local):
                problems.append('%s 内容与本地不一致（线上 %d B / 本地 %d B）' % (rel, len(body), os.path.getsize(local)))
        if not problems:
            print('线上校验通过：%s（%d 个资源与本地逐字节一致）' % (base, len(targets)))
            return []
        if attempt < retries:
            print('第 %d 次校验有 %d 项不一致，等待 8s 后重试（GitHub Pages 构建中）…' % (attempt, len(problems)))
            time.sleep(8)
    return problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--remote', action='store_true')
    ap.add_argument('--base', default=DEFAULT_BASE)
    ap.add_argument('--retries', type=int, default=8)
    ap.add_argument('--only-html', action='store_true')
    ap.add_argument('--paths', default='', help='只校验指定相对路径，逗号分隔')
    args = ap.parse_args()

    if args.remote:
        extra = [p.strip() for p in args.paths.split(',') if p.strip()] or None
        problems = remote_check(args.base, retries=args.retries, only_html=args.only_html, extra_paths=extra)
        if problems:
            print('线上校验失败（%d 项）：' % len(problems))
            for p in problems:
                print(' - ' + p)
            return 1
        return 0

    problems = local_check()
    if problems:
        print('本地校验失败（%d 项）：' % len(problems))
        for p in problems:
            print(' - ' + p)
        return 1
    man = json.loads(read(os.path.join(ROOT, 'offline-manifest.json')))
    files = 0
    for dirpath, _dirs, fs in os.walk(ROOT):
        if '.git' in dirpath.split(os.sep):
            continue
        files += len(fs)
    print('本地校验通过：版本 %s，离线清单 %d 个资源，仓库共 %d 个文件' % (man.get('version'), len(man.get('assets') or []), files))
    return 0


if __name__ == '__main__':
    sys.exit(main())