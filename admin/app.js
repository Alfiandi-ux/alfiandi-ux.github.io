/*
 * Panel Admin Alfiandi-ux — tanpa server, langsung ke GitHub API.
 * Login cukup dengan Personal Access Token (classic) ber-scope public_repo/repo.
 */
(() => {
  "use strict";

  const OWNER = "Alfiandi-ux";
  const REPO = "alfiandi-ux.github.io";
  const BRANCH = "main";
  const API = "https://api.github.com";
  const UPLOAD_DIR = "assets/images/uploads";
  const TOKEN_KEY = "alfiandi_admin_token_v1";
  const MAX_IMAGE_MB = 8;
  const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|svg)$/i;

  const state = {
    token: null,
    user: null,
    posts: [],
    editing: null, // { path, sha, fm: [[key, value]], name } | null untuk tulisan baru
    cover: { file: null, previewUrl: null, existing: null },
    slugTouched: false,
    snapshot: "",
  };

  /* ======================= Utilitas murni ======================= */

  const pad = (n, len = 2) => String(n).padStart(len, "0");

  const escapeHtml = (value) =>
    String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function localParts(date) {
    return {
      y: date.getFullYear(),
      m: pad(date.getMonth() + 1),
      d: pad(date.getDate()),
      hh: pad(date.getHours()),
      mm: pad(date.getMinutes()),
      ss: pad(date.getSeconds()),
      ms: pad(date.getMilliseconds(), 3),
    };
  }

  function isoWithOffset(date) {
    const p = localParts(date);
    const off = -date.getTimezoneOffset();
    const sign = off >= 0 ? "+" : "-";
    const abs = Math.abs(off);
    return `${p.y}-${p.m}-${p.d}T${p.hh}:${p.mm}:${p.ss}.${p.ms}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  }

  function toLocalInputValue(value) {
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return "";
    const p = localParts(d);
    return `${p.y}-${p.m}-${p.d}T${p.hh}:${p.mm}`;
  }

  function formatDateId(value) {
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return String(value || "");
    try {
      return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);
    } catch {
      return d.toISOString().slice(0, 16).replace("T", " ");
    }
  }

  function slugify(text) {
    return String(text)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80);
  }

  function b64ToText(b64) {
    const bin = atob(String(b64).replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function bytesToBase64(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  const textToBase64 = (text) => bytesToBase64(new TextEncoder().encode(text));

  /* ---------- Front matter YAML sederhana (key: value) ---------- */

  function parsePost(raw) {
    const text = String(raw);
    const match = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
    const fm = [];
    if (!match) return { fm, body: text };
    for (const line of match[1].split(/\r?\n/)) {
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const idx = line.indexOf(":");
      if (idx === -1) continue;
      fm.push([line.slice(0, idx).trim(), line.slice(idx + 1).trim()]);
    }
    return { fm, body: text.slice(match[0].length) };
  }

  function unquote(value) {
    const v = String(value ?? "").trim();
    if (v.startsWith('"') && v.endsWith('"')) {
      try {
        return JSON.parse(v);
      } catch {
        return v.slice(1, -1);
      }
    }
    if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
    return v;
  }

  function getFm(fm, key) {
    const entry = fm.find(([k]) => k === key);
    return entry ? unquote(entry[1]) : "";
  }

  function yamlScalar(value) {
    const s = String(value);
    if (s === "") return '""';
    const risky =
      /^\s|\s$/.test(s) ||
      /[:#\[\]{}&*!|>'"%@`,]/.test(s) ||
      /^(true|false|null|yes|no|on|off|~)$/i.test(s) ||
      /^[-+]?(\d[\d_]*(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(s) ||
      /^[-?]/.test(s);
    return risky ? JSON.stringify(s) : s;
  }

  function setFmValue(fm, key, value, { raw = false } = {}) {
    const idx = fm.findIndex(([k]) => k === key);
    if (value === null || value === undefined || value === "") {
      if (idx !== -1) fm.splice(idx, 1);
      return;
    }
    const line = raw ? String(value) : yamlScalar(value);
    if (idx === -1) fm.push([key, line]);
    else fm[idx] = [key, line];
  }

  function serializePost(fm, body) {
    const cleanBody = String(body)
      .replace(/\r\n/g, "\n")
      .replace(/^\n+/, "")
      .replace(/\s+$/, "");
    // Sama seperti tulisan yang sudah ada: isi langsung setelah baris `---` penutup.
    return ["---", ...fm.map(([k, v]) => `${k}: ${v}`), "---", cleanBody + "\n"].join("\n");
  }

  function postUrl(post) {
    // Permalink Jekyll memakai tanggal menurut timezone situs (Asia/Jakarta),
    // bukan sekadar tanggal yang tertulis di front matter.
    let y, m, d;
    const parsed = post.date ? new Date(post.date) : null;
    if (parsed && !isNaN(parsed.getTime())) {
      try {
        const parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Jakarta",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).formatToParts(parsed);
        const pick = (type) => { const part = parts.find((p) => p.type === type); return part ? part.value : ""; };
        y = pick("year"); m = pick("month"); d = pick("day");
      } catch (_) {
        y = m = d = "";
      }
    }
    if (!y || !m || !d) {
      const fromDate = String(post.date || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
      const fromName = String(post.name || "").match(/^(\d{4})-(\d{2})-(\d{2})-/);
      [, y, m, d] = fromDate || fromName || ["", "0000", "00", "00"];
    }
    const slug = String(post.name || "")
      .replace(/^\d{4}-\d{2}-\d{2}-/, "")
      .replace(/\.(md|markdown|html)$/i, "");
    const cats = [getFm(post.fm || [], "category"), getFm(post.fm || [], "categories")]
      .filter(Boolean)
      .join(" ")
      .split(/\s+/)
      .filter(Boolean)
      .map((c) => c.toLowerCase());
    return `${cats.length ? "/" + cats.join("/") : ""}/${y}/${m}/${d}/${slug}.html`;
  }

  /* ---------- Renderer Markdown untuk pratinjau (aman: HTML di-escape) ---------- */

  function renderMarkdown(md) {
    const blocks = [];
    let text = String(md ?? "").replace(/\r\n/g, "\n");
    text = text.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, _lang, code) => {
      blocks.push(`<pre><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>`);
      return `\u0000BLOCK${blocks.length - 1}\u0000`;
    });
    text = escapeHtml(text);

    const safeUrl = (url) => /^(\/|https?:\/\/|mailto:|#)/i.test(url);
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, alt, url) =>
      safeUrl(url) ? `<img src="${url}" alt="${alt}" loading="lazy">` : m
    );
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) =>
      safeUrl(url) ? `<a href="${url}" target="_blank" rel="noopener">${label}</a>` : m
    );
    text = text.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    text = text.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");

    let html = "";
    let para = [];
    let list = null;
    const flushPara = () => {
      if (para.length) {
        html += `<p>${para.join("<br>")}</p>`;
        para = [];
      }
    };
    const closeList = () => {
      if (list) {
        html += `</${list}>`;
        list = null;
      }
    };

    for (const rawLine of text.split("\n")) {
      const line = rawLine.replace(/\s+$/, "");
      const block = line.match(/^\u0000BLOCK(\d+)\u0000$/);
      if (block) {
        flushPara();
        closeList();
        html += blocks[Number(block[1])];
        continue;
      }
      if (!line.trim()) {
        flushPara();
        closeList();
        continue;
      }
      let m;
      if ((m = line.match(/^(#{1,4})\s+(.*)$/))) {
        flushPara();
        closeList();
        html += `<h${m[1].length}>${m[2]}</h${m[1].length}>`;
      } else if ((m = line.match(/^&gt;\s?(.*)$/))) {
        flushPara();
        closeList();
        html += `<blockquote>${m[1]}</blockquote>`;
      } else if ((m = line.match(/^\s*[-*+]\s+(.*)$/))) {
        flushPara();
        if (list !== "ul") {
          closeList();
          html += "<ul>";
          list = "ul";
        }
        html += `<li>${m[1]}</li>`;
      } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
        flushPara();
        if (list !== "ol") {
          closeList();
          html += "<ol>";
          list = "ol";
        }
        html += `<li>${m[1]}</li>`;
      } else if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
        flushPara();
        closeList();
        html += "<hr>";
      } else {
        closeList();
        para.push(line.trim());
      }
    }
    flushPara();
    closeList();
    return html || '<p class="hint">Belum ada isi.</p>';
  }

  /* ======================= GitHub API ======================= */

  const contentPath = (p) => p.split("/").map(encodeURIComponent).join("/");

  async function gh(path, { method = "GET", body } = {}) {
    const res = await fetch(API + path, {
      method,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${state.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      const msg = data && typeof data === "object" && data.message ? data.message : `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  const repoApi = () => `/repos/${OWNER}/${REPO}/contents/`;

  async function listDir(path) {
    try {
      const data = await gh(`${repoApi()}${contentPath(path)}?ref=${BRANCH}`);
      return Array.isArray(data) ? data : [];
    } catch (err) {
      if (err.status === 404) return [];
      throw err;
    }
  }

  const getFile = (path) => gh(`${repoApi()}${contentPath(path)}?ref=${BRANCH}`);

  const putFile = (path, base64, message, sha) =>
    gh(`${repoApi()}${contentPath(path)}`, {
      method: "PUT",
      body: { message, content: base64, branch: BRANCH, ...(sha ? { sha } : {}) },
    });

  const deleteFile = (path, sha, message) =>
    gh(`${repoApi()}${contentPath(path)}`, { method: "DELETE", body: { message, sha, branch: BRANCH } });

  function apiErrorText(err) {
    if (!err) return "Terjadi kesalahan.";
    if (err.status === 401) return "Token GitHub tidak valid atau sudah kedaluwarsa. Keluar lalu masuk lagi dengan token baru.";
    if (err.status === 403) {
      const msg = String(err.message || "");
      if (/rate limit/i.test(msg)) return "Batas permintaan GitHub tercapai. Coba lagi beberapa menit lagi.";
      return `Akses ditolak GitHub: ${msg}`;
    }
    if (err.status === 404) return "Data tidak ditemukan di repo. Pastikan token punya akses ke repo ini.";
    if (err.status === 409) return "Berkas baru saja berubah di GitHub. Muat ulang daftar lalu coba lagi.";
    return err.message || String(err);
  }

  function imageExtFor(file) {
    const fromName = (file.name.match(/\.([a-zA-Z0-9]+)$/) || [])[1];
    const ext = (fromName || "").toLowerCase();
    if (IMAGE_EXT.test(`.${ext}`)) return ext === "jpeg" ? "jpg" : ext;
    const fromMime = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "image/svg+xml": "svg" }[file.type];
    return fromMime || "jpg";
  }

  async function uploadImageFile(file, { prefix = "", alt } = {}) {
    if (!file.type.startsWith("image/")) throw new Error(`Bukan berkas gambar: ${file.name}`);
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) throw new Error(`Gambar terlalu besar (maks ${MAX_IMAGE_MB} MB): ${file.name}`);
    const ext = imageExtFor(file);
    const base = slugify(file.name.replace(/\.[^.]+$/, "")).slice(0, 50) || "gambar";
    const name = `${prefix}${Date.now()}-${base}.${ext}`;
    const path = `${UPLOAD_DIR}/${name}`;
    const buf = await file.arrayBuffer();
    await putFile(path, bytesToBase64(buf), `Upload gambar ${name} lewat panel admin`);
    return { path: "/" + path, name, alt: alt || file.name.replace(/\.[^.]+$/, ""), size: file.size };
  }

  function rawUrl(path) {
    if (!path) return "";
    if (/^https?:\/\//i.test(path)) return path;
    return `https://raw.githubusercontent.com/${OWNER}/${REPO}/${BRANCH}/${encodeURI(String(path).replace(/^\//, ""))}`;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      ta.remove();
      return ok;
    }
  }

  /* ======================= Aplikasi (DOM) ======================= */

  function boot() {
    const $ = (id) => document.getElementById(id);
    const el = {
      loginView: $("loginView"), appView: $("appView"), editorView: $("editorView"),
      tokenInput: $("tokenInput"), rememberCheck: $("rememberCheck"), loginBtn: $("loginBtn"), loginError: $("loginError"), tokenLink: $("tokenLink"),
      userBox: $("userBox"), userAvatar: $("userAvatar"), userName: $("userName"), logoutBtn: $("logoutBtn"),
      tabs: Array.from(document.querySelectorAll(".tab")),
      tabPosts: $("tab-posts"), tabUpload: $("tab-upload"),
      searchInput: $("searchInput"), newPostBtn: $("newPostBtn"), postsStatus: $("postsStatus"), postList: $("postList"),
      galleryInput: $("galleryInput"), uploadResults: $("uploadResults"), galleryStatus: $("galleryStatus"), galleryGrid: $("galleryGrid"),
      editorTitle: $("editorTitle"), backBtn: $("backBtn"), postForm: $("postForm"),
      titleInput: $("titleInput"), dateInput: $("dateInput"), slugField: $("slugField"), slugInput: $("slugInput"),
      coverInput: $("coverInput"), coverName: $("coverName"), coverPreview: $("coverPreview"), coverImg: $("coverImg"), removeCover: $("removeCover"),
      bodyInput: $("bodyInput"), insertImageInput: $("insertImageInput"), insertStatus: $("insertStatus"),
      previewBtn: $("previewBtn"), previewBox: $("previewBox"), saveBtn: $("saveBtn"), saveError: $("saveError"), cancelBtn: $("cancelBtn"),
      toast: $("toast"),
    };
    el.dropZone = el.galleryInput.closest(".file-drop");

    let toastTimer = null;
    let reloadPostsNeeded = true;

    /* ---------- helper DOM ---------- */

    function make(tag, props = {}, ...children) {
      const node = document.createElement(tag);
      for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "dataset") Object.assign(node.dataset, v);
        else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? "" : v);
      }
      for (const child of children.flat()) {
        if (child === null || child === undefined || child === false) continue;
        node.append(child.nodeType ? child : document.createTextNode(String(child)));
      }
      return node;
    }

    function showToast(message, isError = false) {
      clearTimeout(toastTimer);
      el.toast.textContent = message;
      el.toast.className = isError ? "err" : "";
      el.toast.hidden = false;
      toastTimer = setTimeout(() => { el.toast.hidden = true; }, isError ? 6000 : 3500);
    }

    function showBox(box, message) {
      if (!message) { box.hidden = true; box.textContent = ""; return; }
      box.textContent = message;
      box.hidden = false;
    }

    function showView(name) {
      el.loginView.hidden = name !== "login";
      el.appView.hidden = name !== "app";
      el.editorView.hidden = name !== "editor";
      window.scrollTo(0, 0);
    }

    /* ---------- sesi ---------- */

    function setUserUi() {
      const u = state.user;
      el.userBox.hidden = !u;
      if (!u) return;
      el.userName.textContent = "@" + u.login;
      if (u.avatar_url) { el.userAvatar.src = u.avatar_url; el.userAvatar.hidden = false; } else el.userAvatar.hidden = true;
    }

    function showLogin(message = "") {
      state.token = null;
      state.user = null;
      setUserUi();
      el.tokenInput.value = "";
      showBox(el.loginError, message);
      showView("login");
      el.appView.hidden = true;
    }

    function logout(message = "") {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
      showLogin(message);
      if (message) showBox(el.loginError, message);
    }

    async function loginWithToken(token, remember) {
      el.loginBtn.disabled = true;
      showBox(el.loginError, "");
      state.token = token;
      try {
        const [user, repo] = await Promise.all([gh("/user"), gh(`/repos/${OWNER}/${REPO}`)]);
        if (!repo.permissions || !repo.permissions.push) {
          throw new Error(`Token tidak punya izin menulis ke ${OWNER}/${REPO}. Buat token classic dengan scope public_repo (atau repo).`);
        }
        state.user = user;
        localStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(TOKEN_KEY);
        if (remember) localStorage.setItem(TOKEN_KEY, token);
        else sessionStorage.setItem(TOKEN_KEY, token);
        setUserUi();
        switchTab("posts");
        showView("app");
        reloadPostsNeeded = true;
        await Promise.all([loadPosts(), loadGallery()]);
      } catch (err) {
        state.token = null;
        localStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(TOKEN_KEY);
        showLogin(apiErrorText(err));
      } finally {
        el.loginBtn.disabled = false;
      }
    }

    async function guard(err) {
      if (err && err.status === 401) {
        logout("Sesi GitHub berakhir atau token dicabut. Silakan masuk lagi.");
        return true;
      }
      return false;
    }

    /* ---------- tab ---------- */

    function switchTab(name) {
      el.tabs.forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
      el.tabPosts.hidden = name !== "posts";
      el.tabUpload.hidden = name !== "upload";
      if (name === "upload" && !el.galleryGrid.childElementCount) loadGallery();
    }

    /* ---------- daftar tulisan ---------- */

    async function fetchPosts() {
      const files = (await listDir("_posts")).filter((f) => f.type === "file" && /\.(md|markdown)$/i.test(f.name));
      const posts = await Promise.all(
        files.map(async (f) => {
          const data = await getFile(f.path);
          const { fm, body } = parsePost(b64ToText(data.content));
          const fileDate = (f.name.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || "";
          const date = getFm(fm, "date") || fileDate;
          return {
            path: data.path,
            sha: data.sha,
            name: f.name,
            fm,
            body,
            title: getFm(fm, "title") || f.name,
            date,
            image: getFm(fm, "image") || getFm(fm, "thumbnail"),
            sortTime: new Date(date).getTime() || 0,
          };
        })
      );
      posts.sort((a, b) => b.sortTime - a.sortTime || b.name.localeCompare(a.name));
      return posts;
    }

    function excerptOf(body) {
      return String(body || "")
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/[#>*_`~\-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);
    }

    function renderPosts() {
      const q = el.searchInput.value.trim().toLowerCase();
      const posts = state.posts.filter((p) => !q || p.title.toLowerCase().includes(q) || p.name.toLowerCase().includes(q));
      el.postList.textContent = "";
      el.postsStatus.hidden = true;

      if (!state.posts.length) {
        el.postList.append(make("div", { class: "empty-state" }, "Belum ada tulisan. Klik “+ Tulisan Baru” untuk membuat yang pertama."));
        return;
      }
      if (!posts.length) {
        el.postList.append(make("div", { class: "empty-state" }, `Tidak ada tulisan yang cocok dengan “${el.searchInput.value.trim()}”.`));
        return;
      }
      for (const post of posts) {
        const thumb = post.image
          ? make("img", { class: "post-thumb", src: rawUrl(post.image), alt: "", loading: "lazy" })
          : make("div", { class: "post-thumb empty" }, "Tanpa gambar");
        const card = make(
          "article",
          { class: "post-card" },
          thumb,
          make(
            "div",
            { class: "post-main" },
            make("div", { class: "post-meta" }, `${formatDateId(post.date)} · ${post.name}`),
            make("h3", { class: "post-title" }, post.title),
            make("p", { class: "post-excerpt" }, excerptOf(post.body) || "(belum ada isi)"),
            make(
              "div",
              { class: "post-actions" },
              make("a", { class: "btn ghost sm", href: postUrl(post), target: "_blank", rel: "noopener" }, "Lihat"),
              make("button", { class: "btn ghost sm", type: "button", onclick: () => openEditor(post) }, "Edit"),
              make("button", { class: "btn danger sm", type: "button", onclick: () => handleDelete(post) }, "Hapus")
            )
          )
        );
        el.postList.append(card);
      }
    }

    async function loadPosts() {
      el.postsStatus.textContent = "Memuat tulisan...";
      el.postsStatus.hidden = false;
      try {
        state.posts = await fetchPosts();
        reloadPostsNeeded = false;
        renderPosts();
      } catch (err) {
        if (await guard(err)) return;
        el.postsStatus.textContent = "Gagal memuat tulisan: " + apiErrorText(err);
        el.postsStatus.hidden = false;
      }
    }

    async function handleDelete(post) {
      if (!window.confirm(`Hapus tulisan "${post.title}"?\n\nFile ${post.name} akan dihapus dari repo GitHub.`)) return;
      try {
        const latest = await getFile(post.path);
        await deleteFile(post.path, latest.sha, `Hapus tulisan "${post.title}" lewat panel admin`);
        showToast("Tulisan dihapus.");
        await loadPosts();
      } catch (err) {
        if (await guard(err)) return;
        showToast("Gagal menghapus: " + apiErrorText(err), true);
      }
    }

    /* ---------- editor ---------- */

    function currentCoverUrl() {
      if (state.cover.file) return state.cover.previewUrl;
      if (state.cover.existing) return rawUrl(state.cover.existing);
      return "";
    }

    function renderCover() {
      const url = currentCoverUrl();
      el.coverPreview.hidden = !url;
      if (url) el.coverImg.src = url;
      else el.coverImg.removeAttribute("src");
      el.coverName.textContent = state.cover.file ? state.cover.file.name : state.cover.existing ? state.cover.existing.split("/").pop() : "";
    }

    function clearCoverFile() {
      if (state.cover.previewUrl) URL.revokeObjectURL(state.cover.previewUrl);
      state.cover.file = null;
      state.cover.previewUrl = null;
      el.coverInput.value = "";
    }

    function formSnapshot() {
      return JSON.stringify({ t: el.titleInput.value, d: el.dateInput.value, s: el.slugInput.value, b: el.bodyInput.value, c: state.cover.existing, f: state.cover.file ? state.cover.file.name : "" });
    }

    function openEditor(post) {
      clearCoverFile();
      state.cover.existing = post ? post.image || null : null;
      state.slugTouched = false;
      showBox(el.saveError, "");
      el.previewBox.hidden = true;
      el.previewBtn.textContent = "Pratinjau";
      el.insertStatus.textContent = "";
      el.coverName.textContent = "";
      el.postForm.reset();

      if (post) {
        state.editing = { path: post.path, sha: post.sha, fm: post.fm.map(([k, v]) => [k, v]), name: post.name };
        el.editorTitle.textContent = "Edit Tulisan";
        el.saveBtn.textContent = "Simpan Perubahan";
        el.slugField.hidden = true;
        el.titleInput.value = post.title;
        el.dateInput.value = toLocalInputValue(post.date) || `${(post.name.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || ""}T08:00`;
        el.bodyInput.value = post.body.replace(/^\n+/, "");
      } else {
        state.editing = null;
        el.editorTitle.textContent = "Tulisan Baru";
        el.saveBtn.textContent = "Publish";
        el.slugField.hidden = false;
        el.titleInput.value = "";
        el.dateInput.value = toLocalInputValue(new Date());
        el.slugInput.value = "";
        el.bodyInput.value = "";
      }
      renderCover();
      state.snapshot = formSnapshot();
      showView("editor");
      setTimeout(() => el.titleInput.focus(), 50);
    }

    function editorIsDirty() {
      return formSnapshot() !== state.snapshot;
    }

    function closeEditor(force = false) {
      if (!force && editorIsDirty() && !window.confirm("Tutup editor? Perubahan yang belum disimpan akan hilang.")) return;
      clearCoverFile();
      state.editing = null;
      showView("app");
    }

    function checkCoverFile(file) {
      if (!file) return true;
      if (!file.type.startsWith("image/")) { showBox(el.saveError, `Bukan berkas gambar: ${file.name}`); return false; }
      if (file.size > MAX_IMAGE_MB * 1024 * 1024) { showBox(el.saveError, `Gambar terlalu besar (maks ${MAX_IMAGE_MB} MB): ${file.name}`); return false; }
      return true;
    }

    async function savePost(event) {
      event.preventDefault();
      showBox(el.saveError, "");
      const title = el.titleInput.value.trim();
      const dateValue = el.dateInput.value;
      const body = el.bodyInput.value;

      if (!title) { showBox(el.saveError, "Judul wajib diisi."); el.titleInput.focus(); return; }
      if (!dateValue) { showBox(el.saveError, "Tanggal & jam tayang wajib diisi."); el.dateInput.focus(); return; }
      const dateObj = new Date(dateValue);
      if (isNaN(dateObj.getTime())) { showBox(el.saveError, "Format tanggal tidak dikenali."); return; }
      if (!body.trim()) { showBox(el.saveError, "Isi tulisan masih kosong."); el.bodyInput.focus(); return; }

      const isNew = !state.editing;
      const slug = isNew ? slugify(el.slugInput.value || title) : "";
      if (isNew && !slug) { showBox(el.saveError, "Slug tidak valid. Gunakan huruf, angka, dan tanda hubung."); el.slugInput.focus(); return; }

      const originalLabel = el.saveBtn.textContent;
      el.saveBtn.disabled = true;
      el.saveBtn.textContent = "Menyimpan...";
      try {
        // 1) unggah gambar sampul baru bila ada
        let imagePath = state.cover.file ? "" : state.cover.existing || "";
        if (state.cover.file) {
          el.saveBtn.textContent = "Mengunggah gambar...";
          const uploaded = await uploadImageFile(state.cover.file, { prefix: "cover-" });
          imagePath = uploaded.path;
        }

        const dateIso = isoWithOffset(dateObj);
        let fm;
        let path;
        let sha;
        let message;

        if (isNew) {
          const ymd = dateValue.slice(0, 10).split("-");
          path = `_posts/${ymd[0]}-${ymd[1]}-${ymd[2]}-${slug}.md`;
          // cegah menimpa tulisan yang sudah ada
          let exists = false;
          try { await getFile(path); exists = true; } catch (err) { if (err.status !== 404) throw err; }
          if (exists) throw new Error(`Tulisan dengan tanggal & slug itu sudah ada (${path}). Ganti slug atau tanggalnya.`);

          fm = [["layout", "post"], ["title", yamlScalar(title)], ["date", dateIso], ["category", yamlScalar("Tulisan")]];
          if (imagePath) fm.push(["image", yamlScalar(imagePath)]);
          message = `Tambah tulisan "${title}" lewat panel admin`;
        } else {
          fm = state.editing.fm.map(([k, v]) => [k, v]);
          if (!fm.some(([k]) => k === "layout")) fm.unshift(["layout", "post"]);
          setFmValue(fm, "title", title);
          setFmValue(fm, "date", dateIso, { raw: true });
          setFmValue(fm, "image", imagePath || null);
          path = state.editing.path;
          sha = state.editing.sha;
          message = `Perbarui tulisan "${title}" lewat panel admin`;
        }

        el.saveBtn.textContent = "Menyimpan...";
        const content = serializePost(fm, body);
        const res = await putFile(path, textToBase64(content), message, sha);
        const commit = res && res.commit ? res.commit.sha.slice(0, 7) : "";
        showToast(`Tersimpan${commit ? ` (commit ${commit})` : ""}. Situs diperbarui otomatis dalam ±1–2 menit.`);
        clearCoverFile();
        state.editing = null;
        state.snapshot = formSnapshot(); // hindari konfirmasi saat menutup
        showView("app");
        await loadPosts();
      } catch (err) {
        if (await guard(err)) return;
        showBox(el.saveError, "Gagal menyimpan: " + apiErrorText(err));
      } finally {
        el.saveBtn.disabled = false;
        el.saveBtn.textContent = originalLabel;
      }
    }

    async function handleInsertFiles(files) {
      if (!files.length) return;
      for (const file of files) {
        if (!checkCoverFile(file)) continue;
        try {
          el.insertStatus.textContent = `Mengunggah ${file.name}...`;
          const up = await uploadImageFile(file);
          const ta = el.bodyInput;
          const start = typeof ta.selectionStart === "number" ? ta.selectionStart : ta.value.length;
          const end = typeof ta.selectionEnd === "number" ? ta.selectionEnd : ta.value.length;
          const before = ta.value.slice(0, start);
          const after = ta.value.slice(end);
          const lead = !before ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
          const alt = up.alt.replace(/[\[\]]/g, "");
          const snippet = `${lead}![${alt}](${up.path})\n`;
          ta.value = before + snippet + after;
          const pos = (before + snippet).length;
          ta.focus();
          ta.setSelectionRange(pos, pos);
          showBox(el.saveError, "");
        } catch (err) {
          if (await guard(err)) return;
          el.insertStatus.textContent = "";
          showBox(el.saveError, `Gagal mengunggah ${file.name}: ${apiErrorText(err)}`);
        }
      }
      el.insertStatus.textContent = "Gambar disisipkan ke isi tulisan.";
      setTimeout(() => { if (el.insertStatus.textContent === "Gambar disisipkan ke isi tulisan.") el.insertStatus.textContent = ""; }, 3500);
    }

    /* ---------- galeri / upload ---------- */

    function galleryPublicUrl(name) {
      return `${location.origin}/${UPLOAD_DIR}/${name}`;
    }

    function loadGallery() {
      el.galleryStatus.textContent = "Memuat gambar...";
      el.galleryStatus.hidden = false;
      el.galleryGrid.textContent = "";
      return refreshGallery();
    }

    async function refreshGallery() {
      try {
        const files = (await listDir(UPLOAD_DIR)).filter((f) => f.type === "file" && IMAGE_EXT.test(f.name));
        files.sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
        el.galleryGrid.textContent = "";
        if (!files.length) {
          el.galleryStatus.textContent = "Belum ada gambar tersimpan.";
          el.galleryStatus.hidden = false;
          return;
        }
        el.galleryStatus.hidden = true;
        for (const f of files) {
          const tile = make(
            "div",
            { class: "gallery-item" },
            make("img", { src: rawUrl(`${UPLOAD_DIR}/${f.name}`), alt: f.name, loading: "lazy" }),
            make(
              "div",
              { class: "g-body" },
              make("div", { class: "g-name", title: f.name }, f.name),
              make(
                "div",
                { class: "g-actions" },
                make("button", {
                  class: "btn ghost sm", type: "button",
                  onclick: async () => showToast((await copyText(galleryPublicUrl(f.name))) ? "URL disalin." : "Gagal menyalin.", false),
                }, "Salin URL"),
                make("button", {
                  class: "btn ghost sm", type: "button",
                  onclick: async () => showToast((await copyText(`![${f.name.replace(/\.[^.]+$/, "")}](${galleryPublicUrl(f.name)})`)) ? "Markdown disalin." : "Gagal menyalin.", false),
                }, "Salin Markdown")
              )
            )
          );
          el.galleryGrid.append(tile);
        }
      } catch (err) {
        if (await guard(err)) return;
        el.galleryStatus.textContent = "Gagal memuat galeri: " + apiErrorText(err);
        el.galleryStatus.hidden = false;
      }
    }

    async function handleGalleryFiles(fileList) {
      const files = Array.from(fileList || []);
      if (!files.length) return;
      el.galleryInput.disabled = true;
      let uploaded = 0;
      for (const file of files) {
        const row = make("div", { class: "upload-row" }, make("span", { class: "url" }, `Mengunggah ${file.name}...`));
        el.uploadResults.prepend(row);
        try {
          if (!file.type.startsWith("image/")) throw new Error("bukan berkas gambar");
          if (file.size > MAX_IMAGE_MB * 1024 * 1024) throw new Error(`terlalu besar (maks ${MAX_IMAGE_MB} MB)`);
          const up = await uploadImageFile(file);
          uploaded++;
          row.textContent = "";
          const url = galleryPublicUrl(up.name);
          const thumb = document.createElement("img");
          thumb.src = URL.createObjectURL(file);
          thumb.onload = () => URL.revokeObjectURL(thumb.src);
          row.append(
            thumb,
            make("span", { class: "url" }, url),
            make("button", {
              class: "btn ghost sm", type: "button",
              onclick: async () => showToast((await copyText(url)) ? "URL disalin." : "Gagal menyalin."),
            }, "Salin URL"),
            make("button", {
              class: "btn ghost sm", type: "button",
              onclick: async () => showToast((await copyText(`![${up.alt}](${url})`)) ? "Markdown disalin." : "Gagal menyalin."),
            }, "Salin Markdown")
          );
        } catch (err) {
          if (await guard(err)) return;
          row.className = "upload-row err";
          row.textContent = `Gagal mengunggah ${file.name}: ${apiErrorText(err)}`;
        }
      }
      el.galleryInput.disabled = false;
      if (uploaded) {
        showToast(`${uploaded} gambar berhasil diunggah.`);
        await refreshGallery();
      }
    }

    /* ---------- event listener ---------- */

    el.loginBtn.addEventListener("click", () => {
      const token = el.tokenInput.value.trim();
      if (!token) { showBox(el.loginError, "Tempel Personal Access Token GitHub terlebih dahulu."); el.tokenInput.focus(); return; }
      loginWithToken(token, el.rememberCheck.checked);
    });
    el.tokenInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); el.loginBtn.click(); }
    });
    el.logoutBtn.addEventListener("click", () => logout());
    el.tabs.forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));

    el.searchInput.addEventListener("input", renderPosts);
    el.newPostBtn.addEventListener("click", () => openEditor(null));
    el.backBtn.addEventListener("click", () => closeEditor());
    el.cancelBtn.addEventListener("click", () => closeEditor());

    el.titleInput.addEventListener("input", () => {
      if (!state.editing && !state.slugTouched) el.slugInput.value = slugify(el.titleInput.value);
    });
    el.slugInput.addEventListener("input", () => {
      state.slugTouched = el.slugInput.value.trim().length > 0;
    });

    el.coverInput.addEventListener("change", () => {
      const file = el.coverInput.files && el.coverInput.files[0];
      if (!file) return;
      if (!checkCoverFile(file)) { el.coverInput.value = ""; return; }
      clearCoverFile();
      state.cover.file = file;
      state.cover.previewUrl = URL.createObjectURL(file);
      showBox(el.saveError, "");
      renderCover();
    });
    el.removeCover.addEventListener("click", () => {
      if (state.cover.file) clearCoverFile();
      else state.cover.existing = null;
      renderCover();
    });

    el.insertImageInput.addEventListener("change", () => {
      const files = Array.from(el.insertImageInput.files || []);
      el.insertImageInput.value = "";
      handleInsertFiles(files);
    });

    el.previewBtn.addEventListener("click", () => {
      if (el.previewBox.hidden) {
        el.previewBox.innerHTML = renderMarkdown(el.bodyInput.value);
        el.previewBox.hidden = false;
        el.previewBtn.textContent = "Sembunyikan pratinjau";
      } else {
        el.previewBox.hidden = true;
        el.previewBtn.textContent = "Pratinjau";
      }
    });

    el.postForm.addEventListener("submit", savePost);

    el.galleryInput.addEventListener("change", () => {
      const files = Array.from(el.galleryInput.files || []);
      el.galleryInput.value = "";
      handleGalleryFiles(files);
    });

    if (el.dropZone) {
      ["dragenter", "dragover"].forEach((ev) =>
        el.dropZone.addEventListener(ev, (e) => { e.preventDefault(); el.dropZone.classList.add("drag"); })
      );
      ["dragleave", "dragend", "drop"].forEach((ev) =>
        el.dropZone.addEventListener(ev, (e) => { e.preventDefault(); el.dropZone.classList.remove("drag"); })
      );
      el.dropZone.addEventListener("drop", (e) => {
        const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
        if (files.length) handleGalleryFiles(files);
      });
    }

    window.addEventListener("beforeunload", (e) => {
      if (!el.editorView.hidden && editorIsDirty()) { e.preventDefault(); e.returnValue = ""; }
    });

    /* ---------- mulai ---------- */

    const saved = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
    if (saved) loginWithToken(saved, Boolean(localStorage.getItem(TOKEN_KEY)));
    else showLogin();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
    else boot();
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      parsePost, serializePost, yamlScalar, getFm, setFmValue, slugify, isoWithOffset, toLocalInputValue, renderMarkdown, postUrl,
    };
  }
})();
