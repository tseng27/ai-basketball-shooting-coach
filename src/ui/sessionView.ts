import { navigate } from '../router';
import * as db from '../data/trainingDatabase';
import { RULE_BY_KEY, RULES, formatValue } from '../coach/coachRules';
import type { MetricKey } from '../analysis/shotMetrics';
import { el, $, toast } from './dom';

const fmtDate = (t: number) => new Date(t).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');

export function avgMetric(shots: db.ShotRecord[], k: MetricKey): number | null {
  const v = shots.map((s) => s.metrics[k]).filter((x): x is number => x !== null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** 分析畫面：投籃次數、每球分數、動作分析、改善建議、跟上一次同項目測驗比較 */
export function renderSession(root: HTMLElement, params: URLSearchParams) {
  const id = Number(params.get('id'));
  const v = el('main', { class: 'screen page' }, `
    <header class="page-head"><button class="back" id="back">‹ 紀錄</button><h1>訓練分析</h1></header>
    <div id="body"><p>讀取中…</p></div>
  `);
  root.appendChild(v);
  $(v, '#back').onclick = () => navigate('history');

  const render = async () => {
    const s = await db.getSession(id);
    if (!s) {
      $(v, '#body').innerHTML = '<p class="notice">找不到這次訓練紀錄。</p>';
      return;
    }
    const shots = await db.getShots(id);
    // 找上一次相同測驗（同項目、同位置）
    let prevHtml = '';
    if (s.drill !== 'free') {
      const prev = (await db.listSessions()).find((x) => x.id !== s.id && x.drill === s.drill && x.spot === s.spot && x.startedAt < s.startedAt && x.shotCount > 0);
      if (prev) {
        const prevShots = await db.getShots(prev.id!);
        const rows = RULES.map((r) => {
          const a = avgMetric(shots, r.key), b = avgMetric(prevShots, r.key);
          if (a === null || b === null) return '';
          const d = a - b;
          return `<tr><td>${r.label}</td><td>${formatValue(r, b)}</td><td>${formatValue(r, a)}</td><td>${d >= 0 ? '+' : ''}${r.unit === '×' ? d.toFixed(2) : Math.round(d)}</td></tr>`;
        }).join('');
        const sd = s.avgScore !== null && prev.avgScore !== null ? s.avgScore - prev.avgScore : null;
        prevHtml = `<h2>與上次${db.DRILLS[s.drill].name}比較（${fmtDate(prev.startedAt)}）</h2>
          <div class="stats">
            <div><span>平均分數</span><b>${prev.avgScore ?? '—'} → ${s.avgScore ?? '—'}</b>${sd !== null ? `<i class="${sd >= 0 ? 'up' : 'down'}">${sd >= 0 ? '▲' : '▼'} ${Math.abs(sd)}</i>` : ''}</div>
            <div><span>命中率</span><b>${pct(prev.madeCount, prev.markedCount)} → ${pct(s.madeCount, s.markedCount)}</b></div>
          </div>
          <table class="res"><thead><tr><th>指標（平均）</th><th>上次</th><th>這次</th><th>差異</th></tr></thead><tbody>${rows}</tbody></table>`;
      } else prevHtml = `<p class="tip">這是第一次${db.DRILLS[s.drill].name}${s.spot ? `（${s.spot}）` : ''}，下次做同樣測驗就能看到進步比較。</p>`;
    }

    // 這次最常出現的改善重點
    const fixCount = new Map<string, number>();
    shots.forEach((sh) => sh.tips.filter((t) => t.kind === 'fix').forEach((t) => fixCount.set(t.text, (fixCount.get(t.text) ?? 0) + 1)));
    const topFix = [...fixCount.entries()].sort((a, b) => b[1] - a[1])[0];
    const goodCount = new Map<string, number>();
    shots.forEach((sh) => sh.tips.filter((t) => t.kind === 'good').forEach((t) => goodCount.set(t.text, (goodCount.get(t.text) ?? 0) + 1)));
    const topGood = [...goodCount.entries()].sort((a, b) => b[1] - a[1])[0];

    $(v, '#body').innerHTML = `
      <p class="sub">${db.DRILLS[s.drill].name}${s.spot ? `・${s.spot}` : ''}・${fmtDate(s.startedAt)}</p>
      <div class="stats">
        <div><span>投籃次數</span><b data-testid="shot-count">${s.shotCount}</b></div>
        <div><span>平均分數</span><b>${s.avgScore ?? '—'}</b></div>
        <div><span>命中（自行標記）</span><b>${s.madeCount}/${s.markedCount}</b></div>
      </div>
      ${topGood || topFix ? `<div class="summary">
        ${topGood ? `<p>👍 <b>做得好：</b>${topGood[0]}（${topGood[1]} 球）</p>` : ''}
        ${topFix ? `<p>🎯 <b>下次重點：</b>${topFix[0]}（${topFix[1]} 球出現）</p>` : ''}
      </div>` : ''}
      ${prevHtml}
      <h2>每一球</h2>
      <div class="shots">${shots.map((sh) => shotCard(sh)).join('') || '<p class="tip">沒有偵測到投籃。</p>'}</div>
      <button class="big danger-outline" id="del">刪除這次紀錄</button>
    `;

    v.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((b) => {
      b.onclick = async () => {
        const sid = Number(b.dataset.shot);
        const sh = shots.find((x) => x.id === sid)!;
        const act = b.dataset.act;
        if (act === 'made') await db.updateShot(sid, { made: sh.made === true ? null : true });
        if (act === 'miss') await db.updateShot(sid, { made: sh.made === false ? null : false });
        if (act === 'star') {
          await db.updateShot(sid, { starred: !sh.starred });
          toast(!sh.starred ? '已設為好球，會納入個人基準' : '已取消好球');
        }
        await render();
      };
    });
    const del = $(v, '#del');
    del.onclick = async () => {
      if (!del.classList.contains('armed')) {
        del.classList.add('armed');
        del.textContent = '再按一次確認刪除（無法復原）';
        return;
      }
      await db.deleteSession(id);
      toast('已刪除');
      navigate('history');
    };
  };
  void render();
}

function shotCard(sh: db.ShotRecord): string {
  const evals = sh.evaluations
    .map((e) => {
      const r = RULE_BY_KEY[e.key];
      return `<tr class="${e.status}"><td>${r.label}</td><td>${e.valueText}</td><td>${e.status === 'good' ? '✓ 良好' : e.status === 'ok' ? '△ 尚可' : '✗ 待改善'}</td></tr>
        <tr class="basis"><td colspan="3">${e.basisText}</td></tr>`;
    })
    .join('');
  return `<article class="shot">
    <div class="shot-head"><b>第 ${sh.index} 球</b><span class="score">${sh.score === null ? '資料不足' : `${sh.score} 分`}</span></div>
    <ul class="tips">${sh.tips.map((t) => `<li class="${t.kind}"><b>${t.kind === 'good' ? '👍 ' : '🎯 '}${t.text}</b><small>依據：${t.evidence}</small></li>`).join('') || '<li><small>可用數據不足，沒有給建議</small></li>'}</ul>
    <div class="mark">
      <button class="pill ${sh.made === true ? 'on' : ''}" data-act="made" data-shot="${sh.id}">✓ 進</button>
      <button class="pill ${sh.made === false ? 'on' : ''}" data-act="miss" data-shot="${sh.id}">✗ 沒進</button>
      <button class="pill ${sh.starred ? 'on' : ''}" data-act="star" data-shot="${sh.id}">${sh.starred ? '★' : '☆'} 好球</button>
    </div>
    <details><summary>動作分析數據</summary>
      <table class="res metrics"><tbody>${evals}</tbody></table>
      <p class="tip">影片回放：自動錄影在第三階段加入，目前這球沒有影片。</p>
    </details>
  </article>`;
}
