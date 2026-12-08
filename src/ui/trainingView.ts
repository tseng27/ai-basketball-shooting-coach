import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { app } from '../app';
import { navigate } from '../router';
import { CameraError, CameraManager, RESOLUTIONS, type CameraInfo } from '../camera/cameraManager';
import { ScreenWakeLock, type WakeLockStatus } from '../device/wakeLock';
import { SkeletonRenderer } from '../pose/skeletonRenderer';
import { computeAngles, pickSide, type BodyAngles, type JointAngle } from '../pose/angles';
import { evaluateDetection, ImageQualityMeter, type DetectionStatus, type ImageQuality } from '../pose/frameStatus';
import { ShotDetector, STATE_LABELS, type ShotEvent, type ShotState } from '../analysis/shotDetector';
import { computeBaseline, evaluateShot, MIN_BASELINE_SHOTS, type Baseline } from '../coach/coachRules';
import * as db from '../data/trainingDatabase';
import type { Facing, ResolutionKey } from '../settings';
import { el, $, toast } from './dom';

const NO_PERSON_MS = 700; // 連續這麼久沒有人體才提醒，避免單格誤判閃爍
const RES_ORDER: ResolutionKey[] = ['1080p', '720p', '480p'];

export function renderTraining(root: HTMLElement, params: URLSearchParams) {
  const s = app.settings;
  const drill = (params.get('drill') ?? 'free') as db.DrillType;
  const spot = params.get('spot');
  const fromFile = params.get('source') === 'file';
  const target = db.DRILLS[drill]?.target ?? null;
  const v = el('main', { class: 'screen training' }, `
    <div class="topbar">
      <button class="pill danger" id="end">■ 結束</button>
      <div class="chips">
        <span class="chip" id="c-det">偵測：—</span>
        <span class="chip" id="c-shot">投籃：—</span>
        <span class="chip" id="c-fps">— FPS</span>
        <span class="chip" id="c-img">影像：—</span>
        <span class="chip" id="c-wake">螢幕：—</span>
      </div>
    </div>
    <div class="stage-wrap" id="wrap">
      <div class="stage" id="stage" data-detection="none" data-frames="0" data-shots="0">
        <video id="video" muted playsinline autoplay></video>
        <canvas id="overlay"></canvas>
        <div class="banner hidden" id="banner" role="alert"></div>
        <div class="counter" id="counter">0${target ? ` / ${target}` : ''}</div>
      </div>
      <div class="overlay-msg" id="loading"><div class="spinner"></div><p id="loading-text">準備中…</p></div>
    </div>
    <section class="panel">
      <div class="shot-card hidden" id="last">
        <div class="shot-head"><b id="last-title">第 1 球</b><span class="score" id="last-score">—</span></div>
        <ul class="tips" id="last-tips"></ul>
        <div class="mark">
          <button class="pill" id="m-made">✓ 進</button>
          <button class="pill" id="m-miss">✗ 沒進</button>
          <button class="pill" id="m-star" title="標記為好球，作為個人基準">☆ 好球</button>
        </div>
      </div>
      <div class="angles">
        <div class="angle" id="a-elbow"><span class="n">手肘</span><b>—</b><i></i></div>
        <div class="angle" id="a-knee"><span class="n">膝蓋</span><b>—</b><i></i></div>
        <div class="angle" id="a-shoulder"><span class="n">肩膀</span><b>—</b><i></i></div>
      </div>
      <div class="hint" id="hint">即時提示：等待辨識…</div>
      <div class="controls">
        <button class="pill" id="pause">⏸ 暫停</button>
        <button class="pill" id="flip">🔄 鏡頭</button>
        <select class="pill" id="res" aria-label="解析度">
          ${Object.keys(RESOLUTIONS).map((k) => `<option value="${k}" ${k === s.resolution ? 'selected' : ''}>${k}</option>`).join('')}
        </select>
        <button class="pill" id="voice"></button>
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
  const detector = new ShotDetector();
  const voice = app.voice;
  voice.enabled = s.voiceEnabled;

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
  let shotState: ShotState = 'idle';
  let sessionId: number | null = null;
  let shotIndex = 0;
  let lastShotId: number | null = null;
  let baseline: Baseline | null = null;
  let finished = false;
  let saving: Promise<unknown> = Promise.resolve();
  let injected = false; // 測試注入模式

  const sourceActive = () => (fromFile ? !!video.src && !video.ended : camera.active);

  const showLoading = (text: string | null) => {
    loading.classList.toggle('hidden', text === null);
    if (text) {
      if (!loading.querySelector('#loading-text')) loading.innerHTML = '<div class="spinner"></div><p id="loading-text"></p>';
      $(loading, '#loading-text').textContent = text;
    }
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

  const renderVoiceBtn = () => ($(v, '#voice').textContent = voice.enabled ? '🔊 語音開' : '🔇 語音關');
  renderVoiceBtn();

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
        `${db.DRILLS[drill].name}${spot ? `（${spot}）` : ''}・相機：${camInfo.width}×${camInfo.height}${camInfo.frameRate ? ` @${Math.round(camInfo.frameRate)}fps` : ''}・${facingText}` +
        `・AI：${app.engine.delegate ?? '—'}`;
      $(v, '#flip').toggleAttribute('disabled', camInfo.deviceCount < 2);
      showLoading(null);
    } catch (e) {
      const msg = e instanceof CameraError ? e.message : `攝影機啟動失敗：${(e as Error).message}`;
      showError(msg);
    }
  }

  function pickFile(): Promise<void> {
    return new Promise((resolve) => {
      loading.classList.remove('hidden');
      loading.innerHTML = `<p>選擇一段從<b>側面</b>拍攝的投籃影片（手機相簿或檔案）</p>
        <label class="big filepick">選擇影片<input type="file" accept="video/*" id="fileinput" hidden></label>
        <p class="tip">影片會在這支手機上分析，不會上傳。</p>`;
      const input = $(loading, '#fileinput') as HTMLInputElement;
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f) return;
        video.srcObject = null;
        video.src = URL.createObjectURL(f);
        video.loop = false;
        video.muted = true;
        await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
        fit();
        $(v, '#caminfo').textContent = `影片檔：${f.name}・${video.videoWidth}×${video.videoHeight}・AI：${app.engine.delegate ?? '—'}`;
        ['#flip', '#res'].forEach((id) => $(v, id).setAttribute('disabled', ''));
        showLoading(null);
        await video.play().catch(() => undefined);
        resolve();
      };
    });
  }

  function showError(msg: string) {
    loading.classList.remove('hidden');
    loading.innerHTML = `<p class="err">${msg}</p><button class="big" id="retry">重新嘗試</button>`;
    $(loading, '#retry').onclick = () => void startCamera();
  }

  camera.onEnded = () => {
    if (alive && !fromFile) showError('攝影機已中斷（可能被其他 App 佔用或切到背景）。');
  };
  video.addEventListener('ended', () => {
    if (fromFile && alive) toast('影片分析完成，按「結束」查看結果', 5000);
  });

  // ===== 投籃事件 → 分析 → 語音 → 存檔 =====
  detector.onStateChange = (st) => (shotState = st);
  detector.onShot = (e) => void handleShot(e);

  let sessionPromise: Promise<number> | null = null;
  function ensureSession(): Promise<number> {
    if (!sessionPromise) sessionPromise = db.createSession(drill, spot).then((id) => (sessionId = id));
    return sessionPromise;
  }

  async function handleShot(e: ShotEvent) {
    if (finished) return;
    shotIndex++;
    const idx = shotIndex;
    const ev = evaluateShot(e.metrics, baseline);
    const usedBaseline = ev.metrics.some((m) => m.basis === 'personal');
    voice.coachShot(ev.tips, usedBaseline);
    showLastShot(idx, ev.score, ev.tips);
    // 依序寫入資料庫，避免連續投籃時互相覆蓋
    const p = saving.then(async () => {
      const sid = await ensureSession();
      lastShotId = await db.addShot({
        sessionId: sid, index: idx, at: Date.now(), side: e.side, phases: e.phases, metrics: e.metrics,
        evaluations: ev.metrics, score: ev.score, tips: ev.tips, usedBaseline, made: null, starred: false,
        video: { clipId: null, status: 'not-recorded' }, frames: e.frames,
      });
      stage.dataset.saved = String(idx);
    });
    saving = p.catch((err) => toast(`紀錄儲存失敗：${(err as Error).message}`));
    await saving;
    if (target && idx >= target) {
      finished = true;
      voice.say('drill_done');
      toast(`測驗完成：${target} 球。可以標記最後一球是否命中，再按「結束」看結果`, 6000);
      paused = true;
      $(v, '#pause').textContent = '已完成';
      $(v, '#pause').setAttribute('disabled', '');
    }
  }

  function showLastShot(idx: number, score: number | null, tips: { kind: string; text: string; evidence: string }[]) {
    $(v, '#last').classList.remove('hidden');
    $(v, '#last-title').textContent = `第 ${idx} 球`;
    $(v, '#last-score').textContent = score === null ? '資料不足' : `${score} 分`;
    $(v, '#last-tips').innerHTML = tips.length
      ? tips.map((t) => `<li class="${t.kind}"><b>${t.kind === 'good' ? '👍 ' : '🎯 '}${t.text}</b><small>${t.evidence}</small></li>`).join('')
      : '<li><small>這球可用的關節數據不足，沒有給建議</small></li>';
    $(v, '#counter').textContent = `${idx}${target ? ` / ${target}` : ''}`;
    stage.dataset.shots = String(idx);
    $(v, '#m-made').classList.remove('on');
    $(v, '#m-miss').classList.remove('on');
    $(v, '#m-star').classList.remove('on');
    $(v, '#m-star').textContent = '☆ 好球';
  }

  const mark = async (patch: Partial<db.ShotRecord>, btn: string) => {
    await saving;
    if (lastShotId === null) return;
    await db.updateShot(lastShotId, patch);
    if ('made' in patch) {
      $(v, '#m-made').classList.toggle('on', patch.made === true);
      $(v, '#m-miss').classList.toggle('on', patch.made === false);
    } else {
      $(v, btn).classList.toggle('on', !!patch.starred);
      $(v, btn).textContent = patch.starred ? '★ 好球' : '☆ 好球';
    }
  };
  $(v, '#m-made').onclick = () => void mark({ made: true }, '#m-made');
  $(v, '#m-miss').onclick = () => void mark({ made: false }, '#m-miss');
  $(v, '#m-star').onclick = () => void mark({ starred: !$(v, '#m-star').classList.contains('on') }, '#m-star');

  /** 單一影格的處理：辨識結果 → 角度 → 狀態 → 投籃偵測 */
  function handlePose(lm: NormalizedLandmark[] | null, w: number, h: number, now: number) {
    frames++;
    if (lm) {
      lastSeen = now;
      const side = pickSide(lm, app.settings.shootingHand);
      angles = computeAngles(lm, side, w, h);
      det = evaluateDetection(lm, side);
      renderer.draw(lm, angles);
      detector.push({ t: now, lm, side, width: w, height: h }, now);
    } else {
      det = { state: 'no-person', missing: [] };
      angles = null;
      renderer.clear();
      detector.push(null, now);
      if (now - lastSeen > 3000 && frames > 30) voice.personLost();
    }
  }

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
    const cs = $(v, '#c-shot');
    cs.textContent = `投籃：${STATE_LABELS[shotState]}`;
    cs.className = `chip ${shotState === 'idle' ? '' : 'ok'}`;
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
    const sideText = angles ? (angles.side === 'right' ? '右' : '左') : '';
    $(v, '#a-elbow .n').textContent = `${sideText}手肘`;
    $(v, '#a-knee .n').textContent = `${sideText}膝蓋`;
    $(v, '#a-shoulder .n').textContent = `${sideText}肩膀`;

    let hint = '';
    if (finished) hint = '測驗完成，按「結束」查看分析';
    else if (paused) hint = '分析已暫停';
    else if (det.state === 'no-person' && now - lastSeen > NO_PERSON_MS) hint = '請站進畫面中，讓全身入鏡';
    else if (det.state === 'partial') hint = `以下部位不清楚或超出畫面：${det.missing.join('、')}。請調整距離或鏡頭角度。`;
    else if (img && img.verdict !== 'good') hint = img.verdict === 'dark' ? '畫面太暗，請面向光源或換到明亮處' : img.verdict === 'bright' ? '逆光或過曝，請避免鏡頭正對太陽' : '畫面對比不足，請確認鏡頭乾淨';
    else if (det.state === 'ok') hint = baseline ? '辨識正常，使用你的個人基準評估' : `辨識正常，可以開始投籃（標記 ${MIN_BASELINE_SHOTS} 球好球後會建立個人基準）`;
    $(v, '#hint').textContent = `即時提示：${hint}`;

    const showBanner = !paused && det.state === 'no-person' && now - lastSeen > NO_PERSON_MS && frames > 0;
    banner.textContent = '⚠ 未偵測到人體，請回到畫面中';
    banner.classList.toggle('hidden', !showBanner);
    stage.dataset.detection = det.state;
    stage.dataset.frames = String(frames);
    stage.dataset.shotState = shotState;
    stage.dataset.angles = angles ? JSON.stringify({ e: angles.elbow.degrees, k: angles.knee.degrees, s: angles.shoulder.degrees }) : '';
  }

  async function maybeAutoDowngrade(now: number) {
    if (fromFile || !app.settings.autoAdjustResolution || frames < 60) return;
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
    if (!paused && !injected && sourceActive() && app.engine.ready && video.readyState >= 2) {
      const f = app.engine.detect(video);
      if (f) {
        fpsCount++;
        inferSum += f.inferenceMs;
        inferN++;
        renderer.resize(video.videoWidth, video.videoHeight);
        handlePose(f.landmarks, video.videoWidth, video.videoHeight, now);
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
    if (hasRvfc && !paused && sourceActive() && !injected) video.requestVideoFrameCallback(() => onFrame());
    else requestAnimationFrame(() => onFrame());
  }

  // 自動化測試用：注入預先產生的骨架序列，驗證「偵測→分析→語音→存檔」流程（只在網址含 ?e2e 時啟用）
  if (location.search.includes('e2e')) {
    (window as unknown as Record<string, unknown>).__coachTest = {
      inject(seq: { t: number; lm: NormalizedLandmark[] | null }[], w: number, h: number) {
        injected = true;
        const t0 = performance.now();
        for (const f of seq) handlePose(f.lm, w, h, t0 + f.t);
      },
      voiceLog: () => voice.log,
    };
  }

  $(v, '#end').onclick = async () => {
    finished = true;
    voice.stop();
    await saving;
    if (sessionId !== null) {
      await db.endSession(sessionId);
      navigate('session', { id: sessionId });
    } else navigate('home');
  };
  $(v, '#pause').onclick = () => {
    paused = !paused;
    $(v, '#pause').textContent = paused ? '▶ 繼續' : '⏸ 暫停';
    if (paused) {
      renderer.clear();
      detector.reset();
      if (fromFile) video.pause();
    } else if (fromFile) void video.play();
  };
  $(v, '#flip').onclick = async () => {
    facing = facing === 'environment' ? 'user' : 'environment';
    await startCamera();
  };
  $(v, '#res').onchange = async (e) => {
    resolution = (e.target as HTMLSelectElement).value as ResolutionKey;
    await startCamera();
  };
  $(v, '#voice').onclick = async () => {
    voice.enabled = !voice.enabled;
    app.updateSettings({ voiceEnabled: voice.enabled });
    if (voice.enabled) await voice.unlock();
    renderVoiceBtn();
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
    // 個人基準：使用者標記的好球（中位數）
    const starred = await db.getStarredShots();
    if (starred.length >= MIN_BASELINE_SHOTS) baseline = computeBaseline(starred.map((x) => x.metrics));
    const vp = await voice.preload();
    if (vp.failed.length) toast(`有 ${vp.failed.length} 個語音檔無法載入`);
    if (fromFile) await pickFile();
    else {
      await wake.acquire();
      await startCamera();
    }
    voice.say('session_start');
    schedule();
  })();

  const onVis = () => {
    if (document.visibilityState === 'visible' && alive && !fromFile && !camera.active && camInfo) void startCamera();
  };
  document.addEventListener('visibilitychange', onVis);

  return () => {
    alive = false;
    ro.disconnect();
    document.removeEventListener('visibilitychange', onVis);
    camera.onEnded = null;
    camera.stop();
    if (video.src) URL.revokeObjectURL(video.src);
    voice.stop();
    void wake.release();
    if (sessionId !== null && !finished) void db.endSession(sessionId);
  };
}
