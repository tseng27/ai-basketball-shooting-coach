import { navigate } from '../router';
import { el, $ } from './dom';

export function renderHistory(root: HTMLElement) {
  const v = el('main', { class: 'screen page' }, `
    <header class="page-head"><button class="back" id="back">‹ 返回</button><h1>歷史紀錄</h1></header>
    <div class="notice">
      <p><b>尚未開放。</b></p>
      <p>訓練紀錄（IndexedDB 儲存、查詢、刪除、匯出）排在<b>第四階段</b>開發；投籃事件辨識與影片錄製分別在第二、三階段。</p>
      <p>目前沒有任何訓練資料，本頁不顯示示範或假資料。</p>
    </div>
  `);
  root.appendChild(v);
  $(v, '#back').onclick = () => navigate('home');
}
