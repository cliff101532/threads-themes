(() => {
  'use strict';

  const WEEKDAYS_ZH = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  const AVATAR_COLORS = [
    '#1b4d7a', '#2b579a', '#1c5d58', '#5c3c6b',
    '#7a3b2e', '#365838', '#4a4e69', '#1e6091'
  ];

  const liveNodeMap = new Map();
  const expandRepliesBtnMap = new Map();
  const dmConvNodeMap = new Map();

  function hashColor(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
  }

  function formatTimeParts(date) {
    if (!date || Number.isNaN(date.getTime())) {
      return {
        bucket: '今天',
        timeLabel: '剛剛',
        fullTimeLabel: '今天'
      };
    }

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfYesterday = new Date(startOfToday.getTime() - 86400000);
    const startOfWeek = new Date(startOfToday.getTime() - 6 * 86400000);

    const hours = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const period = hours < 12 ? '上午' : '下午';
    const hour12 = String(hours % 12 || 12).padStart(2, '0');
    const hm = `${period} ${hour12}:${minutes}`;
    const wd = WEEKDAYS_ZH[date.getDay()];
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');

    let bucket = '更早';
    let timeLabel = `${yyyy}/${mm}/${dd}`;

    if (date >= startOfToday) {
      bucket = '今天';
      timeLabel = hm;
    } else if (date >= startOfYesterday) {
      bucket = '昨天';
      timeLabel = `${wd} ${hm}`;
    } else if (date >= startOfWeek) {
      bucket = '本週';
      timeLabel = `${wd} ${hm}`;
    }

    return {
      bucket,
      timeLabel,
      fullTimeLabel: `${wd} ${yyyy}/${mm}/${dd} ${hm}`
    };
  }

  function isOwnedBy(node, container) {
    return node.closest('[data-pressable-container="true"]') === container;
  }

  function getSvgActionLabel(btn) {
    const aria = btn.getAttribute('aria-label');
    if (aria) return aria.trim();
    const svg = btn.querySelector('svg');
    if (!svg) return '';
    return (
      svg.getAttribute('aria-label') ||
      svg.querySelector('title')?.textContent ||
      ''
    ).trim();
  }

  function getButtonNumericText(btn) {
    // Collect text excluding <svg> (so <svg><title>讚</title></svg> never leaks into counts)
    const parts = [];
    const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.parentElement?.closest('svg')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) {
      const t = n.nodeValue.trim();
      if (t) parts.push(t);
    }
    const joined = parts.join(' ').trim();
    const match = joined.match(/[\d,.]+\s*[KkMm萬千]?/);
    return match ? match[0].replace(/\s+/g, '') : '';
  }

  function extractActions(container) {
    const result = {
      likeCount: '',
      replyCount: '',
      repostCount: '',
      shareCount: '',
      isLiked: false,
      likeBtn: null,
      replyBtn: null,
      repostBtn: null
    };

    const buttons = Array.from(container.querySelectorAll('[role="button"], button'))
      .filter((b) => isOwnedBy(b, container));

    for (const btn of buttons) {
      const label = getSvgActionLabel(btn);
      if (!label) continue;
      const countText = getButtonNumericText(btn);

      if (/^(Like|Unlike|讚|取消讚|喜歡|收回讚)/i.test(label)) {
        result.likeBtn = btn;
        result.likeCount = countText;
        const svg = btn.querySelector('svg');
        const fill = svg ? getComputedStyle(svg).color : '';
        result.isLiked =
          /^(Unlike|取消讚|收回讚)/i.test(label) ||
          /255,\s*(0|48),\s*(52|64)/.test(fill);
      } else if (/^(Comment|Reply|留言|回覆)/i.test(label)) {
        result.replyBtn = btn;
        result.replyCount = countText;
      } else if (/^(Repost|Remove repost|轉發|移除轉發)/i.test(label)) {
        result.repostBtn = btn;
        result.repostCount = countText;
      } else if (/^(Share|分享)/i.test(label)) {
        result.shareCount = countText;
      }
    }

    return result;
  }

  function rectsOverlapMostly(a, b) {
    if (!a || !b || a.width === 0 || a.height === 0 || b.width === 0 || b.height === 0) return false;
    const xOverlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const yOverlap = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const overlapArea = xOverlap * yOverlap;
    const minArea = Math.min(a.width * a.height, b.width * b.height);
    return minArea > 0 && overlapArea / minArea > 0.65;
  }

  function extractMedia(container, authorAvatarSrc) {
    const videos = [];
    const images = [];
    const seenSrc = new Set();
    const videoThumbSrcs = new Set();
    const videoRects = [];

    const videoEls = Array.from(container.querySelectorAll('video'))
      .filter((v) => isOwnedBy(v, container));

    for (const v of videoEls) {
      const src = v.currentSrc || v.src || v.querySelector('source')?.src || '';
      const vRect = v.getBoundingClientRect();
      if (vRect.width > 20 && vRect.height > 20) videoRects.push(vRect);

      let poster = v.poster || '';
      const wrapper = v.closest('[role="button"]') || v.parentElement?.parentElement || v.parentElement;
      if (wrapper && container.contains(wrapper)) {
        wrapper.querySelectorAll('img').forEach((im) => {
          if (im.src) {
            videoThumbSrcs.add(im.src);
            if (!poster) poster = im.src;
          }
        });
      }
      if (src || poster) {
        videos.push({ src, poster });
      }
    }

    const imgEls = Array.from(container.querySelectorAll('img'))
      .filter((img) => isOwnedBy(img, container));

    for (const img of imgEls) {
      const src = img.src || '';
      if (!src || seenSrc.has(src) || videoThumbSrcs.has(src)) continue;
      if (authorAvatarSrc && src === authorAvatarSrc) continue;

      const alt = (img.alt || '').toLowerCase();
      if (
        alt.includes('profile picture') ||
        alt.includes('大頭貼') ||
        alt.includes('頭像')
      ) {
        continue;
      }

      const parentLink = img.closest('a');
      if (parentLink) {
        const href = parentLink.getAttribute('href') || '';
        if (/^\/@[^/]+\/?$/.test(href)) continue;
        if (href.startsWith('https://l.threads.com/') || href.startsWith('http')) {
          continue;
        }
      }

      // Skip video poster thumbnails that visually overlap a <video> element
      if (videoRects.length > 0) {
        const iRect = img.getBoundingClientRect();
        if (videoRects.some((vr) => rectsOverlapMostly(iRect, vr))) continue;
      }

      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      if ((w > 0 && w < 44) && (h > 0 && h < 44)) continue;

      seenSrc.add(src);
      images.push({ src, alt: img.alt || '' });
    }

    return { images, videos };
  }

  function extractLinkCards(container) {
    const cards = [];
    const seen = new Set();
    const links = Array.from(container.querySelectorAll('a[href]'))
      .filter((a) => isOwnedBy(a, container));

    for (const a of links) {
      const href = a.getAttribute('href') || '';
      if (!href.startsWith('http://') && !href.startsWith('https://')) continue;
      if (href.includes('threads.com/@') || href.includes('threads.net/@')) continue;

      const imgEl = a.querySelector('img');
      let thumb = imgEl?.src || '';
      if (!thumb) {
        const bgNode = Array.from(a.querySelectorAll('[style*="background-image"]'))[0];
        const m = bgNode?.style?.backgroundImage?.match(/url\(["']?([^"')]+)["']?\)/);
        if (m) thumb = m[1];
      }

      const hasPreviewImg = Boolean(thumb);
      const text = (a.innerText || '').trim();
      const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
      const isCardLike = hasPreviewImg || lines.length >= 2;
      if (!isCardLike) continue;

      let displayUrl = href;
      try {
        const u = new URL(href);
        if (u.hostname === 'l.threads.com' && u.searchParams.get('u')) {
          displayUrl = u.searchParams.get('u');
        }
      } catch (_) {
        // Keep original href
      }

      if (seen.has(displayUrl)) continue;
      seen.add(displayUrl);

      let fallbackDomain = displayUrl;
      try {
        fallbackDomain = new URL(displayUrl).hostname.replace(/^www\./, '');
      } catch (_) {
        // Keep displayUrl
      }

      const firstLooksDomain = lines[0] && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(lines[0]);
      const domain = firstLooksDomain ? lines[0] : fallbackDomain;
      const contentLines = firstLooksDomain ? lines.slice(1) : lines;
      const title = contentLines[0] || displayUrl;
      const subtitle = contentLines.slice(1).join(' · ');

      cards.push({
        url: displayUrl,
        domain,
        title,
        subtitle,
        thumb
      });
    }

    return cards;
  }

  const BLOCK_TAGS = new Set(['DIV', 'P', 'BR', 'LI', 'SECTION', 'ARTICLE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

  function extractStructuredText(root) {
    let out = '';
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        out += node.nodeValue || '';
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName;
      if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return;
      if (tag === 'BR') {
        out += '\n';
        return;
      }
      const isBlock = BLOCK_TAGS.has(tag);
      if (isBlock && out && !out.endsWith('\n')) out += '\n';
      for (const child of node.childNodes) {
        walk(child);
      }
      if (isBlock && out && !out.endsWith('\n')) out += '\n';
    }
    walk(root);
    return out;
  }

  function extractBodyText(container, author, topicTag, actionButtons) {
    const clone = container.cloneNode(true);

    // Strip nested quoted posts & all SVGs (removes <title>儲存</title>, <title>讚</title>, etc.)
    clone.querySelectorAll('[data-pressable-container="true"], svg').forEach((n) => n.remove());

    // Strip videos & media players
    clone.querySelectorAll('video, [aria-label="Video player"], [aria-label="影片播放器"]').forEach((n) => n.remove());

    // Strip header links (author profile, timestamp, topic tag) & external link preview cards
    clone.querySelectorAll('a').forEach((a) => {
      if (a.querySelector('img')) {
        a.remove();
        return;
      }
      const href = a.getAttribute('href') || '';
      if (a.querySelector('time')) {
        a.remove();
        return;
      }
      if (href.includes('tag_id=') || href.includes('serp_type=tags')) {
        a.remove();
        return;
      }
      if (/^\/@[^/]+\/?$/.test(href)) {
        const txt = (a.textContent || '').trim();
        if (!txt || txt === author || txt === `@${author}`) {
          a.remove();
        }
      }
    });

    // Strip action buttons, bookmark/save, More, Translate, carousel pills
    clone.querySelectorAll('[role="button"], button').forEach((btn) => {
      const text = (btn.textContent || '').trim();
      const aria = (btn.getAttribute('aria-label') || '').trim();
      if (
        /^(Like|Unlike|Comment|Reply|Repost|Remove repost|Share|Save|Unsave|Bookmark|More|Audio|Mute|Unmute|讚|取消讚|留言|回覆|轉發|分享|儲存|已儲存|取消儲存|收藏|更多|翻譯|Translate|See translation|See original|查看翻譯|顯示原文|顯示更多|See more)/i.test(aria) ||
        /^(Translate|翻譯|查看翻譯|顯示原文|儲存|已儲存|取消儲存|收藏|讚|留言|回覆|轉發|分享|更多|Audio is muted|已靜音|Follow|追蹤|Following|追蹤中|AI\s*內容|AI\s*info|\d+\s*\/\s*\d+)$/i.test(text)
      ) {
        btn.remove();
      }
    });

    // Extract text preserving real block line breaks even on detached clone
    const rawText = extractStructuredText(clone).replace(/\u00A0/g, ' ');
    let lines = rawText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const skipFirstSet = new Set([
      author,
      `@${author}`,
      topicTag,
      '·',
      '•',
      'Author',
      '作者',
      'Verified',
      '已驗證',
      'Pinned',
      '已置頂',
      'Follow',
      '追蹤'
    ].filter(Boolean));

    while (lines.length > 0 && skipFirstSet.has(lines[0])) {
      lines.shift();
    }

    if (lines.length > 0 && /^\d+[smhdw]$|^剛剛$|^\d+\s*(秒|分鐘|小時|天|週)/.test(lines[0])) {
      lines.shift();
    }
    while (lines.length > 0 && skipFirstSet.has(lines[0])) {
      lines.shift();
    }

    // Filter out standalone noise lines (carousel counters, AI badge, bookmark label, trailing action counts)
    const trailingCounts = new Set(
      [actionButtons.likeCount, actionButtons.replyCount, actionButtons.repostCount, actionButtons.shareCount].filter(Boolean)
    );
    lines = lines.filter((line) => !/^(儲存|已儲存|AI\s*內容|AI\s*info|\d+\s*\/\s*\d+|Translate|查看翻譯|翻譯)$/i.test(line));
    while (lines.length > 0 && trailingCounts.has(lines[lines.length - 1])) {
      lines.pop();
    }

    lines = lines
      .map((line) => line.replace(/\s*(Translate|查看翻譯|翻譯|儲存|AI\s*內容)$/i, '').trim())
      .filter(Boolean);

    return lines.join('\n').trim();
  }

  function parsePostContainer(container, isNested = false) {
    const ownedLinks = Array.from(container.querySelectorAll('a[href]'))
      .filter((a) => isOwnedBy(a, container));

    const timeLink = ownedLinks.find((a) => a.querySelector('time'));
    const timeEl = timeLink?.querySelector('time') ||
      Array.from(container.querySelectorAll('time')).find((t) => isOwnedBy(t, container));

    const postHref = timeLink?.getAttribute('href') || '';
    const postMatch = postHref.match(/\/@([^/]+)\/post\/([A-Za-z0-9_-]+)/);

    const authorLink = ownedLinks.find((a) => {
      const h = a.getAttribute('href') || '';
      return /^\/@[^/]+\/?$/.test(h);
    });

    const author =
      postMatch?.[1] ||
      (authorLink?.getAttribute('href') || '').replace(/^\/@/, '').replace(/\/$/, '') ||
      'unknown';

    if (author === 'unknown' && !postMatch) return null;

    const postId = postMatch?.[2] || `post-${author}-${(container.innerText || '').slice(0, 32).replace(/\W+/g, '')}`;
    const baseOrigin = /^https?:$/i.test(location.protocol)
      ? location.origin
      : 'https://www.threads.com';
    const fullUrl = postHref
      ? new URL(postHref, baseOrigin).href
      : `${baseOrigin}/@${author}`;

    const avatarImg = ownedLinks
      .filter((a) => /^\/@[^/]+\/?$/.test(a.getAttribute('href') || ''))
      .map((a) => a.querySelector('img'))
      .find(Boolean);
    const authorAvatarSrc = avatarImg?.src || '';

    const topicLink = ownedLinks.find((a) => {
      const h = a.getAttribute('href') || '';
      return h.includes('tag_id=') || h.includes('serp_type=tags');
    });
    const topicTag = (topicLink?.innerText || '').trim();

    const dtAttr = timeEl?.getAttribute('datetime');
    const dateObj = dtAttr ? new Date(dtAttr) : null;
    const { bucket, timeLabel, fullTimeLabel } = formatTimeParts(dateObj);
    const rawRelTime = (timeEl?.innerText || '').trim();

    const rawTextHead = (container.innerText || '').split('\n').slice(0, 6).map((s) => s.trim());
    const isAuthorBadge = rawTextHead.some((line) => /^(Author|作者)$/i.test(line));

    const actions = extractActions(container);
    const media = extractMedia(container, authorAvatarSrc);
    const linkCards = extractLinkCards(container);
    const bodyText = extractBodyText(container, author, topicTag, actions);

    // Parse nested quoted post if present
    let quotedPost = null;
    if (!isNested) {
      const nestedContainer = container.querySelector('[data-pressable-container="true"]');
      if (nestedContainer) {
        quotedPost = parsePostContainer(nestedContainer, true);
      }
    }

    // Build Outlook-style subject & preview
    const textLines = bodyText.split('\n').map((s) => s.trim()).filter(Boolean);
    let subjectBase = textLines[0] || '';
    if (!subjectBase && topicTag) subjectBase = `${topicTag} 討論通知`;
    if (!subjectBase && media.videos.length > 0) subjectBase = `傳送了 ${media.videos.length} 段影片附件`;
    if (!subjectBase && media.images.length > 0) subjectBase = `傳送了 ${media.images.length} 張圖片附件`;
    if (!subjectBase && quotedPost) subjectBase = `轉寄：${quotedPost.author} 的訊息`;
    if (!subjectBase) subjectBase = `來自 ${author} 的新訊息`;

    const cleanSubject = subjectBase.length > 68 ? `${subjectBase.slice(0, 68)}…` : subjectBase;
    const previewText =
      textLines.slice(1).join(' ') ||
      bodyText ||
      (quotedPost ? `Re: ${quotedPost.author}: ${quotedPost.bodyText}` : '') ||
      (media.images.length || media.videos.length ? '（此郵件包含多媒體附件）' : '點擊以檢視完整內容');

    if (!isNested) {
      liveNodeMap.set(postId, container);
    }

    return {
      id: postId,
      author,
      email: `${author}@threads.mail`,
      avatarLetter: (author[0] || 'U').toUpperCase(),
      avatarColor: hashColor(author),
      avatarUrl: authorAvatarSrc,
      topicTag,
      url: fullUrl,
      postHref,
      timestamp: dateObj ? dateObj.getTime() : Date.now(),
      rawRelTime,
      bucket,
      timeLabel: dateObj ? timeLabel : (rawRelTime || '剛剛'),
      fullTimeLabel: dateObj ? fullTimeLabel : (rawRelTime || '今天'),
      subjectBase: cleanSubject,
      preview: previewText.slice(0, 120),
      bodyText,
      images: media.images,
      videos: media.videos,
      linkCards,
      quotedPost,
      likeCount: actions.likeCount,
      replyCount: actions.replyCount,
      repostCount: actions.repostCount,
      shareCount: actions.shareCount,
      isLiked: actions.isLiked,
      hasMedia: media.images.length > 0 || media.videos.length > 0,
      hasReplyCountNum: parseCompactNumber(actions.replyCount),
      likeCountNum: parseCompactNumber(actions.likeCount),
      isAuthor: isAuthorBadge,
      replyDepth: 0,
      parentAuthor: '',
      hasExpandReplies: false,
      expandRepliesLabel: ''
    };
  }

  function parseCompactNumber(str) {
    if (!str) return 0;
    const clean = str.replace(/,/g, '').trim();
    const m = clean.match(/^([\d.]+)\s*([KkMm萬千]?)$/);
    if (!m) return parseInt(clean, 10) || 0;
    const num = parseFloat(m[1]);
    const unit = m[2].toUpperCase();
    if (unit === 'K' || unit === '千') return Math.round(num * 1000);
    if (unit === '萬') return Math.round(num * 10000);
    if (unit === 'M') return Math.round(num * 1000000);
    return Math.round(num);
  }

  function isVisibleInActiveScreen(el) {
    if (!el || !document.contains(el)) return false;
    if (el.closest('[hidden]')) return false;
    // Inactive Meta Comet views are hidden with [hidden]/display:none so offsetParent is null and rect is 0x0
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 100 && rect.height >= 20;
  }

  function getTopLevelContainers() {
    const all = Array.from(document.querySelectorAll('[data-pressable-container="true"]'));
    return all.filter((el) => {
      if (el.closest('#to-outlook-root')) return false;
      if (!isVisibleInActiveScreen(el)) return false;
      const parent = el.parentElement?.closest('[data-pressable-container="true"]');
      return !parent;
    });
  }

  function getPostDetailIdFromUrl() {
    const m = location.pathname.match(/\/@[^/]+\/post\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
  }

  const EXPAND_REPLY_RE = /^(顯示回覆|顯示更多回覆|查看回覆|顯示\s*\d+\s*則回覆|查看其他.*回覆|View replies|View more replies|Show replies|View \d+ more repl|Show \d+ more repl)/i;

  function findExpandRepliesButton(scopeEl, excludedContainers) {
    if (!scopeEl) return null;
    const candidates = Array.from(scopeEl.querySelectorAll('a, button, [role="button"]'));
    for (const el of candidates) {
      if (el.closest('#to-outlook-root')) continue;
      if (excludedContainers.some((c) => c.contains(el))) continue;
      const txt = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
      if (txt && txt.length <= 40 && EXPAND_REPLY_RE.test(txt)) {
        return { el, label: txt };
      }
    }
    return null;
  }

  function findReplyClusterAnchor(container, mainContainer) {
    // Walk up 1..3 levels to find the thread-group wrapper (excludes ancestors containing mainPost or >= 8 replies)
    let cur = container.parentElement;
    let best = container.parentElement;
    for (let depth = 0; depth < 3 && cur && cur !== document.body; depth++) {
      if (mainContainer && cur.contains(mainContainer)) break;
      const topInside = Array.from(cur.querySelectorAll('[data-pressable-container="true"]'))
        .filter((n) => !n.parentElement?.closest('[data-pressable-container="true"]'));
      if (topInside.length >= 1 && topInside.length <= 6) {
        best = cur;
      } else {
        break;
      }
      cur = cur.parentElement;
    }
    return best;
  }

  // ================= RIGHT SIDEBAR (最新趨勢話題 / 追蹤建議) =================
  const SIDEBAR_HEADINGS = {
    trending: /^(最新趨勢話題|趨勢話題|熱門話題|Trending( now| topics)?)$/i,
    suggested: /^(追蹤建議|推薦追蹤|Suggested for you|Suggestions for you|Follow suggestions|Who to follow)$/i
  };
  const TOPIC_COUNT_RE = /^[\d,.]+\s*(萬|千|K|M)?\s*(則貼文|篇貼文|posts?)$/i;
  const FOLLOW_BTN_RE = /^(追蹤|Follow|追蹤中|Following|已追蹤|已要求|Requested)$/i;
  const FOLLOWING_RE = /^(追蹤中|Following|已追蹤|已要求|Requested)$/i;
  const FOLLOWERS_RE = /(位粉絲|粉絲|followers?)$/i;
  const sidebarNodeMap = new Map(); // id -> { openEl, followEl }

  function textLinesOf(el) {
    return (el.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
  }

  // Locate each sidebar section by its heading, then widen to the largest
  // ancestor that still lives in the right column and doesn't swallow the
  // other section or the main feed.
  function findSidebarSections() {
    const headings = {};
    const candidates = document.querySelectorAll('h1, h2, h3, [role="heading"], span');
    for (const el of candidates) {
      if (el.childElementCount > 1) continue;
      const txt = (el.textContent || '').trim();
      if (!txt || txt.length > 24) continue;
      for (const [kind, re] of Object.entries(SIDEBAR_HEADINGS)) {
        if (headings[kind] || !re.test(txt)) continue;
        if (el.closest('#to-outlook-root') || el.closest('[hidden]')) continue;
        // Short headings are < 100px wide, so isVisibleInActiveScreen() would reject them.
        const r = el.getBoundingClientRect();
        if (el.offsetParent === null || r.width === 0 || r.height === 0) continue;
        headings[kind] = el;
      }
      if (headings.trending && headings.suggested) break;
    }

    const sections = {};
    for (const [kind, heading] of Object.entries(headings)) {
      const other = Object.entries(headings).find(([k]) => k !== kind)?.[1] || null;
      const hRect = heading.getBoundingClientRect();
      let best = heading.parentElement;
      let cur = heading.parentElement;
      while (cur && cur !== document.body) {
        if (other && cur.contains(other)) break;
        const r = cur.getBoundingClientRect();
        if (r.left < hRect.left - 48 || r.width > 520) break;
        best = cur;
        cur = cur.parentElement;
      }
      if (best) sections[kind] = best;
    }
    return sections;
  }

  function parseTrendingSection(root) {
    const countLeaves = Array.from(root.querySelectorAll('span, div')).filter(
      (el) => el.childElementCount === 0 && TOPIC_COUNT_RE.test((el.textContent || '').trim())
    );
    const items = [];
    const seen = new Set();
    for (const leaf of countLeaves) {
      let item = leaf;
      while (
        item.parentElement &&
        item.parentElement !== root &&
        countLeaves.filter((c) => item.parentElement.contains(c)).length === 1
      ) {
        item = item.parentElement;
      }
      const lines = textLinesOf(item);
      const countLine = lines.find((l) => TOPIC_COUNT_RE.test(l)) || '';
      const title = lines.find((l) => l !== countLine) || '';
      if (!title) continue;
      const id = `tr:${title}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const summary = lines.filter((l) => l !== title && l !== countLine).join(' ');
      const openEl = item.closest('a[href], [role="link"], [role="button"]') || item;
      sidebarNodeMap.set(id, { openEl, followEl: null });
      items.push({
        id,
        kind: 'trending',
        title,
        summary,
        countLabel: countLine,
        href: openEl.getAttribute?.('href') || ''
      });
    }
    return items;
  }

  function parseSuggestedSection(root) {
    const userOf = (a) => {
      const m = (a.getAttribute('href') || '').match(/^\/@([^/?#]+)\/?$/);
      return m ? m[1] : null;
    };
    const links = Array.from(root.querySelectorAll('a[href^="/@"]')).filter(userOf);
    const byUser = new Map();
    for (const a of links) {
      const u = userOf(a);
      if (!byUser.has(u)) byUser.set(u, a);
    }

    const items = [];
    for (const [username, link] of byUser.entries()) {
      let item = link;
      while (item.parentElement && item.parentElement !== root) {
        const usersInside = new Set(
          Array.from(item.parentElement.querySelectorAll('a[href^="/@"]')).map(userOf).filter(Boolean)
        );
        if (usersInside.size > 1) break;
        item = item.parentElement;
      }

      const followEl = Array.from(item.querySelectorAll('button, [role="button"]')).find((b) =>
        FOLLOW_BTN_RE.test((b.innerText || b.textContent || '').trim())
      ) || null;
      const followText = followEl ? (followEl.innerText || followEl.textContent || '').trim() : '';

      const lines = textLinesOf(item).filter((l) => l !== followText && l !== username);
      const followersLabel = lines.find((l) => FOLLOWERS_RE.test(l)) || '';
      const rest = lines.filter((l) => l !== followersLabel);
      const id = `sg:${username}`;
      sidebarNodeMap.set(id, { openEl: link, followEl });
      items.push({
        id,
        kind: 'suggested',
        username,
        displayName: rest[0] || '',
        bio: rest.slice(1).join('\n'),
        followersLabel,
        isFollowing: FOLLOWING_RE.test(followText),
        avatarLetter: (username[0] || 'U').toUpperCase(),
        avatarColor: hashColor(username)
      });
    }
    return items;
  }

  function scrapeSidebar() {
    const sections = findSidebarSections();
    return {
      roots: Object.values(sections),
      data: {
        trending: sections.trending ? parseTrendingSection(sections.trending) : [],
        suggested: sections.suggested ? parseSuggestedSection(sections.suggested) : []
      }
    };
  }

  function openSidebarItem(id) {
    const ref = sidebarNodeMap.get(id);
    if (!ref?.openEl || !document.contains(ref.openEl)) return false;
    ref.openEl.click();
    return true;
  }

  function followSidebarSuggestion(id) {
    const ref = sidebarNodeMap.get(id);
    if (!ref?.followEl || !document.contains(ref.followEl)) return false;
    ref.followEl.click();
    return true;
  }

  const DM_UI_NOISE_RE = /^(訊息|私訊|新訊息|搜尋|主要|一般|陌生訊息|要求|已讀|傳送中|傳送|回覆|更多|Messages|New message|Search|Primary|General|Requests|Seen|Sent|Sending|Send|Reply|More|Message\.\.\.|輸入訊息[….]*|發送訊息[….]*|傳送訊息[….]*)$/i;
  const DM_TIME_LINE_RE = /^(\d{1,2}:\d{2}|(上午|下午)\s*\d{1,2}:\d{2}|(今天|昨天|週[一二三四五六日]).*|(\d{1,2}[月/]\d{1,2}[日]?.*)|\d+\s*[smhdw分小時天週]|剛剛|Just now)$/i;

  function findDmComposer() {
    const els = Array.from(document.querySelectorAll('[role="textbox"][contenteditable="true"], [contenteditable="true"], textarea'))
      .filter((el) => !el.closest('#to-outlook-root') && !el.closest('[hidden]'));
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width >= 100 && r.height >= 16 && r.top > window.innerHeight * 0.45) {
        return el;
      }
    }
    return null;
  }

  function scrapeDmConversations() {
    dmConvNodeMap.clear();
    const list = [];
    const seen = new Set();

    const linkCandidates = Array.from(document.querySelectorAll('a[href*="/messages/"], a[href*="/direct/t/"]'))
      .filter((a) => {
        if (a.closest('#to-outlook-root') || a.closest('[hidden]')) return false;
        const r = a.getBoundingClientRect();
        return r.width >= 140 && r.height >= 40 && r.height <= 150;
      });

    let items = linkCandidates;
    if (!items.length) {
      items = Array.from(document.querySelectorAll('[role="listitem"], [role="row"], [role="button"]'))
        .filter((el) => {
          if (el.closest('#to-outlook-root') || el.closest('[hidden]')) return false;
          if (el.closest('nav')) return false;
          const r = el.getBoundingClientRect();
          if (r.left < 36 || r.left > window.innerWidth * 0.48) return false;
          if (r.width < 160 || r.width > 480 || r.height < 48 || r.height > 130) return false;
          if (!el.querySelector('img')) return false;
          const lines = textLinesOf(el);
          return lines.length >= 1 && lines.length <= 6 && !DM_UI_NOISE_RE.test(lines[0]);
        });
      // Drop nested duplicates
      items = items.filter((el) => !items.some((other) => other !== el && other.contains(el)));
    }

    items.forEach((el, idx) => {
      const href = el.getAttribute('href') || el.querySelector('a[href*="/messages/"], a[href*="/direct/t/"]')?.getAttribute('href') || '';
      const idMatch = href.match(/\/(?:messages|direct\/t)\/([^/?#]+)/);
      const lines = textLinesOf(el).filter((l) => l !== '·' && l !== '•');
      const name = lines[0] || `聯絡人 ${idx + 1}`;
      if (DM_UI_NOISE_RE.test(name)) return;

      const id = idMatch?.[1] || `dm-${idx}-${name.slice(0, 24).replace(/\W+/g, '')}`;
      if (seen.has(id)) return;
      seen.add(id);

      let timeLabel = '';
      const rest = lines.slice(1).filter((l) => {
        if (!timeLabel && DM_TIME_LINE_RE.test(l)) {
          timeLabel = l;
          return false;
        }
        return true;
      });
      const preview = rest.join(' · ') || '點擊檢視私訊內容';
      const avatarUrl = el.querySelector('img')?.src || '';
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      const firstTextEl = el.querySelector('span, div');
      const fw = firstTextEl ? Number(getComputedStyle(firstTextEl).fontWeight) || 400 : 400;
      const unread = aria.includes('unread') || aria.includes('未讀') || fw >= 650;
      const active = Boolean(
        (href && location.pathname.startsWith(href.split('?')[0])) ||
        el.getAttribute('aria-current') === 'page' ||
        el.getAttribute('aria-selected') === 'true'
      );

      dmConvNodeMap.set(id, el);
      list.push({
        id,
        name,
        email: `${name.replace(/\s+/g, '.').toLowerCase()}@threads.dm`,
        avatarLetter: (name[0] || 'D').toUpperCase(),
        avatarColor: hashColor(name),
        avatarUrl,
        preview: preview.slice(0, 120),
        timeLabel: timeLabel || '',
        unread,
        active
      });
    });

    return list;
  }

  function scrapeMessagesPage() {
    const conversations = scrapeDmConversations();
    const activeConv = conversations.find((c) => c.active) || null;
    const composer = findDmComposer();

    let pane = null;
    if (composer) {
      let cur = composer.parentElement;
      while (cur && cur !== document.body) {
        const r = cur.getBoundingClientRect();
        if (r.width >= 300 && r.height >= 300 && r.left >= 180) {
          // Stop before swallowing the conversation list
          const hasManyConvs = conversations.length >= 2 &&
            conversations.filter((c) => {
              const node = dmConvNodeMap.get(c.id);
              return node && cur.contains(node);
            }).length >= 2;
          if (hasManyConvs) break;
          pane = cur;
        }
        cur = cur.parentElement;
      }
    }

    let activeTitle = activeConv?.name || '';
    const messages = [];

    if (pane) {
      const paneRect = pane.getBoundingClientRect();
      const compRect = composer ? composer.getBoundingClientRect() : { top: paneRect.bottom };
      const headerBottom = paneRect.top + 68;

      if (!activeTitle) {
        const headerEls = Array.from(pane.querySelectorAll('h1, h2, h3, [role="heading"], a[href^="/@"], span'))
          .filter((el) => {
            if (el.childElementCount > 1) return false;
            const r = el.getBoundingClientRect();
            return r.top >= paneRect.top && r.bottom <= headerBottom + 24 && r.width > 10;
          });
        const found = headerEls.find((el) => {
          const t = (el.textContent || '').trim();
          return t && t.length <= 40 && !DM_UI_NOISE_RE.test(t);
        });
        if (found) activeTitle = (found.textContent || '').trim();
      }

      const rawBlocks = Array.from(pane.querySelectorAll('[role="row"], [dir="auto"]'))
        .filter((el) => {
          if (composer && (el === composer || composer.contains(el) || el.contains(composer))) return false;
          const r = el.getBoundingClientRect();
          if (r.width < 8 || r.height < 12) return false;
          if (r.top < headerBottom - 6 || r.bottom > compRect.top + 4) return false;
          return true;
        });

      // Keep leaf-ish blocks without double-counting nested [dir="auto"] inside [role="row"]
      const leafBlocks = rawBlocks.filter((el) => {
        if (el.getAttribute('role') === 'row') {
          return !el.querySelector('[dir="auto"]');
        }
        return !rawBlocks.some((other) => other !== el && el.contains(other));
      });

      let currentTime = '';
      const seenMsgKeys = new Set();
      leafBlocks.forEach((el, idx) => {
        const text = (el.innerText || el.textContent || '').trim();
        const imgs = Array.from(el.querySelectorAll('img'))
          .filter((im) => {
            const ir = im.getBoundingClientRect();
            return im.src && (ir.width >= 48 || ir.height >= 48);
          })
          .map((im) => ({ src: im.src, alt: im.alt || '' }));

        if (!text && !imgs.length) return;
        if (text && DM_UI_NOISE_RE.test(text) && !imgs.length) return;
        const r = el.getBoundingClientRect();
        const centerX = (r.left + r.right) / 2;
        const paneCenterX = paneRect.left + paneRect.width / 2;
        const isCentered = Math.abs(centerX - paneCenterX) < paneRect.width * 0.2;

        if (text && DM_TIME_LINE_RE.test(text) && !imgs.length && text.length <= 28) {
          if (isCentered && !/^\d+\s*[smhdw分小時天週]$/.test(text)) {
            currentTime = text;
          }
          return;
        }
        if (text === activeTitle && !imgs.length) return;

        const isMine = centerX > paneRect.left + paneRect.width * 0.52;
        const key = `${idx}:${Math.round(r.top)}:${text.slice(0, 40)}`;
        if (seenMsgKeys.has(key)) return;
        seenMsgKeys.add(key);

        messages.push({
          id: `dm-msg-${idx}`,
          text,
          images: imgs,
          isMine,
          timeLabel: currentTime
        });
      });
    }

    return {
      mode: 'messages',
      conversations,
      activeConvId: activeConv?.id || (activeTitle ? `active:${activeTitle}` : ''),
      activeTitle,
      messages,
      hasComposer: Boolean(composer)
    };
  }

  function openDmConversation(convId) {
    const el = dmConvNodeMap.get(convId);
    if (!el || !document.contains(el)) return false;
    el.click();
    return true;
  }

  function findDmFileInput() {
    const composer = findDmComposer();
    if (!composer) return null;
    let cur = composer.parentElement;
    for (let i = 0; i < 6 && cur && cur !== document.body; i++) {
      const inp = Array.from(cur.querySelectorAll('input[type="file"]'))
        .find((el) => !el.closest('#to-outlook-root'));
      if (inp) return inp;
      cur = cur.parentElement;
    }
    const all = Array.from(document.querySelectorAll('input[type="file"]'))
      .filter((el) => !el.closest('#to-outlook-root'));
    return all[all.length - 1] || null;
  }

  function triggerDmFilePicker(onPicked) {
    const nativeInput = findDmFileInput();
    if (nativeInput) {
      const handler = () => {
        const names = Array.from(nativeInput.files || []).map((f) => f.name).filter(Boolean);
        if (names.length && typeof onPicked === 'function') {
          onPicked(names);
        }
      };
      nativeInput.addEventListener('change', handler, { once: true });
      nativeInput.click();
      return { ok: true, mode: 'input' };
    }

    const composer = findDmComposer();
    if (composer) {
      const scope = composer.closest('form') || composer.parentElement?.parentElement?.parentElement || document.body;
      const attachBtn = Array.from(scope.querySelectorAll('button, [role="button"]')).find((b) => {
        if (b.closest('#to-outlook-root')) return false;
        const lbl = getSvgActionLabel(b);
        return /(photo|video|image|media|attach|圖片|相片|影片|附件|媒體)/i.test(lbl);
      });
      if (attachBtn) {
        attachBtn.click();
        return { ok: true, mode: 'button' };
      }
    }
    return { ok: false };
  }

  function attachDmFiles(files) {
    const fileList = Array.from(files || []);
    if (!fileList.length) return false;
    const nativeInput = findDmFileInput();
    if (!nativeInput) return false;
    try {
      const dt = new DataTransfer();
      for (const f of fileList) dt.items.add(f);
      nativeInput.files = dt.files;
      nativeInput.dispatchEvent(new Event('input', { bubbles: true }));
      nativeInput.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch (_) {
      return false;
    }
  }

  function sendDmMessage(text, opts = {}) {
    const clean = String(text || '').trim();
    const allowEmpty = Boolean(opts.allowEmpty);
    if (!clean && !allowEmpty) return false;
    const composer = findDmComposer();
    if (!composer) return false;

    composer.focus();
    if (clean) {
      if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
        composer.value = clean;
        composer.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        try {
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(composer);
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('insertText', false, clean);
        } catch (_) {
          composer.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: clean }));
        }
      }
    }

    setTimeout(() => {
      composer.focus();
      const scope = composer.closest('form') || composer.parentElement?.parentElement?.parentElement || document.body;
      const sendBtn = Array.from(scope.querySelectorAll('button, [role="button"]')).find((b) => {
        if (b.closest('#to-outlook-root')) return false;
        const lbl = getSvgActionLabel(b);
        const txt = (b.innerText || b.textContent || '').trim();
        return /^(Send|傳送|送出)$/i.test(lbl) || /^(Send|傳送|送出)$/i.test(txt);
      });
      if (sendBtn) {
        sendBtn.click();
      } else {
        composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      }
    }, clean ? 90 : 140);

    return true;
  }

  function scrapePage() {
    if (isMessagesPage()) {
      return scrapeMessagesPage();
    }
    const sidebar = scrapeSidebar();
    const containers = getTopLevelContainers().filter(
      (c) => !sidebar.roots.some((r) => r.contains(c))
    );
    const entries = [];
    const seenIds = new Set();

    for (const c of containers) {
      const post = parsePostContainer(c, false);
      if (post && !seenIds.has(post.id)) {
        seenIds.add(post.id);
        entries.push({ post, container: c });
      }
    }

    const detailId = getPostDetailIdFromUrl();
    if (detailId) {
      const mainEntry = entries.find((e) => e.post.id === detailId) || null;
      if (!mainEntry) {
        // Detail screen is still transitioning / hydrating; don't mistake background feed posts for replies
        return {
          mode: 'detail-loading',
          detailId,
          mainPost: null,
          replies: []
        };
      }

      const mainPost = mainEntry.post;
      const mainContainer = mainEntry.container;
      const mainRect = mainContainer.getBoundingClientRect();

      // Only include replies in the SAME main column & strictly AFTER the main post (excludes hidden feed + right sidebar "引用內容")
      const replyEntries = entries.filter((e) => {
        if (e.post.id === mainPost.id) return false;
        const pos = mainContainer.compareDocumentPosition(e.container);
        if (!(pos & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
        const r = e.container.getBoundingClientRect();
        // Must align horizontally with the main column (rejects right sidebar panels)
        const overlapX = Math.min(mainRect.right, r.right) - Math.max(mainRect.left, r.left);
        if (overlapX < Math.min(mainRect.width, r.width) * 0.45) return false;
        return true;
      });

      // Group replies into nested clusters (樓中樓) by shared thread-group wrapper
      const clusterRoots = new Map();
      const clusterContainers = new Map();

      for (const entry of replyEntries) {
        const anchor = findReplyClusterAnchor(entry.container, mainContainer);
        if (mainPost && entry.post.author === mainPost.author) {
          entry.post.isAuthor = true;
        }

        if (anchor && clusterRoots.has(anchor)) {
          const rootPost = clusterRoots.get(anchor);
          entry.post.replyDepth = 1;
          entry.post.parentAuthor = rootPost.author;
          clusterContainers.get(anchor).push(entry);
        } else {
          entry.post.replyDepth = 0;
          entry.post.parentAuthor = '';
          if (anchor) {
            clusterRoots.set(anchor, entry.post);
            clusterContainers.set(anchor, [entry]);
          }
        }
      }

      // Attach any "顯示回覆 / View replies" expand button found on each reply cluster
      for (const [anchor, groupEntries] of clusterContainers.entries()) {
        const lastEntry = groupEntries[groupEntries.length - 1];
        const found = findExpandRepliesButton(
          anchor,
          groupEntries.map((g) => g.container)
        );
        if (found) {
          lastEntry.post.hasExpandReplies = true;
          lastEntry.post.expandRepliesLabel = found.label;
          expandRepliesBtnMap.set(lastEntry.post.id, found.el);
        }
      }

      return {
        mode: 'detail',
        sidebar: sidebar.data,
        detailId,
        mainPost,
        replies: replyEntries.map((e) => e.post)
      };
    }

    return {
      mode: 'feed',
      sidebar: sidebar.data,
      detailId: null,
      // Real feed posts always carry a /@user/post/ID time link; cards without
      // one (follow suggestions, promos) are not mail.
      posts: entries.map((e) => e.post).filter((p) => Boolean(p.postHref))
    };
  }

  function triggerAction(postId, actionType) {
    const container = liveNodeMap.get(postId);
    if (!container || !document.contains(container)) return { ok: false, reason: 'detached' };

    const actions = extractActions(container);
    const btn =
      actionType === 'like' ? actions.likeBtn :
      actionType === 'repost' ? actions.repostBtn :
      actionType === 'reply' ? actions.replyBtn : null;

    if (!btn) return { ok: false, reason: 'not-found' };

    btn.click();
    return { ok: true };
  }

  function navigateToPostDetail(post) {
    const container = liveNodeMap.get(post.id);
    if (container && document.contains(container)) {
      const timeLink = Array.from(container.querySelectorAll('a[href*="/post/"]'))
        .find((a) => isOwnedBy(a, container) && a.querySelector('time'));
      if (timeLink) {
        timeLink.click();
        return true;
      }
    }
    if (post.url) {
      location.href = post.url;
      return true;
    }
    return false;
  }

  function isOnHomeFeed() {
    if (!/^https?:$/i.test(location.protocol)) return true;
    return location.pathname === '/' || /^\/(for_you|following)\/?$/i.test(location.pathname);
  }

  function navigateToHomeFeed() {
    const candidates = Array.from(document.querySelectorAll('nav a[href="/"], [role="navigation"] a[href="/"], header a[href="/"], a[href="/"]'))
      .filter((a) => !a.closest('#to-outlook-root'));

    const preferred = candidates.find((a) => {
      const txt = (a.innerText || a.textContent || '').trim();
      const lbl = getSvgActionLabel(a);
      return /^(Home|For you|首頁|為你推薦)$/i.test(txt) || /^(Home|For you|首頁|為你推薦)$/i.test(lbl);
    });

    const navLink = preferred || candidates.find((a) => a.closest('nav, [role="navigation"]')) || candidates[0];
    if (navLink) {
      navLink.click();
      return true;
    }

    if (/^https?:$/i.test(location.protocol)) {
      location.href = '/';
      return true;
    }
    return false;
  }

  function navigateBackToFeed() {
    const backBtn = Array.from(document.querySelectorAll('button, [role="button"]')).find((b) => {
      if (b.closest('#to-outlook-root')) return false;
      const lbl = getSvgActionLabel(b);
      return /^(Back|返回)$/i.test(lbl);
    });
    if (backBtn) {
      backBtn.click();
      return true;
    }
    if (history.length > 1) {
      history.back();
      return true;
    }
    return navigateToHomeFeed();
  }

  function triggerFeedScrollLoad() {
    const step = Math.max(window.innerHeight * 1.4, 900);
    window.scrollBy({ top: step, behavior: 'auto' });
  }

  function triggerNativeCreate() {
    const createBtn = Array.from(document.querySelectorAll('button, [role="button"], a')).find((el) => {
      if (el.closest('#to-outlook-root')) return false;
      const lbl = getSvgActionLabel(el);
      return /^(Create|建立|發文|新串文)$/i.test(lbl);
    });
    if (createBtn) {
      createBtn.click();
      return true;
    }
    return false;
  }

  function triggerExpandSubReplies(replyId) {
    const btn = expandRepliesBtnMap.get(replyId);
    if (btn && document.contains(btn)) {
      btn.click();
      return { ok: true, mode: 'inline' };
    }
    const container = liveNodeMap.get(replyId);
    if (container && document.contains(container)) {
      const scope = container.parentElement?.parentElement || container.parentElement;
      const found = findExpandRepliesButton(scope, [container]);
      if (found?.el) {
        found.el.click();
        return { ok: true, mode: 'inline' };
      }
    }
    return { ok: false };
  }

  function loadMoreReplies() {
    const candidates = Array.from(document.querySelectorAll('button, [role="button"], a'))
      .filter((el) => !el.closest('#to-outlook-root'));
    const moreBtn = candidates.find((el) => {
      const txt = (el.innerText || el.textContent || '').trim();
      return /^(顯示更多回覆|查看其他回覆|View more replies|Show more replies|Load more replies)/i.test(txt);
    });
    if (moreBtn) {
      moreBtn.click();
    }
    triggerFeedScrollLoad();
    return true;
  }

  function isMessagesPage() {
    if (!/^https?:$/i.test(location.protocol)) return false;
    return /^\/(messages|direct)(\/|$)/i.test(location.pathname);
  }

  function navigateToMessages() {
    const links = Array.from(document.querySelectorAll('a[href^="/messages"], a[href^="/direct"]'))
      .filter((a) => !a.closest('#to-outlook-root'));
    const navLink = links.find((a) => a.closest('nav, [role="navigation"], header')) || links[0];
    if (navLink) {
      navLink.click();
      return true;
    }

    const candidates = Array.from(document.querySelectorAll('nav a, nav button, nav [role="button"], [role="navigation"] a, [role="navigation"] button, [role="navigation"] [role="button"]'))
      .filter((el) => !el.closest('#to-outlook-root'));
    const dmBtn = candidates.find((el) => {
      const txt = (el.innerText || el.textContent || '').trim();
      const lbl = getSvgActionLabel(el);
      return /^(Messages|Direct|訊息|私訊|聊天室)$/i.test(txt) || /^(Messages|Direct|訊息|私訊|聊天室)$/i.test(lbl);
    });
    if (dmBtn) {
      dmBtn.click();
      return true;
    }

    if (/^https?:$/i.test(location.protocol)) {
      location.href = '/messages';
      return true;
    }
    return false;
  }

  window.TO_PARSER = {
    scrapePage,
    triggerAction,
    triggerExpandSubReplies,
    loadMoreReplies,
    navigateToPostDetail,
    navigateBackToFeed,
    navigateToHomeFeed,
    navigateToMessages,
    isOnHomeFeed,
    isMessagesPage,
    triggerFeedScrollLoad,
    triggerNativeCreate,
    getPostDetailIdFromUrl,
    openSidebarItem,
    followSidebarSuggestion,
    openDmConversation,
    sendDmMessage,
    triggerDmFilePicker,
    attachDmFiles
  };
})();
