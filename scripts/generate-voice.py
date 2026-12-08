"""產生語音教練音訊檔（開發時執行一次，輸出檔案隨 App 部署並離線快取）

用法：python3 scripts/generate-voice.py <piper 中文模型 .onnx 路徑>
需要：pip install piper-tts opencc-python-reimplemented、ffmpeg
模型：vits-piper-zh_CN-huayan-medium（https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models）
也可以把 public/audio/ 內的檔案換成自己錄的聲音（檔名相同、mp3 格式）。
"""
import json, subprocess, sys, tempfile, wave
from pathlib import Path
from piper import PiperVoice
try:
    from opencc import OpenCC  # 模型以簡體訓練，合成前轉簡體以確保發音正確（畫面文字仍為繁體）
    to_simplified = OpenCC('t2s').convert
except ImportError:
    to_simplified = lambda s: s

root = Path(__file__).resolve().parent.parent
lines = json.loads((root / 'scripts/voice-lines.json').read_text(encoding='utf-8'))
out = root / 'public/audio'
out.mkdir(parents=True, exist_ok=True)
voice = PiperVoice.load(sys.argv[1])
for key, text in lines.items():
    with tempfile.NamedTemporaryFile(suffix='.wav') as tmp:
        with wave.open(tmp.name, 'wb') as w:
            voice.synthesize_wav(to_simplified(text), w)
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', tmp.name, '-ac', '1', '-ar', '22050',
                        '-codec:a', 'libmp3lame', '-b:a', '48k', str(out / f'{key}.mp3')], check=True)
    print(key, text)
