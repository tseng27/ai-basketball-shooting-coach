import { app } from '../app';
import { navigate } from '../router';
import { DRILLS, SPOTS, type DrillType } from '../data/trainingDatabase';
import { el, $ } from './dom';

export function renderTrainPicker(root: HTMLElement) {
  const v = el('main', { class: 'screen page' }, `
    <header class="page-head"><button class="back" id="back">‹ 返回</button><h1>選擇訓練項目</h1></header>
    ${(Object.keys(DRILLS) as DrillType[]).map((k) => `
      <button class="big drill" data-drill="${k}"><span>${DRILLS[k].name}</span><small>${DRILLS[k].desc}</small></button>`).join('')}
    <label class="spot">定點位置（定點測驗用）
      <select id="spot">${SPOTS.map((s) => `<option>${s}</option>`).join('')}</select>
    </label>
    <button class="big" id="file">🎞 分析手機裡的投籃影片</button>
    <p class="tip">系統只分析人體動作，不會判斷球有沒有進。每球結束後可以自己按「進／沒進」，測驗才有命中率。</p>
  `);
  root.appendChild(v);
  $(v, '#back').onclick = () => navigate('home');
  // 在點擊當下解鎖音訊（iOS 規定必須由使用者操作觸發）
  const go = (params: Record<string, string>) => {
    void app.voice.unlock();
    navigate('training', params);
  };
  v.querySelectorAll<HTMLButtonElement>('[data-drill]').forEach((b) => {
    b.onclick = () => {
      const drill = b.dataset.drill as DrillType;
      go(drill === 'spot10' ? { drill, spot: ($(v, '#spot') as HTMLSelectElement).value } : drill === 'ft10' ? { drill, spot: '罰球線' } : { drill });
    };
  });
  $(v, '#file').onclick = () => go({ drill: 'free', source: 'file' });
}
