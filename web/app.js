// ===== ユーティリティ =====
const $ = (id) => document.getElementById(id);
const api = async (path, opts = {}) => {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.formErrors?.join(', ') || JSON.stringify(data.error) || res.statusText);
  return data;
};
const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const icon = (name) => `<span class="ms">${name}</span>`;
window.copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    alert('コピーしました:\n' + text);
  } catch {
    prompt('以下をコピーしてください:', text);
  }
};

let PLATFORM_SPECS = {};

// ===== テーマ（ライト/ダーク） =====
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('theme', theme);
}
(function initTheme() {
  const saved = localStorage.getItem('theme');
  const sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved || (sysDark ? 'dark' : 'light'));
})();
$('themeToggle').addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  applyTheme(next);
});

// ===== AIプロバイダ切替 =====
async function loadAIProvider() {
  try {
    const s = await api('/api/ai/status');
    document.querySelectorAll('#aiProviderSel .seg').forEach((b) => b.classList.toggle('active', b.dataset.provider === s.current));
    const codexOk = s.codex.available;
    const anthOk = s.anthropic.available;
    $('aiProviderStatus').innerHTML =
      `Claude API: ${anthOk ? '<span class="ok">利用可</span>' : '<span class="err">APIキー未設定</span>'}　／　` +
      `codex: ${codexOk ? '<span class="ok">接続OK</span>' : '<span class="err">未起動</span>（別ターミナルで <code>npm run codex</code>）'}`;
  } catch (e) {
    $('aiProviderStatus').innerHTML = `<span class="err">${esc(e.message)}</span>`;
  }
}
document.querySelectorAll('#aiProviderSel .seg').forEach((b) =>
  b.addEventListener('click', async () => {
    try {
      await api('/api/ai/provider', { method: 'PUT', body: { provider: b.dataset.provider } });
      await loadAIProvider();
    } catch (e) {
      alert('切替失敗: ' + e.message);
    }
  }),
);

// ===== 投稿モード（セグメンテッド） =====
document.querySelectorAll('#postModeSel .seg').forEach((b) =>
  b.addEventListener('click', () => {
    document.querySelectorAll('#postModeSel .seg').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    $('modeHint').textContent =
      b.dataset.mode === 'draft'
        ? '予約時刻があっても下書きのまま保持し、レビュー後に手動公開します。'
        : '予約時刻に自動公開します。';
  }),
);
const selectedMode = () => document.querySelector('#postModeSel .seg.active')?.dataset.mode || 'auto';

// ===== タブ切り替え =====
document.querySelectorAll('.tab').forEach((t) => {
  t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((x) => x.classList.remove('active'));
    t.classList.add('active');
    $('tab-' + t.dataset.tab).classList.add('active');
    if (t.dataset.tab === 'posts') loadPosts();
    if (t.dataset.tab === 'calendar') loadCalendar();
    if (t.dataset.tab === 'analytics') loadInsights();
    if (t.dataset.tab === 'trends') loadTrends();
    if (t.dataset.tab === 'accounts') loadAccounts();
    if (t.dataset.tab === 'autoreply') { loadSettings(); loadReplyLog(); }
  });
});

// ===== 入力収集 =====
const selectedPlatforms = () =>
  [...document.querySelectorAll('#genPlatforms input:checked')].map((c) => c.value);

const composeContent = () => ({
  text: $('postText').value,
  topicTag: $('postTopicTag').value.trim() || undefined,
  tags: $('postTags').value.split(',').map((s) => s.trim()).filter(Boolean),
  media: $('postMedia').value.split(',').map((s) => s.trim()).filter(Boolean).map((url) => ({
    type: /\.(mp4|mov|webm)$/i.test(url) ? 'video' : 'image',
    url,
  })),
});

// ===== 文字数カウンタ =====
function updateCharCounts() {
  const text = $('postText').value;
  const html = selectedPlatforms()
    .map((p) => {
      const max = PLATFORM_SPECS[p]?.maxChars ?? 0;
      const over = text.length > max;
      return `<span class="chip ${over ? 'over' : ''}">${PLATFORM_SPECS[p]?.label || p}: ${text.length}/${max}</span>`;
    })
    .join('');
  $('charCounts').innerHTML = html;
}
$('postText').addEventListener('input', updateCharCounts);
document.querySelectorAll('#genPlatforms input').forEach((c) => c.addEventListener('change', updateCharCounts));

