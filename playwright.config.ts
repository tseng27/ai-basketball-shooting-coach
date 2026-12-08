import { defineConfig } from '@playwright/test';

// 用真人照片做成的 Y4M 影片當作「假攝影機」輸入（Chrome 內建功能），
// 讓 AI 真的對影像做推論；影片前 4 秒有人、後 2 秒無人，循環播放。
const FAKE_VIDEO = process.env.FAKE_VIDEO ?? 'tests/fixtures/person_then_empty.y4m';

export default defineConfig({
  testDir: 'tests',
  timeout: 180_000,
  workers: 1,
  reporter: [['list']],
  use: {
    channel: 'chrome',
    permissions: ['camera'],
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-video-capture=${FAKE_VIDEO}`,
      ],
    },
  },
});
