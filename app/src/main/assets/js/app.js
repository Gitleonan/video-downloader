
(function () {
  'use strict';

  const API_BASE = 'https://downloader-api.bhwa233.com';
  const STORAGE_KEY = 'galaxy_download_history_v1';
  const PREFS_KEY = 'galaxy_prefs_v1';
  const STATS_KEY = 'galaxy_parse_count_v1';
  const THEME_KEY = 'galaxy_theme_v1';

  const PLATFORM_META = {
    douyin: { name: '抖音', color: '#FF3D67', short: '抖' },
    xiaohongshu: { name: '小红书', color: '#FF5A4D', short: '书' },
    bilibili: { name: '哔哩哔哩', color: '#38A9F0', short: 'B' },
    youtube: { name: 'YouTube', color: '#FF0033', short: 'Y' },
    x: { name: 'X', color: '#1D1D1F', short: 'X' },
    instagram: { name: 'Instagram', color: '#E1306C', short: 'IG' },
    other: { name: '其他', color: '#868D9B', short: '·' }
  };

  const linkInput = $('link-input');
  const pasteCard = $('paste-card');
  const detected = $('detected');
  const detectedTag = $('detected-tag');
  const detectedUrl = $('detected-url');
  const overlay = $('overlay');
  const sheet = $('sheet');
  const parseLoading = $('parse-loading');
  const parseLoadingTxt = $('parse-loading-txt');
  const resultView = $('result-view');
  const toastEl = $('toast');
  const toastMsg = $('toast-msg');

  let currentResult = null;
  let toastTimer = null;

  /* ========== Theme ========== */
  /* The shell paints its status bar from the page's own palette, so the bar
     can never sit at a different colour than the app bar and the status icons
     stay legible in both themes. No-ops in a plain browser. */
  function syncSystemBars(isDark) {
    if (!(window.AppBridge && typeof AppBridge.syncSystemBars === 'function')) return;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    if (!bg) return;
    try { AppBridge.syncSystemBars(bg, !isDark); } catch (_) {}
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#101214' : '#F6F7F9');
    syncSystemBars(theme === 'dark');
    const sun = $('icon-sun');
    const moon = $('icon-moon');
    if (sun && moon) {
      sun.style.display = theme === 'dark' ? 'none' : 'block';
      moon.style.display = theme === 'dark' ? 'block' : 'none';
    }
    const sw = $('sw-theme');
    const label = $('theme-label');
    if (sw) sw.classList.toggle('on', theme !== 'dark');
    if (label) label.textContent = theme === 'dark' ? '当前：夜间' : '当前：日间';
  }
  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
    showToast(next === 'dark' ? '已切换到夜间模式' : '已切换到日间模式');
  }
  const savedTheme = localStorage.getItem(THEME_KEY) ||
    (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(savedTheme === 'dark' ? 'dark' : 'light');
  // The stylesheet isn't guaranteed to be applied on that first synchronous
  // pass, in which case --bg reads empty and nothing is reported; say it again
  // once everything has loaded.
  window.addEventListener('load', function () {
    syncSystemBars(document.documentElement.getAttribute('data-theme') === 'dark');
  });

  // The shell is the only side that knows which build is installed, and a stale
  // install looks exactly like "my change did nothing" from in here. Version
  // name alone doesn't distinguish builds, so show its version code too.
  (function () {
    if (!(window.AppBridge && typeof AppBridge.appVersion === 'function')) return;
    let v = '';
    try { v = AppBridge.appVersion(); } catch (_) {}
    if (!v) return;
    const el = document.querySelector('.about-card .ver');
    if (el) el.textContent = 'v' + v;
  })();
  $('btn-theme').addEventListener('click', toggleTheme);
  $('row-theme').addEventListener('click', toggleTheme);

  /* ========== Utils ========== */
  function showToast(msg, type) {
    toastMsg.textContent = msg;
    toastEl.classList.toggle('err', type === 'err');
    toastEl.querySelector('.t-ico').textContent = type === 'err' ? '!' : '✓';
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  function formatDuration(seconds) {
    if (seconds == null || isNaN(seconds)) return '';
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
    return m + ':' + String(sec).padStart(2, '0');
  }


  /* ========== Link extraction ========== */
  function extractUrl(text) {
    if (!text) return null;
    const urlRe = /(https?:\/\/[^\s<>"'）)】」』]+)/i;
    const m = text.match(urlRe);
    if (m) return m[1].replace(/[.,;:!?，。；：！？]+$/, '');
    const bareRe = /\b((?:v\.)?douyin\.com\/[^\s]+|www\.douyin\.com\/[^\s]+|xiaohongshu\.com\/[^\s]+|xhslink\.com\/[^\s]+|xhslink\.cn\/[^\s]+|b23\.tv\/[^\s]+|www\.bilibili\.com\/[^\s]+|bilibili\.com\/[^\s]+|(?:www\.|m\.)?youtube\.com\/[^\s]+|youtu\.be\/[^\s]+|(?:www\.)?(?:x|twitter)\.com\/[^\s]+|(?:www\.)?instagram\.com\/[^\s]+|instagr\.am\/[^\s]+)/i;
    const b = text.match(bareRe);
    if (b) {
      const bare = b[1].replace(/[.,;:!?，。；：！？]+$/, '');
      return /^https?:\/\//i.test(bare) ? bare : 'https://' + bare;
    }
    return null;
  }

  /* 按主机名判定新平台:子串匹配会把 box.com、hex.com 之类误认成 X */
  function hostMatches(url, domains) {
    let host = '';
    try { host = (new URL(url)).hostname.toLowerCase(); } catch (_) { return false; }
    return domains.some(function (d) { return host === d || host.endsWith('.' + d); });
  }

  function detectPlatform(url) {
    if (!url) return null;
    const u = url.toLowerCase();
    if (u.includes('douyin.com') || u.includes('iesdouyin.com')) return 'douyin';
    if (u.includes('xiaohongshu.com') || u.includes('xhslink.com') || u.includes('xhslink.cn')
      || u.includes('xhscdn.com')) return 'xiaohongshu';
    if (hostMatches(url, ['youtube.com', 'youtu.be'])) return 'youtube';
    if (hostMatches(url, ['x.com', 'twitter.com'])) return 'x';
    if (hostMatches(url, ['instagram.com', 'instagr.am', 'cdninstagram.com'])) return 'instagram';
    if (u.includes('bilibili.com') || u.includes('b23.tv') || u.includes('bili')) return 'bilibili';
    return 'other';
  }

  function updateDetectUI() {
    const raw = linkInput.value.trim();
    const url = extractUrl(raw);
    const plat = detectPlatform(url);

    pasteCard.classList.remove('detect-douyin', 'detect-xiaohongshu', 'detect-bilibili',
      'detect-youtube', 'detect-x', 'detect-instagram');
    if (url && plat && plat !== 'other') {
      pasteCard.classList.add('detect-' + plat);
      detected.classList.add('show');
      detected.setAttribute('data-p', plat);
      detectedTag.textContent = '已识别 · ' + PLATFORM_META[plat].name;
      detectedUrl.textContent = url;
    } else if (url) {
      detected.classList.add('show');
      detected.setAttribute('data-p', 'other');
      detectedTag.textContent = '已识别链接';
      detectedUrl.textContent = url;
    } else {
      detected.classList.remove('show');
    }
    return { url, plat };
  }

  linkInput.addEventListener('input', updateDetectUI);

  /* ========== Clipboard ========== */
  function nativeClipboardText() {
    // navigator.clipboard.readText is permission-denied inside Android
    // WebView on some ROMs (MIUI included); the native bridge is reliable.
    try {
      if (window.AppBridge && typeof AppBridge.readClipboard === 'function') {
        const t = AppBridge.readClipboard();
        if (t && t.trim()) return t.trim();
      }
    } catch (_) {}
    return null;
  }
  async function readClipboard() {
    let text = nativeClipboardText();
    if (!text) {
      try {
        if (navigator.clipboard && navigator.clipboard.readText) {
          text = await navigator.clipboard.readText();
        }
      } catch (e) { text = null; }
    }
    try {
      if (!text || !text.trim()) {
        showToast('剪贴板是空的，先去复制链接吧', 'err');
        return;
      }
      linkInput.value = text.trim();
      const { url } = updateDetectUI();
      if (url) {
        showToast('已读取剪贴板链接');
        setTimeout(() => startParse(), 220);
      } else {
        showToast('未在剪贴板找到有效链接', 'err');
      }
    } catch (e) {
      linkInput.focus();
      showToast('无法读取剪贴板，请手动粘贴', 'err');
    }
  }

  $('btn-paste').addEventListener('click', readClipboard);
  $('btn-read-clip').addEventListener('click', readClipboard);
  $('btn-clear-input').addEventListener('click', function () {
    linkInput.value = '';
    updateDetectUI();
    linkInput.focus();
  });

  /* ========== Sheet ========== */
  function openSheet() {
    overlay.classList.add('show');
    sheet.classList.add('show');
    document.body.style.overflow = 'hidden';
  }
  function closeSheet() {
    stopPreview();
    overlay.classList.remove('show');
    sheet.classList.remove('show');
    document.body.style.overflow = '';
  }
  overlay.addEventListener('click', closeSheet);
  $('btn-close-sheet').addEventListener('click', closeSheet);

  /* The sheet stays dismissible while a download runs: the shell's task bar
     keeps reporting after it slides away. Once a download has started, the
     notice stops warning about link expiry (moot by then) and instead says
     where the progress went. */
  function showDlHint() {
    const n = $('result-notice');
    if (!n) return;
    n.textContent = '已开始下载。可以关闭本窗口，进度见底部任务条。';
    n.classList.add('is-active');
  }

  /* ========== Video preview ========== */
  function stopPreview() {
    const wrap = $('preview-wrap');
    const vid = document.getElementById('result-video');
    if (vid) {
      try { vid.pause(); } catch (_) {}
      vid.remove();
    }
    if (wrap) wrap.classList.remove('playing');
    const hint = $('preview-hint');
    if (hint) hint.classList.add('show');
    const cover = $('result-cover');
    if (cover) cover.style.display = '';
    const overlayEl = $('play-overlay');
    if (overlayEl) overlayEl.style.display = '';
  }

  function getPreviewVideoUrl(data) {
    if (!data) return null;
    /* Instagram 的 origin 直链在 scontent.cdninstagram.com,大陆网络整域不可达
       —— 预览优先走 API 代理(downloadVideoUrl),直链降为备用;其余平台沿用
       「origin 优先」(直链更快,代理要服务端现解析)。 */
    const viaProxy = detectPlatform(data.url || '') === 'instagram';
    const candidates = viaProxy
      ? [data.downloadVideoUrl, data.originDownloadVideoUrl,
         data.downloadAudioUrl, data.originDownloadAudioUrl]
      : [data.originDownloadVideoUrl, data.downloadVideoUrl,
         data.originDownloadAudioUrl, data.downloadAudioUrl];
    for (let i = 0; i < candidates.length; i++) {
      const u = candidates[i];
      if (typeof u === 'string' && u.trim() && u.trim() !== '#') return u.trim();
    }
    return null;
  }

  function startPreview() {
    const data = currentResult;
    if (!data) return;

    const wrap = $('preview-wrap');
    if (wrap.classList.contains('playing')) return;

    // 图文笔记：没有视频流可播
    if (data.noteType === 'image') {
      showToast('这是图文笔记，长按封面可保存图片');
      return;
    }

    const src = getPreviewVideoUrl(data);
    if (!src) {
      showToast('没有可预览的视频地址', 'err');
      return;
    }

    const cover = $('result-cover');
    const overlayEl = $('play-overlay');
    const hint = $('preview-hint');
    if (cover) cover.style.display = 'none';
    if (overlayEl) overlayEl.style.display = 'none';
    if (hint) hint.classList.remove('show');
    wrap.classList.add('playing');

    const video = document.createElement('video');
    video.id = 'result-video';
    video.controls = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.preload = 'metadata';
    video.poster = data.cover || '';
    video.src = src;

    video.addEventListener('error', function () {
      stopPreview();
      showToast('预览失败，可直接下载后观看', 'err');
    });
    video.addEventListener('ended', function () {
      // 播完保留画面，点击可重播
    });

    wrap.appendChild(video);
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(function () {
        // 自动播放被拦截时保留 controls，由用户手动点播放
      });
    }
  }

  (function bindPreview() {
    const wrap = $('preview-wrap');
    if (!wrap) return;
    wrap.addEventListener('click', function (e) {
      // 视频播放中时，点击交给原生控件
      if (wrap.classList.contains('playing') && e.target.tagName === 'VIDEO') return;
      if (wrap.classList.contains('playing')) {
        const vid = document.getElementById('result-video');
        if (vid && vid.paused) {
          vid.play().catch(function () {});
        }
        return;
      }
      startPreview();
    });
    wrap.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!wrap.classList.contains('playing')) startPreview();
      }
    });
  })();

  /* ========== Parse ========== */
  function fetchWithTimeout(url, options, timeoutMs) {
    if (typeof AbortController !== 'function' || !timeoutMs) {
      return fetch(url, options);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, timeoutMs);
    const opts = Object.assign({}, options, { signal: ctrl.signal });
    return fetch(url, opts).then(function (res) {
      clearTimeout(timer);
      return res;
    }, function (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') {
        throw new Error('解析服务响应超时，请稍后重试');
      }
      throw err;
    });
  }

  async function startParse() {
    const { url, plat } = updateDetectUI();
    if (!url) {
      showToast('请先粘贴或读取视频链接', 'err');
      linkInput.focus();
      return;
    }

    parseLoading.classList.add('show');
    parseLoadingTxt.textContent = '正在解析 ' + (PLATFORM_META[plat] ? PLATFORM_META[plat].name : '媒体') + ' 链接…';
    resultView.style.display = 'none';
    openSheet();

    // 抖音分享短链必须先在原生侧还原成最终地址:解析服务对 v.douyin.com
    // 短链会误判(实测图文短链被解析成 audio,下载出来不是图片),换成
    // 还原后的 iesdouyin /share/note/<id>/ 直链就返回正确的图文数据。
    // 无桥(浏览器预览)或还原失败时用原链接,行为与旧版一致。
    let parseUrl = url;
    if (plat === 'douyin') {
      try {
        const resolved = normalizeDouyinShare(await resolveRedirectText(url));
        if (resolved) parseUrl = resolved;
      } catch (_) { /* 保持 parseUrl = url */ }
    }
    // Instagram 只需要字符串重写(/share/<kind>/<id> → /<kind>/<id>),不碰原生桥
    if (plat === 'instagram') parseUrl = normalizeInstagramUrl(parseUrl);
    const douyinDirectUrl = plat === 'douyin' ? douyinShareVideoUrl(parseUrl) : null;

    try {
      const res = await fetchWithTimeout(API_BASE + '/api/parse?url=' + encodeURIComponent(parseUrl), {
        method: 'GET',
        cache: 'no-store'
      }, douyinDirectUrl ? 8000 : 20000);
      const payload = await res.json().catch(() => null);

      if (!res.ok || !payload || !payload.success || !payload.data) {
        const errMsg = (payload && (payload.error || payload.message))
          || (payload && payload.code ? '解析失败（' + payload.code + '）' : null)
          || '解析失败，请检查链接';
        throw new Error(errMsg);
      }

      const data = payload.data;
      let noteImgs = null;
      if (isImageNote(data) && plat === 'xiaohongshu') {
        // 已拍板的数据源策略:小红书图文默认抓笔记页拿无水印原图 + 实况数据,
        // 抓取失败/超时/无桥 → 静默降级为 API 的 webp(仍可下载,无实况)。
        // 只有小红书有笔记页直取路:抖音图文的分享页匿名是水合空壳、蜘蛛
        // SSR 只渲染第一张,API 是唯一数据源 —— 旧版在这里对抖音也跑增强,
        // 离屏渲染兜底空转 22s 才出图(壳内实测)。
        parseLoadingTxt.textContent = '正在获取无水印原图…';
        try { noteImgs = await enrichImageNote(url); } catch (_) { noteImgs = null; }
      }
      renderResult(data, noteImgs);
      bumpStats();
      // 历史记还原后的直链:短链会过期,直链(已剥跟踪参数)重新解析更可靠
      addHistory(data, parseUrl, linkInput.value.trim());
    } catch (err) {
      console.error(err);
      // 解析 API 故障/国内直连 Cloudflare 超时时,抖音视频可直接抓国内
      // iesdouyin 分享页的 _ROUTER_DATA 拿到无水印直链,不依赖解析服务。
      if (plat === 'douyin' && douyinDirectUrl
          && window.AppBridge && typeof AppBridge.fetchDouyinPage === 'function') {
        parseLoadingTxt.textContent = '解析服务响应慢，尝试直接读取抖音页面…';
        const direct = await fetchDouyinPageText(douyinDirectUrl)
          .then(function (html) { return douyinDirectFromHtml(html, douyinDirectUrl); })
          .catch(function () { return null; });
        if (direct && direct.data) {
          renderResult(direct.data, null);
          bumpStats();
          addHistory(direct.data, douyinDirectUrl, linkInput.value.trim());
          showToast('已直接从抖音页面解析');
          return;
        }
      }
      // 解析 API 故障时,小红书图文还有一条不依赖 API 的路:原生抓笔记页
      // 直出(标题/图片/实况全在页面状态里)。视频笔记接不了这条路,只能
      // 等 API 恢复。解析失败绝不展示演示假数据 —— 上游故障被包装成
      // 「示例视频」会让用户以为应用坏了(真机踩过的坑)。
      if (plat === 'xiaohongshu'
          && window.AppBridge && typeof AppBridge.fetchNoteHtml === 'function') {
        parseLoadingTxt.textContent = '解析服务异常，尝试直接读取笔记页…';
        const direct = await fetchNoteHtmlText(url)
          .then(function (html) {
            return xhsDirectFromHtml(html, url) || { _noData: true };
          })
          .catch(function (e) { return { _fetchError: e }; });
        if (direct && direct.data) {
          renderResult(direct.data, direct.noteImgs);
          bumpStats();
          addHistory(direct.data, url, linkInput.value.trim());
          showToast('解析服务暂不可用，已直接从笔记页获取');
          return;
        }
        // 直取失败的原因比 API 错误码更有行动价值,优先展示
        if (direct && direct._fetchError) {
          parseLoading.classList.remove('show');
          closeSheet();
          showToast('抓取笔记页失败：'
            + ((direct._fetchError && direct._fetchError.message) || '未知原因'), 'err');
          return;
        }
        if (direct && direct._noData) {
          parseLoading.classList.remove('show');
          closeSheet();
          showToast('笔记页未返回图文数据（可能触发风控），请稍后重试', 'err');
          return;
        }
      }
      parseLoading.classList.remove('show');
      closeSheet();
      const msg = (err && err.message) || '';
      showToast(/failed to fetch/i.test(msg)
        ? '无法连接解析服务，请稍后重试'
        : (msg || '解析失败，请稍后重试'), 'err');
    }
  }

  function gradientCover(color) {
    // Placeholder cover for items with no thumbnail. The end stop follows the
    // active theme so the fade lands on the surface behind it in both modes.
    const end = document.documentElement.getAttribute('data-theme') === 'dark'
      ? '#17191D'
      : '#EAEDF1';
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0%" stop-color="' + color + '"/><stop offset="100%" stop-color="' + end + '"/>' +
      '</linearGradient></defs>' +
      '<rect width="640" height="360" fill="url(#g)"/>' +
      '<circle cx="320" cy="180" r="56" fill="rgba(255,255,255,0.22)"/>' +
      '<path d="M304 152 L368 180 L304 208 Z" fill="white"/></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  /* ========== 小红书图文笔记 ========== */
  /* 图文判定只能用 kind / noteType:API 在图文笔记上 data.type === 'video'
     也成立(实测 16 张全实况的笔记 type 仍是 video),不可信。 */
  function isImageNote(data) {
    if (!data) return false;
    const kindOk = data.kind === 'image' || data.noteType === 'image';
    return kindOk && Array.isArray(data.images) && data.images.length > 0;
  }

  /* images 元素两种形态都要吃:OpenAPI 声明 string[],实测是
     {index,url,downloadUrl} 对象数组(参考前端 types.ts 印证)。归一化成
     {src: 显示用, dl: 下载用, orig: 还原的无水印原图(可能为空)}。url 是
     image-proxy 包裹的 webpic 渲染版(右下角水印),内层查询参数里藏着
     可还原 fileId 的原始地址,拆出来供兜底升级。 */
  function normalizeImages(images) {
    return (images || []).map(function (v) {
      let src = '';
      if (typeof v === 'string') src = v;
      else if (v && typeof v === 'object') src = (typeof v.url === 'string' && v.url) ? v.url : '';
      if (!src) return null;
      const dl = (v && typeof v === 'object' && typeof v.downloadUrl === 'string' && v.downloadUrl)
        ? v.downloadUrl : src;
      // image-proxy?url=<内层>;内层即 webpic 渲染地址,按存储路径还原原图
      let inner = '';
      try { inner = (new URL(src)).searchParams.get('url') || ''; } catch (_) { inner = ''; }
      return { src: src, dl: dl, orig: xhsOriginalFromUrl(inner) || xhsOriginalFromUrl(src) };
    }).filter(Boolean);
  }

  /* __INITIAL_STATE__ 是 JS 对象字面量而非纯 JSON:实测含裸 undefined
     (如 "jsAssetsList":undefined),JSON.parse 会直接抛异常 —— 真机实测
     这是实况数据整份丢失的根因(表现:图文正常、实况永远拿不到)。先做
     字符串感知消毒:只把字符串字面量之外的 undefined / NaN / ±Infinity
     换成 null,再 JSON.parse。字符串内的这些词不动。 */
  function jsonishParse(literal) {
    let out = '';
    let inStr = false, esc = false, quote = '';
    const idents = /[A-Za-z0-9_$]/;
    for (let i = 0; i < literal.length; i++) {
      const ch = literal[i];
      if (inStr) {
        out += ch;
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === quote) inStr = false;
        continue;
      }
      if (ch === '"' || ch === "'") { inStr = true; quote = ch; out += ch; continue; }
      let hit = null;
      if (literal.startsWith('undefined', i)) hit = 'undefined';
      else if (literal.startsWith('-Infinity', i)) hit = '-Infinity';
      else if (literal.startsWith('Infinity', i)) hit = 'Infinity';
      else if (literal.startsWith('NaN', i)) hit = 'NaN';
      if (hit) {
        const nxt = i + hit.length;
        // 长标识符的一部分(如 undefinedFoo)不是裸字面量,原样放行
        if (nxt < literal.length && idents.test(literal[nxt])) { out += ch; continue; }
        out += 'null';
        i += hit.length - 1;
        continue;
      }
      out += ch;
    }
    try { return JSON.parse(out); } catch (_) { return null; }
  }

  /* 从笔记页 HTML 提取 __INITIAL_STATE__。它是 `window.__INITIAL_STATE__ =
     {…}` 形态的对象字面量,字符串里可能含花括号,所以从第一个 { 起做
     字符串感知的配平扫描,取到平衡为止再 JSON.parse。 */
  function extractInitialState(html) {
    const keyAt = html.indexOf('__INITIAL_STATE__');
    if (keyAt < 0) return null;
    const openAt = html.indexOf('{', keyAt);
    if (openAt < 0) return null;
    let depth = 0, inStr = false, esc = false, quote = '';
    for (let i = openAt; i < html.length; i++) {
      const ch = html[i];
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === quote) inStr = false;
        continue;
      }
      if (ch === '"' || ch === "'") { inStr = true; quote = ch; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          return jsonishParse(html.slice(openAt, i + 1));
        }
      }
    }
    return null;
  }

  /* 小红书 state 里的 CDN 地址存的是 http:// 协议(浏览器实测:官方前端
     渲染前会升级成 https)。壳内页面是 https 源 + 原生 MIXED_CONTENT_
     NEVER_ALLOW,http 静帧的 <img> 会被静默拦成空白 —— 而原生字节下载
     不走该策略,于是出现「下载成功但预览空白」(v2.8 真机)。解析时统一
     升级 https(CDN 双协议均 200,curl 实测)。 */
  function httpsify(u) {
    return typeof u === 'string' && u.lastIndexOf('http://', 0) === 0
      ? 'https://' + u.slice(7) : u;
  }

  /* 从任一 xhscdn 地址还原存档原图。webpic 渲染地址形如
     https://sns-webpic-qc.xhscdn.com/<时间戳>/<签名>/<存储路径>!<渲染后缀>
     (后缀如 nd_dft_wlteh_webp_3,带右下角水印且 ≤1080,实测反馈),其中
     <存储路径> 与水合 state 的 fileId 完全一致(实测含 notes_pre_post/、
     note_pre_post_uhdr/ 目录前缀)。剥掉时间戳/签名与后缀、换 sns-img 主机,
     即得无签名、不过期、无水印的存档原图。解析 API 返回的代理地址内层同为
     webpic 形态,所以这条还原不依赖笔记页抓取 —— 抓取被风控挡掉时,
     API 兜底图也能借此升回原图。识别不出还原点时返回空串。 */
  function xhsOriginalFromUrl(u) {
    if (typeof u !== 'string' || !u) return '';
    const m = u.match(/\/\/sns-(?:webpic|img)[^/]*\.xhscdn\.com\/([^?#]+)/);
    if (!m) return '';
    let path = m[1];
    const bang = path.indexOf('!');
    if (bang >= 0) path = path.slice(0, bang);
    const seg = path.split('/');
    // webpic 前两段是 <时间戳>/<32位hex签名>;sns-img 直链没有这两段
    if (seg.length >= 3 && /^\d{10,}$/.test(seg[0]) && /^[0-9a-f]{32}$/i.test(seg[1])) {
      seg.splice(0, 2);
      path = seg.join('/');
    }
    return path ? 'https://sns-img-qc.xhscdn.com/' + path : '';
  }

  /* PC 端水合的 imageList[i].url 可能是空串(真机/浏览器实测),可渲染的
     地址只在 infoList 里(WB_PRV/WB_DFT 两个场景,默认渲染用 WB_DFT)。
     取 WB_DFT,没有就取最后一个非空项,作为静帧兜底。 */
  function infoListStill(it) {
    const list = Array.isArray(it.infoList) ? it.infoList : [];
    let last = '';
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      if (x && typeof x.url === 'string' && x.url) {
        last = x.url;
        if (x.imageScene === 'WB_DFT') return x.url;
      }
    }
    return last;
  }

  /* 静帧地址选原图:现行移动端水合的 imageList[i].url 已不是原图,而是
     `!h5_1080jpg` 渲染版(≤1080 宽,且普通图文也盖中心小红书水印 —— 用户
     实测反馈)。无水印原图的稳定入口是 fileId(即 CDN 存储路径,含
     notes_pre_post/ 之类目录前缀,必须原样拼接):sns-img 主机 + fileId
     直出存档原图,无签名不过期、支持 Range(DownloadManager 场景实测)。
     旧水合形态 url 本身就是 sns-img 原图,直接用;两者都没有才退回渲染
     版(有水印,但至少能下)。实况不受影响:合成封面优先取 mp4 第一帧。 */
  function originalStill(it) {
    it = it || {};
    const fid = typeof it.fileId === 'string' ? it.fileId.replace(/^\/+/, '') : '';
    if (fid) return 'https://sns-img-qc.xhscdn.com/' + fid;
    const u = httpsify((typeof it.url === 'string' && it.url) || '');
    if (u && u.indexOf('sns-img') >= 0) return u;
    // infoList 渲染版兜底也要先做原图还原(它的 webpic 地址就带 fileId),
    // 还原不出才用渲染版原样(有水印,但至少能下)
    return xhsOriginalFromUrl(httpsify(infoListStill(it)))
      || u || httpsify(infoListStill(it));
  }

  /* 归一化 __INITIAL_STATE__ 的 imageList → [{still, liveVideo, isLive}]。
     现行移动端形态:noteData.data.noteData.imageList;旧版:
     note.noteDetailMap[<noteId>].note.imageList,两路都试。实况 mp4 取
     stream.h264[0](h265/h266/av1 实测恒为空),masterUrl 带签名会过期,
     backupUrls[0] 无签名长期有效,master 优先、backup 兜底。 */
  function parseNoteState(html, noteUrl) {
    const state = extractInitialState(html);
    if (!state) return null;
    let imageList = null;
    try {
      imageList = state.noteData && state.noteData.data
        && state.noteData.data.noteData
        && state.noteData.data.noteData.imageList;
    } catch (_) { imageList = null; }
    if (!Array.isArray(imageList) || !imageList.length) {
      // 旧版形态:note.noteDetailMap[<noteId>].note.imageList
      try {
        const m = String(noteUrl || '').match(/\/(?:explore|discovery\/item)\/([0-9a-f]+)/i);
        const map = state.note && state.note.noteDetailMap;
        const entry = map && (map[m ? m[1] : '']
          || (map[Object.keys(map)[0]] || null));
        imageList = entry && entry.note && entry.note.imageList;
      } catch (_) { imageList = null; }
    }
    if (!Array.isArray(imageList) || !imageList.length) return null;
    return imageList.map(function (it) {
      it = it || {};
      const stream = it.stream || {};
      const h264 = Array.isArray(stream.h264) ? stream.h264 : [];
      const v0 = h264[0] || {};
      const master = httpsify((typeof v0.masterUrl === 'string' && v0.masterUrl) || '');
      const backup = httpsify((Array.isArray(v0.backupUrls)
        && typeof v0.backupUrls[0] === 'string' && v0.backupUrls[0]) || '');
      return {
        still: originalStill(it),
        liveVideo: master || backup,
        liveVideoBackup: master ? backup : '',
        // 实况判定加固:不能只认 livePhoto 布尔位 —— 离屏渲染水合后的
        // state 可能丢掉它,但带 h264 流的图片项本身就是实况(真机踩过:
        // v2.5 静态全量页有 livePhoto,v2.6+ 渲染路径徽标消失)。
        isLive: !!it.livePhoto || h264.length > 0
      };
    });
  }

  /* 原生抓笔记页(有桥时)。回调 __nativeNote({ok, html}) 只到一次;
     无桥/失败/超时 reject,由调用方决定怎么降级。 */
  function fetchNoteHtmlText(noteUrl) {
    return new Promise(function (resolve, reject) {
      if (!(window.AppBridge && typeof AppBridge.fetchNoteHtml === 'function')) {
        reject(new Error('no bridge'));
        return;
      }
      let settled = false;
      const finish = function (err, html) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { delete window.__nativeNote; } catch (_) { window.__nativeNote = null; }
        if (err) reject(err); else resolve(html);
      };
      window.__nativeNote = function (payload) {
        if (!payload || !payload.ok || typeof payload.html !== 'string') {
          finish(new Error((payload && payload.error) || 'fetch failed'));
          return;
        }
        finish(null, payload.html);
      };
      // 必须宽于原生侧的整个预算:静态抓取失败后原生会退到离屏渲染
      // (加载 22s + 轮询 14×1s)。只给 12s 的话,水合慢于 12s 的设备
      // (弱网/低端机)页面先放弃,静默降级成 API 水印渲染图 —— 真机
      // 「图文又有水印又不清晰」的成因之一。26s 覆盖原生全部路径。
      const timer = setTimeout(function () { finish(new Error('timeout')); }, 26000);
      try { AppBridge.fetchNoteHtml(noteUrl); }
      catch (e) { finish(e); }
    });
  }

  /* 原生解析重定向链(有桥时),回调 __nativeResolved({ok, url}) 只到一次。
     页面 fetch 看不到跨域重定向的最终地址,必须由原生代走。无桥/失败/
     超时 reject,由调用方回退原链接。 */
  function resolveRedirectText(url) {
    return new Promise(function (resolve, reject) {
      if (!(window.AppBridge && typeof AppBridge.resolveRedirect === 'function')) {
        reject(new Error('no bridge'));
        return;
      }
      let settled = false;
      const finish = function (err, u) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { delete window.__nativeResolved; } catch (_) { window.__nativeResolved = null; }
        if (err) reject(err); else resolve(u);
      };
      window.__nativeResolved = function (payload) {
        if (!payload || !payload.ok || typeof payload.url !== 'string' || !payload.url) {
          finish(new Error('resolve failed'));
          return;
        }
        finish(null, payload.url);
      };
      const timer = setTimeout(function () { finish(new Error('timeout')); }, 12000);
      try { AppBridge.resolveRedirect(url); }
      catch (e) { finish(e); }
    });
  }

  /* 抖音短链还原后的地址清洗:iesdouyin 分享页直链剥掉 query(分享签名/
   * 时间戳等跟踪参数),只留 /share/<note|video>/<id>/ 形态 —— API 实测
   * 认这个干净形态,历史记录也更可读、不过期。其他形态原样返回。 */
  function normalizeDouyinShare(u) {
    const m = typeof u === 'string'
      && u.match(/^https?:\/\/(?:www\.)?iesdouyin\.com\/share\/(note|video)\/(\d+)\/?(?:\?.*)?$/i);
    return m ? 'https://www.iesdouyin.com/share/' + m[1].toLowerCase() + '/' + m[2] + '/' : u;
  }

  /* 抖音视频页直抓目标:把 /share/video/<id>、douyin.com/video/<id> 或
   * modal_id=<id> 统一成 https://www.iesdouyin.com/share/video/<id>/。
   * 图文(/note/)不走直抓(匿名分享页 _ROUTER_DATA 是空壳),返回 null。 */
  function douyinShareVideoUrl(u) {
    if (typeof u !== 'string' || !u) return null;
    if (/\/(?:share\/)?note\/\d+/i.test(u)) return null;
    const m = u.match(/\/(?:share\/)?video\/(\d+)/i)
      || u.match(/[?&]modal_id=(\d+)/i);
    return m ? 'https://www.iesdouyin.com/share/video/' + m[1] + '/' : null;
  }

  /* 原生直抓抖音分享页 HTML(有桥时),回调 __nativeDouyinPage({ok, html}) 只到一次。
   * 用于 Cloudflare 解析服务在国内普通网络超时/不可达时的视频直抓兜底。 */
  function fetchDouyinPageText(shareUrl) {
    return new Promise(function (resolve, reject) {
      if (!(window.AppBridge && typeof AppBridge.fetchDouyinPage === 'function')) {
        reject(new Error('no bridge'));
        return;
      }
      let settled = false;
      const finish = function (err, html) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { delete window.__nativeDouyinPage; } catch (_) { window.__nativeDouyinPage = null; }
        if (err) reject(err); else resolve(html);
      };
      window.__nativeDouyinPage = function (payload) {
        if (!payload || !payload.ok || typeof payload.html !== 'string') {
          finish(new Error((payload && payload.error) || 'fetch failed'));
          return;
        }
        finish(null, payload.html);
      };
      const timer = setTimeout(function () { finish(new Error('timeout')); }, 15000);
      try { AppBridge.fetchDouyinPage(shareUrl); }
      catch (e) { finish(e); }
    });
  }

  /* 从 iesdouyin 分享页 HTML 提取 window._ROUTER_DATA 对象字面量。 */
  function extractRouterData(html) {
    if (typeof html !== 'string') return null;
    const keyAt = html.indexOf('_ROUTER_DATA');
    if (keyAt < 0) return null;
    const openAt = html.indexOf('{', keyAt);
    if (openAt < 0) return null;
    let depth = 0, inStr = false, esc = false, quote = '';
    for (let i = openAt; i < html.length; i++) {
      const ch = html[i];
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === quote) inStr = false;
        continue;
      }
      if (ch === '"' || ch === "'") { inStr = true; quote = ch; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          return jsonishParse(html.slice(openAt, i + 1));
        }
      }
    }
    return null;
  }

  /* API 超时/故障时的抖音视频直取:从 iesdouyin 分享页 _ROUTER_DATA 拿到
   * 标题、封面、时长与无水印直链(playwm -> play),无需经过 Cloudflare 解析 API。 */
  function douyinDirectFromHtml(html, sourceUrl) {
    const rd = extractRouterData(html);
    const loader = rd && rd.loaderData;
    if (!loader || typeof loader !== 'object') return null;
    let item = null;
    const keys = Object.keys(loader);
    for (let i = 0; i < keys.length; i++) {
      const page = loader[keys[i]];
      const list = page && page.videoInfoRes && page.videoInfoRes.item_list;
      if (Array.isArray(list) && list.length > 0) {
        item = list[0];
        break;
      }
    }
    if (!item || !item.video) return null;
    const video = item.video;
    const playAddr = video.play_addr || {};
    const urls = Array.isArray(playAddr.url_list) ? playAddr.url_list : [];
    let playUrl = '';
    for (let i = 0; i < urls.length; i++) {
      if (typeof urls[i] === 'string' && urls[i].trim()) {
        playUrl = httpsify(urls[i].trim()).replace('/playwm/', '/play/');
        break;
      }
    }
    if (!playUrl && typeof playAddr.uri === 'string' && playAddr.uri.trim()) {
      playUrl = 'https://aweme.snssdk.com/aweme/v1/play/?video_id='
        + encodeURIComponent(playAddr.uri.trim()) + '&ratio=720p&line=0';
    }
    if (!playUrl || /[?&]video_id=(?:&|$)/i.test(playUrl)) return null;
    const coverList = video.cover && Array.isArray(video.cover.url_list) ? video.cover.url_list : [];
    const cover = coverList.length ? httpsify(coverList[0]) : '';
    const desc = (typeof item.desc === 'string' && item.desc.trim()) ? item.desc.trim() : '';
    const durMs = typeof video.duration === 'number' ? video.duration : item.duration;
    const duration = (typeof durMs === 'number' && durMs > 0) ? Math.round(durMs / 1000) : null;
    const data = {
      platform: 'douyin',
      title: desc || '抖音视频',
      desc: desc,
      cover: cover,
      duration: duration,
      url: sourceUrl,
      noteType: 'video',
      kind: 'video',
      type: 'video',
      originDownloadVideoUrl: playUrl,
      downloadVideoUrl: API_BASE + '/api/download?url=' + encodeURIComponent(sourceUrl) + '&raw=1&type=video',
      _direct: true
    };
    return { data: data };
  }

  /* Instagram 分享链重写。App 的「复制链接」在部分版本给出
   * /share/<kind>/<id>/ 形态,解析 API 的路径校验只认 /reel|p|tv/<id>/
   * —— 同一条有效帖子实测 /share/reel 报 BAD_REQUEST、/reel 正常,所以先
   * 还原成标准形态(顺带丢掉 igsh 跟踪参数);旧域名 instagr.am 并回
   * www.instagram.com。纯字符串重写,不需要原生桥。其他形态原样返回。 */
  function normalizeInstagramUrl(u) {
    if (typeof u !== 'string') return u;
    const m = u.match(/^https?:\/\/(?:www\.|m\.)?instagram\.com\/share\/(reel|p|tv)\/([A-Za-z0-9_-]+)/i);
    if (m) return 'https://www.instagram.com/' + m[1].toLowerCase() + '/' + m[2] + '/';
    const legacy = u.match(/^https?:\/\/(?:www\.)?instagr\.am\/(.+)$/i);
    if (legacy) return 'https://www.instagram.com/' + legacy[1];
    return u;
  }

  /* API 正常返回时的图文增强:拿不到就 resolve(null),静默走 API 降级。 */
  function enrichImageNote(noteUrl) {
    return fetchNoteHtmlText(noteUrl).then(function (html) {
      try { return parseNoteState(html, noteUrl); } catch (_) { return null; }
    }).catch(function () { return null; });
  }

  /* API 故障时的小红书图文直取:标题/图片/实况全部来自笔记页状态本身,
     不依赖解析 API。视频笔记的状态结构未接,返回 null 走报错路径。 */
  function xhsDirectFromHtml(html, sourceUrl) {
    const noteImgs = parseNoteState(html, sourceUrl);
    if (!noteImgs || !noteImgs.length) return null;
    const state = extractInitialState(html);
    let title = '', desc = '';
    try {
      const nd = state && state.noteData && state.noteData.data
        && state.noteData.data.noteData;
      if (nd) { title = nd.title || ''; desc = nd.desc || ''; }
    } catch (_) {}
    if (!title) {
      // 旧版形态:note.noteDetailMap[<noteId>].note
      try {
        const m = String(sourceUrl || '').match(/\/(?:explore|discovery\/item)\/([0-9a-f]+)/i);
        const map = state && state.note && state.note.noteDetailMap;
        const note = map && (map[m ? m[1] : ''] || map[Object.keys(map)[0]] || null);
        if (note && note.note) { title = note.note.title || ''; desc = note.note.desc || ''; }
      } catch (_) {}
    }
    const data = {
      title: title || desc || '小红书图文',
      desc: desc,
      cover: noteImgs[0].still,
      platform: 'xiaohongshu',
      url: sourceUrl,
      noteType: 'image',
      kind: 'image',
      images: noteImgs.map(function (n, i) {
        return { index: i, url: n.still, downloadUrl: n.still };
      }),
      _direct: true
    };
    return { data: data, noteImgs: noteImgs };
  }

  /* 合成最终 items:笔记页数据优先(无水印原图 + 实况),API images 兜底。
     兜底也不再将就渲染版:API 代理地址内层携带 fileId,先还原成 sns-img
     原图直链作下载/显示地址,代理地址降为备用通道 —— 预览 onerror 与
     下载失败各有一次自动切换。还原不出(极老形态)才原样用代理地址。
     fallback = 预览备选地址:抖音直链按镜像主机随机下发(p3/p9/p11/p26…),
     个别主机在部分运营商网络不通(真机实测 13 张里恰好 p11 的 2 张预览挂),
     <img> onerror 时切到备选重试一次;XHS 反向同理(直链挂→代理)。 */
  function buildImageItems(apiImgs, noteImgs, plat) {
    if (noteImgs && noteImgs.length) {
      return noteImgs.map(function (n, i) {
        const api = apiImgs[i];
        const display = n.still || (api && api.src) || '';
        return {
          display: display,
          fallback: (api && api.src && api.src !== display) ? api.src : '',
          still: n.still,
          live: n.isLive,
          liveVideo: n.liveVideo,
          liveVideoBackup: n.liveVideoBackup || '',
          fromNote: true
        };
      });
    }
    /* Instagram 的图片直链在 scontent.cdninstagram.com,大陆网络整域不可达
       (实测本机 scontent / instagram.com / google 全部不通,只有解析 API 通),
       直链既放不出预览也下不动,所以主地址改用 API 代理、直链降为备用 ——
       与小红书「直链优先」刚好相反。 */
    const viaProxy = plat === 'instagram';
    return (apiImgs || []).map(function (a) {
      const proxy = a.src || a.dl;
      const orig = a.orig || '';
      const main = viaProxy ? (a.dl || proxy) : (orig || proxy);
      return {
        display: main,
        fallback: viaProxy
          ? (proxy !== main ? proxy : '')
          : (main !== proxy ? proxy : ((a.dl && a.dl !== a.src) ? a.dl : '')),
        /* 下载直链优先:API 代理每次请求都要服务端现解析一次(实测单张
           7~83s,设备上首次请求还偶发 200+错误体触发坏内容守卫),直链
           是无签名存档原图,CDN 直下几秒完成。失败由 download.js
           的 done 回调自动换代理重试一次。 */
        still: main,
        live: false, liveVideo: '', liveVideoBackup: '', fromNote: false,
        // 代理地址不带扩展名,URL 推不出格式;Instagram 代理吐的是 JPEG
        ext: imageExtFromUrl(main) || (viaProxy ? '.jpg' : '')
      };
    });
  }

  /* 按地址推断图片真实格式(X 的 ?format=jpg 等);推不出返回空,
     由调用方沿用各平台原有的默认扩展名。 */
  function imageExtFromUrl(u) {
    let fmt = '';
    try { fmt = ((new URL(u)).searchParams.get('format') || '').toLowerCase(); } catch (_) {}
    if (fmt === 'jpg' || fmt === 'jpeg') return '.jpg';
    if (fmt === 'png') return '.png';
    if (fmt === 'webp') return '.webp';
    const m = String(u || '').split('?')[0].match(/\.(jpe?g|png|webp)$/i);
    if (!m) return '';
    return /png/i.test(m[1]) ? '.png' : (/webp/i.test(m[1]) ? '.webp' : '.jpg');
  }

  /* 渲染图文网格:序号角标 + 实况徽标 + 逐张下载按钮。 */
  function renderImageGrid(data) {
    const items = data._imageItems || [];
    const liveCount = items.filter(function (x) { return x.live && x.liveVideo; }).length;
    $('ig-count').textContent = '共 ' + items.length + ' 张'
      + (liveCount ? ' · ' + liveCount + ' 张实况' : '');
    const cells = $('ig-cells');
    cells.innerHTML = items.map(function (it, i) {
      return '<div class="ig-cell">'
        + '<img src="' + escapeAttr(it.display) + '"'
        + (it.fallback ? ' data-fb="' + escapeAttr(it.fallback) + '"' : '')
        + ' alt="" loading="lazy" referrerpolicy="no-referrer"/>'
        + '<span class="ig-idx">' + (i + 1) + '</span>'
        + (it.live && it.liveVideo ? '<span class="ig-live">实况</span>' : '')
        + '<button class="ig-dl" data-ig="' + i + '" aria-label="下载第' + (i + 1) + '张">'
        + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/></svg>'
        + '</button>'
        + '</div>';
    }).join('');
    // 直链镜像主机偶发不通(真机:p11-sign 两张预览挂)→ onerror 换备选
    // 地址(API 代理/原图)重试一次,两条都挂才放弃
    cells.querySelectorAll('.ig-cell img').forEach(function (img) {
      img.addEventListener('error', function () {
        const fb = img.getAttribute('data-fb');
        if (fb && img.getAttribute('data-fb-tried') !== '1') {
          img.setAttribute('data-fb-tried', '1');
          img.src = fb;
        }
      });
    });
    cells.querySelectorAll('.ig-dl').forEach(function (btn) {
      btn.addEventListener('click', function () {
        App.doDownloadImage(parseInt(btn.getAttribute('data-ig'), 10));
      });
    });
    $('btn-dl-all').onclick = function () { App.doDownloadAllImages(); };
    const fromNote = items.length > 0 && items[0].fromNote;
    // 兜底路径也可能已还原成无水印原图(API 地址内层藏 fileId),看结果
    // 说话;真降级到渲染版才说「预览图质量」。
    const allClean = items.length > 0 && items.every(function (x) {
      return String(x.still || '').indexOf('sns-img') >= 0;
    });
    // fromNote=false 的几种来源文案不同:小红书是笔记页抓取失败降级,
    // 抖音本来就是 API 单数据源,不存在「降级」,照搬会误导。
    const sourceTxt = fromNote
      ? '已通过笔记页获取无水印原图。'
      : (allClean
        ? '已获取无水印原图。'
        : (detectPlatform(data.url || '') === 'douyin' ? '已获取抖音图片。'
          : detectPlatform(data.url || '') === 'xiaohongshu' ? '笔记页不可用,已降级为预览图质量。'
          : detectPlatform(data.url || '') === 'instagram'
            ? '已获取 Instagram 图片(经解析服务转发,直链在大陆网络不可达)。'
          : '已获取图片。'));
    $('ig-note').textContent = sourceTxt
      + (liveCount ? '实况图将合成动态照片(.jpg),在支持的相册里按住即可播放。' : '');
  }

  /* ========== Render result ========== */
  function renderResult(data, noteImgs) {
    currentResult = data;
    stopPreview();
    parseLoading.classList.remove('show');
    resultView.style.display = 'block';

    const fallbackCover = gradientCover((PLATFORM_META[detectPlatform(data.url)] || PLATFORM_META.other).color);
    const cover = data.cover || fallbackCover;
    const coverImg = $('result-cover');
    /* Instagram 的封面取自 scontent.cdninstagram.com,大陆网络不可达;载不出时
       换品牌渐变占位,别把破图留在预览位上(能连上的网络照常显示真封面)。 */
    coverImg.onerror = function () {
      if (coverImg.src !== fallbackCover) coverImg.src = fallbackCover;
    };
    coverImg.src = cover;
    coverImg.alt = data.title || '封面';

    applyResultTitle(data.title || data.desc || '未命名视频');

    const platKey = detectPlatform(data.url || '') || normalizePlatKey(data.platform);
    const meta = PLATFORM_META[platKey] || PLATFORM_META.other;

    const metaEl = $('result-meta');
    metaEl.innerHTML = '';

    function pill(html) {
      const s = document.createElement('span');
      s.className = 'meta-pill';
      s.innerHTML = html;
      metaEl.appendChild(s);
    }

    pill('<span style="width:7px;height:7px;border-radius:50%;background:' + meta.color + ';display:inline-block"></span>' + meta.name);
    if (data.duration != null) {
      pill('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 8v4.5l2.5 1.5"/></svg>' + formatDuration(data.duration));
    }
    if (data.isMultiPart && data.pages && data.pages.length > 1) {
      pill('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 12h8"/></svg>' + data.pages.length + ' 个分P');
    }
    if (data.noteType === 'image' && Array.isArray(data.images)) {
      pill('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="1.5"/><path d="M4 17l5-5 4 4 3-2 4 3"/></svg>' + data.images.length + ' 张图');
    }
    if (data.videoAudioMode === 'separate') {
      pill('音视频分离');
    }

    // HLS 清单(YouTube 视频只给 .m3u8 / hls_playlist)不能交给 DownloadManager,
    // 存下来是文本清单而非视频;这类视频隐藏下载按钮,音频照常。
    // 后端下发的 /api/download 代理地址本身不带 .m3u8,要靠 mediaActions 判定
    const videoMarkedHls = !!(data.mediaActions && data.mediaActions.video === 'browser-hls-download');
    const hasVideo = !videoMarkedHls
      && ((App.hasSrc(data.downloadVideoUrl) && !isHlsUrl(data.downloadVideoUrl))
        || (App.hasSrc(data.originDownloadVideoUrl) && !isHlsUrl(data.originDownloadVideoUrl)));
    const videoIsHls = !hasVideo && (videoMarkedHls
      || isHlsUrl(data.downloadVideoUrl) || isHlsUrl(data.originDownloadVideoUrl));
    const hasAudio = App.hasSrc(data.downloadAudioUrl) || App.hasSrc(data.originDownloadAudioUrl);
    const row = $('dl-row');
    const grid = $('image-grid');
    const previewWrap = $('preview-wrap');

    if (isImageNote(data)) {
      // 图文笔记:视频预览与视频/音频按钮整块隐藏,网格负责一切动作
      data._imageItems = buildImageItems(normalizeImages(data.images), noteImgs, platKey);
      renderImageGrid(data);
      grid.style.display = 'block';
      previewWrap.style.display = 'none';
      row.style.display = 'none';
      const notice = $('result-notice');
      notice.classList.remove('is-active');
      notice.textContent = '点格子右下角的按钮逐张保存,或点「全部下载」。'
        + (data._imageItems.some(function (x) { return x.live && x.liveVideo; })
          ? '实况图在支持的相册里按住可播放。' : '');
      return;
    }

    // 非图文:恢复视频分支 UI(上一次结果可能是图文)
    grid.style.display = 'none';
    previewWrap.style.display = '';
    row.style.display = '';

    if (!hasVideo && !hasAudio) {
      row.innerHTML = '<button class="dl-btn video full" id="btn-dl-video"><span class="label">复制原始链接</span></button>';
      document.getElementById('btn-dl-video').addEventListener('click', function () {
        copyText(data.url || linkInput.value);
        showToast('已复制原始链接');
      });
    } else {
      if (!document.getElementById('btn-dl-video')) {
        row.innerHTML =
          '<button class="dl-btn video" id="btn-dl-video"><div class="prog" id="prog-video"></div>' +
          '<span class="label"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/></svg>下载视频</span></button>' +
          '<button class="dl-btn audio" id="btn-dl-audio"><div class="prog" id="prog-audio"></div>' +
          '<span class="label"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V7l10-2v11"/><circle cx="7" cy="18" r="2.2"/><circle cx="17" cy="16" r="2.2"/></svg>提取音频</span></button>';
        bindDownloadButtons();
      }
      const btnV = $('btn-dl-video');
      const btnA = $('btn-dl-audio');
      if (btnV) btnV.style.display = hasVideo ? '' : 'none';
      if (btnA) btnA.style.display = hasAudio ? '' : 'none';
    }

    const notice = $('result-notice');
    notice.classList.remove('is-active');
    notice.textContent = videoIsHls
      ? '该视频为流媒体(HLS)，暂不支持直接保存视频文件' + (hasAudio ? '，可下载音频。' : '。')
      : '点击下载后将调用系统下载器保存到手机。部分平台链接有时效，请尽快下载。';
  }

  function isHlsUrl(u) {
    return typeof u === 'string' && /\.m3u8(\?|$)|\/hls_playlist\//i.test(u);
  }

  /* ========== 结果标题(简介) ==========
     Instagram 把整段帖子简介当 title(实测 560 字),整段铺开会把下载按钮
     挤出屏幕,所以默认收成 TITLE_CLAMP_LINES 行 + 「展开」。只有真的溢出
     才显示按钮 —— 抖音/小红书的短标题完全不受影响。长按复制全文。 */
  const TITLE_CLAMP_LINES = 4;
  function applyResultTitle(text) {
    const el = $('result-title');
    const btn = $('title-toggle');
    const label = $('title-toggle-label');
    el.classList.remove('is-clamped');
    btn.classList.remove('is-open');
    btn.style.display = 'none';
    if (label) label.textContent = '展开';
    el.textContent = text;
    /* 同步量一次未折叠的真实高度(sizeof 行高):容器在 renderResult 里已
       display:block,这里读 offsetHeight 会强制同步布局,不依赖 rAF
       (壳内后台标签 rAF 会冻结,量不到)。 */
    const lineH = parseFloat(getComputedStyle(el).lineHeight) || 23;
    if (el.offsetHeight > lineH * TITLE_CLAMP_LINES + 2) {
      el.classList.add('is-clamped');
      btn.style.display = '';
    }
  }

  $('title-toggle').addEventListener('click', function () {
    const el = $('result-title');
    const collapsed = el.classList.toggle('is-clamped');
    this.classList.toggle('is-open', !collapsed);
    const label = $('title-toggle-label');
    if (label) label.textContent = collapsed ? '展开' : '收起';
  });

  /* 长按标题 = 复制全文。600ms,移动超过 10px 或提前抬手都取消 —— 弹窗自己
     有下拉关闭手势、正文还要滚动,不能让这个监听把它们吃掉(全程 passive)。 */
  (function () {
    const el = $('result-title');
    const HOLD_MS = 600, MOVE_PX = 10;
    let timer = null, sx = 0, sy = 0;
    function cancel() { if (timer) { clearTimeout(timer); timer = null; } }
    function copyAll() {
      const text = el.textContent;
      if (!text) return;
      copyText(text);
      showToast('已复制全部文字');
    }
    el.addEventListener('touchstart', function (e) {
      if (!el.textContent) return;
      const t = e.touches[0];
      sx = t.clientX; sy = t.clientY;
      cancel();
      timer = setTimeout(function () { timer = null; copyAll(); }, HOLD_MS);
    }, { passive: true });
    el.addEventListener('touchmove', function (e) {
      if (!timer) return;
      const t = e.touches[0];
      if (Math.abs(t.clientX - sx) > MOVE_PX || Math.abs(t.clientY - sy) > MOVE_PX) cancel();
    }, { passive: true });
    el.addEventListener('touchend', cancel);
    el.addEventListener('touchcancel', cancel);
    // 桌面与浏览器预览没有长按,右键同义
    el.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      copyAll();
    });
  })();


  function markDownloaded(id, kind) {
    if (!id) return;
    const list = loadHistory();
    const item = list.find(function (h) { return h.id === id; });
    if (item) {
      item.downloaded = true;
      item.downloadedKind = kind;
      saveHistory(list);
      renderHistory();
    }
  }

  /* ========== IndexedDB ========== */
  function openIDB() {
    return new Promise(function (resolve, reject) {
      const req = indexedDB.open('galaxy-downloader', 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains('files')) {
          req.result.createObjectStore('files', { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function saveFileToIDB(id, blob, filename) {
    openIDB().then(function (db) {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put({ id: id, blob: blob, filename: filename, ts: Date.now() });
      tx.oncomplete = function () {
        // 更新历史项的 localFile 字段
        const list = loadHistory();
        const item = list.find(function (h) { return h.id === id; });
        if (item) {
          const url = URL.createObjectURL(blob);
          item.localFile = url;
          saveHistory(list);
          renderHistory();
        }
      };
    }).catch(function () {});
  }

  function getFileFromIDB(id) {
    return openIDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction('files', 'readonly');
        const req = tx.objectStore('files').get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function deleteFileFromIDB(id) {
    openIDB().then(function (db) {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').delete(id);
    }).catch(function () {});
  }

  function bindDownloadButtons() {
    const bv = document.getElementById('btn-dl-video');
    const ba = document.getElementById('btn-dl-audio');
    if (bv) bv.addEventListener('click', function () { App.doDownload('video'); });
    if (ba) ba.addEventListener('click', function () { App.doDownload('audio'); });
  }
  bindDownloadButtons();

  /* ========== Ripple Effect ========== */
  function addRipple(el, e) {
    const rect = el.getBoundingClientRect();
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    const size = Math.max(rect.width, rect.height);
    ripple.style.width = ripple.style.height = size + 'px';
    const x = (e.clientX || rect.left + rect.width / 2) - rect.left - size / 2;
    const y = (e.clientY || rect.top + rect.height / 2) - rect.top - size / 2;
    ripple.style.left = x + 'px';
    ripple.style.top = y + 'px';
    el.appendChild(ripple);
    setTimeout(function () { ripple.remove(); }, 600);
  }

  document.addEventListener('click', function (e) {
    const el = e.target.closest('.send-btn, .tool-btn, .hist-act, .chip');
    if (!el) return;
    if (getComputedStyle(el).position === 'static') {
      el.style.position = 'relative';
      el.style.overflow = 'hidden';
    }
    addRipple(el, e);
  });

  /* ========== Sheet Drag to Close ========== */
  (function () {
    const sheet = document.getElementById('sheet');
    if (!sheet) return;
    let startY = 0, currentY = 0, dragging = false;

    sheet.addEventListener('touchstart', function (e) {
      if (e.target.closest('.sheet-body') && sheet.querySelector('.sheet-body').scrollTop > 0) return;
      startY = e.touches[0].clientY;
      dragging = true;
      sheet.style.transition = 'none';
    }, { passive: true });

    sheet.addEventListener('touchmove', function (e) {
      if (!dragging) return;
      currentY = e.touches[0].clientY - startY;
      if (currentY > 0) {
        sheet.style.transform = 'translate(-50%, ' + currentY + 'px)';
      }
    }, { passive: true });

    sheet.addEventListener('touchend', function () {
      if (!dragging) return;
      dragging = false;
      sheet.style.transition = '';
      if (currentY > 100) {
        closeSheet();
      } else {
        sheet.style.transform = '';
      }
      currentY = 0;
    });
  })();

  /* ========== Staggered List Animation ========== */
  function applyStaggeredAnimation(container, selector) {
    if (!container) return;
    container.querySelectorAll(selector).forEach(function (el, i) {
      el.style.animationDelay = (i * 40) + 'ms';
      el.style.animationFillMode = 'both';
    });
  }

  $('btn-parse').addEventListener('click', startParse);

  linkInput.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      startParse();
    }
  });

  /* ========== History ========== */
  function loadHistory() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); } catch { return []; }
  }
  function saveHistory(list) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 50)));
  }
  let currentHistoryId = null;
  function addHistory(data, sourceUrl, rawText) {
    const list = loadHistory();
    const id = Date.now();
    currentHistoryId = id;
    // 图文笔记不往 videoUrl/audioUrl 塞空值,原图/实况地址单独存
    const imgItems = isImageNote(data) ? (data._imageItems || []) : null;
    list.unshift({
      id: id,
      title: data.title || data.desc || '未命名',
      cover: data.cover || null,
      platform: data.platform || detectPlatform(sourceUrl) || 'other',
      url: sourceUrl,
      rawText: rawText || sourceUrl || '',
      duration: data.duration != null ? data.duration : null,
      ts: Date.now(),
      videoUrl: imgItems ? null : App.pickDownloadUrl(data, 'video'),
      audioUrl: imgItems ? null : App.pickDownloadUrl(data, 'audio'),
      imageUrls: imgItems ? imgItems.map(function (x) { return x.still; }) : null,
      liveUrls: imgItems ? imgItems.map(function (x) { return x.liveVideo || null; }) : null,
      imageCount: imgItems ? imgItems.length : null,
      downloaded: false,
      downloadedKind: null,
      localFile: null
    });
    saveHistory(list);
    renderHistory();
  }
  function renderHistory() {
    const list = loadHistory();
    const box = $('hist-list');
    const badge = $('tab-badge');
    if (list.length) {
      badge.textContent = list.length > 99 ? '99+' : String(list.length);
      badge.classList.add('show');
    } else {
      badge.classList.remove('show');
    }

    if (!list.length) {
      box.innerHTML =
        '<div class="hist-empty">' +
        '<div class="ico"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#A39E94" stroke-width="1.5"><circle cx="12" cy="12" r="8"/><path d="M12 8v4.5l3 1.8"/></svg></div>' +
        '<p>还没有下载记录<br/>去首页解析一个链接试试吧</p></div>';
      return;
    }

    box.innerHTML = list.map(function (item) {
      const platKey = normalizePlatKey(item.platform);
      const meta = PLATFORM_META[platKey] || PLATFORM_META.other;
      const cover = item.cover || gradientCover(meta.color);
      const time = formatTime(item.ts);
      const dlBadge = item.downloaded ? '<span class="hist-dl-badge">已下载</span>' : '';
      return (
        '<div class="hist-item" data-id="' + item.id + '" data-downloaded="' + (item.downloaded ? '1' : '0') + '">' +
          '<img class="hist-cover" src="' + escapeAttr(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer"/>' +
          '<div class="hist-meta">' +
            '<div class="tt">' + escapeHtml(item.title) + '</div>' +
            '<div class="sub">' +
              '<span class="p-tag">' + meta.name + '</span>' +
              (item.imageCount ? '<span>图文 · ' + item.imageCount + ' 张</span>' : '') +
              (item.duration != null ? '<span>' + formatDuration(item.duration) + '</span>' : '') +
              '<span>' + time + '</span>' +
              dlBadge +
            '</div>' +
            (function () {
              const shareText = item.rawText || item.url || '';
              if (!shareText) return '';
              return '<div class="hist-link" data-copy="' + escapeAttr(shareText) + '" title="点击复制解析前的分享文本，可粘回 App 回到原视频">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>' +
                '<span>' + escapeHtml(shareText) + '</span>' +
                '</div>';
            })() +
          '</div>' +
          '<div class="hist-actions">' +
            '<button class="hist-act" data-redo="' + escapeAttr(item.url) + '" aria-label="重新解析">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v5h5"/></svg>' +
            '</button>' +
            '<button class="hist-act del" data-del="' + item.id + '" aria-label="删除记录">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/></svg>' +
            '</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    applyStaggeredAnimation(box, '.hist-item');

    box.querySelectorAll('.hist-link').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        const text = el.getAttribute('data-copy');
        if (!text) return;
        copyText(text);
        showToast('已复制解析前分享文本，粘回对应 App 可回到原视频');
      });
    });

    box.querySelectorAll('.hist-item').forEach(function (el) {
      el.addEventListener('click', function (e) {
        if (e.target.closest('.hist-act') || e.target.closest('.hist-link')) return;
        const id = parseInt(el.getAttribute('data-id'), 10);
        const downloaded = el.getAttribute('data-downloaded') === '1';
        if (downloaded) {
          openLocalFile(id);
        }
      });
    });

    box.querySelectorAll('[data-redo]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const url = btn.getAttribute('data-redo');
        linkInput.value = url;
        updateDetectUI();
        switchPage('home');
        startParse();
      });
    });

    box.querySelectorAll('[data-del]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        deleteHistoryItem(parseInt(btn.getAttribute('data-del'), 10));
      });
    });
  }

  function deleteHistoryItem(id) {
    saveHistory(loadHistory().filter(function (h) { return h.id !== id; }));
    deleteFileFromIDB(id);
    renderHistory();
    showToast('已删除该记录');
  }

  function openLocalFile(id) {
    const list = loadHistory();
    const item = list.find(function (h) { return h.id === id; });
    if (!item) return;
    if (item.localFile) {
      window.open(item.localFile, '_blank');
      showToast('正在打开本地文件');
    } else {
      showToast('文件已保存到本地下载目录');
    }
  }

  function normalizePlatKey(p) {
    if (!p) return 'other';
    const v = String(p).toLowerCase();
    if (v.includes('douyin')) return 'douyin';
    if (v.includes('xiaohongshu') || v === 'xhs' || v.includes('xhs')) return 'xiaohongshu';
    if (v.includes('bili') || v === 'bili') return 'bilibili';
    if (v.includes('youtube') || v === 'youtu.be') return 'youtube';
    if (v.includes('instagram') || v === 'ig' || v === 'instagr.am') return 'instagram';
    if (v === 'x' || v === 'twitter') return 'x';
    return 'other';
  }
  function formatTime(ts) {
    const d = new Date(ts);
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (d.toDateString() === now.toDateString()) return '今天 ' + hh + ':' + mm;
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hh + ':' + mm;
  }

  $('btn-open-dir').addEventListener('click', function () {
    // Native bridge opens the shell's download folder (DocumentsUI); in a
    // plain browser there is no device folder to open, so just say so.
    try {
      if (window.AppBridge && typeof AppBridge.openDownloadDir === 'function') {
        AppBridge.openDownloadDir();
        return;
      }
    } catch (_) {}
    showToast('该功能需在 App 内使用');
  });

  $('btn-clear-hist').addEventListener('click', function () {
    if (!loadHistory().length) {
      showToast('暂无历史记录');
      return;
    }
    localStorage.removeItem(STORAGE_KEY);
    renderHistory();
    showToast('历史记录已清空');
  });

  /* ========== Stats / prefs ========== */
  function bumpStats() {
    const n = (parseInt(localStorage.getItem(STATS_KEY) || '0', 10) || 0) + 1;
    localStorage.setItem(STATS_KEY, String(n));
    renderStats();
  }
  function renderStats() {
    const n = parseInt(localStorage.getItem(STATS_KEY) || '0', 10) || 0;
    $('stat-count').innerHTML = n + '<em>次</em>';
  }

  $('row-clear').addEventListener('click', function () {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STATS_KEY);
    localStorage.removeItem(PREFS_KEY);
    renderHistory();
    renderStats();
    showToast('本地数据已清除');
  });

  function copyText(text) {
    // Native bridge write is synchronous and works regardless of WebView
    // clipboard-permission quirks on various ROMs.
    try {
      if (window.AppBridge && typeof AppBridge.writeClipboard === 'function') {
        AppBridge.writeClipboard(text);
        return;
      }
    } catch (_) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
    } else {
      fallbackCopy(text);
    }
  }
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
  }

  /* ========== Tabs ========== */
  function switchPage(name) {
    document.querySelectorAll('.page').forEach(function (p) {
      p.classList.toggle('active', p.id === 'page-' + name);
    });
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('active', t.getAttribute('data-page') === name);
    });
    $('pages').scrollTop = 0;
    if (name === 'history') renderHistory();
  }
  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () {
      // The tabbar sits above the sheet overlay: picking a tab while the
      // result sheet is open closes it and switches (was previously blocked
      // by the overlay, which read as "tabs stopped working").
      if (sheet.classList.contains('show')) closeSheet();
      switchPage(t.getAttribute('data-page'));
    });
  });

  /* ========== Composer dock-on-scroll ========== */
  const pagesEl = $('pages');
  const pageHome = $('page-home');
  const pasteCardEl = $('paste-card');
  const dockSentinel = $('dock-sentinel');
  let docked = false;
  let dockScroll = 0;     // scroll position where docking happened

  function updateDock() {
    const scrollTop = pagesEl.scrollTop;
    // The sentinel is not sticky, so its position always reflects the true
    // scroll geometry — even while the card itself is pinned.
    const contentY = dockSentinel.getBoundingClientRect().top -
                     pagesEl.getBoundingClientRect().top + scrollTop;
    const maxScroll = pagesEl.scrollHeight - pagesEl.clientHeight;
    // Sticky top small enough that the card can actually reach its stick
    // point within the available scroll range on any viewport.
    const pinTop = Math.max(8, Math.min(90, contentY - maxScroll + 12));
    pasteCardEl.style.setProperty('--pin-top', pinTop + 'px');
    if (!docked) {
      if (scrollTop > contentY - pinTop - 60) {
        docked = true;
        dockScroll = scrollTop;
        pageHome.classList.add('docked');
      }
    } else if (scrollTop < dockScroll - 55) {
      docked = false;
      pageHome.classList.remove('docked');
    }
  }
  // No rAF gating: rAF is starved in background tabs and the dock state
  // would freeze. The handler itself is cheap.
  pagesEl.addEventListener('scroll', updateDock, { passive: true });
  updateDock();

  /* ========== Platform chips ========== */
  const chipRowEl = $('chip-row');

  /* 右边还有被裁的芯片时,给行加右边缘渐隐提示可横向滑动 */
  function updateChipFade() {
    const more = chipRowEl.scrollWidth - chipRowEl.clientWidth - chipRowEl.scrollLeft > 2;
    chipRowEl.classList.toggle('has-more', more);
  }
  chipRowEl.addEventListener('scroll', updateChipFade, { passive: true });
  window.addEventListener('resize', updateChipFade);

  /* 桌面端没有触摸滑动,滚动条又被隐藏:把滚轮纵向增量转成行的横向滚动。
     已经在某一方向的尽头时不再拦截,让页面恢复正常的纵向滚动。 */
  chipRowEl.addEventListener('wheel', function (e) {
    const max = chipRowEl.scrollWidth - chipRowEl.clientWidth;
    if (max <= 0 || e.deltaY === 0) return;
    const cur = chipRowEl.scrollLeft;
    if ((cur <= 0 && e.deltaY < 0) || (cur >= max && e.deltaY > 0)) return;
    chipRowEl.scrollLeft = Math.max(0, Math.min(max, cur + e.deltaY));
    e.preventDefault();
  }, { passive: false });

  document.querySelectorAll('.chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      document.querySelectorAll('.chip').forEach(function (c) { c.classList.remove('on'); });
      chip.classList.add('on');
      // 选中的芯片若被裁在边缘,横向滚到完整可见
      const cl = chip.offsetLeft, cr = cl + chip.offsetWidth;
      if (cl < chipRowEl.scrollLeft) {
        chipRowEl.scrollTo({ left: cl - 12, behavior: 'smooth' });
      } else if (cr > chipRowEl.scrollLeft + chipRowEl.clientWidth) {
        chipRowEl.scrollTo({ left: cr - chipRowEl.clientWidth + 12, behavior: 'smooth' });
      }
      const p = chip.getAttribute('data-p');
      const placeholders = {
        all: '打开 App 复制分享链接，粘贴到这里…\n例如 https://v.douyin.com/xxxx',
        douyin: '粘贴抖音分享链接或口令…\n例如 https://v.douyin.com/xxxx',
        xiaohongshu: '粘贴小红书笔记链接或口令…\n例如 https://www.xiaohongshu.com/explore/…',
        bilibili: '粘贴 B 站视频链接或 b23.tv 短链…\n例如 https://www.bilibili.com/video/BV…',
        youtube: '粘贴 YouTube 视频链接…\n例如 https://youtu.be/xxxx',
        x: '粘贴 X（Twitter）推文链接…\n例如 https://x.com/user/status/xxxx',
        instagram: '粘贴 Instagram 帖子链接…\n例如 https://www.instagram.com/reel/xxxx'
      };
      linkInput.placeholder = placeholders[p] || placeholders.all;
    });
  });

  /* ========== Boot ========== */
  /* 历史封面可能是 scontent.cdninstagram.com(Instagram)——大陆网络不可达。
     载不出就藏掉,别在列表里留一个破图;error 事件不冒泡,所以用捕获阶段
     在容器上一次代理,不必每次渲染重绑。 */
  $('hist-list').addEventListener('error', function (e) {
    const img = e.target;
    if (img && img.classList && img.classList.contains('hist-cover')) {
      img.style.visibility = 'hidden';
    }
  }, true);

  renderStats();
  renderHistory();
  updateDetectUI();
  updateChipFade();

  try {
    const params = new URLSearchParams(location.search);
    const shared = params.get('url') || params.get('text') || params.get('share');
    if (shared) {
      linkInput.value = shared;
      updateDetectUI();
      setTimeout(startParse, 400);
    }
  } catch (_) {}

  window.addEventListener('paste', function (e) {
    const text = (e.clipboardData && e.clipboardData.getData('text')) || '';
    if (text && document.activeElement !== linkInput) {
      const url = extractUrl(text);
      if (url) {
        linkInput.value = text;
        updateDetectUI();
        showToast('已识别粘贴内容');
        setTimeout(startParse, 200);
      }
    }
  });

  /* Cross-file wiring consumed by download.js */
  App.showToast = showToast;
  App.markDownloaded = markDownloaded;
  App.saveFileToIDB = saveFileToIDB;
  App.showDlHint = showDlHint;
  /* download.js 按平台选下载通道(抖音直链优先,其余代理优先)需要它 */
  App.detectPlatform = detectPlatform;
  Object.defineProperty(App, 'currentResult', {
    get: function () { return currentResult; }
  });
  Object.defineProperty(App, 'currentHistoryId', {
    get: function () { return currentHistoryId; }
  });

})();
