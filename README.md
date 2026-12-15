# 香港美食地圖 (Hong Kong Cartoon Food Map)

一個輕量、零框架、可直接部署於 **GitHub Pages** 的全港馬卡龍手繪風中文互動美食地圖。預設視角以 **伊利沙伯醫院** 為視覺及功能中心（約 1 公里半徑），並支援自由平移與縮放至香港各區（九龍、香港島、新界、大嶼山及離島）。

## 專案目錄結構

```text
hk-food-map/
├── index.html            # 響應式中文主頁面（適配桌面、iPhone 及 iPhone Duo）
├── css/
│   └── style.css         # 奶油紙紋背景、馬卡龍色盤、四層標籤優先級與確認彈窗樣式
├── js/
│   ├── map-data.js       # 全港手繪向量海岸線、公園、厚白圓角道路、伊院卡通標誌及 12 款食物分類圖示
│   └── app.js            # 平移／縮放手勢（滾輪及雙指捏合）、最小點擊尺寸保護、標籤縮放隱藏及 Google 地圖彈窗邏輯
├── data/
│   └── data.json         # 單一資料檔：收錄所有餐廳（restaurants）與港鐵站（mtrStations）
├── BOT_UPDATE_GUIDE.md   # 專供日後自動化機器人（Bots）新增餐廳與港鐵站的標準 4 步指南
└── README.md             # 專案說明與 GitHub Pages 部署指引
```

## 功能亮點

- **全中文介面**：標題、地圖街道、港鐵站、餐廳標籤、「返回醫院」按鈕及 Google 地圖開啟確認視窗均採用繁體中文。
- **手繪馬卡龍紙本風格**：奶油米色紙質底紋、厚白圓角道路、寬敞留白，配搭參考伊利沙伯醫院真實建築（13 層橫向主座大樓 + 半圓拱窗大樓 + 天藍色弧形有蓋走廊 + 心形關懷徽章）繪製的專屬卡通標誌，以及 12 款附白邊的圓形手繪餐廳分類圖示。
- **清晰標籤層次 (`醫院 > 餐廳 > 港鐵站 > 街道`)**：四層分別採用不同馬卡龍色調與字體（圓體、黑體、明體白邊），重疊時優先次序分明。
- **智慧縮放與最小點擊保護**：
  - 支援桌面滑鼠滾輪／拖曳及手機單指平移／雙指捏合（不設畫面縮放按鈕或篩選器）。
  - 醫院與餐廳圖示隨地圖比例縮放，縮小至全港遠景時設有最小尺寸下限（確保手機上仍輕鬆點擊）。
  - 縮小至遠景時自動收起餐廳文字標籤減少雜亂（滑鼠移上圖示仍即時顯示名稱），主要街道及港鐵站則於所有縮放層級保持清晰可見。
- **單純直觀的互動**：僅餐廳圖示可點擊，點擊後彈出小巧視窗詢問是否於 Google 地圖開啟（`是` 開啟新分頁／`否` 關閉視窗）；右下角「返回醫院」按鈕保留目前縮放比例並平滑置中回伊利沙伯醫院。

## 本地預覽與 GitHub Pages 部署

### 本地預覽
由於頁面透過 `fetch("./data/data.json")` 讀取資料，請以任何靜態伺服器開啟專案資料夾，例如：

```bash
python3 -m http.server 8080 --directory hk-food-map
```

### 部署至 GitHub Pages
1. 將 `hk-food-map/` 內的所有檔案推送至 GitHub 儲存庫根目錄（`main` 分支）。
2. 於 GitHub 儲存庫 **Settings → Pages → Build and deployment** 選擇 **Deploy from a branch**（`main` / `/ (root)`）。
3. 無須任何編譯或框架，數十秒內即可上線。

---

## 日後新增餐廳指引（For Bots）

請參閱 [`BOT_UPDATE_GUIDE.md`](./BOT_UPDATE_GUIDE.md)。當機器人僅獲提供一個新餐廳名稱時，只需依循以下 4 步更新 `data/data.json`：

1. **查詢 Google 地圖連結**：優先採用餐廳的直接 Google Maps 地點連結（Direct Place Link）；若無，則使用包含餐廳名稱及「香港」的 Google Maps 搜尋網址。
2. **指派最合適的餐廳分類**：從 12 個預設分類（`Café`, `Cha Chaan Teng`, `Japanese`, `Korean`, `Noodle`, `Dim Sum / Chinese`, `Hotpot`, `Thai`, `Fast Food`, `Bakery & Dessert`, `Vegetarian / Healthy`, `Others`）中選取其一。
3. **計算合理的 `x` / `y` 座標**：套用 `BOT_UPDATE_GUIDE.md` 內的統一線性座標公式（以伊利沙伯醫院 `(6500, 5200)` 為基準，`200 單位 ≈ 1 公里`）並對照鄰近街道及港鐵站位置作微調，確保街道左右與方位關係正確且不重疊。
4. **寫入 `data/data.json`**：將新項目加入 `"restaurants"` 陣列即可生效。
