"use strict";
/* 老师网站：收下所有学生的打卡链接和存档文件。
   记录只存在老师自己的浏览器里（IndexedDB）。每个学生的单词表从学生网站的 data.json 读，读到后也留一份。 */
const TITLE = "L.L 的学生", CODE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/* ---------- 存储 ---------- */
const dbp = new Promise((ok, no) => { const r = indexedDB.open("LL-teacher", 1); r.onupgradeneeded = () => { r.result.createObjectStore("students", { keyPath: "code" }); r.result.createObjectStore("inbox", { keyPath: "link" }); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const db = async (store, act, arg) => { const d = await dbp; return new Promise((ok, no) => { const t = d.transaction(store, act === "get" || act === "getAll" ? "readonly" : "readwrite"), r = t.objectStore(store)[act](...(arg === undefined ? [] : [arg])); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); };

/* ---------- 学生网站的单词表 ---------- */
function goodInfo(x, code) { // 只收数据，不运行学生网站的程序；格式不对的不要
  return x?.format === 1 && x.site?.student === code && x.site.teacher === "L.L" && Array.isArray(x.days) && Array.isArray(x.bottles) && Array.isArray(x.pets)
    && !JSON.stringify(x).includes("<") && x.days.every(d => /^\d{4}-\d\d-\d\d$/.test(d.date) && d.words.every(w => typeof w.w === "string" && !/["&]/.test(w.w) && Array.isArray(w.s)));
}
async function fetchInfo(code) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 12000);
  try { const r = await fetch(siteUrl(code) + "data.json?" + Date.now(), { signal: c.signal, cache: "no-store" }); const x = r.ok ? await r.json() : null; return goodInfo(x, code) ? x : null; } catch { return null; } finally { clearTimeout(t); }
}
function use(info, data, date) { window.DAYS = info.days; window.BOTTLES = info.bottles; window.BOOKS = info.books || {}; useSite(info.site, info.pets); st = Object.assign(blank(), data); TODAY = date || REAL; }

/* ---------- 收记录 ---------- */
async function receive(code, read) { // read 在换成这个学生的设置之后才读；返回 {error} 或 {demo} 或 {less}
  const old = await db("students", "get", code), fresh = await fetchInfo(code);
  const info = fresh && (!old || fresh.days.length >= old.info.days.length) ? fresh : old?.info;
  if (!info) return { error: "net" };
  use(info); const x = read(); if (!x) return { error: "stale" };
  if (x.demo) return { demo: { code, info, data: x.data, date: x.date } };
  const less = old && !Object.keys(x.data.g).length ? old.less || 0 : old && x.date >= old.date ? Math.max(0, count(old.data) - count(x.data)) : 0;
  await db("students", "put", { code, info, data: old ? merge(old.data, x.data) : x.data, date: old && old.date > x.date ? old.date : x.date, less });
  navigator.storage?.persist?.().catch(() => { });
  return { less };
}
async function takeLink(code, link) { // 单词表暂时读不到时，先把链接留着，下次打开再收
  if (!linkOk(link)) return { error: "broken" };
  const r = await receive(code, () => unpack(link));
  if (r.error) await db("inbox", "put", { link, code }); else await db("inbox", "delete", link);
  return r;
}
async function takeText(text) { // 存档文件、全部存档、粘贴的消息；返回给老师看的一句话
  const links = [...text.matchAll(/#([a-z0-9-]+)\/(1d?_[\w.-]+)/g)];
  if (links.length) {
    const got = new Set(), bad = []; let wait = 0;
    for (const [, code, link] of links) { const r = CODE.test(code) ? await takeLink(code, link) : { error: "broken" }; if (r.demo) bad.push("体验记录不收"); else if (r.error === "broken") bad.push("有链接不完整，请让学生重新分享"); else if (r.error) wait++; else got.add(code); }
    return [got.size ? `已收下 ${[...got].join("、")} 的记录` : "", wait ? `${wait} 条先留着，读到单词表后自动收下` : "", ...new Set(bad)].filter(Boolean).join("；") + "。";
  }
  let x; try { x = JSON.parse(text); } catch { return "没找到打卡链接，也不是存档文件。"; }
  if (x?.all === TITLE && Array.isArray(x.students)) {
    let n = 0; for (const r of x.students) { if (!CODE.test(r.code) || !goodInfo(r.info, r.code)) continue; use(r.info); const y = readAny(JSON.stringify({ site: NAME, saved: r.date, data: r.data })); if (!y) continue; const old = await db("students", "get", r.code); await db("students", "put", { code: r.code, info: old && old.info.days.length > r.info.days.length ? old.info : r.info, data: old ? merge(old.data, y.data) : y.data, date: old && old.date > y.date ? old.date : y.date, less: 0 }); n++; }
    return `已合并 ${n} 个学生的存档。`;
  }
  const code = String(x?.site || "").replace(/^L\.L-/, ""); if (!CODE.test(code)) return "这不是学生网站的存档文件。";
  const r = await receive(code, () => readAny(text));
  return r.demo ? "这是体验模式的存档，没有收。" : r.error === "net" ? `读不到 ${code} 的网站，没有收下。请检查网络后再选一次文件。` : r.error ? "文件内容不完整，没有收下。" : `已收下 ${code} 的完整存档。`;
}
function download(name, obj) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: "application/json" })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4); }
function backup(parts, btn) { // 老师在微信里备份：微信存不了文件，改成复制文字；太长就分几段
  if (parts.length === 1) return copy(parts[0], btn, "已复制，可以粘贴到文件传输助手保存");
  $("#parts")?.remove(); const box = mk(`<div id="parts" class="acts left">${parts.map((_, i) => `<button class="btn small line">复制第 ${i + 1} 段</button>`).join("")}</div>`);
  btn.textContent = `一共 ${parts.length} 段，请逐段复制`; btn.closest(".acts").after(box);
  [...box.children].forEach((b, i) => b.onclick = () => copy(parts[i], b, `第 ${i + 1} 段已复制`));
}

/* ---------- 页面 ---------- */
function show(html, back) {
  $("#bar").innerHTML = `<a class="name" href="#">${TITLE}</a>${back ? '<a class="backto" href="#">全部学生</a>' : ""}`;
  $("#app").innerHTML = html; scrollTo(0, 0); $("#app").focus({ preventScroll: true });
}
const pc = x => x.tot ? Math.round(x.ok / x.tot * 100) + "%" : "";
const todo = () => ({ wait: live().filter(d => d.date <= REAL && !G(d).learned), due: live().filter(d => { const x = dueDate(d); return x && x <= REAL; }) });
const takeBox = `<h2>手动收记录</h2><p class="hint">平时点学生发来的链接就会自动收下。收到存档文件，或者链接点不开时，用这里。可以一次选多个文件，也可以把几个学生的消息一起粘贴进来。</p>
  <div class="acts left"><label class="btn small line">选存档文件<input type="file" id="pick" multiple accept=".json,.txt,application/json,text/plain" class="sr"></label></div><textarea id="bk" aria-label="粘贴学生发来的消息" placeholder="或者把整条消息粘贴到这里"></textarea><div class="acts left"><button class="btn small line" id="in">收下粘贴的内容</button></div><p id="told" class="hint" role="status"></p>`;
function takeWire() {
  const run = async list => { $("#told").textContent = "正在收……"; const out = []; for (const t of list) out.push(await takeText(t)); await home(); $("#told").textContent = out.join(" "); $("#told").scrollIntoView({ block: "center" }); };
  $("#in").onclick = () => run([$("#bk").value]);
  $("#pick").onchange = async e => run(await Promise.all([...e.target.files].map(f => f.text())));
}
async function home() {
  const all = await db("students", "getAll"), inbox = await db("inbox", "getAll");
  const rows = all.map(r => { use(r.info, r.data, r.date); const t = st.days[r.date] || {}, { wait, due } = todo(); return { code: r.code, done: !!t.done, name: NAME, ago: gapDay(r.date, REAL), date: r.date, n: learned(), total: TOTAL, s: streak(), pc: pc(t), owe: wait.length + due.length, less: r.less }; }).sort((a, b) => b.ago - a.ago || b.owe - a.owe || (a.code < b.code ? -1 : 1));
  const today = rows.filter(r => r.ago <= 0 && r.done).length;
  show(`<div class="desk"><article class="page"><div class="cover"><div><h1>${TITLE}</h1><p>${cn(REAL)} ${week(REAL)}${rows.length ? `<br>${rows.length} 个学生，今天收到 ${today} 份打卡` : ""}</p></div>${whale("#4D6BFE", "#3350DB", true)}</div>${waves}
  ${inbox.length ? `<p class="warn">有 ${inbox.length} 条打卡先留着，还没读到学生网站的单词表。刷新这个页面会再试。</p>` : ""}
  ${rows.length ? `<div class="who">${rows.map(r => `<a href="#${r.code}"><div><b class="nm">${esc(r.name)}</b><small class="${r.ago > 0 ? "late" : ""}">${r.ago <= 0 ? (r.done ? "今天已打卡" : "今天发来过进度，还没打卡") : r.ago === 1 ? "昨天打卡，今天还没收到" : `${cn(r.date)}以后没收到，已 ${r.ago} 天`}</small>${r.less ? '<small class="late">可能丢过数据</small>' : ""}</div><div><b>${r.n}</b><small>学会的词${r.total ? `，共 ${+r.total}` : ""}</small></div><div><b>${r.s.n}</b><small>连续打卡天数</small></div><div><b>${r.pc || "无"}</b><small>最近一次答对</small></div><div><b>${r.owe}</b><small>到今天该做的</small></div></a>`).join("")}</div>
  <h2>长期保管</h2><p class="hint">所有记录都存在这个浏览器里，只增不减。浏览器也可能被清理，所以每周下载一次，放到电脑或网盘里。换电脑时，在新电脑上选这个文件就能全部恢复。</p><div class="acts left"><button class="btn small" id="dl">${IN_WX ? "复制" : "下载"}全部学生的存档</button></div>`
  : '<p class="hint">还没有收到记录。点开学生发来的打卡链接，学生就会出现在这里。</p>'}
  ${takeBox}</article></div>`); takeWire();
  if ($("#dl")) $("#dl").onclick = e => { if (IN_WX) return backup(all.flatMap(r => { use(r.info, r.data, r.date); return packAll().map(c => `${NAME} ${cn(TODAY)}的存档：${siteUrl("teacher")}#${student}/${c}`); }), e.target); download(`${TITLE} 全部存档 ${REAL}.json`, { all: TITLE, saved: REAL, students: all }); e.target.textContent = "已下载"; };
}
const tabs = (code, on) => `<nav class="tabs" aria-label="${code}">${[["", "进度"], ["/drill", "例句"], ["/words", "单词"], ["/paper", "A4 单词纸"]].map(([k, t]) => `<a href="#${code}${k}" ${k === on ? 'aria-current="page"' : ""}>${t}</a>`).join("")}</nav>`;
const pickDay = (d, code, path) => `<div class="pickday"><label>哪一天 <select id="day">${DAYS.map(x => `<option value="${x.date}" ${x === d ? "selected" : ""}>${x.old ? "重新开始以前" : `第 ${dayNo(x)} 天`}，${cn(x.date)}</option>`).join("")}</select></label></div>`;
const dayOf = date => byDate(date) || live().filter(d => G(d).learned).pop() || live().find(d => Object.keys(G(d).known).length) || live()[0] || DAYS[0];
const wireDay = (code, path) => { const s = $("#day"); if (s) s.onchange = () => location.hash = `${code}/${path}/${s.value}`; };

function progress(r, note, demo) {
  const s = streak(), t = st.days[TODAY] || {}, ago = gapDay(TODAY, REAL), { wait, due } = todo(), code = r.code;
  const bad = Object.entries(st.wrong).sort((a, b) => b[1] - a[1]).slice(0, 40), days = Object.entries(st.days).filter(x => x[1].tot || x[1].done).sort((a, b) => a[0] < b[0] ? 1 : -1), thin = days.filter(x => !x[1].tot).length;
  show(`<div class="desk"><article class="page"><h1 class="rt">${esc(NAME)}</h1><p class="hint">${demo ? "这是体验模式里的记录，不是正式进度，没有收进来。" : `${note ? note + " " : ""}最近一份是 ${cn(TODAY)} ${week(TODAY)}的${ago > 0 ? `，之后 ${ago} 天的情况还没收到` : ""}。`}</p>${demo ? "" : tabs(code, "")}
  ${r.less > 0 ? `<p class="warn">最近收到的记录比存档少 ${r.less} 个词，学生的设备可能丢过数据。你的存档没有减少。点最下面的“复制恢复链接”，发给学生，学生点开就恢复。</p>` : ""}${thin ? `<p class="warn">有 ${thin} 天只知道打了卡，没有明细。以后几次打卡会自动补上，你和学生都不用做什么。</p>` : ""}
  <div class="stats four"><div><b>${learned()}</b><span>学会的词${TOTAL ? `，共 ${+TOTAL}` : ""}</span></div><div><b>${s.n}</b><span>连续打卡天数</span></div><div><b>${s.total}</b><span>总打卡天数</span></div><div><b>${pc(t) || "无"}</b><span>最近一次答对</span></div></div>
  ${demo ? "" : `<h2>按计划，到今天该做的</h2><ul class="list">${wait.map(d => `<li><span>学 ${cn(d.date)}的新词</span><span>${Object.keys(G(d).known).length} / ${d.words.length}</span></li>`).join("")}${due.map(d => `<li><span>复习 ${cn(d.date)}的词，第 ${G(d).rounds.length + 1} 轮</span><span>${dueDate(d) < REAL ? `已过 ${gapDay(dueDate(d), REAL)} 天` : "今天"}</span></li>`).join("")}</ul>${wait.length + due.length ? "" : '<p class="hint">没有欠下的。</p>'}`}
  <h2>每组词沉到了哪一层</h2>${layers()}
  <h2>每天的记录</h2><div class="log"><table><tr><th>日期</th><th>新词</th><th>复习</th><th>一次答对</th><th>例句</th><th>没记牢</th></tr>${days.map(([d, x]) => `<tr><td>${cn(d)}</td>${x.tot ? `<td>${+x.n}</td><td>${+x.r}</td><td>${pc(x)}</td><td>${dayLog(d)[0] ? drillShort(dayLog(d)) : ""}</td><td class="en">${x.hard.map(esc).join(", ")}</td>` : `<td></td><td></td><td></td><td>${dayLog(d)[0] ? drillShort(dayLog(d)) : ""}</td><td>已打卡，没有明细</td>`}</tr>`).join("")}</table></div>
  <h2>容易错的词</h2>${bad.length ? `<ul class="list two">${bad.map(([w, k]) => `<li><span class="en">${esc(w)}</span><span>错 ${+k} 次</span></li>`).join("")}</ul>` : '<p class="hint">还没有。</p>'}
  <h2>海洋伙伴和书的梳理</h2>${parts().length ? `<p class="hint">一章一位，学完一小节升一级，点开看这一章收到的话。</p>` : ""}<div class="tank pals">${[...new Set(parts().map(x => x.d.book))].flatMap(b => pals(b).filter(c => c.got)).map(palCell).join("")}${st.pets.filter(n => PET[n]).map(n => petCell(PET[n])).join("")}</div>
  <h2>捞到的漂流瓶：${st.bottles.length} 个</h2><ul class="list">${st.bottles.filter(i => BOTTLES[i]).map(i => `<li><span>${esc(BOTTLES[i][0])}</span><span>${st.at[i] ? cn(st.at[i]) : ""}</span></li>`).join("")}</ul>
  ${demo ? "" : `<h2>恢复和存档</h2><p class="hint">学生换了设备或丢了进度，把恢复链接发过去，点开就能接着学。${IN_WX ? "" : "存档文件里是全部明细。"}</p><div class="acts left"><button class="btn small" id="back">复制恢复链接</button>${IN_WX ? "" : '<button class="btn small line" id="one">下载这个学生的存档</button>'}<button class="btn small line" id="rm">移除这个学生</button></div>`}</article></div>`, true); petClicks();
  petClicks();
  if (demo) return;
  $("#back").onclick = e => copy(`${NAME} 的学习进度，点开就恢复：\n${siteUrl(code)}#${code}/${pack(null, true).code}`, e.target, "已复制，去微信粘贴给学生");
  if ($("#one")) $("#one").onclick = e => { download(`${NAME} 学习存档 ${TODAY}.json`, JSON.parse(fileText(st, TODAY, false))); e.target.textContent = "已下载"; };
  $("#rm").onclick = async e => { if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = "会删掉这个学生的全部记录，再点一次确认"; return; } await db("students", "delete", code); location.hash = ""; };
}
const drillShort = l => `${+l[0]} 句${l[2] ? `，找回 ${+l[2]}` : ""}`;
function drill(r) { // 每句例句练到第几轮
  const all = drills().filter(x => st.dr[x.k]), at = x => st.dr[x.k], part = [["还没想起来", x => at(x).f && at(x).l < 5], ["正在练", x => !at(x).f && at(x).l < 5], ["整句记住", x => at(x).l > 4]], days = Object.keys(st.sl).filter(d => st.sl[d][0]).sort().reverse();
  const row = x => { const s = at(x); return `<li><div><span class="en">${star(x.s.e)}</span><small>${esc(x.s.z)}</small></div><span>${s.l > 4 ? "5 轮走完" : `第 ${s.l + 1} 轮，${s.d <= TODAY ? "现在该练" : `${cn(s.d)}再练`}`}${s.n ? `<br>没想起来 ${+s.n} 次` : ""}</span></li>`; };
  show(`<div class="desk"><article class="page"><h1 class="rt">${esc(NAME)}</h1>${tabs(r.code, "/drill")}<p class="hint" style="margin-top:16px">看中文写英文，提示一轮比一轮少，第 4 轮起整句默写。下面是 ${cn(TODAY)}收到的情况。</p>${drillPanel(false)}
  ${part.map(([t, f]) => { const list = all.filter(f); return list.length ? `<h2>${t}：${list.length} 句</h2><ul class="list sent">${list.map(row).join("")}</ul>` : ""; }).join("")}
  ${days.length ? `<h2>每天练的例句</h2><div class="log"><table><tr><th>日期</th><th>练了</th><th>没想起来</th><th>找回</th><th>第一次整句默写</th><th>记住</th></tr>${days.map(d => `<tr><td>${cn(d)}</td>${st.sl[d].slice(0, 5).map(n => `<td>${+n}</td>`).join("")}</tr>`).join("")}</table></div>` : ""}</article></div>`, true);
}
function words(r, date) { // 每天的单词，带这个学生的掌握情况
  const d = dayOf(date); if (!d) return show(`<div class="desk"><article class="page"><h1 class="rt">${esc(NAME)}</h1>${tabs(r.code, "/words")}<p class="hint">这个学生还没有单词。</p></article></div>`, true);
  const g = G(d), k = g.rounds.length, state = w => st.wrong[w.w] ? `<span class="late">错 ${+st.wrong[w.w]} 次</span>` : g.known[w.w] ? "已学会" : "没学";
  show(`<div class="desk"><article class="page"><h1 class="rt">${esc(NAME)}</h1>${tabs(r.code, "/words")}${pickDay(d)}
  <p class="hint">${d.words.length} 个词，学会 ${Object.keys(g.known).length} 个。${d.book ? `例句来自${esc(d.book)}。` : ""}${!g.learned ? (Object.keys(g.known).length ? "还没学完。" : "还没开始学。") : k >= ROUNDS.length ? "复习已全部完成。" : `已复习 ${k} 轮，下一轮在 ${cn(dueDate(d))}。`}点单词看全部意思和例句。</p>
  ${d.words.map((w, i) => `<details class="wrow"><summary><small>${i + 1}</small><span class="en">${esc(w.w)}</span><small class="mean">${esc(gist(w))}</small><small>${state(w)}</small></summary><div class="in"><span class="ipa">${ipa(w)}</span><div class="der">${esc(w.der || "")}</div>${w.more ? `<div class="s">还有：${esc(w.more)}</div>` : ""}${w.s.map(s => `<b class="p">${esc(s.p)}</b><div class="x en">${star(s.e)}</div><div class="z">${esc(s.z)}</div>${s.n || s.src ? `<div class="s">${s.n ? "知识点：" + esc(s.n) + "　" : ""}${esc(s.src || "")}</div>` : ""}`).join("")}</div></details>`).join("")}</article></div>`, true); wireDay(r.code, "words");
}
function paper(r, date) { // 直接显示学生网站自己的单词纸，所以每个学生的版式都保持原样
  const d = dayOf(date), url = d && siteUrl(r.code) + "?paper=" + d.date;
  show(`<div class="desk"><article class="page"><h1 class="rt">${esc(NAME)}</h1>${tabs(r.code, "/paper")}${d ? `${pickDay(d)}<p class="hint">这是学生网站上的原版。<a href="${url}" target="_blank" rel="noopener">单独打开这一页</a></p><iframe class="orig" title="${esc(NAME)} ${cn(d.date)}的单词纸" src="${url}"></iframe>` : '<p class="hint">这个学生还没有单词。</p>'}</article></div>`, true); wireDay(r.code, "paper");
}

/* ---------- 地址：#学生代号/进度码 收下；#学生代号 看进度；#学生代号/drill 看例句；#学生代号/words/日期；#学生代号/paper/日期 ---------- */
let flashNote = "";
async function route() {
  const [code, a = "", b = ""] = decodeURIComponent(location.hash.slice(1)).split("/");
  if (!code) return home();
  if (!CODE.test(code)) return home();
  if (/^1d?_/.test(a)) {
    show(`<div class="desk"><article class="page"><h1 class="rt">正在收下 ${esc(code)} 的打卡……</h1></article></div>`, true);
    const r = await takeLink(code, a);
    if (r.demo) { use(r.demo.info, r.demo.data, r.demo.date); history.replaceState(null, "", "#" + code + "/" + a); return progress(r.demo, "", true); }
    if (r.error) return show(`<div class="desk"><article class="page"><h1 class="rt">${r.error === "broken" ? "这个链接不完整" : "打卡先留着了"}</h1><p class="hint">${r.error === "broken" ? "可能是转发时被截断了，请让学生重新分享一次。以前的记录都还在。" : `暂时读不到 ${esc(code)} 网站上最新的单词表。链接已经留下，等一会儿刷新“全部学生”页，会自动收下。`}</p></article></div>`, true);
    flashNote = "已收下。"; history.replaceState(null, "", "#" + code);
    return route();
  }
  const r = await db("students", "get", code); if (!r) return home();
  use(r.info, r.data, r.date); const n = flashNote; flashNote = "";
  if (a === "words") words(r, b); else if (a === "drill") drill(r); else if (a === "paper") paper(r, b); else progress(r, n);
}
addEventListener("hashchange", route);
(async () => {
  document.title = TITLE;
  try { await dbp; } catch { return show('<div class="desk"><article class="page"><h1 class="rt">这个浏览器不能保存记录</h1><p class="hint">可能开了无痕模式。请换成普通窗口再打开。</p></article></div>'); }
  if (!location.hash.includes("/1")) for (const x of await db("inbox", "getAll")) await takeLink(x.code, x.link);
  route();
})();
