# Solar Condition — HF DXer 向け Omarchy バープラグイン

[English](README.md) | 日本語

DXer が運用前に確認する指標と、現在発生中の宇宙天気イベントを Omarchy のバーに表示します。

<img src="docs/screenshot-ja.png" alt="Solar Condition のポップアップ" width="406">

バーのウィジェット（`☼ 125 K2`）とポップアップ（静穏時）。

**バー:** `☼ 125 K3`（SFI と Kp）。イベント発生中はアイコンが変わり、NOAA スケールのコード（`R2 S1 G3`）が付きます。R/S/G のいずれかが 1 以上のときは強調色で表示されます。

**ポップアップ**（左クリック）:

- **発生中のイベント**
  - デリンジャー現象（SWF・電波障害 R1〜R5）：GOES の X 線レベルから判定（M1 以上）
  - フレア進行中（M1 未満）
  - プロトン現象（放射線嵐 S1〜S5）：極冠吸収 PCA（≥10 MeV で 10 pfu 以上）
  - 磁気嵐 G1〜G5（Kp 5 以上）／地磁気擾乱（Kp 4）
  - IMF Bz 南向き（−10 nT 以下）、高速太陽風（600 km/s 以上）
- NOAA の R/S/G スケールと 24 時間以内の発生確率
- SFI、黒点数 SSN、A 指数、Kp、X 線（現在値と直近のフレア）、プロトン ≥10 MeV、太陽風、Bt/Bz
- Kp の棒グラフ：過去 24 時間と 24 時間予報
- HF バンドの昼・夜のコンディション予測（N0NBH / hamqsl.com）
- 過去 24 時間に SWPC が発表した警報・注意報（ALERT / WARNING / WATCH）

中クリックで更新します。

## 通知

データを取得するたびに判定します。

- **発生** — イベントが始まったとき。
- **悪化** — それまでに通知した最大の強さを超えたとき（R1 → R2 など）。フレアとデリンジャー現象、地磁気擾乱（Kp 4）と磁気嵐は、それぞれ 1 つのイベントとして扱います。C 級フレアが R1 のデリンジャー現象に発達した場合は「悪化」として通知します。
- **継続中** — `renotifyMinutes` を設定したときだけ、イベントが続く間 N 分ごとに再通知します。設定しなければ、継続中のイベントを再び通知することはありません。
- **終息** — 2 回続けて検出されず、かつ `endGraceMinutes` が経過したとき。しきい値付近で値が上下しても、発生と終息の通知が交互に出ないようにしています。ピークの強さと継続時間を表示します。

既定では、重要なイベント（R/S/G 1 以上、Bz −20 nT 以下）だけを通知します。`notifyMinor` を有効にすると、M1 未満のフレア、Kp 4、Bz −10 nT 以下、高速太陽風も通知します。
シェル起動時にすでに発生中のイベントは通知せずに追跡を始め、終息したときは通知します。

## インストール

```bash
omarchy plugin add https://github.com/shignax/omarchy-solar-condition.git --enable
```

`--enable` を付けるとプラグインが有効になり、バーのどこに置くかを聞かれます。自分で配置する場合は次のコマンドを使います。

```bash
omarchy bar put hamradio.solar-condition --section right
```

更新は `omarchy plugin update hamradio.solar-condition` で行います。

### アンインストール

```bash
omarchy plugin remove hamradio.solar-condition
```

プラグインが無効になり、フォルダが削除されます。設定値は `~/.config/omarchy/shell.json` のウィジェットの項目に残るので、不要なら削除してください。

### 手元のソースからインストールする（開発用）

```bash
dest=~/.config/omarchy/plugins/hamradio.solar-condition
mkdir -p "$dest/i18n"
cp manifest.json BarWidget.qml Model.js "$dest/"
cp i18n/*.json "$dest/i18n/"
omarchy bar put hamradio.solar-condition --section right
```

フォルダをシンボリックリンクにせず、ファイルをコピーしてください（Omarchy はシンボリックリンクのプラグインフォルダを受け付けません）。変更するたびに `cp` の 2 行を実行し直します。バーに古いコードのままの表示が残る場合は `omarchy restart shell` を実行してください。この方法で入れたものを `omarchy plugin remove hamradio.solar-condition` で削除すると、フォルダは削除されずにバックアップ用のフォルダへ移されます。

## 設定

ウィジェットごとに設定します。例: `omarchy bar set hamradio.solar-condition refreshMinutes 15`

| キー | 既定値 | 説明 |
|---|---|---|
| `backgroundRefresh` | `true` | バックグラウンドで取得します。`false` にすると、ポップアップを開くまで何も取得しません。 |
| `refreshMinutes` | `10` | 更新間隔（分）。5〜120 |
| `hamqsl` | `true` | N0NBH のバンド予測を取得します（最短 30 分間隔） |
| `notifications` | `true` | デスクトップ通知 |
| `notifyMinor` | `false` | 軽微なイベント（M1 未満のフレア、Kp 4、Bz −10 nT 以下、高速太陽風）も通知します |
| `renotifyMinutes` | `0` | イベント継続中に N 分ごとに再通知します（例: `60`）。`0` で再通知なし |
| `endGraceMinutes` | `15` | イベントが消えてから終息と判定するまでの時間（分）。0〜180 |

