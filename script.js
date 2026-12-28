// ==UserScript==
// @name         X/Twitter Post & Article to Markdown Exporter
// @namespace    https://example.local/userscripts
// @version      1.3.3
// @description  X/Twitterの投稿および長文ノート(Articles)を絵文字除去済みのMarkdownとして保存します
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const BUTTON_CLASS = 'tm-x-md-export-btn';
  const FLOAT_BTN_ID = 'tm-x-article-md-btn';

  const EMOJI_REGEX =
    /(?:[\u{1F1E6}-\u{1F1FF}]{2}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{1F004}\u{1F0CF}](?:[\u{FE00}-\u{FE0F}\u{1F3FB}-\u{1F3FF}]|\u{200D}[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}])*|[\u{200D}\u{FE0E}\u{FE0F}])/gu;

  function stripEmojis(text) {
    if (!text) return '';
    return String(text).replace(EMOJI_REGEX, '');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatTimestamp(dateObj) {
    const d = dateObj instanceof Date && !Number.isNaN(dateObj.getTime()) ? dateObj : new Date();
    return (
      String(d.getFullYear()) +
      pad2(d.getMonth() + 1) +
      pad2(d.getDate()) +
      pad2(d.getHours()) +
      pad2(d.getMinutes()) +
      pad2(d.getSeconds())
    );
  }

  function sanitizeFilenamePart(str) {
    return String(str || 'unknown').replace(/[\\/:*?"<>|]/g, '_');
  }

  function buildFilename(accountId, timestamp, idStr) {
    const tail6 = String(idStr || '000000').slice(-6).padStart(6, '0');
    return `${sanitizeFilenamePart(accountId)}_${timestamp}_${sanitizeFilenamePart(tail6)}.md`;
  }

  function makeUniqueFilename(filename, tag) {
    if (!tag) return filename;
    const safeTag = sanitizeFilenamePart(tag);
    return filename.replace(/\.md$/i, `_${safeTag}.md`);
  }

  function downloadMarkdown(filename, content) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function serializeRichContent(root) {
    let out = '';

    function collectChildText(el) {
      const prev = out;
      out = '';
      for (const child of el.childNodes) {
        walk(child);
      }
      const res = out;
      out = prev;
      return res;
    }

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        out += stripEmojis(node.nodeValue || '');
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const tag = node.tagName.toLowerCase();
      if (node.closest('button, [role="button"]')) return;

      if (tag === 'img') {
        const src = node.getAttribute('src') || '';
        const alt = node.getAttribute('alt') || '';
        if (src.includes('/emoji/') || EMOJI_REGEX.test(alt)) return;
        if (src.startsWith('http')) {
          out += `\n\n![${stripEmojis(alt).trim()}](${src})\n\n`;
        }
        return;
      }

      if (tag === 'br') {
        out += '\n';
        return;
      }

      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag[1]);
        const text = collectChildText(node).trim();
        if (text) out += `\n\n${'#'.repeat(level)} ${text}\n\n`;
        return;
      }

      if (tag === 'blockquote') {
        const text = collectChildText(node)
          .trim()
          .split('\n')
          .map((l) => `> ${l}`)
          .join('\n');
        if (text) out += `\n\n${text}\n\n`;
        return;
      }

      if (tag === 'pre') {
        const code = stripEmojis(node.textContent || '').trim();
        if (code) out += `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
        return;
      }

      if (tag === 'code' && (!node.parentElement || node.parentElement.tagName.toLowerCase() !== 'pre')) {
        const code = stripEmojis(node.textContent || '');
        if (code) out += `\`${code}\``;
        return;
      }

      if (tag === 'ul' || tag === 'ol') {
        const isOrdered = tag === 'ol';
        const items = Array.from(node.children).filter((c) => c.tagName.toLowerCase() === 'li');
        const lines = items.map((li, idx) => {
          const text = collectChildText(li).trim();
          return isOrdered ? `${idx + 1}. ${text}` : `- ${text}`;
        });
        if (lines.length) out += `\n\n${lines.join('\n')}\n\n`;
        return;
      }

      if (tag === 'p') {
        const text = collectChildText(node).trim();
        if (text) out += `\n\n${text}\n\n`;
        return;
      }

      if (tag === 'a') {
        const inner = collectChildText(node).trim();
        const href = node.getAttribute('href') || '';
        if (inner.startsWith('#') || inner.startsWith('@')) {
          out += inner;
        } else if (href.startsWith('http')) {
          out += inner && inner !== href ? `[${inner}](${href})` : href;
        } else {
          out += inner;
        }
        return;
      }

      for (const child of node.childNodes) {
        walk(child);
      }
    }

    walk(root);
    return out.replace(/\n{3,}/g, '\n\n').trim();
  }

  function isNoiseContainer(el) {
    if (!el || el === document.body || el === document.documentElement) return true;
    if (
      el.closest(
        'nav, aside, header, footer, [role="navigation"], [role="complementary"], [role="dialog"], [role="banner"], [data-testid="tweet"], [data-testid="sidebarColumn"]'
      )
    ) {
      return true;
    }

    const totalLen = (el.innerText || '').trim().length;
    if (totalLen < 200) return true;

    const interactiveLen = Array.from(el.querySelectorAll('a, button, [role="button"]')).reduce(
      (sum, node) => sum + (node.innerText || '').trim().length,
      0
    );
    if (totalLen > 0 && interactiveLen / totalLen > 0.45) return true;

    return false;
  }

  function findArticleBodyRoot() {
    const directCandidates = [
      document.querySelector('[data-testid="twitter-article-rich-text-view"]'),
      document.querySelector('[data-testid="twitter-article-read-view"]'),
      document.querySelector('[data-testid="article-body"]'),
    ].filter((el) => el && !isNoiseContainer(el));

    // リード文だけ（短い要素）を掴んで打ち切らないよう、一定以上の長さがあるものだけ優先
    const strongDirect = directCandidates.find(
      (el) => (el.innerText || '').trim().length >= 800
    );
    if (strongDirect) {
      return strongDirect;
    }

    const scope = document.querySelector('main') || document.body;
    const h1 = scope.querySelector('h1');
    const h1Container = h1 ? h1.parentElement : null;

    const candidates = Array.from(scope.querySelectorAll('div, section, article')).filter((el) => {
      if (el === scope) return false;
      if (isNoiseContainer(el)) return false;
      const len = (el.innerText || '').trim().length;
      return len >= 200 && len <= 200000;
    });

    let bestEl = null;
    let bestScore = -Infinity;

    for (const el of candidates) {
      const blocks = el.querySelectorAll('p, h1, h2, h3, h4, ul, ol, blockquote, pre').length;
      const textLen = (el.innerText || '').trim().length;
      const interactiveCount = el.querySelectorAll('button, [role="button"]').length;
      const sharesTitleArea = h1Container && (el.contains(h1) || h1Container.contains(el)) ? 1500 : 0;

      const score =
        blocks * 600 +
        sharesTitleArea +
        Math.min(textLen, 30000) * 0.25 -
        interactiveCount * 250 -
        el.children.length * 20;

      if (score > bestScore) {
        bestScore = score;
        bestEl = el;
      }
    }

    // 候補のスコアが極端に低い／短い場合のフォールバック（alertテストで拾えた長文DIV系）
    const bestLen = bestEl ? (bestEl.innerText || '').trim().length : 0;
    if (bestEl && bestLen >= 800) {
      return bestEl;
    }

    const fallbackLongEl = Array.from(scope.querySelectorAll('div, section, article'))
      .filter((el) => {
        if (el === scope || el === document.body || el === document.documentElement) return false;
        if (el.closest('nav, aside, header, [role="navigation"], [data-testid="sidebarColumn"]')) {
          return false;
        }
        return (el.innerText || '').trim().length >= 1500;
      })
      .sort((a, b) => (a.innerText || '').trim().length - (b.innerText || '').trim().length)[0];

    return fallbackLongEl || bestEl || directCandidates[0] || scope;
  }

  function isArticlePage() {
    return /^\/[^/]+\/articles?\/\d+/.test(location.pathname);
  }

  function isDetailTweetPage() {
    return /\/[^/]+\/status\/\d+/.test(location.pathname);
  }

  function isArticleView(article) {
    if (isArticlePage()) return true;

    const hasArticleDom = Boolean(
      document.querySelector('[data-testid="twitter-article-read-view"]') ||
      document.querySelector('[data-testid="twitter-article-rich-text-view"]') ||
      document.querySelector('[data-testid="article-body"]')
    );
    if (hasArticleDom) return true;

    const bodyEl = findArticleBodyRoot();
    const textLen = bodyEl ? (bodyEl.innerText || '').trim().length : 0;
    const blockCount = bodyEl
      ? bodyEl.querySelectorAll('p, h1, h2, h3, h4, ul, ol, blockquote').length
      : 0;

    const hasArticleLink = Boolean(
      article && article.querySelector('a[href*="/article/"], a[href*="/articles/"]')
    );

    return hasArticleLink && (blockCount >= 3 || textLen >= 250);
  }

  function extractArticlePageData() {
    const pathMatch = location.pathname.match(/^\/([^/]+)\/(?:articles?|status)\/(\d+)/);
    const articleLink = document.querySelector('a[href*="/article/"], a[href*="/articles/"]');
    const linkMatch = articleLink
      ? (articleLink.getAttribute('href') || '').match(/^\/([^/]+)\/articles?\/(\d+)/)
      : null;

    const accountId = (linkMatch && linkMatch[1]) || (pathMatch && pathMatch[1]) || 'unknown';
    const articleId = (linkMatch && linkMatch[2]) || (pathMatch && pathMatch[2]) || '000000';
    const postUrl = linkMatch
      ? `https://x.com/${linkMatch[1]}/article/${linkMatch[2]}`
      : `https://x.com${location.pathname}`;

    const container =
      document.querySelector('[data-testid="twitter-article-read-view"]') ||
      document.querySelector('[data-testid="article-body"]') ||
      document.querySelector('main article') ||
      document.querySelector('main');

    const titleEl =
      document.querySelector('[data-testid="twitter-article-title"]') ||
      (container && container.querySelector('h1')) ||
      document.querySelector('h1');
    const title = stripEmojis(titleEl ? titleEl.textContent : '').trim() || 'Untitled Article';

    const timeEl = document.querySelector('time[datetime]');
    const datetimeAttr = timeEl ? timeEl.getAttribute('datetime') : '';
    const timestamp = formatTimestamp(datetimeAttr ? new Date(datetimeAttr) : new Date());

    const bodyRoot = findArticleBodyRoot();
    let bodyMarkdown = bodyRoot ? serializeRichContent(bodyRoot) : '';
    if (!bodyMarkdown && bodyRoot) {
      bodyMarkdown = stripEmojis(bodyRoot.innerText || '').trim();
    }

    const filename = buildFilename(accountId, timestamp, articleId);
    const lines = [
      `# ${title}`,
      '',
      `- Author: @${accountId}`,
      `- Type: X Article`,
      `- Date: ${datetimeAttr || timestamp}`,
      `- URL: ${postUrl}`,
      `- Article ID: ${articleId}`,
      '',
      bodyMarkdown,
    ];

    return {
      filename,
      content: lines.join('\n').replace(/\n{3,}/g, '\n\n') + '\n',
    };
  }

  function extractTweetData(article) {
    const timeEl = article.querySelector('time[datetime]');
    const statusLink =
      (timeEl && timeEl.closest('a[href*="/status/"]')) ||
      article.querySelector('a[href*="/status/"]') ||
      article.querySelector('a[href*="/article/"]');

    let accountId = 'unknown';
    let postId = '000000';
    let postUrl = '';

    if (statusLink) {
      const href = statusLink.getAttribute('href') || '';
      const match = href.match(/^\/([^/]+)\/(?:status|articles?)\/(\d+)/);
      if (match) {
        accountId = match[1];
        postId = match[2];
        postUrl = `https://x.com${href.split('?')[0]}`;
      }
    }

    const userNameBlock = article.querySelector('[data-testid="User-Name"]');
    let displayName = '';
    if (userNameBlock) {
      const firstSpan = userNameBlock.querySelector('a[href^="/"] span');
      if (firstSpan) {
        displayName = stripEmojis(firstSpan.textContent || '').trim();
      }
    }

    const datetimeAttr = timeEl ? timeEl.getAttribute('datetime') : '';
    const timestamp = formatTimestamp(datetimeAttr ? new Date(datetimeAttr) : new Date());

    const textEl = article.querySelector('[data-testid="tweetText"]');
    const bodyMarkdown = textEl ? serializeRichContent(textEl) : '';

    const articleCardLink = article.querySelector('a[href*="/article/"], a[href*="/articles/"]');
    const articleNote = articleCardLink
      ? `\n\n> 長文ノートリンク: https://x.com${articleCardLink.getAttribute('href').split('?')[0]}`
      : '';

    const mediaLinks = [];
    article.querySelectorAll('[data-testid="tweetPhoto"] img[src]').forEach((img) => {
      const src = img.getAttribute('src');
      if (src && !src.includes('/emoji/')) mediaLinks.push(src);
    });

    const filename = buildFilename(accountId, timestamp, postId);
    const lines = [
      `# @${accountId}${displayName ? ` (${displayName})` : ''}`,
      '',
      `- Date: ${datetimeAttr || timestamp}`,
      postUrl ? `- URL: ${postUrl}` : '',
      `- Post ID: ${postId}`,
      '',
      `${bodyMarkdown}${articleNote}`.trim(),
    ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));

    if (mediaLinks.length > 0) {
      lines.push('', '## Media', '', ...mediaLinks.map((u) => `- ${u}`));
    }

    return {
      filename,
      content: lines.join('\n') + '\n',
    };
  }

  function createTweetButton(article) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = BUTTON_CLASS;
    btn.textContent = 'MD';
    btn.title = 'Markdownで保存（絵文字除去）';

    const detailOffsetY = isDetailTweetPage() ? 2 : 0;

    btn.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'justify-content:center',
      'align-self:center',
      'height:24px',
      'margin-left:6px',
      'padding:0 8px',
      'border:1px solid rgba(113,118,123,0.45)',
      'border-radius:9999px',
      'background:transparent',
      'color:rgb(113,118,123)',
      'font-family:inherit',
      'font-size:11px',
      'font-weight:700',
      'line-height:1',
      'cursor:pointer',
      'flex-shrink:0',
      `transform:translateY(${detailOffsetY}px)`,
    ].join(';');

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const useArticle = isArticleView(article);
      const { filename, content } = useArticle
        ? extractArticlePageData()
        : extractTweetData(article);

      let finalFilename = filename;
      if (useArticle) {
        const articles = Array.from(document.querySelectorAll('article'));
        const idx = articles.indexOf(article);
        const tag = idx === 0 ? 'top' : idx > 0 ? 'bottom' : 'art';
        finalFilename = makeUniqueFilename(filename, tag);
      }

      downloadMarkdown(finalFilename, content);
      btn.textContent = 'OK';
      setTimeout(() => {
        btn.textContent = 'MD';
      }, 1200);
    });

    return btn;
  }

  function injectTweetButtons() {
    const articles = document.querySelectorAll('article');
    articles.forEach((article) => {
      const groups = Array.from(article.querySelectorAll('[role="group"]'));
      const targets = groups.filter((g) =>
        g.querySelector('[data-testid="reply"], [data-testid="like"], [data-testid="bookmark"], [data-testid="retweet"]')
      );
      const actionGroups = targets.length ? targets : groups.slice(-1);

      actionGroups.forEach((actionGroup) => {
        actionGroup.style.display = 'flex';
        actionGroup.style.alignItems = 'center';

        const existing = actionGroup.querySelector(`.${BUTTON_CLASS}`);
        if (existing) {
          const detailOffsetY = isDetailTweetPage() ? 2 : 0;
          existing.style.alignSelf = 'center';
          existing.style.transform = `translateY(${detailOffsetY}px)`;
          return;
        }
        actionGroup.appendChild(createTweetButton(article));
      });
    });
  }

  function syncArticleFloatingButton() {
    const existing = document.getElementById(FLOAT_BTN_ID);
    if (!isArticlePage()) {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;

    const btn = document.createElement('button');
    btn.id = FLOAT_BTN_ID;
    btn.type = 'button';
    btn.textContent = 'Article MD保存';
    btn.style.cssText = [
      'position:fixed',
      'right:20px',
      'bottom:20px',
      'z-index:9999',
      'padding:10px 14px',
      'border:none',
      'border-radius:9999px',
      'background:#1d9bf0',
      'color:#fff',
      'font-size:13px',
      'font-weight:700',
      'cursor:pointer',
      'box-shadow:0 4px 14px rgba(0,0,0,0.25)',
    ].join(';');

    btn.addEventListener('click', () => {
      const { filename, content } = extractArticlePageData();
      downloadMarkdown(makeUniqueFilename(filename, 'float'), content);
      btn.textContent = '保存しました';
      setTimeout(() => {
        btn.textContent = 'Article MD保存';
      }, 1400);
    });

    document.body.appendChild(btn);
  }

  function tick() {
    try {
      injectTweetButtons();
      syncArticleFloatingButton();
    } catch (err) {
      console.error('[TM-MD] tick error:', err);
    }
  }

  tick();
  new MutationObserver(tick).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(tick, 1500);
})();