// ===== AI生成 =====
$('genBtn').addEventListener('click', async () => {
  const platforms = selectedPlatforms();
  if (!$('genTheme').value.trim()) return alert('テーマを入力してください');
  if (platforms.length === 0) return alert('配信先を選択してください');
  $('genBtn').innerHTML = `<span class="ms spin">progress_activity</span>生成中...`;
  $('genBtn').disabled = true;
  try {
    const { generated } = await api('/api/generate', {
      method: 'POST',
      body: { theme: $('genTheme').value, tone: $('genTone').value || undefined, platforms },
    });
    // 最初のプラットフォームの本文を投稿欄へ、タグもセット
    const first = platforms.find((p) => generated[p]) || Object.keys(generated)[0];
    const g = generated[first];
    if (g) {
      $('postText').value = g.text || '';
      $('postTopicTag').value = g.topicTag || '';
      $('postTags').value = (g.tags || []).join(', ');
      updateCharCounts();
    }
    // 各プラットフォーム案を表示
    $('composeResult').innerHTML =
      '<b>生成結果（プラットフォーム別）:</b>' +
      Object.entries(generated)
        .map(
          ([p, c]) =>
            `<div class="gen-block"><button class="btn use" data-p="${p}">この案を使う</button>` +
            `<span class="badge ${p}">${p}</span><div class="body">${esc(c.text)}</div>` +
            (c.topicTag ? `<small>tag: #${esc(c.topicTag)}</small>` : '') +
            (c.tags?.length ? `<small> ${c.tags.map((t) => '#' + esc(t)).join(' ')}</small>` : '') +
            `</div>`,
        )
        .join('');
    document.querySelectorAll('.gen-block .use').forEach((b) =>
      b.addEventListener('click', () => {
        const c = generated[b.dataset.p];
        $('postText').value = c.text || '';
        $('postTopicTag').value = c.topicTag || '';
        $('postTags').value = (c.tags || []).join(', ');
        updateCharCounts();
      }),
    );
  } catch (e) {
    $('composeResult').innerHTML = `<span class="err">生成失敗: ${esc(e.message)}</span>`;
  } finally {
    $('genBtn').innerHTML = `${icon('auto_awesome')}AIで原稿生成`;
    $('genBtn').disabled = false;
  }
});

// ===== 検証 =====
$('validateBtn').addEventListener('click', async () => {
  try {
    const { results } = await api('/api/posts/validate', {
      method: 'POST',
      body: { ...composeContent(), platforms: selectedPlatforms() },
    });
    $('composeResult').innerHTML = results
      .map((r) =>
        r.ok
          ? `<div class="ok">✅ ${r.platform}: OK</div>`
          : `<div class="err">❌ ${r.platform}: ${esc(r.errors.join(' / '))}</div>`,
      )
      .join('');
  } catch (e) {
    $('composeResult').innerHTML = `<span class="err">${esc(e.message)}</span>`;
  }
});

// ===== 保存/予約 =====
function buildPostBody() {
  const c = composeContent();
  const sched = $('postSchedule').value;
  return {
    ...c,
    platforms: selectedPlatforms(),
    scheduledAt: sched ? new Date(sched).toISOString() : null,
    mode: selectedMode(),
  };
}

$('saveBtn').addEventListener('click', async () => {
  try {
    const { post, skipped } = await api('/api/posts', { method: 'POST', body: buildPostBody() });
    let msg = `<span class="ok">保存しました (id=${post.id}, ${post.status})</span>`;
    if (skipped?.length) msg += `<br><span class="err">未連携でスキップ: ${skipped.join(', ')}</span>`;
    $('composeResult').innerHTML = msg;
  } catch (e) {
    $('composeResult').innerHTML = `<span class="err">${esc(e.message)}</span>`;
  }
});

$('publishNowBtn').addEventListener('click', async () => {
  if (!confirm('今すぐ各SNSへ投稿します。よろしいですか？')) return;
  try {
    const body = buildPostBody();
    body.scheduledAt = null;
    const { post } = await api('/api/posts', { method: 'POST', body });
    const result = await api(`/api/posts/${post.id}/publish`, { method: 'POST' });
    $('composeResult').innerHTML =
      '<b>投稿結果:</b><br>' +
      Object.entries(result.results)
        .map(([p, r]) => `<div class="${r.startsWith('published') ? 'ok' : 'err'}">${p}: ${esc(r)}</div>`)
        .join('');
  } catch (e) {
    $('composeResult').innerHTML = `<span class="err">${esc(e.message)}</span>`;
  }
});

// ===== 投稿一覧 =====
async function loadPosts() {
  const { posts } = await api('/api/posts');
  $('postsList').innerHTML =
    posts
      .map((p) => {
        const targets = p.targets
          .map((t) => `<span class="badge ${t.platform}">${t.platform}</span> <span class="badge ${t.status}">${t.status}</span>`)
          .join(' ');
        const when = p.scheduled_at ? `予約: ${new Date(p.scheduled_at).toLocaleString('ja-JP')}` : p.created_at;
        return (
          `<div class="item"><div class="meta"><span class="badge ${p.status}">${p.status}</span> <span>${esc(when)}</span></div>` +
          `<div class="body">${esc(p.content_text)}</div><div class="meta">${targets}</div>` +
          `<div class="actions">` +
          (p.status !== 'published' ? `<button class="btn" onclick="publishOne(${p.id})">${icon('send')}公開</button>` : '') +
          (p.status === 'scheduled' ? `<button class="btn" onclick="cancelOne(${p.id})">${icon('pause_circle')}キャンセル</button>` : '') +
          `<button class="btn" onclick="deleteOne(${p.id})">${icon('delete')}削除</button></div></div>`
        );
      })
      .join('') || '<p class="hint">投稿はまだありません。</p>';
}
window.publishOne = async (id) => {
  if (!confirm('公開しますか？')) return;
  await api(`/api/posts/${id}/publish`, { method: 'POST' });
  loadPosts();
};
window.cancelOne = async (id) => { await api(`/api/posts/${id}/cancel`, { method: 'POST' }); loadPosts(); };
window.deleteOne = async (id) => {
  if (!confirm('削除しますか？（公開済みは各SNSからも削除を試みます）')) return;
  await api(`/api/posts/${id}`, { method: 'DELETE' });
  loadPosts();
};
$('reloadPosts').addEventListener('click', loadPosts);

