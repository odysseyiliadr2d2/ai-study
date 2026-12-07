/* 자료실 · 멤버 게시판
 *   board.html            목록 (?q= 검색, ?p= 쪽)
 *   board.html?id=12      글 보기 + 댓글
 *   board.html?write      새 글
 *   board.html?edit=12    글 수정
 * 승인된 멤버만 읽고 쓸 수 있습니다. 권한은 서버(RLS · 저장소 정책)가 다시 검사합니다.
 */
(async function () {
  const AX = window.AX;
  const { esc, getJSON, topbar, footer, auth, toast, kakaoBtn, bindKakao } = AX;
  const main = document.getElementById("main");
  main.className = "wrap narrow";
  const v = await getJSON("data/version.json").catch(() => ({ current: "", updated: "" }));
  topbar("resources", v.current);
  footer(v.current, v.updated);
  await AX.ready;

  const BUCKET = "study-board", PAGE = 20, MAX_FILES = 5, MAX_SIZE = 10 * 1024 * 1024;
  // 확장자 → 저장할 형식 (브라우저가 알려 주는 형식은 믿지 않고 여기서 정합니다)
  const TYPES = {
    pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv",
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    zip: "application/zip", doc: "application/msword", xls: "application/vnd.ms-excel", ppt: "application/vnd.ms-powerpoint",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    hwp: "application/x-hwp", hwpx: "application/vnd.hancom.hwpx"
  };
  const ACCEPT = Object.keys(TYPES).map((x) => "." + x).join(",");
  const sb = auth.sb, q = new URLSearchParams(location.search);
  const uid = () => (auth.session && auth.session.user ? auth.session.user.id : "");
  const isAdmin = () => !!(auth.user && auth.user.is_admin);
  const pad = (n) => String(n).padStart(2, "0");
  const when = (t) => { const d = new Date(t); return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const size = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + "MB" : Math.max(1, Math.round(n / 1024)) + "KB");
  const ext = (name) => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(name || ""); return m ? m[1].toLowerCase() : ""; };
  const rand = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
  // 본문: 글자 그대로 보여 주고 줄바꿈과 http(s) 주소만 살립니다
  const text = (s) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`).replace(/\n/g, "<br>");
  const go = (qs) => location.assign("board.html" + (qs ? "?" + qs : ""));
  const head = (title, sub) => `<section class="hero"><div class="eyebrow"><a href="resources.html">RESOURCES</a> · BOARD</div>
    <h1 class="display">${title}</h1>${sub ? `<p class="lead">${sub}</p>` : ""}</section>`;

  // ── 로그인 · 승인 확인 ──
  if (auth.offline || !sb) { main.innerHTML = head("멤버 게시판") + `<p class="notice">로그인 서버에 연결할 수 없습니다. 잠시 뒤 다시 열어 주세요.</p>`; return; }
  if (!auth.session) {
    main.innerHTML = head("멤버 게시판", "스터디 멤버가 자료와 질문을 나누는 공간입니다. 카카오로 로그인한 승인 멤버만 볼 수 있습니다.")
      + `<div class="login-box">${kakaoBtn()}</div>`;
    bindKakao(main); return;
  }
  if (!auth.user) {
    main.innerHTML = head("멤버 게시판", auth.me && auth.me.status === "pending"
      ? "가입 승인을 기다리는 중입니다. 운영자가 승인하면 게시판을 쓸 수 있습니다."
      : "스터디 가입 신청 후 운영자 승인을 받으면 게시판을 쓸 수 있습니다.") + `<div class="qbar"><a class="btn" href="me.html">내 진도 · 가입 신청</a></div>`;
    return;
  }

  try {
    if (q.has("id")) await viewPost(+q.get("id"));
    else if (q.has("write")) await editor(null);
    else if (q.has("edit")) await editor(+q.get("edit"));
    else await list();
  } catch (e) {
    main.innerHTML = head("멤버 게시판") + `<p class="notice">불러오지 못했습니다: ${esc(e.message || e)}</p><div class="qbar"><a class="btn ghost" href="board.html">목록으로</a></div>`;
  }

  // ── 목록 ──
  async function list() {
    const page = Math.max(1, parseInt(q.get("p") || "1", 10) || 1), kw = (q.get("q") || "").trim().slice(0, 50);
    let qy = sb.from("study_posts").select("id,title,author_name,created_at,files,study_comments(count)", { count: "exact" })
      .order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
    if (kw) qy = qy.ilike("title", `%${kw.replace(/[\\%_]/g, (c) => "\\" + c)}%`);
    const { data, error, count } = await qy;
    if (error) throw error;
    const pages = Math.max(1, Math.ceil((count || 0) / PAGE));
    main.innerHTML = head("멤버 게시판", "자료, 실습 결과, 질문을 자유롭게 올려 주세요. 승인된 스터디 멤버만 볼 수 있습니다.") + `
      <div class="bd-tools">
        <form class="bd-search" role="search"><input name="q" maxlength="50" placeholder="제목 검색" value="${esc(kw)}" aria-label="제목 검색"><button class="btn ghost sm" type="submit">검색</button></form>
        <a class="btn" href="board.html?write">글쓰기</a>
      </div>
      ${data.length ? `<ul class="bd-list">${data.map((p) => {
        const c = (p.study_comments && p.study_comments[0] && p.study_comments[0].count) || 0, f = (p.files || []).length;
        return `<li><a href="board.html?id=${p.id}"><span class="bd-t">${esc(p.title)}${c ? ` <b class="bd-c">[${c}]</b>` : ""}${f ? ` <span class="bd-clip" title="첨부 ${f}개">📎</span>` : ""}</span>
          <span class="bd-m">${esc(p.author_name)} · ${when(p.created_at)}</span></a></li>`;
      }).join("")}</ul>` : `<div class="empty">${kw ? "검색 결과가 없습니다." : "아직 글이 없습니다. 첫 글을 남겨 주세요."}</div>`}
      ${pages > 1 ? `<nav class="bd-pages" aria-label="쪽">${Array.from({ length: pages }, (_, i) => i + 1).map((n) =>
        `<a href="board.html?p=${n}${kw ? "&q=" + encodeURIComponent(kw) : ""}" ${n === page ? 'aria-current="page"' : ""}>${n}</a>`).join("")}</nav>` : ""}`;
    main.querySelector(".bd-search").addEventListener("submit", (e) => {
      e.preventDefault(); const k = e.target.q.value.trim(); go(k ? "q=" + encodeURIComponent(k) : "");
    });
  }

  // ── 글 보기 + 댓글 ──
  async function viewPost(id) {
    const { data: p, error } = await sb.from("study_posts").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!p) { main.innerHTML = head("글이 없습니다") + `<p class="notice">삭제됐거나 없는 글입니다.</p><div class="qbar"><a class="btn ghost" href="board.html">목록으로</a></div>`; return; }
    const mine = p.author_id === uid(), canDel = mine || isAdmin();
    document.title = `${p.title} · 멤버 게시판`;
    main.innerHTML = `<section class="hero bd-hero"><div class="eyebrow"><a href="resources.html">RESOURCES</a> · <a href="board.html">BOARD</a></div>
      <h1 class="bd-title">${esc(p.title)}</h1>
      <p class="bd-m">${esc(p.author_name)} · ${when(p.created_at)}${p.updated_at && new Date(p.updated_at) - new Date(p.created_at) > 60000 ? ` · 수정 ${when(p.updated_at)}` : ""}</p></section>
      <article class="sec bd-body">${text(p.body)}</article>
      ${(p.files || []).length ? `<section class="sec bd-files"><h2>첨부파일 <small class="muted">${p.files.length}개</small></h2><ul>${p.files.map((f, i) =>
        `<li><button class="bd-file" type="button" data-file="${i}"><span>${esc(f.name)}</span><small>${size(f.size)}</small></button></li>`).join("")}</ul></section>` : ""}
      <div class="qbar"><a class="btn ghost" href="board.html">목록</a>${mine ? `<a class="btn ghost" href="board.html?edit=${p.id}">수정</a>` : ""}${canDel ? `<button class="btn ghost danger" type="button" data-del>삭제</button>` : ""}</div>
      <section class="sec bd-cmts" id="comments"><h2>댓글 <small class="muted" data-ccount></small></h2><div data-clist><p class="muted">불러오는 중…</p></div>
        <form class="bd-cform"><textarea name="body" rows="3" maxlength="2000" required placeholder="댓글을 남겨 주세요 (2,000자 이내)" aria-label="댓글"></textarea>
          <div class="qbar"><button class="btn sm" type="submit">댓글 등록</button><p class="msg" aria-live="polite"></p></div></form></section>`;

    main.querySelectorAll("[data-file]").forEach((b) => b.addEventListener("click", async () => {
      const f = p.files[+b.dataset.file];
      b.disabled = true;
      const { data: s, error: e } = await sb.storage.from(BUCKET).createSignedUrl(f.path, 60, { download: f.name });
      b.disabled = false;
      if (e || !s) { toast("파일을 받을 수 없습니다: " + (e ? e.message : "")); return; }
      const a = document.createElement("a"); a.href = s.signedUrl; a.rel = "noopener"; document.body.append(a); a.click(); a.remove();
    }));
    const del = main.querySelector("[data-del]");
    if (del) del.addEventListener("click", async () => {
      if (!confirm("이 글과 댓글, 첨부파일을 모두 삭제할까요?")) return;
      del.disabled = true;
      const paths = (p.files || []).map((f) => f.path);
      const { error: e } = await sb.from("study_posts").delete().eq("id", p.id);
      if (e) { del.disabled = false; toast("삭제 실패: " + e.message); return; }
      if (paths.length) await sb.storage.from(BUCKET).remove(paths).catch(() => {});
      AX.store.set("axstudy.toast", "글을 삭제했습니다"); go("");
    });
    await comments(p.id);
    const form = main.querySelector(".bd-cform");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = form.body.value.trim(), msg = form.querySelector(".msg"), btn = form.querySelector("button");
      if (!body) return;
      btn.disabled = true; msg.textContent = "";
      const { error: err } = await sb.from("study_comments").insert({ post_id: p.id, body });
      btn.disabled = false;
      if (err) { msg.className = "msg err"; msg.textContent = "등록 실패: " + err.message; return; }
      form.body.value = ""; await comments(p.id);
    });
  }

  async function comments(postId) {
    const box = main.querySelector("[data-clist]");
    const { data, error } = await sb.from("study_comments").select("id,author_id,author_name,body,created_at,updated_at").eq("post_id", postId).order("created_at");
    if (error) { box.innerHTML = `<p class="msg err">댓글을 불러오지 못했습니다.</p>`; return; }
    main.querySelector("[data-ccount]").textContent = data.length ? data.length + "개" : "";
    box.innerHTML = data.length ? `<ul class="bd-clist">${data.map((c) => {
      const mine = c.author_id === uid();
      return `<li data-c="${c.id}"><div class="bd-m"><b>${esc(c.author_name)}</b> · ${when(c.created_at)}${new Date(c.updated_at) - new Date(c.created_at) > 60000 ? " · 수정됨" : ""}
        ${mine ? `<button class="bd-link" type="button" data-cedit>수정</button>` : ""}${mine || isAdmin() ? `<button class="bd-link" type="button" data-cdel>삭제</button>` : ""}</div>
        <div class="bd-ctext">${text(c.body)}</div></li>`;
    }).join("")}</ul>` : `<p class="muted">첫 댓글을 남겨 주세요.</p>`;
    box.querySelectorAll("[data-cdel]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("댓글을 삭제할까요?")) return;
      const id = +b.closest("li").dataset.c;
      const { error: e } = await sb.from("study_comments").delete().eq("id", id);
      if (e) toast("삭제 실패: " + e.message); else comments(postId);
    }));
    box.querySelectorAll("[data-cedit]").forEach((b) => b.addEventListener("click", () => {
      const li = b.closest("li"), id = +li.dataset.c, c = data.find((x) => x.id === id), t = li.querySelector(".bd-ctext");
      t.innerHTML = `<form class="bd-cform"><textarea name="body" rows="3" maxlength="2000" required aria-label="댓글 수정"></textarea>
        <div class="qbar"><button class="btn sm" type="submit">저장</button><button class="btn ghost sm" type="button" data-cancel>취소</button></div></form>`;
      const f = t.querySelector("form"); f.body.value = c.body; f.body.focus();
      f.querySelector("[data-cancel]").addEventListener("click", () => comments(postId));
      f.addEventListener("submit", async (e) => {
        e.preventDefault(); const body = f.body.value.trim(); if (!body) return;
        const { error: err } = await sb.from("study_comments").update({ body }).eq("id", id);
        if (err) toast("수정 실패: " + err.message); else comments(postId);
      });
    }));
  }

  // ── 글쓰기 · 수정 ──
  async function editor(id) {
    let p = { title: "", body: "", files: [] };
    if (id) {
      const { data, error } = await sb.from("study_posts").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      if (!data || data.author_id !== uid()) { main.innerHTML = head("수정할 수 없습니다") + `<p class="notice">본인이 쓴 글만 수정할 수 있습니다.</p><div class="qbar"><a class="btn ghost" href="board.html">목록으로</a></div>`; return; }
      p = data;
    }
    let keep = [...(p.files || [])], added = [];
    main.innerHTML = head(id ? "글 수정" : "새 글") + `
      <form class="form bd-form">
        <label>제목 <small>100자 이내</small><input name="title" required maxlength="100"></label>
        <label>내용 <small>10,000자 이내 · 주소(http…)는 링크로 바뀝니다</small><textarea name="body" required maxlength="10000" rows="14"></textarea></label>
        <div class="bd-attach"><b>첨부파일</b> <small class="muted">최대 ${MAX_FILES}개 · 파일당 10MB · PDF, 오피스, 한글, 이미지, TXT/MD/CSV, ZIP</small>
          <ul data-flist></ul>
          <label class="btn ghost sm bd-pick">파일 추가<input type="file" multiple accept="${ACCEPT}" hidden></label></div>
        <p class="small muted">회사 기밀이나 개인정보가 담긴 파일은 올리지 마세요.</p>
        <p class="msg" aria-live="polite"></p>
        <div class="qbar"><button class="btn" type="submit">${id ? "저장" : "등록"}</button><a class="btn ghost" href="${id ? "board.html?id=" + id : "board.html"}">취소</a></div>
      </form>`;
    const form = main.querySelector("form"), msg = form.querySelector(".msg"), flist = form.querySelector("[data-flist]");
    form.title.value = p.title; form.body.value = p.body;
    const draw = () => {
      flist.innerHTML = [...keep.map((f, i) => `<li><span>${esc(f.name)}</span><small>${size(f.size)}</small><button class="bd-link" type="button" data-rk="${i}">빼기</button></li>`),
        ...added.map((f, i) => `<li><span>${esc(f.name)}</span><small>${size(f.size)} · 새 파일</small><button class="bd-link" type="button" data-ra="${i}">빼기</button></li>`)].join("");
      flist.querySelectorAll("[data-rk]").forEach((b) => b.addEventListener("click", () => { keep.splice(+b.dataset.rk, 1); draw(); }));
      flist.querySelectorAll("[data-ra]").forEach((b) => b.addEventListener("click", () => { added.splice(+b.dataset.ra, 1); draw(); }));
    };
    draw();
    form.querySelector("input[type=file]").addEventListener("change", (e) => {
      for (const f of e.target.files) {
        if (keep.length + added.length >= MAX_FILES) { toast(`첨부는 ${MAX_FILES}개까지입니다`); break; }
        if (!TYPES[ext(f.name)]) { toast(`올릴 수 없는 형식입니다: ${f.name}`); continue; }
        if (f.size > MAX_SIZE) { toast(`10MB를 넘는 파일입니다: ${f.name}`); continue; }
        added.push(f);
      }
      e.target.value = ""; draw();
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = form.title.value.trim(), body = form.body.value.trim(), btn = form.querySelector("button[type=submit]");
      if (!title || !body) { msg.className = "msg err"; msg.textContent = "제목과 내용을 입력하세요"; return; }
      btn.disabled = true; msg.className = "msg"; msg.textContent = added.length ? "파일을 올리는 중…" : "저장하는 중…";
      const uploaded = [];
      try {
        for (const f of added) {
          const x = ext(f.name), path = `${uid()}/${rand()}.${x}`;
          // 형식은 확장자로 정한 값으로 다시 싸서 올립니다
          const { error: ue } = await sb.storage.from(BUCKET).upload(path, new Blob([f], { type: TYPES[x] }), { contentType: TYPES[x], upsert: false });
          if (ue) throw new Error(`${f.name} 업로드 실패 (${ue.message})`);
          uploaded.push({ path, name: f.name.slice(0, 200), size: f.size });
        }
        const files = [...keep, ...uploaded];
        let newId = id;
        if (id) {
          const { error: pe } = await sb.from("study_posts").update({ title, body, files }).eq("id", id);
          if (pe) throw pe;
          const gone = (p.files || []).filter((f) => !keep.some((k) => k.path === f.path)).map((f) => f.path);
          if (gone.length) await sb.storage.from(BUCKET).remove(gone).catch(() => {});
        } else {
          const { data, error: pe } = await sb.from("study_posts").insert({ title, body, files }).select("id").single();
          if (pe) throw pe;
          newId = data.id;
        }
        go("id=" + newId);
      } catch (err) {
        if (uploaded.length) await sb.storage.from(BUCKET).remove(uploaded.map((f) => f.path)).catch(() => {});
        btn.disabled = false; msg.className = "msg err"; msg.textContent = "저장 실패: " + (err.message || err);
      }
    });
  }
})();
