/*
 * 顶栏 GitHub 按钮：隐藏仓库全名，只留 GitHub 图标；star 数改成 K 为单位（3,646 → 3.6K）。
 * 完整仓库名仍保留在链接的 title 上，鼠标悬停可见。配套样式见 style.css。
 */
(function () {
  if (typeof window === 'undefined' || window.__bnGhTidy) return;
  window.__bnGhTidy = true;

  var SELECTOR = [
    '#topbar-cta-button a[href*="github.com"]',
    'a#topbar-cta-button[href*="github.com"]',
    '[data-layout-item="navbar-primary"] a[href*="github.com"]',
    'a[data-layout-item="navbar-primary"][href*="github.com"]'
  ].join(',');

  function formatStars(n) {
    if (n < 1000) return String(n);
    if (n < 1000000) {
      var k = n / 1000;
      var s = k < 100 ? (Math.floor(k * 10) / 10).toFixed(1) : String(Math.floor(k));
      return s.replace(/\.0$/, '') + 'K';
    }
    return (Math.floor(n / 100000) / 10).toFixed(1).replace(/\.0$/, '') + 'M';
  }

  function hideName(link, textNode) {
    var text = textNode.nodeValue.trim();
    var el = textNode.parentElement;
    var target = null;
    while (el && el !== link && el.textContent.trim() === text && !el.querySelector('svg')) {
      target = el;
      el = el.parentElement;
    }
    if (target) {
      if (target.style.display !== 'none') target.style.display = 'none';
    } else {
      textNode.nodeValue = '';
    }
  }

  function tidy() {
    var links = document.querySelectorAll(SELECTOR);
    for (var i = 0; i < links.length; i++) {
      var link = links[i];
      var walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT, null);
      var nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      for (var j = 0; j < nodes.length; j++) {
        var node = nodes[j];
        var s = (node.nodeValue || '').trim();
        if (!s) continue;
        if (s.indexOf('/') !== -1) {
          hideName(link, node);
        } else if (/^\d[\d,.\s\u00a0\u202f']*$/.test(s)) {
          var n = parseInt(s.replace(/\D/g, ''), 10);
          if (!isNaN(n)) {
            var out = formatStars(n);
            if (out !== s) node.nodeValue = out;
          }
        }
      }
      if (!link.getAttribute('aria-label')) link.setAttribute('aria-label', 'GitHub');
      if (!link.hasAttribute('data-bn-gh')) link.setAttribute('data-bn-gh', '');
    }
  }

  var bar = null;
  var observer = null;
  var queued = false;

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () {
      queued = false;
      tidy();
    });
  }

  function watch() {
    var next = document.getElementById('navbar') ||
      document.querySelector('[data-layout-item="navbar"]') ||
      document.querySelector('header');
    if (!next || next === bar || !window.MutationObserver) return;
    if (observer) observer.disconnect();
    bar = next;
    observer = new MutationObserver(schedule);
    observer.observe(bar, { childList: true, subtree: true, characterData: true });
  }

  function run() {
    try {
      tidy();
      watch();
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }
  window.addEventListener('mintlify:navigate', run);
  window.addEventListener('popstate', run);
  // 顶栏整体被替换时重新挂上监听
  setInterval(function () {
    if (!bar || !bar.isConnected) run();
  }, 2000);
})();