// ===== カレンダー =====
const PLATFORM_COLORS = { threads: '#e6e9ef', instagram: '#c13584', x: '#1d9bf0' };
let calMonth = new Date();
let calPosts = [];

async function loadCalendar() {
  const { posts } = await api('/api/posts');
  calPosts = posts;
  renderCalendar();
}
function renderCalendar() {
  const y = calMonth.getFullYear();
  const m = calMonth.getMonth();
  $('calTitle').textContent = `${y}年 ${m + 1}月`;

  // 投稿を日付(YYYY-MM-DD)ごとに集約
  const byDay = {};
  for (const p of calPosts) {
    const iso = p.scheduled_at || p.created_at;
    const d = new Date(iso);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    (byDay[key] ||= []).push(p);
  }

  const first = new Date(y, m, 1);
  const startDow = first.getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${today.getMonth()}-${today.getDate()}`;

  const heads = ['日', '月', '火', '水', '木', '金', '土']
    .map((h) => `<div class="cal-head">${h}</div>`)
    .join('');

  let cells = '';
  // 前月の余白
  for (let i = 0; i < startDow; i++) cells += '<div class="cal-cell muted"></div>';
  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${y}-${m}-${day}`;
    const events = byDay[key] || [];
    const evHtml = events
      .slice(0, 3)
      .map((p) => {
        const st = p.status === 'published' ? 'published' : p.status === 'failed' ? 'failed' : 'scheduled';
        const plats = p.targets.map((t) => t.platform[0].toUpperCase()).join('');
        return `<div class="cal-event ${st}" title="${esc(p.content_text)}">${plats} ${esc(p.content_text.slice(0, 8))}</div>`;
      })
      .join('');
    const more = events.length > 3 ? `<div class="cal-event">+${events.length - 3}件</div>` : '';
    cells += `<div class="cal-cell ${events.length ? 'has' : ''} ${key === todayKey ? 'today' : ''}" data-key="${key}">
      <div class="daynum">${day}</div>${evHtml}${more}</div>`;
  }
  $('calendar').innerHTML = heads + cells;

  document.querySelectorAll('.cal-cell[data-key]').forEach((c) =>
    c.addEventListener('click', () => showDayDetail(c.dataset.key, byDay[c.dataset.key] || [])),
  );
  $('calDayDetail').innerHTML = '';
}
function showDayDetail(key, events) {
  const [y, m, d] = key.split('-').map(Number);
  if (!events.length) {
    $('calDayDetail').innerHTML = `<p class="hint">${y}/${m + 1}/${d}: 投稿はありません</p>`;
    return;
  }
  $('calDayDetail').innerHTML =
    `<h2 style="margin-top:18px">${y}/${m + 1}/${d} の投稿（${events.length}件）</h2>` +
    events
      .map((p) => {
        const t = p.scheduled_at ? new Date(p.scheduled_at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '';
        const badges = p.targets.map((x) => `<span class="badge ${x.platform}">${x.platform}</span>`).join(' ');
        return `<div class="item"><div class="meta"><span class="badge ${p.status}">${p.status}</span> <span>${t}</span> ${badges}</div><div class="body">${esc(p.content_text)}</div></div>`;
      })
      .join('');
}
$('calPrev').addEventListener('click', () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderCalendar(); });
$('calNext').addEventListener('click', () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderCalendar(); });
$('calToday').addEventListener('click', () => { calMonth = new Date(); renderCalendar(); });

