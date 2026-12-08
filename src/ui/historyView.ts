import { navigate } from '../router';
import * as db from '../data/trainingDatabase';
import { MIN_BASELINE_SHOTS } from '../coach/coachRules';
import { el, $, toast } from './dom';

const fmtDate = (t: number) => new Date(t).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a', { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** 用分數畫一條簡單的進步折線（SVG，不需外部套件） */
function trend(scores: number[]): string {
  if (scores.length < 2) return '';
  const W = 300, H = 80, pad = 18;
  const min = Math.min(...scores, 40), max = Math.max(...scores, 100);
  const x = (i: number) => pad + (i * (W - pad * 2)) / (scores.length - 1);
  const y = (s: number) => H - pad - ((s - min) * (H - pad * 2)) / (max - min || 1);
  const pts = scores.map((s, i) => `${x(i).toFixed(1)},${y(s).toFixed(1)}`).join(' ');
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="平均分數趨勢">
    <polyline points="${pts}" fill="none" stroke="#ff8a00" stroke-width="3"/>
    ${scores.map((s, i) => `<circle cx="${x(i)}" cy="${y(s)}" r="4" fill="#ffd400"/><text x="${x(i)}" y="${y(s) - 8}" text-anchor="middle" fill="#fff" font-size="12">${s}</text>`).join('')}
  </svg>`;
}

export function renderHistory(root: HTMLElement) {
  const v = el('main', { class: 'screen page' }, `
    <header class="page-head"><button class="back" id="back">‹ 返回</button><h1>歷史紀錄</h1></header>
    <div id="body"><p>讀取中…</p></div>
  `);
  root.appendChild(v);
  $(v, '#back').onclick = () => navigate('home');

  const render = async () => {
    const sessions = (await db.listSessions()).filter((s) => s.shotCount > 0);
    const starred = await db.getStarredShots();
    // 依「項目＋位置」分組，顯示固定測驗的進步
    const groups = new Map<string, db.SessionRecord[]>();
    for (const s of sessions) {
      if (s.drill === 'free') continue;
      const k = `${db.DRILLS[s.drill].name}${s.spot && s.drill === 'spot10' ? `・${s.spot}` : ''}`;
      groups.set(k, [...(groups.get(k) ?? []), s]);
    }
    const progress = [...groups.entries()].map(([name, list]) => {
      const chrono = [...list].sort((a, b) => a.startedAt - b.startedAt);
      const scores = chrono.map((s) => s.avgScore).filter((x): x is number => x !== null);
      return `<section class="progress"><h3>${name}（${list.length} 次）</h3>${trend(scores.slice(-10))}
        <p class="tip">最近：${chrono.slice(-3).map((s) => `${new Date(s.startedAt).toLocaleDateString('zh-TW')} ${s.avgScore ?? '—'} 分・命中 ${s.markedCount ? `${s.madeCount}/${s.markedCount}` : '未標記'}`).join('；')}</p></section>`;
    }).join('');

    $(v, '#body').innerHTML = `
      <div class="stats">
        <div><span>訓練次數</span><b>${sessions.length}</b></div>
        <div><span>總投籃數</span><b>${sessions.reduce((a, s) => a + s.shotCount, 0)}</b></div>
        <div><span>個人基準好球</span><b>${starred.length}${starred.length < MIN_BASELINE_SHOTS ? `/${MIN_BASELINE_SHOTS}` : ' ✓'}</b></div>
      </div>
      ${progress ? `<h2>測驗進步</h2>${progress}` : '<p class="tip">做「罰球 10 球」或「定點 10 球」測驗，這裡會顯示每次的進步趨勢。</p>'}
      <h2>所有訓練</h2>
      <ul class="sessions">${sessions.map((s) => `
        <li><button class="session-row" data-id="${s.id}">
          <span><b>${db.DRILLS[s.drill].name}${s.spot && s.drill === 'spot10' ? `・${s.spot}` : ''}</b><small>${fmtDate(s.startedAt)}</small></span>
          <span class="nums"><b>${s.shotCount} 球</b><small>平均 ${s.avgScore ?? '—'} 分${s.markedCount ? `・進 ${s.madeCount}/${s.markedCount}` : ''}</small></span>
        </button></li>`).join('') || '<li class="tip">還沒有訓練紀錄。</li>'}</ul>
      <h2>資料管理</h2>
      <div class="grid2">
        <button class="big" id="csv">匯出 CSV</button>
        <button class="big" id="json">匯出 JSON</button>
      </div>
      <button class="big danger-outline" id="wipe">刪除全部紀錄</button>
      <p class="tip">紀錄只存在這支手機的瀏覽器裡（IndexedDB），不會上傳。清除瀏覽器資料會一起刪除，建議定期匯出備份。</p>
    `;
    v.querySelectorAll<HTMLButtonElement>('.session-row').forEach((b) => (b.onclick = () => navigate('session', { id: b.dataset.id! })));
    const stamp = new Date().toISOString().slice(0, 10);
    $(v, '#csv').onclick = async () => download(`投籃紀錄-${stamp}.csv`, await db.exportCsv(), 'text/csv;charset=utf-8');
    $(v, '#json').onclick = async () => download(`投籃紀錄-${stamp}.json`, await db.exportJson(), 'application/json');
    const wipe = $(v, '#wipe');
    wipe.onclick = async () => {
      if (!wipe.classList.contains('armed')) {
        wipe.classList.add('armed');
        wipe.textContent = '再按一次確認刪除全部（無法復原）';
        return;
      }
      await db.deleteAll();
      toast('已刪除全部紀錄');
      await render();
    };
  };
  void render();
}
