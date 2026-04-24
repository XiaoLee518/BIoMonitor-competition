// RPM Detection — 滾動自相關法 (v12.5.7)
// 與 baseline 計算完全相同的去趨勢 ACF，每 UPDATE_INTERVAL_S 秒更新一次
// 不受訊號幅度大小影響，適用於靜息呼吸幅度 <2% 的導電橡皮筋感測器

const _rrDet = {
  buf: [],               // 最近 WINDOW_S 秒的 resp raw 值（20Hz）
  WINDOW_S: 15,          // ACF 計算窗口（15 秒 = 300 樣本）
  RATE: 20,              // 取樣率 Hz
  UPDATE_INTERVAL_S: 5,  // 每 5 秒重算一次 RPM
  lastUpdateMs: 0,
  lastBPM: 0,            // 最近一次計算結果（對外介面）
};

function rrDetectPush(t, rawResp) {
  // 1. 維護滾動緩衝
  _rrDet.buf.push(rawResp);
  const maxBuf = _rrDet.WINDOW_S * _rrDet.RATE;
  if (_rrDet.buf.length > maxBuf) _rrDet.buf.shift();

  // 2. 每 UPDATE_INTERVAL_S 秒用 ACF 重算
  const now = performance.now();
  const minSamples = 6 * _rrDet.RATE;  // 至少需要 6 秒資料
  if (_rrDet.buf.length >= minSamples &&
      (now - _rrDet.lastUpdateMs) >= _rrDet.UPDATE_INTERVAL_S * 1000) {
    _rrDet.lastUpdateMs = now;
    _rrDet.lastBPM = _acfRPM(_rrDet.buf) || _rrDet.lastBPM;
  }

  // 3. 超過 20 秒無更新 → 清零
  if (_rrDet.lastUpdateMs > 0 && (now - _rrDet.lastUpdateMs) > 20000) {
    _rrDet.lastBPM = 0;
  }

  return _rrDet.lastBPM;
}

function rrDetectReset() {
  _rrDet.buf = [];
  _rrDet.lastUpdateMs = 0;
  _rrDet.lastBPM = 0;
}

// 去趨勢自相關 RPM 計算（與 _computeRpmFromRespBuf 完全相同邏輯）
// 搜尋範圍：6–40 RPM（lag 30–200 @ 20Hz）
// 優先匹配生理範圍 8–25 RPM（lag 48–150）
function _acfRPM(arr) {
  const N = arr.length;
  if (N < 120) return null;

  // 線性去趨勢
  const mean = arr.reduce((a, b) => a + b, 0) / N;
  const xm   = (N - 1) / 2;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < N; i++) { const d = i - xm; sxy += d * (arr[i] - mean); sxx += d * d; }
  const slope = sxy / sxx, intercept = mean - slope * xm;
  const sig = arr.map((v, i) => v - (slope * i + intercept));

  const variance = sig.reduce((s, v) => s + v * v, 0);
  if (variance < 1e-9) return null;

  const findBest = (lagMin, lagMax) => {
    let bestLag = 0, bestAcf = -Infinity;
    for (let lag = lagMin; lag <= lagMax; lag++) {
      let s = 0;
      for (let i = 0; i < N - lag; i++) s += sig[i] * sig[i + lag];
      const acf = s / variance;
      if (acf > bestAcf) { bestAcf = acf; bestLag = lag; }
    }
    return { bestLag, bestAcf };
  };

  // 優先：8–25 RPM 生理範圍
  let { bestLag, bestAcf } = findBest(48, 150);

  // 品質不足時放寬至 6–40 RPM
  if (bestAcf < 0.05) {
    const wide = findBest(30, 200);
    bestLag = wide.bestLag; bestAcf = wide.bestAcf;
  }

  if (bestAcf < 0.05) return null;

  const rpm = 60 / (bestLag / _rrDet.RATE);
  return (rpm >= 6 && rpm <= 40) ? +rpm.toFixed(1) : null;
}
