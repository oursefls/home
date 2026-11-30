(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const state = {
    user: null,
    stats: { members: 0, posts: 0, reads: 0 },
    pending: 0,
    unread: 0,
    requests: 0,
    posts: [],
    category: "全部",
    query: "",
    adminTab: "pending",
    images: [],
    confirmHandler: null,
    toastTimer: null,
    social: {
      tab: "messages",
      activeUid: null,
      activeUser: null,
      messages: [],
      friends: [],
      requests: { incoming: [], outgoing: [] },
      searchUsers: [],
      blocked: [],
      unreadMap: {},
      hasMore: false,
      canSend: true,
      isFriend: true,
      mobileChat: false,
      pollTimer: null,
      chatPollTimer: null,
      searchTimer: null,
      stickBottom: true
    }
  };

  /* ---------- 工具 ---------- */

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: "same-origin",
      headers: options.body ? { "Content-Type": "application/json" } : undefined,
      ...options
    });
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    if (!response.ok) {
      throw new Error((data && data.error) || "请求失败，请稍后重试");
    }
    return data;
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>'"]/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
    })[char]);
  }

  function formatDate(value, withTime = false) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat("zh-CN", withTime
      ? { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }
      : { year: "numeric", month: "2-digit", day: "2-digit" }
    ).format(date);
  }

  function avatarColor(name) {
    const colors = ["#235b45", "#7b6548", "#536878", "#72586c", "#4e6d61", "#80604e"];
    const total = [...String(name)].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    return colors[total % colors.length];
  }

  function avatarHTML(name, large = false) {
    return `<span class="avatar${large ? " avatar-large" : ""}" style="background:${avatarColor(name)}">${escapeHTML([...String(name)][0] || "O")}</span>`;
  }

  function toast(message) {
    const element = $("#toast");
    element.textContent = message;
    element.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => element.classList.remove("show"), 3200);
  }

  function openModal(id) {
    closeAllModals();
    const modal = $("#" + id);
    modal.hidden = false;
    document.body.classList.add("modal-open");
    const focusTarget = $("input:not([type=file]), textarea, button", modal);
    if (focusTarget) setTimeout(() => focusTarget.focus(), 30);
  }

  function closeModal(modal) {
    if (typeof modal === "string") modal = $("#" + modal);
    if (modal) modal.hidden = true;
    if (!$(".modal:not([hidden])")) document.body.classList.remove("modal-open");
  }

  function closeAllModals() {
    $$(".modal").forEach(modal => { modal.hidden = true; });
    document.body.classList.remove("modal-open");
    stopChatPolling();
  }

  function openConfirm(title, text, buttonText, handler) {
    $("#confirmTitle").textContent = title;
    $("#confirmText").textContent = text;
    $("#confirmActionBtn").textContent = buttonText;
    state.confirmHandler = handler;
    openModal("confirmModal");
  }

  function showMessage(id, message) {
    const element = $("#" + id);
    element.textContent = message;
    element.hidden = false;
  }

  function hideMessage(id) {
    $("#" + id).hidden = true;
  }

  /* ---------- 皮肤 ---------- */

  const THEME_KEY = "osef-theme";
  const THEME_NAMES = ["day", "night", "cosmic"];

  function canUseCosmic() {
    return Boolean(state.user && (state.user.role === "admin" || state.user.cosmic));
  }

  function applyTheme(name, persist = true) {
    const theme = THEME_NAMES.includes(name) ? name : "day";
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try { localStorage.setItem(THEME_KEY, theme); } catch (error) { /* 隐私模式下忽略 */ }
    }
    $$("[data-theme-option]").forEach(button => {
      const option = button.dataset.themeOption;
      const locked = option === "cosmic" && !canUseCosmic();
      button.classList.toggle("active", option === theme);
      button.classList.toggle("locked", locked);
      button.disabled = locked;
      button.setAttribute("aria-checked", option === theme ? "true" : "false");
      const lock = $(".theme-lock", button);
      if (lock) lock.hidden = !locked;
      button.title = locked ? "宇宙皮肤需要管理员授予" : "";
    });
  }

  function initTheme() {
    let saved = "day";
    try { saved = localStorage.getItem(THEME_KEY) || "day"; } catch (error) { /* 忽略 */ }
    applyTheme(THEME_NAMES.includes(saved) ? saved : "day", false);
  }

  function syncThemeAccess() {
    const current = document.documentElement.dataset.theme || "day";
    if (current === "cosmic" && !canUseCosmic()) {
      applyTheme("day");
      toast("宇宙皮肤已被撤销，已切换回日间皮肤");
    } else {
      applyTheme(current, false);
    }
  }

  function toggleThemeMenu(force) {
    const menu = $("#themeMenu");
    const button = $("#themeBtn");
    const open = typeof force === "boolean" ? force : menu.hidden;
    menu.hidden = !open;
    button.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function greeting() {
    const hour = new Date().getHours();
    if (hour < 6) return "夜深了";
    if (hour < 11) return "早上好";
    if (hour < 14) return "中午好";
    if (hour < 19) return "下午好";
    return "晚上好";
  }

  /* ---------- 渲染 ---------- */

  function renderShell() {
    const user = state.user;
    $("#gate").hidden = Boolean(user);
    $("#appView").hidden = !user;
    $("#mainNav").hidden = !user;
    $("#searchWrap").hidden = !user;
    $("#writeBtn").hidden = !user;
    $("#socialBtn").hidden = !user;
    $("#loginBtn").hidden = Boolean(user);
    $("#userBtn").hidden = !user;
    $("#adminOpenBtn").hidden = !user || user.role !== "admin";

    if (user) {
      $("#userBtn").innerHTML = `${avatarHTML(user.realName)}<span>${escapeHTML(user.username)}</span>`;
      $("#pendingBadge").textContent = state.pending;
      $("#adminPendingBadge").textContent = state.pending;
      $("#pendingBadge").hidden = state.pending === 0;
      $("#adminPendingBadge").hidden = state.pending === 0;
      $("#heroEyebrow").textContent = "SISUFLS EAST CAMPUS · MEMBERS ONLY";
      $("#heroTitle").innerHTML = `${escapeHTML(greeting())}，${escapeHTML(user.realName)}<br><em>今天想写点什么？</em>`;
      $("#heroDesc").textContent = "这里是我们自己的文字空间。写下所见，也读一读同伴的思考。";
      startSocialPolling();
    } else {
      stopSocialPolling();
      stopChatPolling();
    }
    renderBadges();
    renderStats();
    renderPosts();
    renderFeatured();
    renderTopics();
    syncThemeAccess();
  }

  function renderBadges() {
    const unread = Number(state.unread || 0);
    const requests = Number(state.requests || 0);
    ["headerUnreadBadge", "msgTabBadge"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = unread > 99 ? "99+" : String(unread);
      el.hidden = unread === 0;
    });
    const reqBadge = document.getElementById("reqTabBadge");
    if (reqBadge) {
      reqBadge.textContent = requests > 99 ? "99+" : String(requests);
      reqBadge.hidden = requests === 0;
    }
  }

  function renderStats() {
    $("#memberCount").textContent = Number(state.stats.members || 0).toLocaleString("zh-CN");
    $("#postCount").textContent = Number(state.stats.posts || 0).toLocaleString("zh-CN");
    $("#readCount").textContent = Number(state.stats.reads || 0).toLocaleString("zh-CN");
  }

  function visiblePosts() {
    const query = state.query.trim().toLocaleLowerCase("zh-CN");
    return state.posts
      .filter(post => state.category === "全部" || post.category === state.category)
      .filter(post => !query || `${post.title} ${post.excerpt} ${post.authorName}`
        .toLocaleLowerCase("zh-CN").includes(query));
  }

  function renderPosts() {
    const container = $("#postList");
    if (!state.user) {
      container.innerHTML = "";
      return;
    }
    const posts = visiblePosts();
    $("#resultCount").textContent = `${posts.length} 篇文章`;
    $$(".filter-btn").forEach(button => {
      button.classList.toggle("active", button.dataset.category === state.category);
    });

    if (!posts.length) {
      const filtered = state.posts.length > 0;
      container.innerHTML = filtered
        ? `<div class="empty-state"><strong>没有找到相关文章</strong>换个关键词或分类，再试一次。</div>`
        : `<div class="empty-state">
             <strong>还没有任何文章</strong>
             第一篇文字，留给你。写下今天的某个想法吧。
             <br><button class="btn btn-primary btn-small" type="button" data-action="write">写下第一篇</button>
           </div>`;
      return;
    }

    container.innerHTML = posts.map((post, index) => `
      <article class="post-card" data-open-post="${post.id}" tabindex="0" role="button" aria-label="阅读：${escapeHTML(post.title)}">
        <span class="post-index">${String(index + 1).padStart(2, "0")}</span>
        <div>
          <p class="post-category">${escapeHTML(post.category)} / OSEF JOURNAL</p>
          <h3>${escapeHTML(post.title)}</h3>
          <p class="post-excerpt">${escapeHTML(post.excerpt)}</p>
          <div class="post-meta">
            ${avatarHTML(post.authorName)}
            <span class="post-author">${escapeHTML(post.authorName)}</span>
            <span class="meta-dot">${formatDate(post.createdAt)}</span>
            <span class="meta-dot">${Number(post.reads || 0).toLocaleString("zh-CN")} 次阅读</span>
          </div>
        </div>
      </article>`).join("");
  }

  function renderFeatured() {
    const section = $("#featuredSection");
    if (!state.user || !state.posts.length || state.query || state.category !== "全部") {
      section.hidden = true;
      section.innerHTML = "";
      return;
    }
    const post = state.posts.find(item => item.featured) || state.posts[0];
    section.hidden = false;
    section.dataset.openPost = post.id;
    section.innerHTML = `
      <div class="featured-art" aria-hidden="true">
        <div class="art-word serif">Ideas<br>need room.</div>
        <span class="art-caption">SISUFLS EAST · EDITOR'S SELECTION</span>
      </div>
      <div class="featured-copy">
        <p class="eyebrow">编辑精选 · ${escapeHTML(post.category)}</p>
        <h2>${escapeHTML(post.title)}</h2>
        <p>${escapeHTML(post.excerpt)}</p>
        <div class="featured-meta">
          ${avatarHTML(post.authorName)}
          <span>${escapeHTML(post.authorName)}</span>
          <span>·</span>
          <span>${formatDate(post.createdAt)}</span>
          <span class="read-arrow">阅读全文
            <svg class="icon" viewBox="0 0 24 24"><path d="M5 12h14"></path><path d="m13 6 6 6-6 6"></path></svg>
          </span>
        </div>
      </div>`;
  }

  function renderTopics() {
    $("#topicList").innerHTML = ["思考", "技术", "设计", "生活"].map(category => {
      const count = state.posts.filter(post => post.category === category).length;
      return `<button class="topic-button" type="button" data-topic="${category}">
        <span># ${category}与表达</span><span>${String(count).padStart(2, "0")}</span>
      </button>`;
    }).join("");
  }

  function renderInline(text) {
    let html = escapeHTML(text);
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
    html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (match, label, url) =>
      `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    return html;
  }

  function renderContent(content) {
    const lines = String(content || "").replace(/\r\n/g, "\n").split("\n");
    const blocks = [];
    let paragraph = [];
    let list = null;
    let quote = [];
    let fence = null;

    const flushParagraph = () => {
      if (!paragraph.length) return;
      blocks.push(`<p>${paragraph.join("<br>")}</p>`);
      paragraph = [];
    };
    const flushList = () => {
      if (!list) return;
      const tag = list.type === "ol" ? "ol" : "ul";
      blocks.push(`<${tag}>${list.items.map(item => `<li>${item}</li>`).join("")}</${tag}>`);
      list = null;
    };
    const flushQuote = () => {
      if (!quote.length) return;
      blocks.push(`<blockquote>${quote.join("<br>")}</blockquote>`);
      quote = [];
    };
    const flushAll = () => { flushParagraph(); flushList(); flushQuote(); };

    lines.forEach(rawLine => {
      const line = rawLine.replace(/\s+$/, "");
      const trimmed = line.trim();

      if (fence) {
        if (/^```/.test(trimmed)) {
          blocks.push(`<pre><code>${fence.join("\n")}</code></pre>`);
          fence = null;
        } else {
          fence.push(escapeHTML(rawLine));
        }
        return;
      }
      if (/^```/.test(trimmed)) {
        flushAll();
        fence = [];
        return;
      }
      if (!trimmed) {
        flushAll();
        return;
      }
      const image = trimmed.match(/^!\[(.*?)\]\((\/uploads\/[\w.\-]+)\)$/);
      if (image) {
        flushAll();
        const alt = escapeHTML(image[1]);
        blocks.push(`<figure class="post-figure">
          <img src="${escapeHTML(image[2])}" alt="${alt}" loading="lazy">
          ${alt ? `<figcaption>${alt}</figcaption>` : ""}
        </figure>`);
        return;
      }
      const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        flushAll();
        const level = heading[1].length + 1;
        blocks.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
        return;
      }
      if (/^(---|\*\*\*)$/.test(trimmed)) {
        flushAll();
        blocks.push("<hr>");
        return;
      }
      const quoted = trimmed.match(/^>\s?(.*)$/);
      if (quoted) {
        flushParagraph();
        flushList();
        quote.push(renderInline(quoted[1]));
        return;
      }
      const unordered = trimmed.match(/^[-*]\s+(.*)$/);
      const ordered = trimmed.match(/^\d+\.\s+(.*)$/);
      if (unordered || ordered) {
        flushParagraph();
        flushQuote();
        const type = unordered ? "ul" : "ol";
        if (!list || list.type !== type) {
          flushList();
          list = { type, items: [] };
        }
        list.items.push(renderInline((unordered || ordered)[1]));
        return;
      }
      flushList();
      flushQuote();
      paragraph.push(renderInline(trimmed));
    });

    if (fence) blocks.push(`<pre><code>${fence.join("\n")}</code></pre>`);
    flushAll();
    return blocks.join("");
  }

  /* ---------- 数据 ---------- */

  async function refreshSession() {
    const data = await api("/api/session");
    state.user = data.user;
    state.stats = data.stats || state.stats;
    state.pending = data.pending || 0;
    state.unread = data.unread || 0;
    state.requests = data.requests || 0;
    return data;
  }

  async function loadPosts() {
    if (!state.user) {
      state.posts = [];
      return;
    }
    const data = await api("/api/posts");
    state.posts = data.posts || [];
  }

  async function refreshAll() {
    await refreshSession();
    if (state.user) await loadPosts();
    renderShell();
  }

  /* ---------- 登录与注册 ---------- */

  function switchAuthTab(tab) {
    $$("[data-auth-tab]").forEach(button => button.classList.toggle("active", button.dataset.authTab === tab));
    $("#loginForm").hidden = tab !== "login";
    $("#registerPane").hidden = tab !== "register";
    hideMessage("loginError");
    hideMessage("registerError");
    if (tab === "register") {
      $("#registerForm").hidden = false;
      $("#registerSuccess").hidden = true;
    }
  }

  function openAuth(tab = "login") {
    if (state.user) {
      openProfile();
      return;
    }
    switchAuthTab(tab);
    openModal("authModal");
  }

  /* ---------- 个人中心 ---------- */

  function renderProfile() {
    const user = state.user;
    if (!user) return;
    const isRoot = user.uid === "OSEF-000001";
    $("#profileContent").innerHTML = `
      <div class="profile-head">
        ${avatarHTML(user.realName, true)}
        <div>
          <h3>${escapeHTML(user.realName)}</h3>
          <p>@${escapeHTML(user.username)} · ${user.role === "admin" ? "管理员" : "社区成员"}</p>
        </div>
      </div>
      <div class="uid-card">
        <span>YOUR UNIQUE ID</span>
        <strong>${escapeHTML(user.uid)}</strong>
      </div>
      <dl class="detail-list">
        <div class="detail-row"><dt>真实姓名</dt><dd>${escapeHTML(user.realName)}</dd></div>
        <div class="detail-row"><dt>学号</dt><dd>${escapeHTML(user.studentId)}</dd></div>
        <div class="detail-row"><dt>班级</dt><dd>${escapeHTML(user.className)}</dd></div>
        <div class="detail-row"><dt>加入时间</dt><dd>${formatDate(user.createdAt)}</dd></div>
        <div class="detail-row"><dt>皮肤权限</dt><dd>${user.role === "admin"
          ? "管理员 · 全部皮肤"
          : user.cosmic ? "已获宇宙皮肤" : "日间 / 夜间"}</dd></div>
      </dl>
      <div class="profile-actions">
        <button class="btn btn-primary" type="button" data-action="write">写一篇文章</button>
        <button class="btn" type="button" data-action="logout">退出登录</button>
        <button class="btn btn-danger" type="button" data-action="delete-account" ${isRoot ? "disabled" : ""}>注销账号</button>
      </div>
      <p class="danger-note">${isRoot
        ? "初始管理员负责成员审核，账号不可注销。"
        : "注销账号会永久删除你的资料（已发布文章会保留），操作无法撤销。"}</p>`;
  }

  function openProfile() {
    if (!state.user) return openAuth();
    renderProfile();
    openModal("profileModal");
  }

  /* ---------- 文章编辑器 ---------- */

  function openEditor() {
    if (!state.user) return openAuth("login");
    state.images = [];
    $("#editorForm").reset();
    $("#imageChips").innerHTML = "";
    hideMessage("editorError");
    openModal("editorModal");
  }

  function insertAtCursor(textarea, text) {
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    const before = textarea.value.slice(0, start);
    const after = textarea.value.slice(end);
    const prefix = before && !before.endsWith("\n") ? "\n" : "";
    const suffix = after && !after.startsWith("\n") ? "\n" : "";
    textarea.value = `${before}${prefix}${text}${suffix}${after}`;
    const position = before.length + prefix.length + text.length;
    textarea.focus();
    textarea.setSelectionRange(position, position);
  }

  function renderImageChips() {
    $("#imageChips").innerHTML = state.images.map((image, index) => `
      <div class="image-chip">
        <img src="${escapeHTML(image.url)}" alt="${escapeHTML(image.alt)}">
        <button type="button" data-remove-image="${index}" aria-label="移除图片">×</button>
      </div>`).join("");
  }

  function readAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("图片读取失败"));
      reader.readAsDataURL(file);
    });
  }

  async function handleImagePick(file) {
    if (!file) return;
    const allowed = ["image/png", "image/jpeg", "image/webp", "image/gif"];
    if (!allowed.includes(file.type)) {
      showMessage("editorError", "仅支持 PNG、JPG、WEBP、GIF 图片");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      showMessage("editorError", "单张图片不能超过 4MB");
      return;
    }
    hideMessage("editorError");
    const button = $("#pickImageBtn");
    button.disabled = true;
    try {
      const dataUrl = await readAsDataURL(file);
      const result = await api("/api/uploads", {
        method: "POST",
        body: JSON.stringify({ dataUrl })
      });
      const alt = file.name.replace(/\.[^.]+$/, "").replace(/[[\]]/g, "").slice(0, 40);
      const markdown = `![${alt}](${result.url})`;
      insertAtCursor($("#postContent"), markdown);
      state.images.push({ url: result.url, alt });
      renderImageChips();
      toast("图片已上传并插入正文");
    } catch (error) {
      showMessage("editorError", error.message);
    } finally {
      button.disabled = false;
      $("#postImageInput").value = "";
    }
  }

  /* ---------- 阅读 ---------- */

  async function openArticle(id) {
    try {
      const data = await api(`/api/posts/${encodeURIComponent(id)}`);
      const post = data.post;
      $("#articleContent").innerHTML = `
        <header class="article-header">
          <p class="post-category">${escapeHTML(post.category)} / OSEF JOURNAL</p>
          <h2 id="articleTitle">${escapeHTML(post.title)}</h2>
          <p class="article-summary">${escapeHTML(post.excerpt)}</p>
          <div class="article-byline">
            ${avatarHTML(post.authorName)}
            <span class="post-author">${escapeHTML(post.authorName)}</span>
            <span class="meta-dot">${formatDate(post.createdAt)}</span>
            <span class="meta-dot">${Number(post.reads).toLocaleString("zh-CN")} 次阅读</span>
            <span class="author-actions" id="authorActions"></span>
          </div>
        </header>
        <div class="article-content">${renderContent(post.content)}</div>
        <footer class="article-end">上外附中东校 · OSEF 校内博客</footer>`;
      openModal("articleModal");
      renderAuthorActions(post.authorUid);

      const local = state.posts.find(item => item.id === post.id);
      if (local) local.reads = post.reads;
      state.stats.reads = Number(state.stats.reads || 0) + 1;
      renderStats();
      renderPosts();
    } catch (error) {
      toast(error.message);
    }
  }

  /* ---------- 管理面板 ---------- */

  async function renderAdmin() {
    $$("[data-admin-tab]").forEach(button => {
      button.classList.toggle("active", button.dataset.adminTab === state.adminTab);
    });
    const container = $("#adminContent");
    container.innerHTML = `<div class="empty-admin">正在加载……</div>`;
    try {
      if (state.adminTab === "members") {
        const data = await api("/api/admin/members");
        container.innerHTML = data.members.length
          ? `<div class="member-list">${data.members.map(member => `
              <article class="member-card">
                ${avatarHTML(member.realName)}
                <div class="member-person">
                  <strong>${escapeHTML(member.realName)} · @${escapeHTML(member.username)}</strong>
                  <span>${escapeHTML(member.uid)} · ${escapeHTML(member.className)} · ${member.posts} 篇文章 · ${formatDate(member.createdAt)} 加入</span>
                </div>
                <span class="status-pill status-approved">${member.role === "admin" ? "管理员" : "正式成员"}</span>
                ${member.cosmic ? `<span class="status-pill cosmic-pill">宇宙</span>` : ""}
                <button class="btn btn-small" type="button" data-cosmic="${member.uid}" data-granted="${member.cosmic ? "1" : "0"}">${member.cosmic ? "撤销宇宙皮肤" : "授予宇宙皮肤"}</button>
              </article>`).join("")}</div>`
          : `<div class="empty-admin">暂无成员</div>`;
        return;
      }

      const status = state.adminTab === "history" ? "history" : "pending";
      const data = await api(`/api/admin/applications?status=${status}`);
      const applications = data.applications;

      if (!applications.length) {
        container.innerHTML = `<div class="empty-admin">${status === "pending" ? "暂无待审批的注册申请" : "暂无审批记录"}</div>`;
        return;
      }

      container.innerHTML = `<div class="request-list">${applications.map(item => {
        if (status === "history") {
          return `<article class="request-card">
            <div class="request-top">
              ${avatarHTML(item.realName)}
              <div class="request-person">
                <strong>${escapeHTML(item.realName)} · @${escapeHTML(item.username)}</strong>
                <span>${item.uid ? escapeHTML(item.uid) + " · " : ""}审批于 ${formatDate(item.reviewedAt, true)}</span>
              </div>
              <span class="status-pill ${item.status === "approved" ? "status-approved" : "status-rejected"}">
                ${item.status === "approved" ? "已通过" : "已拒绝"}
              </span>
            </div>
          </article>`;
        }
        return `<article class="request-card">
          <div class="request-top">
            ${avatarHTML(item.realName)}
            <div class="request-person">
              <strong>${escapeHTML(item.realName)} · @${escapeHTML(item.username)}</strong>
              <span>提交于 ${formatDate(item.createdAt, true)}</span>
            </div>
            <div class="request-actions">
              <button class="btn btn-primary btn-small" type="button" data-review="approve" data-id="${item.id}">同意</button>
              <button class="btn btn-small" type="button" data-review="reject" data-id="${item.id}">拒绝</button>
            </div>
          </div>
          <div class="request-details">
            <div><span>真实姓名</span><strong>${escapeHTML(item.realName)}</strong></div>
            <div><span>学号</span><strong>${escapeHTML(item.studentId)}</strong></div>
            <div><span>班级</span><strong>${escapeHTML(item.className)}</strong></div>
          </div>
        </article>`;
      }).join("")}</div>`;
    } catch (error) {
      container.innerHTML = `<div class="empty-admin">${escapeHTML(error.message)}</div>`;
    }
  }

  function openAdmin() {
    if (!state.user || state.user.role !== "admin") return toast("仅管理员可以访问社区管理");
    state.adminTab = "pending";
    openModal("adminModal");
    renderAdmin();
  }

  /* ---------- 帮助与关于 ---------- */

  function switchHelpTab(tab) {
    $$("[data-help-tab]").forEach(button => {
      button.classList.toggle("active", button.dataset.helpTab === tab);
    });
    $$("[data-help-pane]").forEach(pane => {
      pane.hidden = pane.dataset.helpPane !== tab;
    });
  }

  function openHelp(tab = "help") {
    switchHelpTab(tab === "skins" ? "about" : tab);
    openModal("helpModal");
  }

  /* ---------- 社交：好友 / 拉黑 / 私信 ---------- */

  const isMobile = () => window.matchMedia("(max-width: 760px)").matches;

  function emptyBox(title, desc) {
    return `<div class="empty-inline"><strong>${escapeHTML(title)}</strong>${desc ? `<span>${escapeHTML(desc)}</span>` : ""}</div>`;
  }

  function relationButtons(card) {
    const rel = card.relation;
    const attrs = `data-uid="${card.uid}"`;
    switch (rel) {
      case "friend":
        return `<button class="btn btn-small" type="button" data-action="message" ${attrs}>发消息</button>
                <button class="btn btn-small" type="button" data-action="block" ${attrs}>拉黑</button>`;
      case "outgoing":
        return `<button class="btn btn-small" type="button" disabled>已申请·等待同意</button>`;
      case "incoming":
        return `<button class="btn btn-primary btn-small" type="button" data-action="accept-incoming" ${attrs}>接受</button>
                <button class="btn btn-small" type="button" data-action="reject-incoming" ${attrs}>拒绝</button>`;
      case "blocked":
        return `<button class="btn btn-small" type="button" data-action="unblock" ${attrs}>解除拉黑</button>`;
      case "blocked_by":
        return `<span class="rel-tag">对方已拉黑你</span>`;
      default:
        return `<button class="btn btn-primary btn-small" type="button" data-action="add" ${attrs}>加好友</button>
                <button class="btn btn-small" type="button" data-action="block" ${attrs}>拉黑</button>`;
    }
  }

  function userCard(card) {
    return `<article class="user-card">
      ${avatarHTML(card.realName)}
      <div class="user-card-main">
        <strong>${escapeHTML(card.realName)} <span class="user-card-uid">${escapeHTML(card.uid)}</span></strong>
        <span>@${escapeHTML(card.username)} · ${escapeHTML(card.className || "")}</span>
      </div>
      <div class="user-card-actions">${relationButtons(card)}</div>
    </article>`;
  }

  function startSocialPolling() {
    if (state.social.pollTimer) return;
    state.social.pollTimer = setInterval(pollTick, 9000);
  }
  function stopSocialPolling() {
    if (state.social.pollTimer) { clearInterval(state.social.pollTimer); state.social.pollTimer = null; }
  }
  function startChatPolling() {
    stopChatPolling();
    state.social.chatPollTimer = setInterval(pollChat, 5000);
  }
  function stopChatPolling() {
    if (state.social.chatPollTimer) { clearInterval(state.social.chatPollTimer); state.social.chatPollTimer = null; }
  }

  async function pollTick() {
    if (!state.user) return;
    try {
      const data = await api("/api/messages/unread");
      state.unread = data.total || 0;
      state.social.unreadMap = data.conversations || {};
      renderBadges();
      if (!$("#socialModal").hidden && state.social.tab === "messages") {
        await loadFriends();
        renderConversationList();
      }
    } catch (error) { /* 静默 */ }
  }

  async function pollChat() {
    const uid = state.social.activeUid;
    if (!uid || $("#socialModal").hidden || state.social.tab !== "messages") return;
    try {
      const data = await api(`/api/messages/${encodeURIComponent(uid)}`);
      const existing = new Set(state.social.messages.map(m => m.id));
      const fresh = data.messages || [];
      const newOnes = fresh.filter(m => !existing.has(m.id));
      state.social.messages = fresh;
      state.social.hasMore = !!data.hasMore;
      state.social.canSend = !!data.canSend;
      state.social.isFriend = !!data.friend;
      if (newOnes.length) {
        state.social.stickBottom = true;
        renderBubbles();
        scrollChatToBottom();
      }
      await refreshUnreadSilent();
    } catch (error) { /* 静默 */ }
  }

  async function refreshUnreadSilent() {
    try {
      const data = await api("/api/messages/unread");
      state.unread = data.total || 0;
      state.social.unreadMap = data.conversations || {};
      renderBadges();
    } catch (error) { /* 静默 */ }
  }

  function openSocial(tab) {
    if (!state.user) return openAuth("login");
    state.social.tab = tab || "messages";
    state.social.mobileChat = false;
    openModal("socialModal");
    renderSocial();
  }

  function updateSocialTabs() {
    $$("#socialTabs .social-tab").forEach(button => {
      button.classList.toggle("active", button.dataset.socialTab === state.social.tab);
    });
  }

  async function loadFriends() {
    const data = await api("/api/friends");
    state.social.friends = (data.friends || []).map(f => ({ ...f, relation: "friend" }));
    return state.social.friends;
  }
  async function loadRequests() {
    const data = await api("/api/friends/requests");
    state.social.requests = data || { incoming: [], outgoing: [] };
    return state.social.requests;
  }
  async function loadBlocked() {
    const data = await api("/api/blocks");
    state.social.blocked = (data.blocks || []).map(b => ({ ...b, relation: "blocked" }));
    return state.social.blocked;
  }
  async function searchMembers(keyword) {
    const data = await api(`/api/users/search?q=${encodeURIComponent(keyword)}`);
    state.social.searchUsers = data.users || [];
    return state.social.searchUsers;
  }

  async function renderSocial() {
    updateSocialTabs();
    const container = $("#socialContent");
    const tab = state.social.tab;
    if (tab === "messages") {
      renderMessages();
      loadFriends()
        .then(() => { if (state.social.tab === "messages" && !$("#socialModal").hidden) renderMessages(); })
        .catch(() => {});
      return;
    }
    stopChatPolling();
    container.innerHTML = `<div class="empty-inline">加载中…</div>`;
    try {
      if (tab === "friends") { await loadFriends(); renderFriends(); }
      else if (tab === "requests") { await loadRequests(); renderRequests(); }
      else if (tab === "blocked") { await loadBlocked(); renderBlocked(); }
      else if (tab === "add") { renderAdd(); await searchMembers(""); renderAddResults(); }
    } catch (error) {
      container.innerHTML = `<div class="empty-inline">${escapeHTML(error.message)}</div>`;
    }
  }

  function renderFriends() {
    const container = $("#socialContent");
    const friends = state.social.friends;
    container.innerHTML = friends.length
      ? `<div class="user-grid">${friends.map(userCard).join("")}</div>`
      : emptyBox("还没有好友", "去「添加好友」里找到同学，发送好友申请吧。");
  }

  function renderRequests() {
    const container = $("#socialContent");
    const { incoming = [], outgoing = [] } = state.social.requests;
    const inc = incoming.length ? incoming.map(r => requestCard(r, "incoming")).join("") : emptyBox("暂无收到的申请", "");
    const out = outgoing.length ? outgoing.map(r => requestCard(r, "outgoing")).join("") : emptyBox("暂无发出的申请", "");
    container.innerHTML = `
      <div class="req-section"><h3>收到的申请</h3><div class="user-grid">${inc}</div></div>
      <div class="req-section"><h3>发出的申请</h3><div class="user-grid">${out}</div></div>`;
  }

  function requestCard(r, direction) {
    const actions = direction === "incoming"
      ? `<button class="btn btn-primary btn-small" type="button" data-action="accept" data-reqid="${r.id}">接受</button>
         <button class="btn btn-small" type="button" data-action="reject" data-reqid="${r.id}">拒绝</button>`
      : `<button class="btn btn-small" type="button" data-action="cancel" data-reqid="${r.id}">撤回</button>`;
    return `<article class="user-card">
      ${avatarHTML(r.realName)}
      <div class="user-card-main">
        <strong>${escapeHTML(r.realName)} <span class="user-card-uid">${escapeHTML(r.uid)}</span></strong>
        <span>@${escapeHTML(r.username)} · ${escapeHTML(r.className || "")} · ${formatDate(r.createdAt, true)}</span>
      </div>
      <div class="user-card-actions">${actions}</div>
    </article>`;
  }

  function renderBlocked() {
    const container = $("#socialContent");
    const list = state.social.blocked;
    container.innerHTML = list.length
      ? `<div class="user-grid">${list.map(card => `<article class="user-card">
          ${avatarHTML(card.realName)}
          <div class="user-card-main">
            <strong>${escapeHTML(card.realName)} <span class="user-card-uid">${escapeHTML(card.uid)}</span></strong>
            <span>@${escapeHTML(card.username)} · ${escapeHTML(card.className || "")}</span>
          </div>
          <div class="user-card-actions"><button class="btn btn-small" type="button" data-action="unblock" data-uid="${card.uid}">解除拉黑</button></div>
        </article>`).join("")}</div>`
      : emptyBox("黑名单是空的", "你没有拉黑任何人。");
  }

  function renderAdd() {
    const container = $("#socialContent");
    container.innerHTML = `
      <div class="search-row">
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg>
        <input id="memberSearch" type="search" placeholder="搜索姓名、账号、UID、学号或班级" autocomplete="off">
      </div>
      <div class="user-grid" id="memberResults"><div class="empty-inline">输入关键词查找校内成员</div></div>`;
    const input = $("#memberSearch");
    if (!input) return;
    input.focus();
    input.addEventListener("input", () => {
      clearTimeout(state.social.searchTimer);
      state.social.searchTimer = setTimeout(() => {
        searchMembers(input.value.trim())
          .then(renderAddResults)
          .catch(error => {
            const box = $("#memberResults");
            if (box) box.innerHTML = `<div class="empty-inline">${escapeHTML(error.message)}</div>`;
          });
      }, 250);
    });
  }

  function renderAddResults() {
    const box = $("#memberResults");
    if (!box) return;
    const users = state.social.searchUsers;
    box.innerHTML = users.length
      ? users.map(userCard).join("")
      : emptyBox("没有找到成员", "换个关键词试试，或确认对方已通过审核。");
  }

  /* ---------- 聊天窗口 ---------- */

  function renderMessages() {
    const container = $("#socialContent");
    const layout = state.social.activeUid
      ? (isMobile() ? (state.social.mobileChat ? "chat-only" : "no-chat") : "")
      : "no-chat";
    container.innerHTML = `<div class="chat-layout ${layout}">
      <aside class="chat-list" data-role="list"></aside>
      <section class="chat-pane" data-role="pane"></section>
    </div>`;
    renderConversationList();
    renderConversationPane();
    const box = $("#chatMessages");
    if (box) box.addEventListener("scroll", onChatScroll);
    if (state.social.stickBottom) scrollChatToBottom();
    if (state.social.activeUid) startChatPolling();
  }

  function onChatScroll() {
    const box = $("#chatMessages");
    if (!box) return;
    state.social.stickBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 60;
  }

  function renderConversationList() {
    const list = $("#socialContent .chat-list");
    if (!list) return;
    const friends = state.social.friends;
    if (!friends.length) {
      list.innerHTML = emptyBox("还没有好友", "去「添加好友」找到同学，开始聊天。");
      return;
    }
    list.innerHTML = friends.map(f => {
      const unread = Number(state.social.unreadMap[f.uid] != null ? state.social.unreadMap[f.uid] : (f.unread || 0));
      const active = f.uid === state.social.activeUid;
      const last = f.lastMessage;
      const preview = last ? `${last.mine ? "我: " : ""}${last.content}` : "还没有消息，打个招呼吧";
      return `<button class="conv-item ${active ? "active" : ""}" type="button" data-action="open-chat" data-uid="${f.uid}">
        ${avatarHTML(f.realName)}
        <div class="conv-main">
          <div class="conv-top"><strong>${escapeHTML(f.realName)}</strong><span class="conv-time">${last ? formatDate(last.createdAt, true) : ""}</span></div>
          <div class="conv-bottom"><span class="conv-preview">${escapeHTML(preview)}</span>${unread ? `<span class="unread-badge">${unread > 99 ? "99+" : unread}</span>` : ""}</div>
        </div>
      </button>`;
    }).join("");
  }

  function renderConversationPane() {
    const pane = $("#socialContent .chat-pane");
    if (!pane) return;
    const u = state.social.activeUser;
    if (!u || !state.social.activeUid) {
      pane.innerHTML = `<div class="chat-empty"><div class="chat-empty-icon">✉</div><strong>选择一位好友开始聊天</strong><span>私信仅在好友之间发送。</span></div>`;
      return;
    }
    pane.innerHTML = `
      <header class="chat-head">
        <button class="chat-back" type="button" data-action="chat-back" aria-label="返回会话列表">‹</button>
        ${avatarHTML(u.realName)}
        <div class="chat-head-info"><strong>${escapeHTML(u.realName)}</strong><span>${escapeHTML(u.uid)} · ${escapeHTML(u.className || "")}</span></div>
        <div class="chat-head-actions">
          <button class="btn btn-small" type="button" data-action="block" data-uid="${u.uid}">拉黑</button>
          <button class="btn btn-small" type="button" data-action="unfriend" data-uid="${u.uid}">解除好友</button>
        </div>
      </header>
      <div class="chat-messages" id="chatMessages"></div>
      ${state.social.canSend ? `
        <form class="chat-input" id="chatForm">
          <textarea id="chatText" rows="1" placeholder="发消息给 ${escapeHTML(u.realName)}……（Enter 发送，Shift+Enter 换行）" maxlength="2000"></textarea>
          <button class="btn btn-primary btn-small" type="submit" id="chatSend">发送</button>
        </form>` : `<div class="chat-muted">${state.social.isFriend ? "已被拉黑，无法继续发送消息。" : "你们已不是好友，无法发送消息。"}</div>`}`;
    renderBubbles();
    const textarea = $("#chatText");
    if (textarea) {
      textarea.addEventListener("input", autosizeTextarea);
      autosizeTextarea.call(textarea);
    }
  }

  function renderBubbles() {
    const box = $("#chatMessages");
    if (!box) return;
    const messages = state.social.messages;
    const older = state.social.hasMore
      ? `<button class="load-older" type="button" data-action="load-older">加载更早的消息</button>`
      : "";
    box.innerHTML = older + messages.map(msg => `
      <div class="msg ${msg.mine ? "msg-mine" : "msg-theirs"}">
        <div class="bubble">${escapeHTML(msg.content)}</div>
        <span class="msg-time">${formatDate(msg.createdAt, true)}</span>
      </div>`).join("");
  }

  function scrollChatToBottom() {
    requestAnimationFrame(() => {
      const box = $("#chatMessages");
      if (box) box.scrollTop = box.scrollHeight;
    });
  }

  function autosizeTextarea() {
    this.style.height = "auto";
    this.style.height = Math.min(this.scrollHeight, 140) + "px";
  }

  async function openConversation(uid, card) {
    if (!state.user) return openAuth("login");
    if (!card) card = state.social.friends.find(f => f.uid === uid) || { uid };
    state.social.tab = "messages";
    state.social.activeUid = uid;
    state.social.activeUser = card;
    state.social.messages = [];
    state.social.hasMore = false;
    state.social.stickBottom = true;
    state.social.mobileChat = isMobile();
    updateSocialTabs();
    try {
      await loadFriends();
      await loadConversation();
    } catch (error) {
      toast(error.message);
      return;
    }
    renderMessages();
    startChatPolling();
    scrollChatToBottom();
  }

  async function loadConversation() {
    const uid = state.social.activeUid;
    if (!uid) return;
    const data = await api(`/api/messages/${encodeURIComponent(uid)}`);
    state.social.messages = data.messages || [];
    state.social.hasMore = !!data.hasMore;
    state.social.canSend = !!data.canSend;
    state.social.isFriend = !!data.friend;
  }

  async function loadOlderMessages() {
    if (state.social.loadingOlder || !state.social.activeUid) return;
    const first = state.social.messages[0];
    if (!first) return;
    state.social.loadingOlder = true;
    try {
      const box = $("#chatMessages");
      const prevHeight = box ? box.scrollHeight : 0;
      const data = await api(`/api/messages/${encodeURIComponent(state.social.activeUid)}?before=${first.id}`);
      const older = data.messages || [];
      if (older.length) {
        state.social.messages = [...older, ...state.social.messages];
        state.social.hasMore = !!data.hasMore;
        renderBubbles();
        if (box) box.scrollTop = box.scrollHeight - prevHeight;
      } else {
        state.social.hasMore = false;
        renderBubbles();
      }
    } catch (error) {
      toast(error.message);
    } finally {
      state.social.loadingOlder = false;
    }
  }

  async function sendMessage() {
    const textarea = $("#chatText");
    const content = (textarea ? textarea.value : "").trim();
    if (!content || !state.social.activeUid) return;
    const sendBtn = $("#chatSend");
    if (sendBtn) sendBtn.disabled = true;
    try {
      await api("/api/messages", {
        method: "POST",
        body: JSON.stringify({ to: state.social.activeUid, content })
      });
      if (textarea) textarea.value = "";
      state.social.stickBottom = true;
      await pollChat();
    } catch (error) {
      toast(error.message);
    } finally {
      if (sendBtn) sendBtn.disabled = false;
      const ta = $("#chatText");
      if (ta) autosizeTextarea.call(ta);
      if (ta) ta.focus();
    }
  }

  async function afterRelationChange() {
    await refreshSession();
    renderBadges();
    if ($("#socialModal").hidden) return;
    const tab = state.social.tab;
    const keyword = ($("#memberSearch") || {}).value || "";
    if (tab === "messages") {
      await loadFriends();
      renderConversationList();
      if (state.social.activeUid) {
        await loadConversation();
        renderConversationPane();
        if (state.social.stickBottom) scrollChatToBottom();
      }
    } else if (tab === "friends") { await loadFriends(); renderFriends(); }
    else if (tab === "requests") { await loadRequests(); renderRequests(); }
    else if (tab === "add") { await searchMembers(keyword); renderAddResults(); }
    else if (tab === "blocked") { await loadBlocked(); renderBlocked(); }
  }

  async function handleSocialAction(action, dataset) {
    switch (action) {
      case "open-chat": {
        const uid = dataset.uid;
        const card = state.social.friends.find(f => f.uid === uid);
        await openConversation(uid, card);
        break;
      }
      case "chat-back":
        state.social.mobileChat = false;
        renderMessages();
        break;
      case "load-older":
        await loadOlderMessages();
        break;
      case "add":
        await api("/api/friends/requests", { method: "POST", body: JSON.stringify({ to: dataset.uid }) });
        toast("好友申请已发送");
        await afterRelationChange();
        break;
      case "message":
        await openConversation(dataset.uid);
        break;
      case "block":
        openConfirm("拉黑该成员？", "拉黑后你们将解除好友关系，且无法互相发送私信或好友申请。可在「黑名单」中随时解除。", "确认拉黑", async () => {
          await api(`/api/blocks/${encodeURIComponent(dataset.uid)}`, { method: "POST" });
          toast("已拉黑");
          await afterRelationChange();
        });
        break;
      case "unblock":
        await api(`/api/blocks/${encodeURIComponent(dataset.uid)}`, { method: "DELETE" });
        toast("已解除拉黑");
        await afterRelationChange();
        break;
      case "unfriend":
        openConfirm("解除好友关系？", "解除后将无法互相发送私信，历史消息仍会保留。", "解除好友", async () => {
          await api(`/api/friends/${encodeURIComponent(dataset.uid)}`, { method: "DELETE" });
          toast("已解除好友关系");
          state.social.activeUid = null;
          state.social.activeUser = null;
          state.social.messages = [];
          stopChatPolling();
          await afterRelationChange();
        });
        break;
      case "accept":
      case "reject":
      case "cancel": {
        await api(`/api/friends/requests/${dataset.reqid}/${action}`, { method: "POST", body: "{}" });
        toast(action === "accept" ? "已接受好友申请" : action === "reject" ? "已拒绝申请" : "已撤回申请");
        await afterRelationChange();
        break;
      }
      case "accept-incoming":
      case "reject-incoming": {
        await loadRequests();
        const request = (state.social.requests.incoming || []).find(r => r.uid === dataset.uid);
        if (!request) { toast("申请不存在或已处理"); break; }
        const act = action === "accept-incoming" ? "accept" : "reject";
        await api(`/api/friends/requests/${request.id}/${act}`, { method: "POST", body: "{}" });
        toast(act === "accept" ? "已接受好友申请" : "已拒绝申请");
        await afterRelationChange();
        break;
      }
    }
  }

  /* ---------- 文章作者快捷操作 ---------- */

  async function renderAuthorActions(uid) {
    const slot = $("#authorActions");
    if (!slot) return;
    slot.innerHTML = "";
    try {
      const data = await api(`/api/users/${encodeURIComponent(uid)}`);
      const card = data.user;
      if (!card || card.relation === "self") return;
      slot.innerHTML = relationButtons(card);
    } catch (error) { /* 静默 */ }
  }

  /* ---------- 事件 ---------- */

  $("#loginForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $("#loginSubmit");
    const username = $("#loginUsername").value.trim();
    const password = $("#loginPassword").value;
    if (!username || !password) {
      showMessage("loginError", "请填写账号名和密码");
      return;
    }
    hideMessage("loginError");
    button.disabled = true;
    button.textContent = "正在登录……";
    try {
      await api("/api/login", {
        method: "POST",
        body: JSON.stringify({ username, password })
      });
      form.reset();
      closeAllModals();
      await refreshAll();
      toast(`欢迎回来，${state.user.realName}`);
    } catch (error) {
      showMessage("loginError", error.message);
    } finally {
      button.disabled = false;
      button.textContent = "登录 osef";
    }
  });

  $("#registerForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $("#registerSubmit");
    const payload = {
      realName: $("#realName").value.trim(),
      studentId: $("#studentId").value.trim(),
      className: $("#classField").value.trim(),
      username: $("#registerUsername").value.trim(),
      password: $("#registerPassword").value
    };
    const confirmPassword = $("#confirmPassword").value;
    hideMessage("registerError");

    if (!payload.realName || !payload.studentId || !payload.className || !payload.username) {
      showMessage("registerError", "请完整填写真实姓名、学号、班级和账号名");
      return;
    }
    if (payload.password.length < 8) {
      showMessage("registerError", "密码至少需要 8 位");
      return;
    }
    if (payload.password !== confirmPassword) {
      showMessage("registerError", "两次输入的密码不一致");
      return;
    }

    button.disabled = true;
    button.textContent = "正在提交……";
    try {
      await api("/api/register", { method: "POST", body: JSON.stringify(payload) });
      form.reset();
      form.hidden = true;
      $("#registerSuccess").hidden = false;
      $("#appliedUsername").textContent = payload.username;
    } catch (error) {
      showMessage("registerError", error.message);
    } finally {
      button.disabled = false;
      button.textContent = "提交注册申请";
    }
  });

  $("#editorForm").addEventListener("submit", async event => {
    event.preventDefault();
    const submit = $("#publishBtn");
    hideMessage("editorError");
    const payload = {
      title: $("#postTitle").value.trim(),
      category: $("#postCategory").value,
      excerpt: $("#postExcerpt").value.trim(),
      content: $("#postContent").value.trim()
    };
    if (payload.title.length < 4) return showMessage("editorError", "标题至少需要 4 个字符");
    if (payload.excerpt.length < 10) return showMessage("editorError", "摘要至少需要 10 个字符");
    if (payload.content.length < 30) return showMessage("editorError", "正文至少需要 30 个字符");

    submit.disabled = true;
    submit.textContent = "正在发布……";
    try {
      await api("/api/posts", { method: "POST", body: JSON.stringify(payload) });
      closeAllModals();
      state.category = "全部";
      state.query = "";
      $("#searchInput").value = "";
      await refreshAll();
      toast("文章已发布");
    } catch (error) {
      showMessage("editorError", error.message);
    } finally {
      submit.disabled = false;
      submit.textContent = "发布文章";
    }
  });

  $("#pickImageBtn").addEventListener("click", () => $("#postImageInput").click());
  $("#postImageInput").addEventListener("change", event => handleImagePick(event.target.files[0]));

  $("#imageChips").addEventListener("click", event => {
    const button = event.target.closest("[data-remove-image]");
    if (!button) return;
    const index = Number(button.dataset.removeImage);
    const image = state.images[index];
    if (!image) return;
    state.images.splice(index, 1);
    const textarea = $("#postContent");
    textarea.value = textarea.value
      .split("\n")
      .filter(line => !line.includes(`](${image.url})`))
      .join("\n");
    renderImageChips();
  });

  $("#loginBtn").addEventListener("click", () => openAuth("login"));
  $("#gateLoginBtn").addEventListener("click", () => openAuth("login"));
  $("#gateRegisterBtn").addEventListener("click", () => openAuth("register"));
  $("#themeBtn").addEventListener("click", event => {
    event.stopPropagation();
    toggleThemeMenu();
  });
  $("#themeMenu").addEventListener("click", event => {
    const option = event.target.closest("[data-theme-option]");
    if (!option || option.disabled) return;
    applyTheme(option.dataset.themeOption);
    toggleThemeMenu(false);
  });
  $$("[data-help]").forEach(button => {
    button.addEventListener("click", () => openHelp(button.dataset.help));
  });
  $$("[data-help-tab]").forEach(button => {
    button.addEventListener("click", () => switchHelpTab(button.dataset.helpTab));
  });
  $("#userBtn").addEventListener("click", openProfile);
  $("#adminOpenBtn").addEventListener("click", openAdmin);
  $("#writeBtn").addEventListener("click", openEditor);
  $("#heroWriteBtn").addEventListener("click", openEditor);
  $("#sideWriteBtn").addEventListener("click", openEditor);
  $("#goLoginBtn").addEventListener("click", () => switchAuthTab("login"));

  $$("[data-auth-tab]").forEach(button => {
    button.addEventListener("click", () => switchAuthTab(button.dataset.authTab));
  });

  $$("[data-admin-tab]").forEach(button => {
    button.addEventListener("click", () => {
      state.adminTab = button.dataset.adminTab;
      renderAdmin();
    });
  });

  $("#socialBtn").addEventListener("click", () => openSocial("messages"));

  $$("[data-social-tab]").forEach(button => {
    button.addEventListener("click", () => {
      state.social.tab = button.dataset.socialTab;
      state.social.mobileChat = false;
      renderSocial();
    });
  });

  $("#socialContent").addEventListener("click", event => {
    const trigger = event.target.closest("[data-action]");
    if (!trigger) return;
    event.preventDefault();
    handleSocialAction(trigger.dataset.action, trigger.dataset);
  });

  $("#socialContent").addEventListener("submit", event => {
    if (event.target.id === "chatForm") {
      event.preventDefault();
      sendMessage();
    }
  });

  $("#socialContent").addEventListener("keydown", event => {
    if (event.target.id === "chatText" && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });

  $("#filters").addEventListener("click", event => {
    const button = event.target.closest("[data-category]");
    if (!button) return;
    state.category = button.dataset.category;
    renderPosts();
    renderFeatured();
  });

  $("#topicList").addEventListener("click", event => {
    const button = event.target.closest("[data-topic]");
    if (!button) return;
    state.category = button.dataset.topic;
    renderPosts();
    renderFeatured();
    $("#feed").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  $("#searchInput").addEventListener("input", event => {
    state.query = event.target.value;
    renderPosts();
    renderFeatured();
  });

  $("#adminContent").addEventListener("click", async event => {
    const cosmicButton = event.target.closest("[data-cosmic]");
    if (cosmicButton) {
      const granted = cosmicButton.dataset.granted !== "1";
      cosmicButton.disabled = true;
      try {
        await api(`/api/admin/members/${encodeURIComponent(cosmicButton.dataset.cosmic)}/cosmic`, {
          method: "POST",
          body: JSON.stringify({ granted })
        });
        toast(granted ? "已授予宇宙皮肤" : "已撤销宇宙皮肤");
        await refreshSession();
        renderAdmin();
      } catch (error) {
        toast(error.message);
        cosmicButton.disabled = false;
      }
      return;
    }
    const button = event.target.closest("[data-review]");
    if (!button) return;
    const id = button.dataset.id;
    const action = button.dataset.review;
    button.disabled = true;
    try {
      const result = await api(`/api/admin/applications/${id}/${action}`, { method: "POST", body: "{}" });
      toast(action === "approve"
        ? `已通过申请，分配 UID：${result.uid}`
        : "已拒绝该注册申请");
      await refreshSession();
      $("#pendingBadge").textContent = state.pending;
      $("#adminPendingBadge").textContent = state.pending;
      $("#pendingBadge").hidden = state.pending === 0;
      $("#adminPendingBadge").hidden = state.pending === 0;
      renderStats();
      renderAdmin();
    } catch (error) {
      toast(error.message);
      button.disabled = false;
    }
  });

  $("#profileContent").addEventListener("click", async event => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (!action) return;

    if (action === "write") {
      openEditor();
      return;
    }

    if (action === "logout") {
      try {
        await api("/api/logout", { method: "POST", body: "{}" });
        closeAllModals();
        state.user = null;
        state.posts = [];
        state.category = "全部";
        state.query = "";
        $("#searchInput").value = "";
        await refreshAll();
        toast("已安全退出登录");
      } catch (error) {
        toast(error.message);
      }
      return;
    }

    if (action === "delete-account") {
      const user = state.user;
      if (!user || user.uid === "OSEF-000001") return;
      openConfirm(
        "永久注销账号？",
        `账号 @${user.username}（${user.uid}）的个人资料会被永久删除，已发布的文章将保留在博客中。此操作无法撤销。`,
        "确认永久注销",
        async () => {
          try {
            await api("/api/account", { method: "DELETE" });
            closeAllModals();
            state.user = null;
            state.posts = [];
            await refreshAll();
            toast("账号已注销");
          } catch (error) {
            toast(error.message);
          }
        }
      );
    }
  });

  $("#confirmActionBtn").addEventListener("click", async () => {
    const handler = state.confirmHandler;
    state.confirmHandler = null;
    closeModal("confirmModal");
    if (handler) await handler();
  });

  document.addEventListener("click", event => {
    if (!event.target.closest(".theme-switch")) toggleThemeMenu(false);
    const article = event.target.closest("[data-open-post]");
    if (article) openArticle(article.dataset.openPost);

    const writeTrigger = event.target.closest('[data-action="write"]');
    if (writeTrigger && !writeTrigger.closest("#profileContent")) openEditor();

    const closeTrigger = event.target.closest("[data-close]");
    if (closeTrigger) closeModal(closeTrigger.closest(".modal"));
    if (event.target.classList.contains("modal")) closeModal(event.target);
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      toggleThemeMenu(false);
      closeAllModals();
    }
    if ((event.key === "Enter" || event.key === " ") && event.target.matches(".post-card")) {
      event.preventDefault();
      openArticle(event.target.dataset.openPost);
    }
  });

  (async function boot() {
    initTheme();
    try {
      await refreshSession();
      if (state.user) await loadPosts();
    } catch (error) {
      toast(error.message);
    }
    renderShell();
  })();
})();
