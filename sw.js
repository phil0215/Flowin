/* 随心流 Flowin · Service Worker
 * - install：读取 offline-manifest.json 预缓存全部静态资源（含页面 / 样式 / 脚本 / 图标）
 * - fetch：同源 GET 请求；页面导航走「网络优先 → 缓存 → offline.html」，静态资源走「缓存优先 → 网络并回填」
 * - activate：清理旧版本缓存并立即接管
 * 注意：本文件位于仓库根目录，scope 为 ./，可在 /Flowin/ 子路径下正常工作。
 */
'use strict';

var CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2';
var ASSET_MANIFEST = 'offline-manifest.json';
var FALLBACK_ASSETS = ['index.html', 'offline.html', 'manifest.webmanifest', 'assets/logo.png'];

function absUrls(list) {
  var base = self.registration.scope;
  return list.map(function (p) { return new URL(String(p).replace(/^\.?\//, ''), base).href; });
}

function delay(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

/* 单个资源失败重试一次，避免 GitHub Pages 偶发 503 让整包预缓存失败 */
function fetchAsset(url, tries) {
  return fetch(url, { cache: 'no-store' }).then(function (res) {
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res;
  }).catch(function (err) {
    if (tries > 1) return delay(250).then(function () { return fetchAsset(url, tries - 1); });
    throw err;
  });
}

/* 逐项缓存（并发 4），个别失败不拖累其他资源，联网后由 fetch 处理器按需回填 */
function cacheAll(cache, urls) {
  var total = urls.length, next = 0, active = 0, failed = 0;
  return new Promise(function (resolve) {
    function step() {
      if (next >= total && active === 0) return resolve({ total: total, failed: failed });
      while (active < 4 && next < total) {
        var u = urls[next++];
        active++;
        (function (url) {
          fetchAsset(url, 2).then(function (res) {
            return cache.put(url, res);
          }).catch(function () {
            failed++;
          }).then(function () {
            active--;
            step();
          });
        })(u);
      }
    }
    step();
  });
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) {
      var manifestUrl = absUrls([ASSET_MANIFEST])[0];
      return fetchAsset(manifestUrl, 3).then(function (res) { return res.json(); }).then(function (json) {
        var assets = (json && Array.isArray(json.assets) && json.assets.length) ? json.assets : FALLBACK_ASSETS;
        return cacheAll(cache, absUrls(assets));
      }).catch(function () {
        return cacheAll(cache, absUrls(FALLBACK_ASSETS));
      });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k.indexOf('flowin-') === 0 && k !== CACHE_VERSION; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.href.indexOf(self.registration.scope) !== 0) return;

  var isNavigate = req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') >= 0;
  if (isNavigate) {
    event.respondWith(
      fetch(req).then(function (res) {
        if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 'error'));
        var copy = res.clone();
        caches.open(CACHE_VERSION).then(function (cache) { cache.put(req, copy).catch(function () {}); });
        return res;
      }).catch(function () {
        return caches.match(req, { ignoreSearch: true }).then(function (hit) {
          return hit || caches.match(new URL('index.html', self.registration.scope).href, { ignoreSearch: true }).then(function (idx) {
            return idx || caches.match(new URL('offline.html', self.registration.scope).href);
          });
        });
      })
    );
    return;
  }

  var baseUrl = new URL(url.pathname, self.location.origin).href;
  event.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
          var copy = res.clone();
          caches.open(CACHE_VERSION).then(function (cache) { cache.put(req, copy).catch(function () {}); });
        }
        return res;
      }).catch(function () {
        // 离线时再回退到预缓存的无查询串基址（install 按 offline-manifest 路径缓存）；
        // 在线时先按精确 URL 取网络，避免新 index.html?新版本 配上旧缓存的同名 JS（ignoreSearch 会把旧版脚本喂给新页面）。
        return caches.match(baseUrl).then(function (baseHit) {
          return baseHit || caches.match(new URL('offline.html', self.registration.scope).href).then(function (off) {
            return off || new Response('offline', { status: 503, statusText: 'Offline' });
          });
        });
      });
    })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});