### 設定例：すべて通知し、1 時間ごとに再通知する

```bash
omarchy bar set hamradio.solar-condition notifyMinor true --json
omarchy bar set hamradio.solar-condition renotifyMinutes 60 --json
```

`--json` を付けると、`true` や数値が文字列ではなく JSON の値として保存されます。`notifyMinor` は本物の `true` のときだけ有効になります。設定値は `omarchy bar get hamradio.solar-condition notifyMinor` で確認できます。

## データの取得元

このプラグインが自分で判定しているのは「発生中のイベント」だけで、数値はすべて次の取得元のデータです。ポップアップの下部にも「データ: NOAA SWPC ・ バンド予測: N0NBH hamqsl.com」と表示しています。

- **NOAA 宇宙天気予報センター（SWPC）** — https://www.swpc.noaa.gov/
- **N0NBH Solar-Terrestrial Data（Paul L. Herrman, N0NBH）** — https://www.hamqsl.com/solar.html

| 表示項目 | 取得元 | URL |
|---|---|---|
| SFI（10.7 cm 太陽電波強度） | NOAA SWPC Geophysical Alert Message（WWV）。より新しい 10.7 cm 電波強度の報告があればそちら | `https://services.swpc.noaa.gov/text/wwv.txt`<br>`https://services.swpc.noaa.gov/products/summary/10cm-flux.json` |
| A 指数 | NOAA SWPC Geophysical Alert Message（WWV） | `https://services.swpc.noaa.gov/text/wwv.txt` |
| Kp 指数、Kp グラフ（実績と予報） | NOAA SWPC 惑星 K 指数（実績＋予報） | `https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json` |
| 黒点数 SSN | N0NBH。取得できないときは NOAA SWPC 日別太陽指数（前日の値） | `https://www.hamqsl.com/solarxml.php`<br>`https://services.swpc.noaa.gov/text/daily-solar-indices.txt` |
| X 線レベル、直近のフレア | NOAA SWPC GOES 主衛星 X 線フレア | `https://services.swpc.noaa.gov/json/goes/primary/xray-flares-latest.json` |
| プロトン ≥10 MeV | NOAA SWPC GOES 主衛星 積分プロトン | `https://services.swpc.noaa.gov/json/goes/primary/integral-protons-6-hour.json` |
| 太陽風速度 | NOAA SWPC リアルタイム太陽風（速度） | `https://services.swpc.noaa.gov/products/summary/solar-wind-speed.json` |
| Bt / Bz | NOAA SWPC リアルタイム太陽風（磁場） | `https://services.swpc.noaa.gov/products/summary/solar-wind-mag-field.json` |
| R / S / G スケールと発生確率 | NOAA SWPC NOAA Space Weather Scales | `https://services.swpc.noaa.gov/products/noaa-scales.json` |
| SWPC 警報 | NOAA SWPC 警報・注意報（ALERT / WARNING / WATCH） | `https://services.swpc.noaa.gov/products/alerts.json` |
| HF バンド予測、ノイズレベル | N0NBH の計算によるバンドコンディション | `https://www.hamqsl.com/solarxml.php` |

**発生中のイベント**は、上記のデータからこのプラグインが判定しています。デリンジャー現象は GOES の X 線レベル、プロトン現象は ≥10 MeV プロトン強度、磁気嵐は Kp から判定し、NOAA の R/S/G スケールのほうが高ければそちらに合わせます。ほかに Bz と太陽風速度のしきい値も使います。NOAA が公式に発表したイベントではありません。公式の発表は SWPC 警報を確認してください。

### 通信

すべて読み取り専用の HTTPS GET で、`refreshMinutes` ごとに 1 回あたり約 100 KB です（N0NBH は最短 30 分間隔）。取得には `curl`（8.4 以降。Omarchy に含まれています）を使い、シェルを介さず引数の配列で実行します。curl が受信しながら取得先ごとのバイト数の上限を守り（`--max-filesize`）、HTTPS 以外を拒否し、20 秒でタイムアウトするため、上限を超えるレスポンスをシェルが溜め込むことはありません。受け取ったデータは `Model.js` で検証し、文字列はすべてプレーンテキストとして表示します。

## テスト

```bash
node --test tests/
```

## 翻訳

画面の文言はすべて `i18n/<言語コード>.json` にあります。Omarchy の言語コード（`en`、`ja`、`de`、`pt-BR` など）ごとに 1 ファイルです。全言語の一覧は `/usr/share/omarchy/default/i18n/locales.json` にあります。表示言語は Setup > Region > Language の設定に従い、切り替えるとすぐに反映されます。ファイルにないキーは、まず基本の言語（`pt-BR` → `pt`）、次に `en.json` の文言で表示されます。

言語を追加するには、`en.json` を `i18n/<言語コード>.json` にコピーして値を翻訳してください。`%1`、`%2` などのプレースホルダーは残してください（順番は入れ替えて構いません）。ブランド名や単位（SFI、Kp、pfu、nT、N0NBH）は翻訳しません。SWPC の警報の見出しは、NOAA が発表した英語のまま表示されます。

## ライセンス

MIT です。[LICENSE](LICENSE) を参照してください。表示しているデータは、[データの取得元](#データの取得元)に挙げた各提供元から取得しています。
