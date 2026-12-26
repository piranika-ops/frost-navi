/**
 * 霜予測ナビ — 毎日18:00自動チェック＆メール通知（Google Apps Script）
 *
 * 【設定手順（初回のみ・約3分）】
 * 1. https://script.google.com/ を開き「新しいプロジェクト」を作成
 * 2. もとのコードを全部消して、このコード全体を貼り付けて保存（Ctrl+S / Cmd+S）
 * 3. 上の実行メニューで「testRunNow」を選んで「実行」（権限確認が出たら許可）→ テストメールが届けばOK！
 * 4. 続けて「setupDaily18Trigger」を選んで「実行」→ 毎日18:00ごろに自動で霜チェック＆メール送信されます。
 *
 * ※ 普段は「翌朝の霜確率が THRESHOLD_PROB（初期値40%）以上」のときだけメールを送ります。
 */

const CONFIG = {
  LOCATION_NAME: '岡山市東区中尾（車のフロントガラス）',
  LAT: 34.70195,
  LON: 134.024216,
  TO_EMAIL: '',           // 空欄なら実行したご自身のGmailへ自動送信します
  THRESHOLD_PROB: 40,     // 通知する霜確率のしきい値（%）
  SURFACE_BASE_DROP: 4.6, // 車のガラス: 4.6 / 畑・芝生: 4.5 / 橋: 4.3 / 市街: 1.6
  SURFACE_AMB_OFF: 0.0,   // 車のガラス: 0.0 / 畑・芝生: -0.3 / 橋: -0.5 / 市街: +1.0
  TERRAIN_OFFSET: 0.0,    // 住宅地: 0.0 / 郊外: -0.8 / 盆地・低地: -1.6 / 高台: +0.8
};

const MODEL_WEIGHTS = {
  jma_seamless: 0.45,
  ecmwf_ifs025: 0.35,
  gfs_seamless: 0.20,
};

/** 毎日18:00に自動実行されるメイン関数 */
function checkFrostAndNotify() {
  return runFrostCheck_(false);
}

/** 初回テスト用：確率に関わらず今夜の予測メールを1通送ります */
function testRunNow() {
  return runFrostCheck_(true);
}

/** 毎日18:00ごろの自動実行トリガーを登録する関数（1回だけ実行） */
function setupDaily18Trigger() {
  // 重複防止のため既存の同トリガーを削除
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(t => {
    if (t.getHandlerFunction() === 'checkFrostAndNotify') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('checkFrostAndNotify')
    .timeBased()
    .inTimezone('Asia/Tokyo')
    .atHour(18)
    .everyDays(1)
    .create();
  Logger.log('毎日18:00 JST の自動霜チェックを登録しました。');
}

/** トリガー解除用 */
function removeDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'checkFrostAndNotify') ScriptApp.deleteTrigger(t);
  });
  Logger.log('自動霜チェックを解除しました。');
}

