// GeneralAgent v2.3 Always-On Control Room Panels (pure vanilla JS, zero CDN).
// Reuses jget, jpost, esc defined in web/index.html.

window.__BRAIN_CACHE__ = null;
window.__BRAIN_FILTER__ = 'all';
window.__EXPERTS_CACHE__ = [];

function v23LinkifyEscaped(raw) {
  const safe = esc(raw || '');
  return safe
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" style="color:var(--accent);text-decoration:underline;">$1</a>')
    .replace(/^# (.*)$/gm, '<div style="font-size:15px;font-weight:700;margin:6px 0 4px;">$1</div>')
    .replace(/^## (.*)$/gm, '<div style="font-size:13px;font-weight:700;color:var(--accent);margin:10px 0 4px;">$1</div>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
}

function v23MailBadge(cat) {
  if (cat === 'cloud_billing_alert') return '<span class="badge" style="background:rgba(210,153,34,.2);color:var(--warn);">💰 云账单</span>';
  if (cat === 'action_required') return '<span class="badge halt">🔴 需处理</span>';
  if (cat === 'self_noise') return '<span class="badge" style="background:rgba(139,148,158,.2);color:var(--muted);">🤖 系统</span>';
  return '<span class="badge" style="background:rgba(88,166,255,.15);color:var(--accent);">📰 资讯</span>';
}

function v23ExtractAddr(sender) {
  const s = String(sender || '');
  const m = s.match(/<([^>]+)>/);
  return m ? m[1].trim() : s.trim();
}

function openBriefingMailPanel() {
  refreshBriefingMail();
  const el = document.getElementById('briefingMailSection');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function refreshBriefingMail() {
  await Promise.all([refreshLatestBriefing(), refreshMailOverview()]);
}

async function refreshLatestBriefing() {
  const meta = document.getElementById('briefingMeta');
  const box = document.getElementById('briefingBody');
  if (!meta || !box) return;
  try {
    const d = await jget('/briefings/latest');
    if (!d.available) {
      meta.textContent = '暂无存档';
      box.innerHTML = '<div class="sub">尚未生成过早报，点右上角「☀️ 立刻生成早报」即可体验。</div>';
      return;
    }
    const count = (d.files || []).length;
    meta.textContent = `${d.filename}（历史 ${count} 份）`;
    box.innerHTML = `<div style="white-space:pre-wrap;line-height:1.55;font-size:12px;">${v23LinkifyEscaped(d.markdown)}</div>`;
  } catch (e) {
    meta.textContent = '加载失败';
    box.textContent = '无法读取最新早报。';
  }
}

async function triggerMorningBriefNow(btn) {
  if (btn) btn.disabled = true;
  const meta = document.getElementById('briefingMeta');
  if (meta) meta.textContent = '生成并推送中...';
  try {
    await jpost('/autonomy/trigger', { target_id: 'daily-owner-brief', dry_run: false });
    await refreshBriefingMail();
  } catch (e) {
    if (meta) meta.textContent = '触发失败: ' + (e.message || e);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function refreshMailOverview() {
  const meta = document.getElementById('mailMeta');
  const box = document.getElementById('mailOverviewBody');
  if (!meta || !box) return;
  try {
    const d = await jget('/mail/overview');
    if (!d.imap_enabled) {
      meta.textContent = '未配置 IMAP';
      box.textContent = '尚未启用 Gmail IMAP 只读观察者。';
      return;
    }
    const items = d.items || [];
    const urgentN = items.filter(it => it.urgent).length;
    meta.textContent = `${d.account || 'Gmail'} · 共 ${items.length} 封（需关注 ${urgentN} 封 · 只读）`;
    if (!items.length) {
      box.textContent = '暂无外部邮件。';
      return;
    }
    window.__MAIL_ITEMS__ = items;
    box.innerHTML = items.map((it, idx) => {
      const stateTag = it.drafted
        ? '<span class="badge ok">✍️ 已存草稿</span>'
        : it.noreply
          ? '<span class="badge" style="background:rgba(139,148,158,.18);color:var(--muted);">仅查看/noreply</span>'
          : '';
      return `<div class="row" style="flex-direction:column;align-items:stretch;gap:4px;padding:8px 0;">` +
        `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">` +
        `<div>${v23MailBadge(it.category)} <b>${esc(it.subject || '(无主题)')}</b></div>` +
        `<div style="display:flex;gap:6px;align-items:center;">${stateTag}` +
        `<button onclick="openMailDraftComposer(${idx})">✍️ 起草回复</button></div></div>` +
        `<div class="sub">${esc(it.sender || '')}${it.snippet ? ' · ' + esc(it.snippet.slice(0, 90)) : ''}</div>` +
        `<div id="mailDraftSlot-${idx}" style="display:none;margin-top:6px;"></div></div>`;
    }).join('');
  } catch (e) {
    meta.textContent = '加载失败';
    box.textContent = '无法读取邮件分诊概览。';
  }
}

function openMailDraftComposer(idx) {
  const it = (window.__MAIL_ITEMS__ || [])[idx];
  const slot = document.getElementById(`mailDraftSlot-${idx}`);
  if (!it || !slot) return;
  if (slot.style.display === 'block') {
    slot.style.display = 'none';
    return;
  }
  const toAddr = v23ExtractAddr(it.sender);
  const subj = /^re:/i.test(it.subject || '') ? it.subject : `Re: ${it.subject || ''}`;
  slot.style.display = 'block';
  slot.innerHTML = `<div style="background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px;display:flex;flex-direction:column;gap:6px;">` +
    `<div style="display:flex;gap:6px;flex-wrap:wrap;">` +
    `<input id="mdTo-${idx}" type="text" value="${esc(toAddr)}" placeholder="收件人" style="flex:1;min-width:160px;" />` +
    `<input id="mdSubj-${idx}" type="text" value="${esc(subj)}" placeholder="主题" style="flex:2;min-width:200px;" /></div>` +
    `<textarea id="mdBody-${idx}" rows="3" style="width:100%;background:var(--panel);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:6px;font-family:inherit;font-size:12px;" placeholder="输入回复内容（仅存进 [Gmail]/Drafts，绝不自动发送）"></textarea>` +
    `<div style="display:flex;gap:6px;align-items:center;">` +
    `<button class="primary" onclick="saveMailDraftFromUi(${idx}, this)">💾 存进 Gmail 草稿箱（绝不发送）</button>` +
    `<span id="mdMsg-${idx}" class="sub"></span></div></div>`;
}

async function saveMailDraftFromUi(idx, btn) {
  const to = (document.getElementById(`mdTo-${idx}`)?.value || '').trim();
  const subject = (document.getElementById(`mdSubj-${idx}`)?.value || '').trim();
  const body = (document.getElementById(`mdBody-${idx}`)?.value || '').trim();
  const msg = document.getElementById(`mdMsg-${idx}`);
  if (!to || !subject || !body) {
    if (msg) msg.textContent = '请填完整收件人、主题和正文。';
    return;
  }
  if (btn) btn.disabled = true;
  if (msg) msg.textContent = '保存中...';
  try {
    const res = await jpost('/mail/draft', { to, subject, body });
    if (msg) msg.textContent = res.imap_drafted ? '✅ 已存入 Gmail 草稿箱（未发送）' : '✅ 已存入本地草稿（未发送）';
  } catch (e) {
    if (msg) msg.textContent = '保存失败：' + (e.message || e);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function setBrainFilter(mode) {
  window.__BRAIN_FILTER__ = mode;
  renderBrainProposals();
}

function openBrainPanel() {
  refreshBrain();
  document.getElementById('brainSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function refreshBrain() {
  const meta = document.getElementById('brainMeta');
  const alertsEl = document.getElementById('brainAlerts');
  const box = document.getElementById('brainProposals');
  try {
    const b = await jget('/brain/status');
    window.__BRAIN_CACHE__ = b;
    if (!b.available) {
      meta.textContent = '未检测到 my-agent-brain';
      box.textContent = '本机未安装 C:\\Users\\lilin\\my-agent-brain。';
      return;
    }
    const mach = (b.machines || []).map(m => `${esc(m.machine)}(${esc(m.last_age)})`).join(' · ');
    meta.textContent = `v${b.manifest_version || 0} · 基因 ${b.genes_count || 0} · 暂存 ${b.staging_count || 0} · 待审 ${b.pending_proposals || 0}（陈旧 ${b.stale_proposals || 0}） · ${mach}`;
    const pa = b.peer_alerts || [];
    alertsEl.innerHTML = pa.length
      ? pa.map(a => `<div class="badge halt" style="display:inline-block;margin:2px 6px 2px 0;">⚠️ ${esc(a.machine)}: ${esc(a.message)}</div>`).join('')
      : '';
    renderBrainProposals();
  } catch (e) {
    meta.textContent = '加载失败';
    box.textContent = '无法读取 my-agent-brain 状态。';
  }
}

function renderBrainProposals() {
  const box = document.getElementById('brainProposals');
  const b = window.__BRAIN_CACHE__;
  if (!box || !b) return;
  const all = b.proposals || [];
  if (!all.length) {
    box.textContent = '当前没有待审提案。';
    return;
  }
  const f = window.__BRAIN_FILTER__ || 'all';
  const counts = {
    all: all.length,
    mandate: all.filter(p => p.signal_strength === 'explicit_user_mandate').length,
    fix: all.filter(p => p.signal_strength === 'hard_error_fix_verified').length,
    stale: all.filter(p => p.is_stale).length,
  };
  const filtered = all.filter(p => {
    if (f === 'mandate') return p.signal_strength === 'explicit_user_mandate';
    if (f === 'fix') return p.signal_strength === 'hard_error_fix_verified';
    if (f === 'stale') return Boolean(p.is_stale);
    return true;
  });
  const btnStyle = k => f === k ? 'class="primary"' : '';
  const filterBar = `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">` +
    `<button ${btnStyle('all')} onclick="setBrainFilter('all')">全部 (${counts.all})</button>` +
    `<button ${btnStyle('mandate')} onclick="setBrainFilter('mandate')">强烈建议批准 (${counts.mandate})</button>` +
    `<button ${btnStyle('fix')} onclick="setBrainFilter('fix')">已实测修复 (${counts.fix})</button>` +
    `<button ${btnStyle('stale')} onclick="setBrainFilter('stale')">陈旧 (${counts.stale})</button></div>`;
  const cards = filtered.map(p => {
    const stale = p.is_stale ? '<span class="badge" style="background:rgba(210,153,34,.18);color:var(--warn);">陈旧</span>' : '';
    const appLbl = p.is_advisory ? '✅ 确认知晓' : '✅ 批准';
    const rec = p.recommendation_zh ? `<div style="background:rgba(88,166,255,.1);border-left:3px solid var(--accent);padding:5px 8px;border-radius:4px;font-size:12px;">📌 ${esc(p.recommendation_zh)}</div>` : '';
    const kindLbl = p.kind_zh || p.kind || 'rule';
    const why = p.why_paused_zh || p.reason || '';
    const conflict = p.conflicting_gene_id ? `<div style="background:rgba(248,81,73,.08);border-left:3px solid var(--danger);padding:5px 8px;border-radius:4px;font-size:12px;">⚔️ 冲突旧规（${esc(p.conflicting_gene_id)}）：${esc(p.existing_text || '')}</div>` : '';
    return `<div class="row" style="flex-direction:column;align-items:stretch;gap:6px;padding:12px 0;">` +
      `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">` +
      `<div><b>${esc(p.title)}</b> <span class="sub">· ${esc(kindLbl)} · ${esc(p.scope)}</span> ${stale}</div>` +
      `<span class="sub">${esc(p.source_zh || '')}</span></div>` +
      rec +
      (why ? `<div class="sub">⚠️ 暂停原因：${esc(why)}</div>` : '') +
      conflict +
      `<div style="color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px;white-space:pre-wrap;font-size:12px;line-height:1.5;">${esc(p.incoming_text || '')}</div>` +
      (p.proposal_rationale ? `<div class="sub">🔎 触发实证：${esc(p.proposal_rationale)}</div>` : '') +
      `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">` +
      `<button class="ok" onclick="reviewBrainProposalV23('${esc(p.short_id)}','approve',this)">${appLbl}</button>` +
      `<button class="danger" onclick="reviewBrainProposalV23('${esc(p.short_id)}','reject',this)">❌ 拒绝</button>` +
      `<button onclick="reviewBrainProposalV23('${esc(p.short_id)}','defer',this)">⏳ 推迟7天</button>` +
      `<span id="brMsg-${esc(p.short_id)}" class="sub"></span></div></div>`;
  }).join('');
  box.innerHTML = filterBar + (cards || '<div class="sub">当前筛选下无提案。</div>');
}

async function reviewBrainProposalV23(shortId, decision, btn) {
  const msg = document.getElementById(`brMsg-${shortId}`);
  const row = btn ? btn.parentElement : null;
  if (row) row.querySelectorAll('button').forEach(b => { b.disabled = true; });
  if (msg) msg.textContent = '处理中...';
  try {
    await jpost('/brain/review', { proposal_id: shortId, decision });
    if (msg) msg.textContent = decision === 'approve' ? '✅ 已批准' : decision === 'reject' ? '❌ 已拒绝' : '⏳ 已推迟7天';
    setTimeout(refreshBrain, 400);
  } catch (e) {
    if (row) row.querySelectorAll('button').forEach(b => { b.disabled = false; });
    if (msg) msg.textContent = '失败：' + (e.message || e);
  }
}

function openReflexExpertPanel() {
  refreshReflexExperts();
  const el = document.getElementById('reflexExpertSection');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function refreshReflexExperts() {
  await Promise.all([refreshReflexTable(), refreshExpertsList()]);
}

async function refreshReflexTable() {
  const meta = document.getElementById('reflexMeta');
  const box = document.getElementById('reflexListBox');
  if (!meta || !box) return;
  try {
    const d = await jget('/reflexes');
    const items = d.reflexes || [];
    meta.textContent = `动作反射 ${d.count ?? items.length} 个 · 认知专家 ${d.cognitive_count ?? 0} 位`;
    if (!items.length) {
      box.textContent = '暂无已编译条件反射。';
      return;
    }
    box.innerHTML = `<table><thead><tr><th>反射名</th><th>状态</th><th>版本/体积</th><th>命中/弃权/错</th><th>均耗</th><th>省 Token</th></tr></thead><tbody>` +
      items.map(r => {
        const badgeCls = r.status === 'active' ? 'ok' : 'halt';
        const avg = r.avg_latency_ms != null ? `${Number(r.avg_latency_ms).toFixed(0)}ms` : '-';
        return `<tr><td><b>${esc(r.slug)}</b></td>` +
          `<td><span class="badge ${badgeCls}">${esc(r.status)}</span></td>` +
          `<td>v${esc(r.version)} · ${esc(r.code_bytes)}B</td>` +
          `<td>${esc(r.hits ?? 0)} / ${esc(r.abstains ?? 0)} / ${esc(r.failures ?? 0)}</td>` +
          `<td>${esc(avg)}</td><td>${esc(r.tokens_saved ?? 0)}</td></tr>`;
      }).join('') + `</tbody></table>`;
  } catch (e) {
    meta.textContent = '加载失败';
    box.textContent = '无法读取条件反射状态。';
  }
}

async function verifyReflexesFromUi(btn) {
  if (btn) btn.disabled = true;
  const out = document.getElementById('reflexVerifyOut');
  if (out) out.textContent = '自检中...';
  try {
    const res = await jpost('/reflexes/verify', {});
    if (out) out.textContent = res.all_passed ? '✅ 全部反射 5 道门禁通过' : '❌ 存在未通过门禁，请查看日志';
    await refreshReflexTable();
  } catch (e) {
    if (out) out.textContent = '自检失败：' + (e.message || e);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function refreshExpertsList() {
  const sel = document.getElementById('expertSelect');
  const desc = document.getElementById('expertDesc');
  if (!sel) return;
  try {
    const d = await jget('/experts');
    const list = d.experts || [];
    window.__EXPERTS_CACHE__ = list;
    sel.innerHTML = list.map(ex => `<option value="${esc(ex.expert_id)}">${esc(ex.expert_id)} · ${esc(ex.title || ex.book_title || '')}</option>`).join('');
    onExpertSelectChange();
  } catch (e) {
    if (desc) desc.textContent = '无法加载 xagent 认知专家列表。';
  }
}

function onExpertSelectChange() {
  const sel = document.getElementById('expertSelect');
  const desc = document.getElementById('expertDesc');
  if (!sel || !desc) return;
  const ex = (window.__EXPERTS_CACHE__ || []).find(x => x.expert_id === sel.value);
  desc.textContent = ex ? `${ex.domain || ''} · 只读挂载（不改 xagent/experts）` : '';
}

async function runExpertFromUi(btn) {
  const expert_id = document.getElementById('expertSelect')?.value || '';
  const text = (document.getElementById('expertInput')?.value || '').trim();
  const box = document.getElementById('expertOutput');
  if (!expert_id || !text) {
    if (box) box.textContent = '请先选择专家并输入待诊断文本。';
    return;
  }
  if (btn) btn.disabled = true;
  if (box) box.textContent = '诊断运行中...';
  try {
    const res = await jpost('/experts/run', { expert_id, text });
    const oob = (res.out_of_scope_boundaries || []).map(x => `• ${x}`).join('\n');
    box.innerHTML = `<div class="sub" style="margin-bottom:4px;">invariant_ok=${esc(res.invariant_ok)} · read_only=${esc(res.read_only)}</div>` +
      `<pre>${esc(JSON.stringify(res.analysis || {}, null, 2))}</pre>` +
      (oob ? `<div class="sub" style="margin-top:6px;"><b>能力边界提示：</b>\n<pre>${esc(oob)}</pre></div>` : '');
  } catch (e) {
    if (box) box.textContent = '运行失败：' + (e.message || e);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function openProjectLoopPanel() {
  refreshProjectLoop();
  const el = document.getElementById('projectLoopSection');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function refreshProjectLoop() {
  const sel = document.getElementById('projAliasSelect');
  const meta = document.getElementById('projMeta');
  const body = document.getElementById('projBody');
  if (!sel || !meta || !body) return;
  try {
    const wsRes = await jget('/workspaces');
    const eligible = (wsRes.workspaces || []).filter(w => w.mode === 'branch' || w.mode === 'worktree');
    if (!eligible.length) {
      sel.innerHTML = '';
      meta.textContent = '未注册 branch/worktree 模式工作区';
      body.textContent = '请通过 POST /workspaces 注册含 STATE.json 的项目仓库。';
      return;
    }
    const prev = sel.value;
    if (sel.options.length !== eligible.length) {
      sel.innerHTML = eligible.map(w => `<option value="${esc(w.alias)}">@${esc(w.alias)} (${esc(w.mode)})</option>`).join('');
      if (prev && eligible.some(w => w.alias === prev)) sel.value = prev;
      else if (eligible.some(w => w.alias === 'cybersecurityagent')) sel.value = 'cybersecurityagent';
    }
    const alias = sel.value || eligible[0].alias;
    const st = await jget('/projects/status?alias=' + encodeURIComponent(alias));
    if (st.error) {
      meta.textContent = '无法读取 STATE.json';
      body.textContent = st.error;
      return;
    }
    const lockTag = st.security_scope_lock ? '<span class="badge ok">🔒 Scope Lock</span>' : '';
    const nextTxt = st.next_milestone ? `${st.next_milestone.id} · ${st.next_milestone.title}` : '全部已完成';
    meta.innerHTML = `<b>${esc(st.project)}</b> · 分支 <code>${esc(st.active_branch)}</code> · 进度 <b>${esc(st.completed_count)}/${esc(st.total_count)}</b> ${lockTag}` +
      (st.running_milestone ? ` · <span class="badge" style="background:rgba(210,153,34,.2);color:var(--warn);">运行中 ${esc(st.running_milestone)}</span>` : '') +
      ` · 下一步：${esc(nextTxt)}`;
    const rows = (st.milestones || []).map(m => {
      const cls = m.status === 'done' ? 'ok' : (m.status === 'failed' ? 'halt' : '');
      return `<div class="row">` +
        `<div><b>${esc(m.id)}</b> · ${esc(m.title)} <span class="sub">(${esc(m.effort || 'medium')}${m.last_commit ? ' · ' + esc(m.last_commit) : ''})</span></div>` +
        `<span class="badge ${cls}">${esc(m.status)}</span></div>`;
    }).join('');
    body.innerHTML = rows || '无里程碑定义。';
  } catch (e) {
    meta.textContent = '加载失败';
    body.textContent = String(e.message || e);
  }
}

async function triggerProjectStep(dryRun, btn) {
  const sel = document.getElementById('projAliasSelect');
  const out = document.getElementById('projActionOut');
  const alias = sel ? sel.value : '';
  if (!alias) return;
  if (btn) btn.disabled = true;
  if (out) out.textContent = dryRun ? '预演检查中...' : '正在启动里程碑任务...';
  try {
    const res = await jpost('/projects/step', { alias, dry_run: !!dryRun });
    if (res.error) {
      if (out) out.textContent = '❌ 被拦截/失败：' + res.error;
    } else if (dryRun) {
      const ms = res.milestone || {};
      if (out) out.textContent = `✅ 预演通过：${res.project} · ${ms.id}（${res.branch} · effort=${res.effort} · Scope Lock=${res.scope_lock_ok} · 未修改文件）`;
    } else {
      if (out) out.textContent = `🚀 已启动 ${res.project} · ${res.milestone_id}（分支 ${res.branch} · effort=${res.effort}），完成后会推送 Telegram。`;
    }
    await refreshProjectLoop();
  } catch (e) {
    if (out) out.textContent = '失败：' + (e.message || e);
  } finally {
    if (btn) btn.disabled = false;
  }
}

refreshBriefingMail();
refreshReflexExperts();
refreshBrain();
refreshProjectLoop();
setInterval(refreshBriefingMail, 60000);
setInterval(refreshProjectLoop, 15000);
