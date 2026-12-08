import { app } from '../app';
import { navigate } from '../router';
import { RESOLUTIONS } from '../camera/cameraManager';
import { el, $, toast } from './dom';

export function renderSettings(root: HTMLElement) {
  const s = app.settings;
  const opt = (val: string, label: string, cur: string) =>
    `<option value="${val}" ${val === cur ? 'selected' : ''}>${label}</option>`;
  const v = el('main', { class: 'screen page' }, `
    <header class="page-head"><button class="back" id="back">‹ 返回</button><h1>設定</h1></header>
    <form class="settings" id="f">
      <label>攝影機解析度
        <select name="resolution">${Object.entries(RESOLUTIONS).map(([k, r]) => opt(k, r.label, s.resolution)).join('')}</select>
      </label>
      <label class="check"><input type="checkbox" name="autoAdjustResolution" ${s.autoAdjustResolution ? 'checked' : ''}/> 效能不足時自動降低解析度</label>
      <label>預設鏡頭
        <select name="defaultFacing">${opt('environment', '後置鏡頭（建議）', s.defaultFacing)}${opt('user', '前置鏡頭', s.defaultFacing)}</select>
      </label>
      <label>投籃手（分析哪一側）
        <select name="shootingHand">${opt('auto', '自動（選靠近鏡頭的一側）', s.shootingHand)}${opt('right', '右手', s.shootingHand)}${opt('left', '左手', s.shootingHand)}</select>
      </label>
      <label>AI 運算方式
        <select name="delegate">${opt('auto', '自動（優先 GPU）', s.delegate)}${opt('GPU', 'GPU', s.delegate)}${opt('CPU', 'CPU（相容性最好）', s.delegate)}</select>
      </label>
 <label class="check"><input type="checkbox" name="voiceEnabled" ${s.voiceEnabled ? 'checked' : ''}/> 語音教練提示</label>
      <label class="check"><input type="checkbox" name="showConfidence" ${s.showConfidence ? 'checked' : ''}/> 在骨架上顯示關鍵點信心度</label>
    </form>
    <p class="tip">更改「AI 運算方式」後需重新開啟 App 才會生效。</p>
  `);
  root.appendChild(v);
  $(v, '#back').onclick = () => navigate('home');
  const form = $(v, '#f') as HTMLFormElement;
  form.onchange = (e) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    const value = t instanceof HTMLInputElement && t.type === 'checkbox' ? t.checked : t.value;
    app.updateSettings({ [t.name]: value } as never);
    toast('已儲存');
  };
}
