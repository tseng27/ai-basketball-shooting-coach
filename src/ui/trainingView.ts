import { app } from '../app';
import { navigate } from '../router';
import { CameraError, CameraManager, RESOLUTIONS, type CameraInfo } from '../camera/cameraManager';
import { ScreenWakeLock, type WakeLockStatus } from '../device/wakeLock';
import { SkeletonRenderer } from '../pose/skeletonRenderer';
import { computeAngles, pickSide, type BodyAngles, type JointAngle } from '../pose/angles';
import { evaluateDetection, ImageQualityMeter, type DetectionStatus, type ImageQuality } from '../pose/frameStatus';
import type { Facing, ResolutionKey } from '../settings';
import { el, $, toast } from './dom';

const NO_PERSON_MS = 700; // 連續這麼久沒有人體才提醒，避免單格誤判閃爍
const RES_ORDER: ResolutionKey[] = ['1080p', '720p', '480p'];

export function renderTraining(root: HTMLElement) {
  const s = app.settings;
  const v = el('main', { class: 'screen training' }, `
    <div class="topbar">
      <button class="pill danger" id="end">■ 結束訓練</button>
      <div class="chips">
        <span class="chip" id="c-det">偵測：—</span>
        <span class="chip" id="c-fps">— FPS</span>
        <span class="chip" id="c-img">影像：—</span>
        <span class="chip" id="c-wake">螢幕：—</span>
      </div>
    </div>
    <div class="stage-wrap" id="wrap">
      <div class="stage" id="stage" data-detection="none" data-frames="0">
        <video id="video" muted playsinline autoplay></video>
        <canvas id="overlay"></canvas>
        <div class="banner hidden" id="banner" role="alert"></div>
      </div>
      <div class="overlay-msg" id="loading"><div class="spinner"></div><p id="loading-text">準備中…</p></div>
    </div>
    <section class="panel">
      <div class="angles">
        <div class="angle" id="a-elbow"><span class="n">手肘</span><b>—</b><i></i></div>
        <div class="angle" id="a-knee"><span class="n">膝蓋</span><b>—</b><i></i></div>
        <div class="angle" id="a-shoulder"><span class="n">肩膀</span><b>—</b><i></i></div>
      </div>
      <div class="hint" id="hint">即時提示：等待辨識…</div>
      <div class="controls">
        <button class="pill" id="pause">⏸ 暫停</button>
        <button class="pill" id="flip">🔄 切換鏡頭</button>
        <select class="pill" id="res" aria-label="解析度">
          ${Object.entries(RESOLUTIONS).map(([k]) => `<option value="${k}" ${k === s.resolution ? 'selected' : ''}>${k}</option>`).join('')}
        </select>
        <button class="pill" id="voice" disabled title="語音教練於第四階段加入">🔈 語音（第四階段）</button>
      </div>
      <div class="caminfo" id="caminfo"></div>
    </section>
  `);
  root.appendChild(v);

  const video = $(v, '#video') as HTMLVideoElement;
  const canvas = $(v, '#overlay') as HTMLCanvasElement;
  const stage = $(v, '#stage');
  const wrap = $(v, '#wrap');
  const banner = $(v, '#banner');
  const loading = $(v, '#loading');
  const camera = new CameraManager(video);
  const renderer = new SkeletonRenderer(canvas);
  renderer.showConfidence = s.showConfidence;
  const quality = new ImageQualityMeter();
  const wake = new ScreenWakeLock();

  let alive = true;
  let paused = false;
  let facing: Facing = s.defaultFacing;
  let resolution: ResolutionKey = s.resolution;
  let camInfo: CameraInfo | null = null;
  let lastSeen = 0;
  let frames = 0;
  let fpsCount = 0, fpsT0 = performance.now(), fps = 0;
  let inferSum = 0, inferN = 0, inferAvg = 0;
  let lowFpsSince = 0;
  let lastUi = 0;
  let lastQualityT = 0;
  let img: ImageQuality | null = null;
  let angles: BodyAngles | null = null;
  let det: DetectionStatus = { state: 'no-person', missing: [] };

  const showLoading = (text: string | null) => {
    loading.classList.toggle('hidden', text === null);
    if (text) $(v, '#loading-text').textContent = text;
  };

  /** 依容器大小算出影片顯示區域，讓 Canvas 骨架與影片像素完全對齊（直立／橫向皆可） */
  const fit = () => {
    const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
    const W = wrap.clientWidth, H = wrap.clientHeight;
    const scale = Math.min(W / vw, H / vh);
    stage.style.width = `${Math.floor(vw * scale)}px`;
    stage.style.height = `${Math.floor(vh * scale)}px`;
  };
  const ro = new ResizeObserver(fit);
  ro.observe(wrap);
  video.addEventListener('resize', fit);

  wake.onChange = (st: WakeLockStatus) => {
    const c = $(v, '#c-wake');
    const map: Record<WakeLockStatus, [string, string]> = {
      active: ['螢幕：保持常亮', 'ok'],
      released: ['螢幕：可能休眠', 'warn'],
      unsupported: ['螢幕：不支援常亮', 'warn'],
      error: ['螢幕：常亮失敗', 'warn'],
    };
    c.textContent = map[st][0];
    c.className = `chip ${map[st][1]}`;
    if (st === 'unsupported' || st === 'error')
      toast('此裝置無法自動保持螢幕常亮，請到系統設定把「自動鎖定」暫時設為「永不」。', 6000);
  };

  async function startCamera() {
    showLoading('啟動攝影機…');
    try {
      camInfo = await camera.start(facing, resolution);
      const mirrored = camInfo.facing === 'user';
      stage.classList.toggle('mirrored', mirrored);
      renderer.mirrored = mirrored;
      fit();
      const facingText = camInfo.facing === 'environment' ? '後鏡頭' : camInfo.facing === 'user' ? '前鏡頭' : '鏡頭';
      $(v, '#caminfo').textContent =
        `相機：${camInfo.width}×${camInfo.height}${camInfo.frameRate ? ` @${Math.round(camInfo.frameRate)}fps` : ''}・${facingText}` +
        `・共 ${camInfo.deviceCount} 個鏡頭・AI：${app.engine.delegate ?? '—'}`;
      $(v, '#flip').toggleAttribute('disabled', camInfo.deviceCount < 2);
      showLoading(null);
    } catch (e) {
      const msg = e instanceof CameraError ? e.message : `攝影機啟動失敗：${(e as Error).message}`;
      showLoading(null);
      showError(msg);
    }
  }

  function showError(msg: string) {
    loading.classList.remove('hidden');
    loading.innerHTML = `<p class="err">${msg}</p><button class="big" id="retry">重新嘗試</button>`;
    $(loading, '#retry').onclick = () => {
      loading.innerHTML = '<div class="spinner"></div><p id="loading-text"></p>';
      void startCamera();
    };
  }

  camera.onEnded = () => {
    if (alive) showError('攝影機已中斷（可能被其他 App 佔用或切到背景）。');
  };

  const angleBox = (id: string, a: JointAngle | undefined) => {
    const box = $(v, id);
    const b = box.querySelector('b')!, i = box.querySelector('i')!;
    if (!a || a.degrees === null) {
      b.textContent = '—';
      i.textContent = a ? `信心度 ${Math.round(a.confidence * 100)}%（不足）` : '';
      box.classList.add('low');
    } else {
      b.textContent = `${Math.round(a.degrees)}°`;
      i.textContent = `信心度 ${Math.round(a.confidence * 100)}%`;
      box.classList.remove('low');
    }
  };

  function updateUi(now: number) {
    const cdet = $(v, '#c-det');
    const map = { ok: ['偵測：人體完整', 'ok'], partial: ['偵測：部分超出', 'warn'], 'no-person': ['偵測：無人體', 'bad'] } as const;
    cdet.textContent = paused ? '偵測：已暫停' : map[det.state][0];
    cdet.className = `chip ${paused ? '' : map[det.state][1]}`;
    $(v, '#c-fps').textContent = `${fps.toFixed(0)} FPS・${inferAvg.toFixed(0)}ms`;
    if (img) {
      const t = { good: ['影像：良好', 'ok'], dark: ['影像：過暗', 'warn'], bright: ['影像：過亮/逆光', 'warn'], flat: ['影像：對比不足', 'warn'] }[img.verdict];
      const c = $(v, '#c-img');
      c.textContent = t[0];
      c.className = `chip ${t[1]}`;
    }
    angleBox('#a-elbow', angles?.elbow);
    angleBox('#a-knee', angles?.knee);
    angleBox('#a-shoulder', angles?.shoulder);
    $(v, '#a-elbow .n').textContent = angles ? `${angles.side === 'right' ? '右' : '左'}手肘` : '手肘';
    $(v, '#a-knee .n').textContent = angles ? `${angles.side === 'right' ? '右' : '左'}膝蓋` : '膝蓋';
    $(v, '#a-shoulder .n').textContent = angles ? `${angles.side === 'right' ? '右' : '左'}肩膀` : '肩膀';

    // 只根據實際辨識結果給出拍攝/站位提示（動作改善建議於第四階段加入）
    let hint = '';
    if (paused) hint = '分析已暫停';
    else if (det.state === 'no-person' && now - lastSeen > NO_PERSON_MS) hint = '請站進畫面中，讓全身入鏡';
    else if (det.state === 'partial') hint = `以下部位不清楚或超出畫面：${det.missing.join('、')}。請調整距離或鏡頭角度。`;
    else if (img && img.verdict !== 'good') hint = img.verdict === 'dark' ? '畫面太暗，請面向光源或換到明亮處' : img.verdict === 'bright' ? '逆光或過曝，請避免鏡頭正對太陽' : '畫面對比不足，請確認鏡頭乾淨';
    else if (det.state === 'ok') hint = '人體辨識正常，可開始投籃（投籃偵測於第二階段加入）';
    $(v, '#hint').textContent = `即時提示：${hint}`;

    const showBanner = !paused && det.state === 'no-person' && now - lastSeen > NO_PERSON_MS && frames > 0;
    banner.textContent = '⚠ 未偵測到人體，請回到畫面中';
    banner.classList.toggle('hidden', !showBanner);
    stage.dataset.detection = det.state;
    stage.dataset.frames = String(frames);
    stage.dataset.angles = angles ? JSON.stringify({ e: angles.elbow.degrees, k: angles.knee.degrees, s: angles.shoulder.degrees }) : '';
  }

  async function maybeAutoDowngrade(now: number) {
    if (!app.settings.autoAdjustResolution || frames < 60) return;
    if (fps > 0 && fps < 10) {
      if (!lowFpsSince) lowFpsSince = now;
      if (now - lowFpsSince > 4000) {
        lowFpsSince = 0;
        const next = RES_ORDER[RES_ORDER.indexOf(resolution) + 1];
        if (next) {
          resolution = next;
          ($(v, '#res') as HTMLSelectElement).value = next;
          toast(`偵測速度偏低（${fps.toFixed(0)} FPS），已自動降為 ${next}`);
          await startCamera();
        }
      }
    } else lowFpsSince = 0;
  }

  function onFrame() {
    if (!alive) return;
    const now = performance.now();
    if (!paused && camera.active && app.engine.ready && video.readyState >= 2) {
      const f = app.engine.detect(video);
      if (f) {
        frames++;
        fpsCount++;
        inferSum += f.inferenceMs;
        inferN++;
        renderer.resize(video.videoWidth, video.videoHeight);
        if (f.landmarks) {
          lastSeen = now;
          const side = pickSide(f.landmarks, app.settings.shootingHand);
          angles = computeAngles(f.landmarks, side, video.videoWidth, video.videoHeight);
          det = evaluateDetection(f.landmarks, side);
          renderer.draw(f.landmarks, angles);
        } else {
          det = { state: 'no-person', missing: [] };
          angles = null;
          renderer.clear();
        }
      }
    }
    if (now - fpsT0 >= 1000) {
      fps = (fpsCount * 1000) / (now - fpsT0);
      inferAvg = inferN ? inferSum / inferN : 0;
      fpsCount = 0; inferSum = 0; inferN = 0; fpsT0 = now;
      void maybeAutoDowngrade(now);
    }
    if (now - lastQualityT > 1000) {
      lastQualityT = now;
      img = quality.measure(video);
    }
    if (now - lastUi > 150) {
      lastUi = now;
      updateUi(now);
    }
    schedule();
  }

  const hasRvfc = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
  function schedule() {
    if (!alive) return;
    if (hasRvfc && !paused && camera.active) video.requestVideoFrameCallback(() => onFrame());
    else requestAnimationFrame(() => onFrame());
  }

  $(v, '#end').onclick = () => navigate('home');
  $(v, '#pause').onclick = () => {
    paused = !paused;
    $(v, '#pause').textContent = paused ? '▶ 繼續' : '⏸ 暫停';
    if (paused) renderer.clear();
  };
  $(v, '#flip').onclick = async () => {
    facing = facing === 'environment' ? 'user' : 'environment';
    await startCamera();
  };
  $(v, '#res').onchange = async (e) => {
    resolution = (e.target as HTMLSelectElement).value as ResolutionKey;
    await startCamera();
  };

  (async () => {
    showLoading('載入 AI 模型…');
    const unsub = app.subscribe(() => {
      if (app.modelTest.status === 'loading') showLoading(app.modelTest.detail);
    });
    await app.loadModel();
    unsub();
    if (!alive) return;
    if (!app.engine.ready) {
      showError(`AI 模型載入失敗：${app.modelTest.detail}`);
      return;
    }
    await wake.acquire();
    await startCamera();
    schedule();
  })();

  const onVis = () => {
    if (document.visibilityState === 'visible' && alive && !camera.active && camInfo) void startCamera();
  };
  document.addEventListener('visibilitychange', onVis);

  return () => {
    alive = false;
    ro.disconnect();
    document.removeEventListener('visibilitychange', onVis);
    camera.onEnded = null;
    camera.stop();
    void wake.release();
  };
}