// ===== SVGチャートヘルパー =====
function barChartSVG(data) {
  // data: [{label, value, color}]
  if (!data.length || data.every((d) => d.value === 0)) return '<div class="chart-empty">データなし</div>';
  const W = 460, H = 240, pad = 36;
  const max = Math.max(...data.map((d) => d.value), 1);
  const bw = (W - pad * 2) / data.length;
  let bars = '';
  data.forEach((d, i) => {
    const h = ((H - pad * 2) * d.value) / max;
    const x = pad + i * bw + bw * 0.15;
    const y = H - pad - h;
    const w = bw * 0.7;
    bars +=
      `<rect class="bar" x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${d.color}"><title>${esc(d.label)}: ${d.value}</title></rect>` +
      `<text class="axis-text" x="${x + w / 2}" y="${H - pad + 14}" text-anchor="middle">${esc(d.label)}</text>` +
      `<text class="axis-text" x="${x + w / 2}" y="${y - 5}" text-anchor="middle">${d.value}</text>`;
  });
  // Y軸グリッド
  let grid = '';
  for (let g = 0; g <= 4; g++) {
    const yy = pad + ((H - pad * 2) * g) / 4;
    grid += `<line class="grid-line" x1="${pad}" y1="${yy}" x2="${W - pad}" y2="${yy}" />` +
      `<text class="axis-text" x="${pad - 6}" y="${yy + 3}" text-anchor="end">${Math.round((max * (4 - g)) / 4)}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%">${grid}${bars}</svg>`;
}
function lineChartSVG(series) {
  // series: [{label, value}] 時系列順
  if (series.length < 2) return '<div class="chart-empty">推移を表示するには2回以上の取得が必要です</div>';
  const W = 460, H = 240, pad = 38;
  const max = Math.max(...series.map((s) => s.value), 1);
  const stepX = (W - pad * 2) / (series.length - 1);
  const pts = series.map((s, i) => {
    const x = pad + i * stepX;
    const yv = H - pad - ((H - pad * 2) * s.value) / max;
    return [x, yv];
  });
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
  const area = `${path} L${pts[pts.length - 1][0]},${H - pad} L${pad},${H - pad} Z`;
  let grid = '';
  for (let g = 0; g <= 4; g++) {
    const yy = pad + ((H - pad * 2) * g) / 4;
    grid += `<line class="grid-line" x1="${pad}" y1="${yy}" x2="${W - pad}" y2="${yy}" />` +
      `<text class="axis-text" x="${pad - 6}" y="${yy + 3}" text-anchor="end">${Math.round((max * (4 - g)) / 4)}</text>`;
  }
  const dots = pts
    .map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="var(--primary)"><title>${esc(series[i].label)}: ${series[i].value}</title></circle>`)
    .join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%">${grid}` +
    `<path d="${area}" fill="rgba(108,123,255,0.12)" />` +
    `<path d="${path}" fill="none" stroke="var(--primary)" stroke-width="2" />${dots}</svg>`;
}

// ===== 分析 =====
let analyticsData = { insights: [], totals: [], history: [] };
async function loadInsights() {
  analyticsData = await api('/api/analytics');
  renderKPIs();
  renderBarChart();
  renderMetricSelect();
  renderLineChart();
  renderInsightList();
}
function sumMetric(metrics, keys) {
  return keys.reduce((s, k) => s + (metrics[k] || 0), 0);
}
function renderKPIs() {
  const totals = analyticsData.totals;
  const allMetrics = {};
  let postCount = 0;
  for (const t of totals) {
    postCount += t.posts;
    for (const [k, v] of Object.entries(t.metrics)) allMetrics[k] = (allMetrics[k] || 0) + v;
  }
  const views = sumMetric(allMetrics, ['views', 'impressions', 'reach', 'impression_count']);
  const likes = sumMetric(allMetrics, ['likes', 'like_count']);
  const replies = sumMetric(allMetrics, ['replies', 'comments', 'reply_count']);
  const cards = [
    { k: '集計対象投稿', v: postCount, p: '' },
    { k: '表示/インプレッション', v: views, p: '' },
    { k: 'いいね', v: likes, p: '' },
    { k: '返信/コメント', v: replies, p: '' },
  ];
  $('kpiRow').innerHTML = cards
    .map((c) => `<div class="kpi"><div class="v">${c.v.toLocaleString()}</div><div class="k">${c.k}</div></div>`)
    .join('');
}
function renderBarChart() {
  const data = analyticsData.totals.map((t) => ({
    label: t.platform,
    value: sumMetric(t.metrics, ['likes', 'like_count', 'replies', 'comments', 'reply_count', 'reposts', 'retweet_count']),
    color: PLATFORM_COLORS[t.platform] || '#888',
  }));
  $('barChart').innerHTML = barChartSVG(data);
}
function availableMetrics() {
  const keys = new Set();
  for (const h of analyticsData.history) for (const k of Object.keys(h.metrics)) keys.add(k);
  return [...keys];
}
function renderMetricSelect() {
  const metrics = availableMetrics();
  const sel = $('metricSelect');
  const prev = sel.value;
  sel.innerHTML = metrics.map((m) => `<option value="${m}">${m}</option>`).join('');
  if (metrics.includes(prev)) sel.value = prev;
  sel.onchange = renderLineChart;
}
function renderLineChart() {
  const metric = $('metricSelect').value;
  if (!metric) { $('lineChart').innerHTML = '<div class="chart-empty">データなし</div>'; return; }
  // fetched_at（分単位）ごとに該当指標を合計
  const byTime = {};
  for (const h of analyticsData.history) {
    if (h.metrics[metric] === undefined) continue;
    const key = h.fetched_at.slice(0, 16);
    byTime[key] = (byTime[key] || 0) + h.metrics[metric];
  }
  const series = Object.entries(byTime)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([t, v]) => ({ label: new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }), value: v }));
  $('lineChart').innerHTML = lineChartSVG(series);
}
function renderInsightList() {
  $('insightsList').innerHTML =
    analyticsData.insights
      .map((i) => {
        const metrics = Object.entries(i.metrics)
          .map(([k, v]) => `<div class="metric"><div class="v">${v}</div><div class="k">${esc(k)}</div></div>`)
          .join('');
        return (
          `<div class="item"><div class="meta"><span class="badge ${i.platform}">${i.platform}</span>` +
          `<span>${esc(i.platform_post_id)}</span><span>${new Date(i.fetched_at).toLocaleString('ja-JP')}</span></div>` +
          `<div class="metrics">${metrics || '<span class="hint">指標なし</span>'}</div></div>`
        );
      })
      .join('') || '<p class="hint">インサイトはまだありません。「最新取得」を押してください。</p>';
}
$('refreshInsights').addEventListener('click', async () => {
  $('refreshInsights').innerHTML = `<span class="ms spin">progress_activity</span>取得中...`;
  try {
    await api('/api/analytics/refresh', { method: 'POST' });
    await loadInsights();
  } catch (e) {
    alert('取得失敗: ' + e.message);
  } finally {
    $('refreshInsights').innerHTML = `${icon('sync')}最新取得`;
  }
});

