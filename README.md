# 霜予測ナビ（frost-navi）

翌朝の霜・凍結を **3つの気象モデル（気象庁 JMA・欧州 ECMWF・米国 GFS）** と **放射冷却・霜点の物理モデル** で判定するWebアプリです。  
初期地点は **岡山県岡山市東区中尾 × 車のフロントガラス** に設定しています（全国54地点＋現在地取得対応）。

## 公開ページ（iPhoneホーム画面に追加）
1. iPhone の **Safari** で公開URLを開きます。
2. 画面下の **共有ボタン（□に↑）** → **「ホーム画面に追加」** → **「追加」**。
3. ホーム画面の **「霜予測」** アイコンからワンタップで最新予報を確認できます。

## 毎日18:00ごろのメール通知
`frost_alert_gas.gs` を [Google Apps Script](https://script.google.com/) に貼り付け、`testRunNow` → `setupDaily18Trigger` を1回ずつ実行すると、翌朝の霜確率が40%以上のときだけ Gmail に自動通知が届きます。

## データ出典
- [Open-Meteo](https://open-meteo.com/)（JMA seamless / ECMWF IFS 0.25° / GFS seamless）