// ===== 物理計算＆通知本体 =====
function runFrostCheck_(forceSend) {
  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${CONFIG.LAT}&longitude=${CONFIG.LON}` +
    '&hourly=temperature_2m,dew_point_2m,cloud_cover,cloud_cover_low,wind_speed_10m,precipitation' +
    '&models=jma_seamless,ecmwf_ifs025,gfs_seamless' +
    '&wind_speed_unit=ms&timezone=Asia%2FTokyo&forecast_days=3';

  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) {
    throw new Error('天気データ取得に失敗しました: HTTP ' + res.getResponseCode());
  }
  const data = JSON.parse(res.getContentText());
  const result = evaluateTomorrowFrost_(data);

  Logger.log(
    `${result.targetDate} 朝 / 霜確率: ${result.finalProb}% / 最低気温: ${result.minT.toFixed(1)}℃ / 推定ガラス温度: ${result.minTsfc.toFixed(1)}℃`
  );

  if (!forceSend && result.finalProb < CONFIG.THRESHOLD_PROB) {
    Logger.log(`しきい値（${CONFIG.THRESHOLD_PROB}%）未満のため通知をスキップしました。`);
    return result;
  }

  const to = CONFIG.TO_EMAIL || Session.getEffectiveUser().getEmail() || Session.getActiveUser().getEmail();
  const isFrost = result.finalProb >= CONFIG.THRESHOLD_PROB;
  const tag = forceSend && !isFrost ? '【テスト】' : '';
  const subject = isFrost
    ? `${tag}【霜注意】明朝（${result.targetDate}）霜の確率 ${result.finalProb}%｜${CONFIG.LOCATION_NAME}`
    : `${tag}【霜なし】明朝（${result.targetDate}）霜の確率 ${result.finalProb}%｜${CONFIG.LOCATION_NAME}`;

  const body = [
    `${CONFIG.LOCATION_NAME} の明朝（${result.targetDate}）の霜・凍結予測です。`,
    '',
    `■ 判定：${result.verdictText}（確率 ${result.finalProb}%）`,
    `■ 予想最低気温（地上2m）：${result.minT.toFixed(1)}℃`,
    `■ 推定対象物温度：${result.minTsfc.toFixed(1)}℃（最低気温より −${Math.max(0, result.minT - result.minTsfc).toFixed(1)}℃）`,
    `■ ピーク時刻目安：${result.peakHour} ごろ`,
    `■ 雲量 / 風速：雲量 ${Math.round(result.peakCC)}%（下層 ${Math.round(result.peakCL)}%） / 風 ${result.peakW.toFixed(1)} m/s`,
    `■ 夜間降水量：${result.rainNight.toFixed(1)} mm`,
    '',
    '■ 対策メモ',
    isFrost
      ? '・フロントガラスに凍結防止カバーを掛けるか、解氷スプレーをご準備ください。\n・熱湯をかけるとガラスが割れる恐れがあるため、ぬるま湯か解氷剤をお使いください。'
      : result.rainNight >= 0.5
        ? '・霜の心配はありませんが、雨で濡れる見込みです。朝の視界・ワイパーにご注意ください。'
        : '・明朝の霜取り・凍結カバーは不要の見込みです。',
    '',
    '--- 各気象モデル（00:00〜08:00 JST）---',
    ...result.modelLines,
    '',
    '※ Open-Meteo（気象庁JMA・欧州ECMWF・米国GFS）による自動計算です。',
  ].join('\n');

  MailApp.sendEmail(to, subject, body);
  Logger.log(`メール送信完了: ${to} / ${subject}`);
  return result;
}

function evaluateTomorrowFrost_(data) {
  const h = data.hourly;
  const times = h.time;
  const nowJst = new Date();
  const todayStr = Utilities.formatDate(nowJst, 'Asia/Tokyo', 'yyyy-MM-dd');
  const tomorrowStr = Utilities.formatDate(new Date(nowJst.getTime() + 24 * 3600 * 1000), 'Asia/Tokyo', 'yyyy-MM-dd');

  const eveStart = times.indexOf(`${todayStr}T18:00`);
  const morningStart = times.indexOf(`${tomorrowStr}T00:00`);
  if (morningStart < 0) throw new Error('翌朝の時間帯が見つかりません: ' + tomorrowStr);

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const sigmoid = x => 1 / (1 + Math.exp(-clamp(x, -20, 20)));
  const esWater = T => 6.1094 * Math.exp((17.625 * T) / (T + 243.04));
  const frostPoint = Td => {
    const e = Math.max(esWater(Td), 1e-4);
    const ln = Math.log(e / 6.1121);
    return (273.86 * ln) / (22.587 - ln);
  };
  const hourFactor = [0.93, 0.96, 0.98, 1.00, 1.00, 1.00, 1.00, 0.95, 0.72]; // 00..08

  let wSum = 0, ensMinT = 0, ensMinTsfc = 0, ensPeakProb = 0, ensRain = 0, ensPeakCC = 0, ensPeakCL = 0, ensPeakW = 0, ensPeakT = 0;
  let peakHourIdx = 5;
  const modelLines = [];
  const hourlyEnsProb = new Array(9).fill(0);

  Object.keys(MODEL_WEIGHTS).forEach(m => {
    const wt = MODEL_WEIGHTS[m];
    const tArr = h[`temperature_2m_${m}`];
    if (!tArr || tArr[morningStart] == null) return;
    const tdArr = h[`dew_point_2m_${m}`] || [];
    const ccArr = h[`cloud_cover_${m}`] || [];
    const clArr = h[`cloud_cover_low_${m}`] || [];
    const wArr = h[`wind_speed_10m_${m}`] || [];
    const pArr = h[`precipitation_${m}`] || [];

    let cumRain = 0;
    if (eveStart >= 0) {
      for (let i = eveStart; i < morningStart; i++) cumRain += pArr[i] || 0;
    }

    let minT = 99, minTsfc = 99, bestProb = 0, bestT = 0, bestCC = 0, bestCL = 0, bestW = 0, rainNight = 0;
    for (let k = 0; k < 9; k++) {
      const idx = morningStart + k;
      const T = tArr[idx];
      if (T == null) continue;
      const Td = tdArr[idx] != null ? tdArr[idx] : T - 3;
      const cc = (ccArr[idx] != null ? ccArr[idx] : 50) / 100;
      const cl = (clArr[idx] != null ? clArr[idx] : cc * 100) / 100;
      const w = wArr[idx] != null ? wArr[idx] : 1.5;
      const p = pArr[idx] != null ? pArr[idx] : 0;
      cumRain += p;
      rainNight += p;

      const nEff = clamp(0.60 * cl + 0.40 * cc, 0, 1);
      const F_sky = 1.0 - 0.78 * Math.pow(nEff, 1.45);
      const epsA = 0.52 + 0.065 * Math.sqrt(Math.max(0.1, esWater(Td)));
      const F_dry = clamp((1.0 - epsA) / 0.34, 0.48, 1.18);
      const F_wind = Math.exp(-0.34 * Math.max(0, w - 0.5));
      const dTRad = CONFIG.SURFACE_BASE_DROP * F_sky * F_dry * F_wind * hourFactor[k];
      const Tsfc = T + CONFIG.SURFACE_AMB_OFF + CONFIG.TERRAIN_OFFSET - dTRad;
      const Tf = frostPoint(Td);

      const wet = cumRain >= 0.5;
      const activeRain = p >= 0.3;
      let prob = 0;
      if (activeRain && Tsfc > 0.5) prob = 0.02;
      else if (activeRain && Tsfc <= 0.5) prob = sigmoid((-Tsfc + 0.3) * 1.9) * 0.94;
      else {
        const pTherm = sigmoid((-Tsfc + 0.45) * 1.65);
        const pMoist = sigmoid(((Tf - Tsfc + (wet ? 1.4 : 0.0)) + 0.75) * 1.25);
        const pBlack = sigmoid((-Tsfc - 0.9) * 1.5) * 0.90;
        const pWetFreeze = wet ? sigmoid((-Tsfc + 0.3) * 1.9) * 0.95 : 0;
        const windPen = (w < 4.5 || Tsfc < -2.0) ? 1.0 : Math.max(0.68, 1.0 - (w - 4.5) * 0.075);
        prob = Math.max(pTherm * (0.28 + 0.72 * pMoist), pBlack, pWetFreeze) * windPen;
      }
      prob = clamp(prob * 100, 0, 99);
      hourlyEnsProb[k] += wt * prob;

      if (T < minT) minT = T;
      if (Tsfc < minTsfc) minTsfc = Tsfc;
      if (prob > bestProb) {
        bestProb = prob; bestT = T; bestCC = cc * 100; bestCL = cl * 100; bestW = w;
      }
    }

    wSum += wt;
    ensMinT += wt * minT;
    ensMinTsfc += wt * minTsfc;
    ensPeakProb += wt * bestProb;
    ensPeakT += wt * bestT;
    ensPeakCC += wt * bestCC;
    ensPeakCL += wt * bestCL;
    ensPeakW += wt * bestW;
    ensRain += wt * rainNight;

    const label = m === 'jma_seamless' ? '気象庁(JMA)' : m === 'ecmwf_ifs025' ? '欧州(ECMWF)' : '米国(GFS)';
    modelLines.push(`${label}: 最低 ${minT.toFixed(1)}℃ / ガラス ${minTsfc.toFixed(1)}℃ / 霜確率 ${Math.round(bestProb)}% / 雨 ${rainNight.toFixed(1)}mm`);
  });

  if (!wSum) throw new Error('有効な気象モデルデータがありませんでした。');
  let bestEnsHourProb = -1;
  for (let k = 0; k < 9; k++) {
    const p = hourlyEnsProb[k] / wSum;
    if (p > bestEnsHourProb) { bestEnsHourProb = p; peakHourIdx = k; }
  }
  const finalProb = clamp(Math.round(0.45 * bestEnsHourProb + 0.55 * (ensPeakProb / wSum)), 1, 99);
  const verdictText = finalProb >= 75 ? '霜が降りる可能性が非常に高い'
    : finalProb >= 55 ? '霜が降りる可能性が高い'
    : finalProb >= 40 ? '条件次第でうっすら霜・注意'
    : '霜・凍結の心配なし';

  return {
    targetDate: tomorrowStr,
    finalProb,
    verdictText,
    minT: ensMinT / wSum,
    minTsfc: ensMinTsfc / wSum,
    peakT: ensPeakT / wSum,
    peakHour: `${String(peakHourIdx).padStart(2, '0')}:00`,
    peakCC: ensPeakCC / wSum,
    peakCL: ensPeakCL / wSum,
    peakW: ensPeakW / wSum,
    rainNight: ensRain / wSum,
    modelLines,
  };
}