// ===== 傾向分析 =====
let trendBestHour = null;
async function loadTrends() {
  const { trends } = await api('/api/analytics/trends');
  trendBestHour = trends.bestHour;
  $('trendSample').textContent = `分析対象: 公開済み ${trends.sampleSize} 件` +
    (trends.bestHour !== null ? ` ／ 初動が最も高い時間帯: ${trends.bestHour}時台` : '');

  // 時間帯別（データのある時間のみ＋最良をハイライト）
  const hourData = trends.byHour
    .filter((h) => h.count > 0)
    .map((h) => ({ label: `${h.hour}時`, value: h.avgInitialViews, color: h.hour === trends.bestHour ? '#34d399' : '#6c7bff' }));
  $('hourChart').innerHTML = barChartSVG(hourData);

  // 曜日別
  const dowData = trends.byDow
    .filter((d) => d.count > 0)
    .map((d) => ({ label: d.label, value: d.avgInitialViews, color: '#6c7bff' }));
  $('dowChart').innerHTML = barChartSVG(dowData);

  // 文言特徴テーブル
  renderFeatureTable(trends.featureComparison);

  // 文字数別
  const lenData = trends.byLength
    .filter((b) => b.count > 0)
    .map((b) => ({ label: b.bucket.replace(/\(.*\)/, ''), value: b.avgReplyRate, color: '#c13584' }));
  $('lengthChart').innerHTML = lenData.length
    ? barChartSVG(lenData) + `<p class="hint">縦軸: 平均リプ率(%)</p>`
    : '<div class="chart-empty">データなし</div>';

  // トップ投稿
  $('topReplyList').innerHTML =
    trends.topReplyPosts
      .map(
        (p) =>
          `<div class="item"><div class="meta"><span class="badge ${p.platform}">${p.platform}</span><span>${icon('chat_bubble')} ${p.replies}</span></div><div class="body">${esc(p.text)}</div></div>`,
      )
      .join('') || '<p class="hint">データなし</p>';
}
function renderFeatureTable(features) {
  if (!features.length) { $('featureTable').innerHTML = '<div class="chart-empty">データなし</div>'; return; }
  const rows = features
    .map((f) => {
      const liftClass = f.lift > 0 ? 'lift-pos' : f.lift < 0 ? 'lift-neg' : 'lift-zero';
      const liftText = f.withCount === 0 || f.withoutCount === 0 ? '—' : `${f.lift > 0 ? '+' : ''}${f.lift}%`;
      return `<tr><td>${esc(f.feature)}</td><td>${f.withCount}</td><td>${f.withAvgReplyRate}%</td>` +
        `<td>${f.withoutCount}</td><td>${(f.withoutAvgReplies)}</td><td class="${liftClass}">${liftText}</td></tr>`;
    })
    .join('');
  $('featureTable').innerHTML =
    `<table class="trend"><thead><tr><th>特徴</th><th>該当数</th><th>平均リプ率</th><th>非該当数</th><th>非該当 平均リプ</th><th>リプ率リフト</th></tr></thead><tbody>${rows}</tbody></table>`;
}
$('reloadTrends').addEventListener('click', loadTrends);
$('aiTrendBtn').addEventListener('click', async () => {
  $('aiTrendBtn').innerHTML = `<span class="ms spin">progress_activity</span>分析中...`;
  $('aiTrendBtn').disabled = true;
  $('aiTrendResult').innerHTML = '<p class="hint">AIが傾向を分析しています…</p>';
  try {
    const { summary } = await api('/api/analytics/trends/ai', { method: 'POST' });
    // Markdown見出し(##)を簡易整形
    const html = esc(summary).replace(/^## (.+)$/gm, '<h2>$1</h2>');
    $('aiTrendResult').innerHTML = `<div class="ai-summary">${html}</div>`;
  } catch (e) {
    $('aiTrendResult').innerHTML = `<p class="err">分析失敗: ${esc(e.message)}</p>`;
  } finally {
    $('aiTrendBtn').innerHTML = `${icon('auto_awesome')}AI傾向分析`;
    $('aiTrendBtn').disabled = false;
  }
});

// ===== 自動返信設定 =====
async function loadSettings() {
  const { settings } = await api('/api/settings');
  $('autoReplyEnabled').checked = settings.auto_reply_enabled === 'true';
  $('replyPersona').value = settings.reply_persona || '';
  $('replyKnowledge').value = settings.reply_knowledge || '';
}
$('saveSettings').addEventListener('click', async () => {
  await api('/api/settings', {
    method: 'PUT',
    body: {
      auto_reply_enabled: $('autoReplyEnabled').checked,
      reply_persona: $('replyPersona').value,
      reply_knowledge: $('replyKnowledge').value,
    },
  });
  alert('保存しました');
});
async function loadReplyLog() {
  const { log } = await api('/api/settings/reply-log');
  $('replyLogList').innerHTML =
    log
      .map(
        (r) =>
          `<div class="item"><div class="meta"><span class="badge ${r.platform}">${r.platform}</span>` +
          `<span class="badge ${r.status === 'replied' ? 'published' : 'failed'}">${r.status}</span><span>${esc(r.trigger_type)}</span></div>` +
          `<div class="body">受信: ${esc(r.incoming_text)}\n返信: ${esc(r.reply_text || '-')}</div></div>`,
      )
      .join('') || '<p class="hint">返信ログはまだありません。</p>';
}
$('reloadReplyLog').addEventListener('click', loadReplyLog);

// ===== アカウント =====
async function loadAccounts() {
  const { accounts, reauth } = await api('/api/accounts');
  $('accountsList').innerHTML =
    accounts
      .map(
        (a) =>
          `<div class="item"><div class="meta"><span class="badge ${a.platform}">${a.platform}</span>` +
          `<span class="badge ${a.status === 'connected' ? 'published' : 'failed'}">${a.status}</span>` +
          `<span>${esc(a.username || a.platform_user_id || '')}</span></div>` +
          (a.token_expires_at ? `<div class="hint">トークン期限: ${new Date(a.token_expires_at).toLocaleDateString('ja-JP')}</div>` : '') +
          `<div class="actions"><button class="btn" onclick="testAcc('${a.platform}')">${icon('network_check')}疎通テスト</button>` +
          `<button class="btn" onclick="delAcc(${a.id})">${icon('delete')}削除</button></div></div>`,
      )
      .join('') || '<p class="hint">連携済みアカウントはありません。</p>';
  if (reauth?.length) {
    $('accountsList').innerHTML += reauth
      .map((r) => `<p class="err">${icon('warning')} ${r.platform}: 認可があと${r.daysLeft}日で失効。再連携してください。</p>`)
      .join('');
  }
  loadSetupStatus();
  loadTunnel();
  loadGasConfig();
}

const PLATFORM_LABELS = { threads: 'Threads', instagram: 'Instagram', x: 'X' };
async function loadSetupStatus() {
  try {
    const s = await api('/api/setup');
    const baseWarn = s.publicUrlIssue
      ? `<div class="setup-warn">${icon('warning')} 公開URL: <code>${esc(s.publicBaseUrl)}</code> — ${esc(s.publicUrlIssue)}<br>` +
        `上の<b>「ngrokトンネル」を起動</b>すると公開HTTPS URLが自動で割り当てられます。</div>`
      : `<p class="hint">${icon('check_circle')} 公開URL: <code>${esc(s.publicBaseUrl)}</code>（OK・このURLでOAuth/Webhookが動作します）</p>`;
    const rows = Object.entries(s.platforms)
      .map(([key, p]) => {
        const ok = p.configured;
        return (
          `<div class="setup-row"><div class="setup-row-head">` +
          `<span class="badge ${key}">${PLATFORM_LABELS[key] || key}</span>` +
          `<span class="badge ${ok ? 'published' : 'failed'}">${ok ? '設定済み' : '未設定'}</span>` +
          (ok ? `<a class="btn small" href="${p.startUrl}">${icon('login')}OAuthでログイン</a>` : '') +
          `</div>` +
          `<div class="hint">App ID: ${p.appIdPresent ? '✓' : '—'} ／ Secret: ${p.secretPresent ? '✓' : '—'}</div>` +
          `<div class="hint">登録するリダイレクトURI: <code>${esc(p.redirectUri)}</code></div></div>`
        );
      })
      .join('');
    $('setupStatus').innerHTML = baseWarn + rows;
  } catch (e) {
    $('setupStatus').innerHTML = `<p class="err">${esc(e.message)}</p>`;
  }
}
$('reloadSetup').addEventListener('click', loadSetupStatus);

// ===== GAS経由ログイン =====
async function loadGasConfig() {
  try {
    const c = await api('/api/auth/gas-config');
    $('gasBadge').textContent = c.configured ? '設定済み' : '未設定';
    $('gasBadge').className = 'badge ' + (c.configured ? 'published' : 'draft');
    if (c.oauthUrl) $('gasOauthUrl').value = c.oauthUrl;
    if (c.threadsAppId && !$('gasGenAppId').value) $('gasGenAppId').value = c.threadsAppId;
    // Metaに登録すべき正確なリダイレクトURI（完全一致が必須）
    const hint = $('gasCallbackHint');
    if (hint) {
      hint.innerHTML = c.oauthUrl
        ? `<div class="setup-warn">${icon('content_paste')} <b>このURLをMetaに登録</b>（リダイレクトコールバックURL・<b>完全一致</b>）:<br>` +
          `<code id="gasCallbackUrl">${esc(c.oauthUrl)}</code> ` +
          `<button class="btn small" onclick="copyText('${esc(c.oauthUrl)}')">${icon('content_copy')}コピー</button></div>`
        : '';
    }
    $('gasInfo').innerHTML =
      `<p class="hint">Metaに登録するコールバック: ` +
      (c.oauthUrl ? `<code>${esc(c.oauthUrl)}</code>` : '（GASのデプロイURLを保存してください）') +
      `　／　共有シークレット: ${c.secretPresent ? '保存済み' : '未保存'}` +
      `　／　ローカル THREADS_APP_ID: ${c.threadsAppIdPresent ? '設定済み' : '<span class="err">未設定（.envに必要）</span>'}</p>`;
  } catch (e) {
    $('gasInfo').innerHTML = `<p class="err">${esc(e.message)}</p>`;
  }
}
$('gasGenBtn').addEventListener('click', async () => {
  const appId = $('gasGenAppId').value.trim();
  const appSecret = $('gasGenSecret').value.trim();
  if (!appSecret) return alert('Threads App Secret を入力してください');
  $('gasGenBtn').innerHTML = `<span class="ms spin">progress_activity</span>生成中...`;
  $('gasGenBtn').disabled = true;
  try {
    const r = await api('/api/auth/gas/generate', { method: 'POST', body: { appId: appId || undefined, appSecret } });
    // Code.gs をブラウザからダウンロード
    const blob = new Blob([r.code], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Code.gs';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    $('gasGenSecret').value = '';
    $('gasGenResult').innerHTML =
      `<div class="setup-warn" style="border-color:var(--ok);background:rgba(48,209,88,0.10)">` +
      `${icon('check_circle')} <b>Code.gs をダウンロードしました。</b>GASに貼り付けるだけでOK（Script Properties不要）。<br>` +
      `共有シークレットは自動生成してアプリに保存済み（手入力不要）。</div>`;
    loadGasConfig();
  } catch (e) {
    $('gasGenResult').innerHTML = `<p class="err">${esc(e.message)}</p>`;
  } finally {
    $('gasGenBtn').innerHTML = `${icon('download')}生成してDL`;
    $('gasGenBtn').disabled = false;
  }
});
$('gasSaveBtn').addEventListener('click', async () => {
  const oauthUrl = $('gasOauthUrl').value.trim();
  const sharedSecret = $('gasSecret').value.trim();
  if (!oauthUrl && !sharedSecret) return alert('URLまたはシークレットを入力してください');
  try {
    const body = {};
    if (oauthUrl) body.oauthUrl = oauthUrl;
    if (sharedSecret) body.sharedSecret = sharedSecret;
    await api('/api/auth/gas-config', { method: 'PUT', body });
    $('gasSecret').value = '';
    await loadGasConfig();
    alert('GAS設定を保存しました');
  } catch (e) {
    alert('保存失敗: ' + e.message);
  }
});
// App IDは入力欄の変更時に自動保存（ログインで使えるようにする）
$('gasGenAppId').addEventListener('change', async () => {
  const v = $('gasGenAppId').value.trim();
  if (!v) return;
  try {
    await api('/api/auth/gas-config', { method: 'PUT', body: { threadsAppId: v } });
    loadGasConfig();
  } catch (e) {
    /* 失敗時はログイン時に再保存される */
  }
});
$('gasLoginBtn').addEventListener('click', async () => {
  try {
    // 入力欄にApp IDがあれば、念のため先に保存してからログイン開始
    const appId = $('gasGenAppId').value.trim();
    if (appId) await api('/api/auth/gas-config', { method: 'PUT', body: { threadsAppId: appId } });

    const { authorizeUrl, state } = await api('/api/auth/threads/gas/start');
    window.open(authorizeUrl, '_blank');
    $('gasInfo').innerHTML = `<p class="hint"><span class="ms spin">progress_activity</span> 新しいタブでThreads認可を完了してください。取り込みを待っています…</p>`;
    pollGasLogin(state, 0);
  } catch (e) {
    $('gasInfo').innerHTML = `<p class="err">${esc(e.message)}</p>`;
  }
});
async function pollGasLogin(state, attempt) {
  if (attempt > 60) {
    $('gasInfo').innerHTML = `<p class="err">タイムアウトしました。認可が完了したか確認し、もう一度お試しください。</p>`;
    return;
  }
  try {
    const r = await api('/api/auth/threads/gas/poll?state=' + encodeURIComponent(state));
    if (r.connected) {
      $('gasInfo').innerHTML = `<p class="ok">${icon('check_circle')} Threads連携完了: ${esc(r.account.username || r.account.id)}</p>`;
      loadAccounts();
      return;
    }
  } catch (e) {
    $('gasInfo').innerHTML = `<p class="err">${esc(e.message)}</p>`;
    return;
  }
  setTimeout(() => pollGasLogin(state, attempt + 1), 2000);
}

// ===== ngrokトンネル =====
function renderTunnel(s) {
  $('tunnelBadge').textContent = s.running ? '稼働中' : '停止中';
  $('tunnelBadge').className = 'badge ' + (s.running ? 'published' : 'draft');
  $('tunnelBtn').innerHTML = s.running ? `${icon('stop')}トンネル停止` : `${icon('play_arrow')}トンネル起動`;
  $('tunnelBtn').dataset.running = s.running ? '1' : '';
  if (s.running && s.url) {
    $('tunnelInfo').innerHTML =
      `<div class="setup-warn" style="border-color:var(--ok);background:rgba(48,209,88,0.10)">` +
      `${icon('public')} 公開URL: <code>${esc(s.url)}</code><br>` +
      `Metaに登録するコールバック: <code>${esc(s.url)}/auth/threads/callback</code></div>`;
  } else {
    $('tunnelInfo').innerHTML = s.authtokenPresent
      ? '<p class="hint">authtoken保存済み。「トンネル起動」を押してください。</p>'
      : '<p class="hint">まずauthtokenを保存してください。</p>';
  }
}
async function loadTunnel() {
  try {
    renderTunnel(await api('/api/tunnel'));
  } catch (e) {
    $('tunnelInfo').innerHTML = `<p class="err">${esc(e.message)}</p>`;
  }
}
$('ngrokSaveBtn').addEventListener('click', async () => {
  const authtoken = $('ngrokToken').value.trim();
  if (!authtoken) return alert('authtokenを入力してください');
  try {
    await api('/api/tunnel/authtoken', { method: 'PUT', body: { authtoken } });
    $('ngrokToken').value = '';
    await loadTunnel();
    alert('authtokenを保存しました');
  } catch (e) {
    alert('保存失敗: ' + e.message);
  }
});
$('tunnelBtn').addEventListener('click', async () => {
  const running = $('tunnelBtn').dataset.running === '1';
  $('tunnelBtn').innerHTML = `<span class="ms spin">progress_activity</span>${running ? '停止中...' : '起動中...'}`;
  $('tunnelBtn').disabled = true;
  try {
    const body = $('ngrokToken').value.trim() ? { authtoken: $('ngrokToken').value.trim() } : {};
    const s = running ? await api('/api/tunnel/stop', { method: 'POST' }) : await api('/api/tunnel/start', { method: 'POST', body });
    $('ngrokToken').value = '';
    renderTunnel(s);
    loadSetupStatus(); // コールバックURL表示を更新
  } catch (e) {
    alert((running ? '停止' : '起動') + '失敗: ' + e.message);
    await loadTunnel();
  } finally {
    $('tunnelBtn').disabled = false;
  }
});
window.testAcc = async (platform) => {
  try {
    const r = await api(`/api/accounts/0/test?platform=${platform}`, { method: 'POST' });
    let msg;
    if (r.token && !r.token.ok) {
      // トークン自体が無効
      msg = `❌ トークンが無効です\n${r.token.detail}\n\n→ 連携を削除して、もう一度ログインしてください。`;
    } else if (r.rateLimitOk === false) {
      // トークンは有効だが投稿権限が不足している可能性
      msg =
        `⚠️ トークンは有効です${r.token?.username ? `（@${r.token.username}）` : ''}が、投稿用APIにアクセスできません。\n` +
        `${r.rateLimitError}\n\n` +
        `→ Meta側で「threads_content_publish」権限を追加し、連携を削除して再ログインしてください。`;
    } else {
      msg = `✅ 接続OK${r.token?.username ? `（@${r.token.username}）` : ''}\n投稿可能です。\n\n` + JSON.stringify(r.rateLimit || {}, null, 1);
    }
    alert(msg);
  } catch (e) {
    alert('疎通テスト失敗: ' + e.message);
  }
};
window.delAcc = async (id) => { if (confirm('削除しますか？')) { await api(`/api/accounts/${id}`, { method: 'DELETE' }); loadAccounts(); } };

$('manSave').addEventListener('click', async () => {
  try {
    await api('/api/accounts/manual', {
      method: 'POST',
      body: {
        platform: $('manPlatform').value,
        username: $('manUsername').value || undefined,
        platform_user_id: $('manUserId').value,
        access_token: $('manToken').value,
      },
    });
    $('manResult').innerHTML = '<span class="ok">登録しました</span>';
    loadAccounts();
  } catch (e) {
    $('manResult').innerHTML = `<span class="err">${esc(e.message)}</span>`;
  }
});

// ===== 初期化 =====
(async () => {
  try {
    const health = await api('/api/health');
    PLATFORM_SPECS = health.platforms;
    updateCharCounts();
    $('webhookUrl').textContent = `${health.publicBaseUrl}/webhooks/meta`;
    $('connStatus').innerHTML = health.warnings.length
      ? `${icon('error')} ${health.warnings.length}件の設定警告`
      : `${icon('check_circle')} 設定OK`;
    $('connStatus').title = health.warnings.join('\n');
  } catch (e) {
    $('connStatus').innerHTML = `${icon('cloud_off')} 接続エラー`;
  }
  loadAIProvider();
})();
