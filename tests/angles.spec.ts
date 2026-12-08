import { test, expect } from '@playwright/test';
import { angleAt } from '../src/pose/angles';

const p = (x: number, y: number) => ({ x, y, z: 0, visibility: 1 });

test('三點夾角：直角、平角與長寬比校正', () => {
  expect(angleAt(p(0, 0), p(0, 1), p(1, 1), 100, 100)).toBeCloseTo(90, 5);
  expect(angleAt(p(0, 0.5), p(0.5, 0.5), p(1, 0.5), 100, 100)).toBeCloseTo(180, 5);
  // 正規化座標在 16:9 畫面中，(0.1,0)-(0,0)-(0,0.1) 實際上仍是 90°，但兩邊長度不同
  expect(angleAt(p(0.1, 0), p(0, 0), p(0, 0.1), 1280, 720)).toBeCloseTo(90, 5);
  // 正規化座標的 45° 對角線，在 16:9 畫面實際角度 = atan(720/1280)
  const deg = angleAt(p(1, 0), p(0, 0), p(1, 1), 1280, 720);
  expect(deg).toBeCloseTo((Math.atan(720 / 1280) * 180) / Math.PI, 5);
});
