/**
 * 香港美食地圖 — 互動主程式 (Vanilla JavaScript + SVG)
 * 功能：
 * 1. 載入單一 JSON 資料檔 (data/data.json) 渲染餐廳與港鐵站
 * 2. 渲染全港手繪卡通底圖、厚白圓角街道、主要街道名稱及伊利沙伯醫院卡通標誌
 * 3. 支援滑鼠拖曳／滾輪縮放（桌面）與單指平移／雙指捏合縮放（iPhone / iPhone Duo），不設畫面縮放按鈕
 * 4. 預設視角置中於伊利沙伯醫院約 1 公里半徑範圍；「返回醫院」按鈕保持目前縮放並重新置中
 * 5. 醫院及餐廳圖示隨地圖縮放，並設有最小可點擊尺寸下限；縮小至遠景時自動隱藏餐廳標籤（滑鼠移上仍顯示名稱），街道與港鐵站全程保持顯示
 * 6. 僅餐廳圖示可點擊，開啟小巧中文確認視窗詢問是否於 Google 地圖開啟
 */

(function () {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  // 預設 10 個九龍核心港鐵站的最佳標籤方向（確保遠近縮放皆零重疊）
  const PRESET_MTR_LABEL_SIDE = {
    "太子": "left",
    "旺角": "left",
    "旺角東": "right",
    "油麻地": "left",
    "何文田": "right",
    "柯士甸": "left",
    "佐敦": "right",
    "尖沙咀": "left",
    "尖東": "right",
    "紅磡": "right"
  };

  // DOM 參照
  const svg = document.getElementById("hk-map");
  const cameraGroup = document.getElementById("map-camera");
  const layerSeaDecor = document.getElementById("layer-sea-decor");
  const layerLand = document.getElementById("layer-land");
  const layerRoads = document.getElementById("layer-roads");
  const layerStreets = document.getElementById("layer-streets");
  const layerMtr = document.getElementById("layer-mtr");
  const layerRestaurants = document.getElementById("layer-restaurants");
  const layerHospital = document.getElementById("layer-hospital");

  const backHospitalBtn = document.getElementById("back-to-hospital-btn");
  const randomSelectBtn = document.getElementById("random-select-btn");
  const randomSelectLive = document.getElementById("random-select-live");
  const toastEl = document.getElementById("map-toast");

  const popupBackdrop = document.getElementById("restaurant-popup");
  const popupCloseBtn = document.getElementById("popup-close-btn");
  const popupNoBtn = document.getElementById("popup-no-btn");
  const popupYesLink = document.getElementById("popup-yes-link");
  const popupIconPreview = document.getElementById("popup-icon-preview");
  const popupCategoryTag = document.getElementById("popup-category-tag");
  const popupRestaurantName = document.getElementById("popup-restaurant-name");

  const mapGeo = window.HK_MAP_DATA;

  const categories = window.RESTAURANT_CATEGORIES;

  // 相機狀態
  const state = {
    vw: window.innerWidth,
    vh: window.innerHeight,
    camX: mapGeo.hospital.x,
    camY: mapGeo.hospital.y,
    scale: 1.5,
    defaultScale: 1.5,
    minScale: 0.24,
    maxScale: 5.4,
    animFrame: null,
    panAnimId: null,
    selectedMarkerEl: null
  };

  // 快取需隨縮放更新局部比例的 SVG 節點
  const dynamicNodes = {
    hospitalBuildGroup: null,
    hospitalLabelGroup: null,
    restaurants: [], // { rootEl, badgeScaleEl, labelGroupEl }
    mtrs: [],        // { scaleEl }
    streets: [],     // { scaleEl, angle }
    regionCaptions: [], // { el }
    pillMeasurers: []   // () => void，字體載入後精準校正標籤膠囊寬度
  };

  /* ========================================================================
     工具函式
     ======================================================================== */

  function createSvgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function clamp(min, val, max) {
    return Math.max(min, Math.min(max, val));
  }

  /**
   * 估算中英文混排字串寬度（字型尚未完成載入前的即時初始值）
   */
  function estimateTextWidth(str, fontSize) {
    let total = 0;
    for (const ch of str) {
      total += ch.charCodeAt(0) > 255 ? fontSize * 1.02 : fontSize * 0.58;
    }
    return total;
  }

  /**
   * 取得餐廳分類設定（不分大小寫匹配，預設回退至 Others）
   */
  function resolveCategory(rawCat) {
    if (rawCat && categories[rawCat]) {
      return { key: rawCat, ...categories[rawCat] };
    }
    const lower = String(rawCat || "").trim().toLowerCase();
    if (lower === "咖喱" || lower === "咖哩") {
      return { key: "Curry", ...categories["Curry"] };
    }
    for (const [k, val] of Object.entries(categories)) {
      if (k.toLowerCase() === lower) {
        return { key: k, ...val };
      }
    }
    return { key: "Others", ...categories["Others"] };
  }

  /**
   * 取得餐廳的 Google 地圖連結（優先使用已儲存連結，否則自動建立搜尋網址）
   */
  function resolveGoogleMapsUrl(restaurant) {
    const direct = (
      restaurant.googleMapsLink ||
      restaurant.googleMapsUrl ||
      restaurant.link ||
      ""
    ).trim();
    if (direct) {
      return direct;
    }
    const query = encodeURIComponent(`${restaurant.name} 香港`);
    return `https://www.google.com/maps/search/?api=1&query=${query}`;
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
  }

  /* ========================================================================
     視窗與縮放範圍計算（適配桌面、iPhone、iPhone Duo）
     ======================================================================== */

  function updateViewportMetrics(preserveZoomRatio) {
    const rect = svg.getBoundingClientRect();
    state.vw = rect.width || window.innerWidth;
    state.vh = rect.height || window.innerHeight;

    const prevRatio = preserveZoomRatio ? state.scale / state.defaultScale : 1;
    const shortSide = Math.min(state.vw, state.vh);

    // 200 單位 ≈ 1 公里；預設顯示約 1 公里半徑（針對桌面、iPhone 直向及 iPhone Duo 矮視窗自動留出舒適邊距）
    let defaultDiameterUnits = 530;
    if (state.vw < 500 && state.vh > state.vw) {
      defaultDiameterUnits = 435; // iPhone 直向窄螢幕
    } else if (state.vh < 620) {
      defaultDiameterUnits = 575; // iPhone Duo / 雙屏橫向矮視窗
    }
    state.defaultScale = shortSide / defaultDiameterUnits;

    // 設定合理最小與最大縮放等級，確保全港瀏覽時既不擠迫亦不空曠
    const minRatio = shortSide < 520 ? 0.2 : 0.185;
    const maxRatio = 12; // 可再放大，讓旺角擠在一起的圖示分開並顯示名稱
    state.minScale = state.defaultScale * minRatio;
    state.maxScale = state.defaultScale * maxRatio;

    state.scale = clamp(state.minScale, state.defaultScale * prevRatio, state.maxScale);
    clampCameraBounds();
  }

  function clampCameraBounds() {
    const b = mapGeo.bounds;
    const marginX = Math.min(450, (state.vw * 0.35) / state.scale);
    const marginY = Math.min(450, (state.vh * 0.35) / state.scale);
    state.camX = clamp(b.minX + marginX * 0.25, state.camX, b.maxX - marginX * 0.25);
    state.camY = clamp(b.minY + marginY * 0.25, state.camY, b.maxY - marginY * 0.25);
  }

  /* ========================================================================
     底圖渲染：海面裝飾、全港陸地與公園、厚白圓角道路、主要街道名稱、醫院標誌
     ======================================================================== */

  function renderBaseMap() {
    // 1. 海面手繪波浪與維港可愛小渡輪裝飾
    const waveFrag = document.createDocumentFragment();
    mapGeo.waves.forEach((w) => {
      const wave = createSvgEl("path", {
        class: "sea-wave",
        d: `M ${w.x - 36} ${w.y} Q ${w.x - 24} ${w.y - 7} ${w.x - 12} ${w.y} T ${w.x + 12} ${w.y} T ${w.x + 36} ${w.y} M ${w.x - 20} ${w.y + 13} Q ${w.x - 8} ${w.y + 7} ${w.x + 4} ${w.y + 13} T ${w.x + 28} ${w.y + 13}`
      });
      waveFrag.appendChild(wave);
    });

    // 維多利亞港手繪小天星小輪插畫（純背景點綴）
    const ferryGroup = createSvgEl("g", {
      transform: "translate(6368, 5562) scale(1.15)",
      "pointer-events": "none",
      opacity: "0.78"
    });
    ferryGroup.innerHTML = `
      <path d="M -22 6 Q 0 11 22 6" fill="none" stroke="rgba(116,168,196,0.6)" stroke-width="2.2" stroke-linecap="round" />
      <path d="M -16 3 L -12 8 H 12 L 16 3 Z" fill="#FFFDF8" stroke="#786258" stroke-width="1.4" stroke-linejoin="round" />
      <rect x="-10" y="-3" width="20" height="6" rx="2" fill="#9ED6B5" stroke="#786258" stroke-width="1.3" />
      <rect x="-3" y="-7" width="6" height="4" rx="1" fill="#FAD4B8" stroke="#786258" stroke-width="1.2" />
    `;
    waveFrag.appendChild(ferryGroup);
    layerSeaDecor.appendChild(waveFrag);

    // 2. 全港陸地（先畫柔和立體紙張陰影，再畫奶油紙紋陸地與馬卡龍薄荷綠公園）
    const landFrag = document.createDocumentFragment();
    mapGeo.landmasses.forEach((item) => {
      landFrag.appendChild(createSvgEl("path", { class: "hk-land-shadow", d: item.d }));
    });
    mapGeo.landmasses.forEach((item) => {
      landFrag.appendChild(createSvgEl("path", { class: "hk-land", d: item.d, "data-area": item.id }));
    });
    mapGeo.parks.forEach((pk) => {
      landFrag.appendChild(createSvgEl("path", { class: "hk-park", d: pk.d }));
    });

    // 地區柔和水印文字（大嶼山、香港島、維多利亞港、沙田、西貢等）
    mapGeo.regionCaptions.forEach((rc) => {
      const textEl = createSvgEl("text", {
        class: `region-caption ${rc.type === "water" ? "is-water" : "is-land"}`,
        x: rc.x,
        y: rc.y
      });
      textEl.textContent = rc.name;
      landFrag.appendChild(textEl);
      dynamicNodes.regionCaptions.push({ el: textEl, type: rc.type });
    });
    layerLand.appendChild(landFrag);

    // 3. 道路網絡：先畫跨海隧道，再統一畫所有道路外框，最後統一畫厚白圓角路面，令所有十字路口無縫圓潤接合
    const roadFrag = document.createDocumentFragment();
    mapGeo.roads
      .filter((r) => r.tier === "tunnel")
      .forEach((r) => {
        roadFrag.appendChild(createSvgEl("path", { class: "road-tunnel-casing", d: r.d }));
      });

    const surfaceRoads = mapGeo.roads.filter((r) => r.tier !== "tunnel");
    surfaceRoads.forEach((r) => {
      roadFrag.appendChild(createSvgEl("path", { class: `road-casing tier-${r.tier}`, d: r.d }));
    });
    surfaceRoads.forEach((r) => {
      roadFrag.appendChild(createSvgEl("path", { class: `road-fill tier-${r.tier}`, d: r.d }));
    });
    layerRoads.appendChild(roadFrag);

    // 4. 主要街道名稱（第 4 層，全程在全港不同縮放下保持清晰可見）
    const streetFrag = document.createDocumentFragment();
    mapGeo.streetLabels.forEach((st) => {
      const anchor = createSvgEl("g", {
        class: `street-label-group tier-${st.tier}`,
        transform: `translate(${st.x}, ${st.y})`
      });
      const scaleNode = createSvgEl("g", {
        transform: `rotate(${st.angle})`
      });
      const text = createSvgEl("text", { class: "street-label-text", x: 0, y: 0 });
      text.textContent = st.name;
      scaleNode.appendChild(text);
      anchor.appendChild(scaleNode);
      streetFrag.appendChild(anchor);

      dynamicNodes.streets.push({ scaleEl: scaleNode, angle: st.angle });
    });
    layerStreets.appendChild(streetFrag);

    // 5. 伊利沙伯醫院卡通建築標誌與最高優先級標籤（置於最頂層且不攔截點擊）
    renderHospitalMarker();
  }

  function renderHospitalMarker() {
    const hosp = mapGeo.hospital;
    const root = createSvgEl("g", {
      id: "hospital-marker",
      transform: `translate(${hosp.x}, ${hosp.y})`
    });

    const buildScaleGroup = createSvgEl("g", { class: "hospital-marker-visual" });
    buildScaleGroup.innerHTML = window.QEH_HOSPITAL_SVG;

    const labelGroup = createSvgEl("g", { class: "hospital-label-wrap" });
    const initW = Math.max(122, estimateTextWidth(hosp.name, 14.5) + 26);
    const pillH = 27;

    const haloRect = createSvgEl("rect", {
      class: "hospital-label-halo",
      x: -initW / 2,
      y: -pillH / 2,
      width: initW,
      height: pillH,
      rx: 13.5
    });
    const pillRect = createSvgEl("rect", {
      class: "hospital-label-pill",
      x: -initW / 2,
      y: -pillH / 2,
      width: initW,
      height: pillH,
      rx: 13.5
    });
    const labelText = createSvgEl("text", {
      class: "hospital-label-text",
      x: 0,
      y: 0.5
    });
    labelText.textContent = hosp.name;

    labelGroup.appendChild(haloRect);
    labelGroup.appendChild(pillRect);
    labelGroup.appendChild(labelText);

    root.appendChild(buildScaleGroup);
    root.appendChild(labelGroup);
    layerHospital.appendChild(root);

    dynamicNodes.hospitalBuildGroup = buildScaleGroup;
    dynamicNodes.hospitalLabelGroup = labelGroup;

    dynamicNodes.pillMeasurers.push(() => {
      const measured = labelText.getComputedTextLength();
      if (measured > 0) {
        const w = Math.ceil(measured + 26);
        haloRect.setAttribute("x", String(-w / 2));
        haloRect.setAttribute("width", String(w));
        pillRect.setAttribute("x", String(-w / 2));
        pillRect.setAttribute("width", String(w));
      }
    });
  }

  /* ========================================================================
     動態資料渲染：港鐵站與餐廳標記（由 data/data.json 驅動）
     ======================================================================== */

  function chooseMtrLabelSide(station, allStations) {
    if (PRESET_MTR_LABEL_SIDE[station.name]) {
      return PRESET_MTR_LABEL_SIDE[station.name];
    }
    // 日後新增港鐵站時，自動判斷最近鄰站方向，避免標籤互撞
    let nearestDx = 0;
    let minDist = Infinity;
    for (const other of allStations) {
      if (other === station) continue;
      const d = Math.hypot(other.x - station.x, other.y - station.y);
      if (d < minDist) {
        minDist = d;
        nearestDx = station.x - other.x;
      }
    }
    return nearestDx >= 0 ? "right" : "left";
  }

  function renderMtrStations(stations) {
    layerMtr.innerHTML = "";
    dynamicNodes.mtrs = [];

    const frag = document.createDocumentFragment();
    stations.forEach((st) => {
      const side = chooseMtrLabelSide(st, stations);
      const root = createSvgEl("g", {
        class: "mtr-station-marker",
        transform: `translate(${st.x}, ${st.y})`
      });
      const scaleNode = createSvgEl("g");
      scaleNode.innerHTML = window.MTR_ICON_SVG;

      // 港鐵站名稱小膠囊標籤
      const fontSize = 11.5;
      const pillH = 21;
      const initW = Math.ceil(estimateTextWidth(st.name, fontSize) + 16);
      const gap = 15;
      const pillX = side === "left" ? -(gap + initW) : gap;
      const textX = side === "left" ? -(gap + initW / 2) : gap + initW / 2;

      const pillRect = createSvgEl("rect", {
        class: "mtr-label-pill",
        x: pillX,
        y: -pillH / 2,
        width: initW,
        height: pillH,
        rx: 10.5
      });
      const textEl = createSvgEl("text", {
        class: "mtr-label-text",
        x: textX,
        y: 0.5,
        "text-anchor": "middle"
      });
      textEl.textContent = st.name;

      scaleNode.appendChild(pillRect);
      scaleNode.appendChild(textEl);
      root.appendChild(scaleNode);
      frag.appendChild(root);

      dynamicNodes.mtrs.push({ scaleEl: scaleNode });
      dynamicNodes.pillMeasurers.push(() => {
        const measured = textEl.getComputedTextLength();
        if (measured > 0) {
          const w = Math.ceil(measured + 16);
          const px = side === "left" ? -(gap + w) : gap;
          const tx = side === "left" ? -(gap + w / 2) : gap + w / 2;
          pillRect.setAttribute("x", String(px));
          pillRect.setAttribute("width", String(w));
          textEl.setAttribute("x", String(tx));
        }
      });
    });

    layerMtr.appendChild(frag);
  }

  function renderRestaurants(restaurants) {
    layerRestaurants.innerHTML = "";
    dynamicNodes.restaurants = [];

    const frag = document.createDocumentFragment();
    restaurants.forEach((rest, idx) => {
      const cat = resolveCategory(rest.category);
      const root = createSvgEl("g", {
        class: "restaurant-marker",
        id: `restaurant-marker-${idx}`,
        transform: `translate(${rest.x}, ${rest.y})`,
        tabindex: "0",
        role: "button",
        "aria-label": `${rest.name}（${cat.zh}）`
      });

      // 圓形可愛食物圖示（附白色粗邊框與 44px+ 觸控熱區）
      const badgeScaleNode = createSvgEl("g", { class: "rest-badge-scale" });
      badgeScaleNode.innerHTML = `
        <circle class="restaurant-hit-area" cx="0" cy="0" r="32"></circle>
        <g class="restaurant-badge-wrap">
          <g class="restaurant-food-art" transform="scale(1.7)">${cat.svg}</g>
        </g>
      `;

      // 餐廳名稱小標籤
      const labelGroup = createSvgEl("g", { class: "restaurant-label-group" });
      const pillH = 24;
      const initW = Math.ceil(estimateTextWidth(rest.name, 12.5) + 20);
      const pillRect = createSvgEl("rect", {
        class: "restaurant-label-pill",
        x: -initW / 2,
        y: -pillH / 2,
        width: initW,
        height: pillH,
        rx: 12,
        style: `stroke: ${cat.border};`
      });
      const textEl = createSvgEl("text", {
        class: "restaurant-label-text",
        x: 0,
        y: 0.5
      });
      textEl.textContent = rest.name;

      labelGroup.appendChild(pillRect);
      labelGroup.appendChild(textEl);

      root.appendChild(badgeScaleNode);
      root.appendChild(labelGroup);

      // 以類別狀態穩定追蹤懸停（不移動 DOM 節點，確保縮放隱藏時滑鼠移上立即顯示餐廳名稱）
      root.addEventListener("pointerenter", () => {
        root.classList.add("is-hovered");
      });
      root.addEventListener("pointerleave", () => {
        root.classList.remove("is-hovered");
      });
      root.addEventListener("mouseenter", () => {
        root.classList.add("is-hovered");
      });
      root.addEventListener("mouseleave", () => {
        root.classList.remove("is-hovered");
      });

      // 鍵盤無障礙支援 (Enter / Space)
      root.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openRestaurantPopup(rest, cat, root);
        }
      });

      // 儲存餐廳資料於節點以供點擊手勢讀取
      root.__restaurantData = { rest, cat };

      frag.appendChild(root);
      dynamicNodes.restaurants.push({
        rootEl: root,
        badgeScaleEl: badgeScaleNode,
        labelGroupEl: labelGroup,
        restY: rest.y,
        rest,
        cat
      });

      dynamicNodes.pillMeasurers.push(() => {
        const measured = textEl.getComputedTextLength();
        if (measured > 0) {
          const w = Math.ceil(measured + 20);
          pillRect.setAttribute("x", String(-w / 2));
          pillRect.setAttribute("width", String(w));
        }
      });
    });

    layerRestaurants.appendChild(frag);
  }

  function refineAllLabelPills() {
    dynamicNodes.pillMeasurers.forEach((fn) => fn());
  }

  /* ========================================================================
     核心相機渲染：同步地圖縮放、圖示最小尺寸保護及標籤顯示邏輯
     ======================================================================== */

  function scheduleRender() {
    if (state.animFrame) return;
    state.animFrame = requestAnimationFrame(() => {
      state.animFrame = null;
      applyCameraTransform();
    });
  }

  function applyCameraTransform() {
    const { vw, vh, camX, camY, scale, defaultScale } = state;
    const tx = vw / 2 - camX * scale;
    const ty = vh / 2 - camY * scale;

    cameraGroup.setAttribute("transform", `translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) scale(${scale.toFixed(5)})`);

    const zoomRatio = scale / defaultScale;
    const isCompactScreen = Math.min(vw, vh) < 520;

    // 1. 動態調整道路與海岸線粗細，確保遠近皆維持柔和厚白圓角卡通質感
    const arterialW = Math.max(13, 6.2 / scale);
    const primaryW = Math.max(11.5, 5.0 / scale);
    const localW = Math.max(6.6, 2.0 / scale);
    const landStrokeW = Math.max(3.2, 1.8 / scale);

    svg.style.setProperty("--road-arterial-w", `${arterialW.toFixed(2)}px`);
    svg.style.setProperty("--road-arterial-case-w", `${(arterialW * 1.3).toFixed(2)}px`);
    svg.style.setProperty("--road-primary-w", `${primaryW.toFixed(2)}px`);
    svg.style.setProperty("--road-primary-case-w", `${(primaryW * 1.31).toFixed(2)}px`);
    svg.style.setProperty("--road-local-w", `${localW.toFixed(2)}px`);
    svg.style.setProperty("--road-local-case-w", `${(localW * 1.38).toFixed(2)}px`);
    svg.style.setProperty("--land-stroke-w", `${landStrokeW.toFixed(2)}px`);

    // 2. 餐廳標籤與次要小街名稱的縮放顯示控制（主要街道與港鐵站全程保持可見）
    svg.classList.toggle("rest-labels-shrunk", zoomRatio >= 0.56 && zoomRatio < 0.78);
    svg.classList.toggle("rest-labels-hidden", zoomRatio < 0.56);
    svg.classList.toggle("hide-local-streets", zoomRatio < 0.64);

    // 3. 伊利沙伯醫院標誌：隨地圖比例縮放，縮小至遠景時套用精巧最小尺寸下限（避免遮擋鄰近佐敦餐廳）
    const baseHospPx = isCompactScreen ? 74 : 86;
    const minHospPx = 32;
    const hospScreenPx = Math.max(minHospPx, baseHospPx * zoomRatio);
    const hospBuildLocalScale = hospScreenPx / (108 * scale);

    if (dynamicNodes.hospitalBuildGroup) {
      dynamicNodes.hospitalBuildGroup.setAttribute("transform", `scale(${hospBuildLocalScale.toFixed(4)})`);
    }
    if (dynamicNodes.hospitalLabelGroup) {
      const hospLabelScreenScale = clamp(0.65, Math.pow(zoomRatio, 0.28), 1.08);
      const hospLabelLocalScale = hospLabelScreenScale / scale;
      // 遠景縮小狀態下將醫院名稱膠囊移至建築上方京士柏留白處，避免遮擋下方佐敦與餐廳圖示
      const placeAbove = zoomRatio < 0.42;
      const hospLabelOffsetY = placeAbove
        ? -(hospScreenPx * 0.44 + 11 * hospLabelScreenScale) / scale
        : (hospScreenPx * 0.36 + 15 * hospLabelScreenScale) / scale;
      dynamicNodes.hospitalLabelGroup.setAttribute(
        "transform",
        `translate(0, ${hospLabelOffsetY.toFixed(2)}) scale(${hospLabelLocalScale.toFixed(4)})`
      );
    }

    // 4. 餐廳圓形圖示：隨地圖比例縮放，並套用最小尺寸下限 (視覺直徑 >= 46px，遠景仍清楚可點)
    const baseRestPx = isCompactScreen ? 56 : 62;
    const minRestPx = 42;
    const restScreenPx = zoomRatio > 1
      ? baseRestPx * Math.pow(zoomRatio, 0.35)
      : Math.max(minRestPx, baseRestPx * zoomRatio);
    const restBadgeLocalScale = restScreenPx / (48 * scale);

    const restLabelScreenScale = clamp(0.78, Math.pow(zoomRatio, 0.2), 1.08);
    const restLabelLocalScale = restLabelScreenScale / scale;
    const restLabelDist = (restScreenPx * 0.5 + 14 * restLabelScreenScale) / scale;

    for (const item of dynamicNodes.restaurants) {
      item.badgeScaleEl.dataset.baseScale = restBadgeLocalScale.toFixed(6);
      item.badgeScaleEl.setAttribute("transform", `scale(${restBadgeLocalScale.toFixed(4)})`);
      const flipUpOnFarZoom = zoomRatio < 0.56 && item.restY < mapGeo.hospital.y;
      const offsetY = flipUpOnFarZoom ? -restLabelDist : restLabelDist;
      item.labelGroupEl.setAttribute(
        "transform",
        `translate(0, ${offsetY.toFixed(2)}) scale(${restLabelLocalScale.toFixed(4)})`
      );
    }

    // 5. 港鐵站標誌與名稱：全縮放層級皆清晰可見且不擠迫
    const mtrScreenScale = clamp(0.5, Math.pow(zoomRatio, 0.28), 1.02);
    const mtrLocalScale = mtrScreenScale / scale;
    for (const m of dynamicNodes.mtrs) {
      m.scaleEl.setAttribute("transform", `scale(${mtrLocalScale.toFixed(4)})`);
    }

    // 6. 全港主要街道名稱：全縮放層級皆清晰可讀
    const streetScreenScale = clamp(0.72, Math.pow(zoomRatio, 0.18), 1.05);
    const streetLocalScale = streetScreenScale / scale;
    for (const st of dynamicNodes.streets) {
      st.scaleEl.setAttribute(
        "transform",
        `rotate(${st.angle}) scale(${streetLocalScale.toFixed(4)})`
      );
    }

    // 7. 地區柔和背景水印字級調整
    const regionFontPx = clamp(13, 18 * Math.pow(zoomRatio, -0.35), 42) / scale;
    for (const rc of dynamicNodes.regionCaptions) {
      rc.el.setAttribute("font-size", regionFontPx.toFixed(1));
    }

    updateLogoCrowding(restScreenPx);
  }


  /* ========================================================================
     餐廳圖示直接顯示：擠迫時只把圖示畫小一點，中心仍留在 data.json 的真實座標
     - 不移動、不向旁邊偏移、不分開圖示
     - 名稱：會擠迫的名稱隱藏，放大令圖示分開後再顯示
     ======================================================================== */

  // 名稱標籤會否擠迫：標籤框與其他餐廳的標籤框或圖示重疊，或與醫院標籤重疊
  function updateCrowdedNames() {
    const items = dynamicNodes.restaurants;
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    const overlaps = (a, c, pad) => a.l < c.r + pad && a.r > c.l - pad && a.t < c.b + pad && a.b > c.t - pad;
    const hospEl = layerHospital.querySelector(".hospital-label-wrap") || layerHospital;
    const hosp = box(hospEl);
    const logos = items.map((it) => box(it.rootEl.querySelector(".restaurant-badge-wrap")));
    const labels = items.map((it) => box(it.labelGroupEl));
    items.forEach((it, i) => {
      let crowded = false;
        if (overlaps(labels[i], hosp, 2)) crowded = true;
        for (let j = 0; j < items.length && !crowded; j++) {
          if (j === i) continue;
          if (overlaps(labels[i], labels[j], 2) || overlaps(labels[i], logos[j], 2)) crowded = true;
        }
      it.rootEl.classList.toggle("is-name-crowded", crowded);
    });
  }

  function updateLogoCrowding(restScreenPx) {
    const items = dynamicNodes.restaurants;
    if (!items.length) return;
    const { scale } = state;
    // 每個圖示只按它與最近另一間餐廳的真實距離縮小；距離 >= 圖示直徑 + 6px 時保持原大小
    const need = restScreenPx + 6;
    const minFactor = 0.55;
    items.forEach((it, i) => {
      let nearest = Infinity;
      items.forEach((o, j) => {
        if (i === j) return;
        nearest = Math.min(nearest, Math.hypot(o.rest.x - it.rest.x, o.rest.y - it.rest.y) * scale);
      });
      const factor = nearest < need ? clamp(minFactor, nearest / need, 1) : 1;
      it.crowdFactor = factor;
      const badgeScale = Number(it.badgeScaleEl.dataset.baseScale || 1) * factor;
      it.badgeScaleEl.setAttribute("transform", `scale(${badgeScale.toFixed(4)})`);
    });
    updateCrowdedNames();
    // 名稱標籤位置有 0.22s 過渡：過渡完成後再量一次，避免用過渡中的位置判斷擠迫
    clearTimeout(crowdedNamesTimer);
    crowdedNamesTimer = setTimeout(updateCrowdedNames, 320);
  }
  let crowdedNamesTimer = null;

  /* ========================================================================
     平滑縮放與「返回醫院」平移控制
     ======================================================================== */

  function stopPanAnimation() {
    if (state.panAnimId) {
      cancelAnimationFrame(state.panAnimId);
      state.panAnimId = null;
    }
  }

  /**
   * 以螢幕指定座標 (screenX, screenY) 為錨點進行縮放
   */
  function zoomAtScreenPoint(newScale, screenX, screenY) {
    const clampedScale = clamp(state.minScale, newScale, state.maxScale);
    if (Math.abs(clampedScale - state.scale) < 1e-6) return;

    // 計算縮放前該螢幕點對應的世界座標，縮放後保持同一世界座標位於該螢幕點下
    const worldX = state.camX + (screenX - state.vw / 2) / state.scale;
    const worldY = state.camY + (screenY - state.vh / 2) / state.scale;

    state.scale = clampedScale;
    state.camX = worldX - (screenX - state.vw / 2) / state.scale;
    state.camY = worldY - (screenY - state.vh / 2) / state.scale;

    clampCameraBounds();
    scheduleRender();
  }

  /**
   * 「返回醫院」：保持目前縮放等級 (state.scale)，平滑將畫面中心移回伊利沙伯醫院
   */
  function recenterToHospital() {
    stopPanAnimation();
    const startX = state.camX;
    const startY = state.camY;
    const targetX = mapGeo.hospital.x;
    const targetY = mapGeo.hospital.y;

    if (Math.hypot(targetX - startX, targetY - startY) < 1) {
      state.camX = targetX;
      state.camY = targetY;
      scheduleRender();
      return;
    }

    const duration = 360;
    const startTime = performance.now();

    function step(now) {
      const t = clamp(0, (now - startTime) / duration, 1);
      // Cubic ease-out
      const ease = 1 - Math.pow(1 - t, 3);
      state.camX = startX + (targetX - startX) * ease;
      state.camY = startY + (targetY - startY) * ease;
      clampCameraBounds();
      applyCameraTransform();

      if (t < 1) {
        state.panAnimId = requestAnimationFrame(step);
      } else {
        state.panAnimId = null;
      }
    }

    state.panAnimId = requestAnimationFrame(step);
  }

  /* ========================================================================
     滑鼠與多點觸控手勢處理（桌面滾輪／拖曳、iPhone & iPhone Duo 單指平移／雙指捏合）
     ======================================================================== */

  // 擠在一起的圖示：回傳真實位置（螢幕座標）離點擊點最近的餐廳；圖示不重疊時等同原本點中的圖示
  function nearestOverlappingMarker(clientX, clientY) {
    const rect = svg.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const { vw, vh, camX, camY, scale } = state;
    const tx = vw / 2 - camX * scale;
    const ty = vh / 2 - camY * scale;
    let best = null;
    let bestD = Infinity;
    for (const it of dynamicNodes.restaurants) {
      const d = Math.hypot(px - (tx + it.rest.x * scale), py - (ty + it.rest.y * scale));
      if (d < bestD) { bestD = d; best = it.rootEl; }
    }
    return best;
  }

  function setupInteractions() {
    const activePointers = new Map();
    let gestureState = {
      startX: 0,
      startY: 0,
      maxMove: 0,
      downRestaurantEl: null,
      isDragging: false,
      prevMidX: 0,
      prevMidY: 0,
      prevPinchDist: 0
    };

    function getSvgRelativePos(clientX, clientY) {
      const rect = svg.getBoundingClientRect();
      return {
        x: clientX - rect.left,
        y: clientY - rect.top
      };
    }

    // 桌面滑鼠滾輪／觸控板雙指縮放
    svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        stopPanAnimation();
        const pos = getSvgRelativePos(e.clientX, e.clientY);
        const sensitivity = e.ctrlKey ? 0.009 : 0.0018;
        const delta = clamp(-140, e.deltaY, 140);
        const factor = Math.exp(-delta * sensitivity);
        zoomAtScreenPoint(state.scale * factor, pos.x, pos.y);
      },
      { passive: false }
    );

    // 防止 iOS Safari 預設手勢干擾地圖捏合
    ["gesturestart", "gesturechange", "gestureend"].forEach((evtName) => {
      svg.addEventListener(evtName, (e) => e.preventDefault(), { passive: false });
    });

    svg.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      stopPanAnimation();
      if (randomSelect.active) randomSelect.pointerDown = true;

      const pos = getSvgRelativePos(e.clientX, e.clientY);
      activePointers.set(e.pointerId, pos);

      if (activePointers.size === 1) {
        let markerEl = e.target.closest ? e.target.closest(".restaurant-marker") : null;
        gestureState.startX = pos.x;
        gestureState.startY = pos.y;
        gestureState.maxMove = 0;
        // 圖示擠在一起、觸控範圍互相重疊時：改揀真實位置離手指／滑鼠最近的餐廳
        if (markerEl) markerEl = nearestOverlappingMarker(e.clientX, e.clientY) || markerEl;
        gestureState.downRestaurantEl = markerEl;
        gestureState.isDragging = false;
        gestureState.prevMidX = pos.x;
        gestureState.prevMidY = pos.y;
      } else if (activePointers.size === 2) {
        // 進入雙指捏合縮放模式
        cancelRandomSelect();
        gestureState.downRestaurantEl = null;
        const pts = Array.from(activePointers.values());
        gestureState.prevMidX = (pts[0].x + pts[1].x) / 2;
        gestureState.prevMidY = (pts[0].y + pts[1].y) / 2;
        gestureState.prevPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }
    });

    svg.addEventListener("pointermove", (e) => {
      if (!activePointers.has(e.pointerId)) return;
      const pos = getSvgRelativePos(e.clientX, e.clientY);
      activePointers.set(e.pointerId, pos);

      if (activePointers.size === 1) {
        const moveDist = Math.hypot(pos.x - gestureState.startX, pos.y - gestureState.startY);
        if (moveDist > gestureState.maxMove) {
          gestureState.maxMove = moveDist;
        }

        if (!gestureState.isDragging && gestureState.maxMove > 5) {
          gestureState.isDragging = true;
          cancelRandomSelect();
          svg.classList.add("is-dragging");
          try {
            svg.setPointerCapture(e.pointerId);
          } catch (_) {}
        }

        if (gestureState.isDragging) {
          const dx = pos.x - gestureState.prevMidX;
          const dy = pos.y - gestureState.prevMidY;
          state.camX -= dx / state.scale;
          state.camY -= dy / state.scale;
          clampCameraBounds();
          scheduleRender();
        }

        gestureState.prevMidX = pos.x;
        gestureState.prevMidY = pos.y;
      } else if (activePointers.size >= 2) {
        const pts = Array.from(activePointers.values());
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);

        // 同步跟隨雙指中心點平移
        const dx = midX - gestureState.prevMidX;
        const dy = midY - gestureState.prevMidY;
        state.camX -= dx / state.scale;
        state.camY -= dy / state.scale;

        // 同步按雙指距離比例縮放
        if (gestureState.prevPinchDist > 8 && dist > 8) {
          const pinchFactor = dist / gestureState.prevPinchDist;
          zoomAtScreenPoint(state.scale * pinchFactor, midX, midY);
        } else {
          clampCameraBounds();
          scheduleRender();
        }

        gestureState.prevMidX = midX;
        gestureState.prevMidY = midY;
        gestureState.prevPinchDist = dist;
      }
    });

    function handlePointerEnd(e) {
      if (!activePointers.has(e.pointerId)) return;
      const wasSingleTap =
        activePointers.size === 1 &&
        gestureState.maxMove <= 8 &&
        gestureState.downRestaurantEl !== null;
      const tappedMarker = gestureState.downRestaurantEl;

      activePointers.delete(e.pointerId);

      if (activePointers.size === 1) {
        // 從雙指放開一指回到單指時，重設基準點避免畫面跳動
        const remaining = Array.from(activePointers.values())[0];
        gestureState.prevMidX = remaining.x;
        gestureState.prevMidY = remaining.y;
        gestureState.downRestaurantEl = null;
      } else if (activePointers.size === 0) {
        svg.classList.remove("is-dragging");
        gestureState.isDragging = false;
        gestureState.downRestaurantEl = null;
      }

      if (wasSingleTap && tappedMarker && tappedMarker.__restaurantData) {
        const { rest, cat } = tappedMarker.__restaurantData;
        openRestaurantPopup(rest, cat, tappedMarker);
      }
    }

    svg.addEventListener("pointerup", handlePointerEnd);
    svg.addEventListener("pointercancel", handlePointerEnd);

    // 「返回醫院」按鈕
    backHospitalBtn.addEventListener("click", () => {
      cancelRandomSelect();
      recenterToHospital();
    });

    if (randomSelectBtn) {
      randomSelectBtn.addEventListener("click", () => {
        startRandomSelect();
      });
    }

    // 彈出確認視窗關閉事件（點擊「否」、右上角「×」、點擊背景或按 Esc；點擊「是」開啟新分頁後亦自動收起）
    popupNoBtn.addEventListener("click", closeRestaurantPopup);
    popupCloseBtn.addEventListener("click", closeRestaurantPopup);
    popupYesLink.addEventListener("click", () => {
      setTimeout(closeRestaurantPopup, 80);
    });
    popupBackdrop.addEventListener("click", (e) => {
      if (e.target === popupBackdrop) {
        closeRestaurantPopup();
      }
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && popupBackdrop.classList.contains("is-open")) {
        closeRestaurantPopup();
      }
    });

    // 視窗尺寸或裝置旋轉／雙屏切換自適應
    const handleResize = () => {
      updateViewportMetrics(true);
      scheduleRender();
    };
    window.addEventListener("resize", handleResize);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", handleResize);
    }
  }


  /* ========================================================================
     Random select：從 data.json 的全部餐廳中等機會抽出一間
     ======================================================================== */

  let randomSelectPool = [];
  let lastRandomRestaurant = null;
  const randomSelect = {
    active: false,
    locked: false,
    token: 0,
    timers: [],
    panId: null,
    pointerDown: false
  };

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function clearRandomTimers() {
    randomSelect.timers.forEach((id) => clearTimeout(id));
    randomSelect.timers = [];
    if (randomSelect.panId) {
      cancelAnimationFrame(randomSelect.panId);
      randomSelect.panId = null;
    }
  }

  function dieFace() {
    return randomSelectBtn ? randomSelectBtn.querySelector(".random-select-die-face") : null;
  }

  function resetDie() {
    const face = dieFace();
    if (face) {
      face.style.transition = "none";
      face.style.transform = "rotate(-8deg)";
    }
    if (randomSelectBtn) {
      randomSelectBtn.classList.remove("is-pressed", "is-rolling");
    }
  }

  function setRandomBusy(busy) {
    randomSelect.locked = busy;
    if (!randomSelectBtn) return;
    if (busy) randomSelectBtn.setAttribute("aria-busy", "true");
    else randomSelectBtn.removeAttribute("aria-busy");
  }

  function cancelRandomSelect() {
    if (!randomSelect.active) return;
    randomSelect.token += 1;
    randomSelect.active = false;
    clearRandomTimers();
    resetDie();
    setRandomBusy(false);
  }

  function releaseRandomLockIfPopupClosed() {
    if (!popupBackdrop.classList.contains("is-open")) setRandomBusy(false);
  }

  function pickRandomRestaurant() {
    const pool = randomSelectPool.filter(Boolean);
    if (!pool.length) return null;
    let choices = pool;
    if (lastRandomRestaurant && pool.length > 1) {
      choices = pool.filter((r) => r !== lastRandomRestaurant);
      if (!choices.length) choices = pool;
    }
    const pick = choices[Math.floor(Math.random() * choices.length)];
    lastRandomRestaurant = pick;
    return pick;
  }

  function markerForRestaurant(restaurant) {
    for (const item of dynamicNodes.restaurants) {
      if (item.rootEl.__restaurantData && item.rootEl.__restaurantData.rest === restaurant) {
        return item.rootEl;
      }
    }
    return null;
  }

  function announceRandomResult(restaurant) {
    if (!randomSelectLive) return;
    randomSelectLive.textContent = "";
    randomSelectLive.textContent = restaurant.name;
  }

  function finishRandomSelect(restaurant, token, withLift) {
    if (token !== randomSelect.token || !randomSelect.active) return;
    const marker = markerForRestaurant(restaurant);
    const cat = marker && marker.__restaurantData ? marker.__restaurantData.cat : resolveCategory(restaurant.category);
    if (withLift && marker) marker.classList.add("is-selected");
    randomSelect.active = false;
    openRestaurantPopup(restaurant, cat, marker);
    announceRandomResult(restaurant);
    resetDie();
    setRandomBusy(true);
  }

  function panToRestaurant(restaurant, duration, token, done) {
    const startX = state.camX;
    const startY = state.camY;
    const targetX = restaurant.x;
    const targetY = restaurant.y;
    if (Math.hypot(targetX - startX, targetY - startY) < 1 || duration <= 0) {
      state.camX = targetX;
      state.camY = targetY;
      clampCameraBounds();
      applyCameraTransform();
      done();
      return;
    }
    const startTime = performance.now();
    function step(now) {
      if (token !== randomSelect.token || !randomSelect.active) {
        randomSelect.panId = null;
        return;
      }
      const t = clamp(0, (now - startTime) / duration, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      state.camX = startX + (targetX - startX) * ease;
      state.camY = startY + (targetY - startY) * ease;
      clampCameraBounds();
      applyCameraTransform();
      if (t < 1) {
        randomSelect.panId = requestAnimationFrame(step);
      } else {
        randomSelect.panId = null;
        done();
      }
    }
    randomSelect.panId = requestAnimationFrame(step);
  }

  function startRandomSelect() {
    if (!randomSelectBtn || randomSelect.locked || randomSelect.active) return;
    if (popupBackdrop.classList.contains("is-open")) return;
    const restaurant = pickRandomRestaurant();
    if (!restaurant) return;

    randomSelect.token += 1;
    const token = randomSelect.token;
    randomSelect.active = true;
    setRandomBusy(true);
    clearRandomTimers();

    const reduced = prefersReducedMotion();
    if (reduced) {
      state.camX = restaurant.x;
      state.camY = restaurant.y;
      clampCameraBounds();
      applyCameraTransform();
      finishRandomSelect(restaurant, token, false);
      return;
    }

    randomSelectBtn.classList.add("is-pressed");
    const face = dieFace();
    if (face) {
      face.style.transition = "none";
      face.style.transform = "rotate(-8deg)";
    }

    randomSelect.timers.push(setTimeout(() => {
      if (token !== randomSelect.token) return;
      randomSelectBtn.classList.remove("is-pressed");
      randomSelectBtn.classList.add("is-rolling");
      if (face) {
        face.style.transition = "transform 780ms cubic-bezier(0.2, 0.7, 0.2, 1)";
        face.style.transform = "rotate(712deg)";
      }
    }, 120));

    randomSelect.timers.push(setTimeout(() => {
      if (token !== randomSelect.token) return;
      randomSelectBtn.classList.remove("is-rolling");
      if (face) {
        face.style.transition = "transform 120ms ease-out";
        face.style.transform = "rotate(-8deg)";
      }
    }, 900));

    randomSelect.timers.push(setTimeout(() => {
      if (token !== randomSelect.token || !randomSelect.active) return;
      const dist = Math.hypot(restaurant.x - state.camX, restaurant.y - state.camY);
      const duration = dist < 40 ? 360 : 480;
      panToRestaurant(restaurant, duration, token, () => {
        if (token !== randomSelect.token || !randomSelect.active) return;
        const marker = markerForRestaurant(restaurant);
        if (marker) marker.classList.add("is-selected");
        randomSelect.timers.push(setTimeout(() => {
          finishRandomSelect(restaurant, token, true);
        }, 220));
      });
    }, 1020));
  }

  /* ========================================================================
     餐廳 Google 地圖確認彈出視窗
     ======================================================================== */

  function openRestaurantPopup(restaurant, categoryInfo, markerEl) {
    if (state.selectedMarkerEl) {
      state.selectedMarkerEl.classList.remove("is-selected");
    }
    state.selectedMarkerEl = markerEl || null;
    if (state.selectedMarkerEl) {
      state.selectedMarkerEl.classList.add("is-selected");
    }

    popupRestaurantName.textContent = restaurant.name;
    popupCategoryTag.textContent = categoryInfo.zh;
    popupCategoryTag.style.backgroundColor = categoryInfo.bg;
    popupCategoryTag.style.borderColor = categoryInfo.border;

    popupIconPreview.innerHTML = `
      <svg width="54" height="54" viewBox="-28 -28 56 56" aria-hidden="true">
        <g transform="scale(1.7)">${categoryInfo.svg}</g>
      </svg>
    `;

    popupYesLink.href = resolveGoogleMapsUrl(restaurant);
    popupBackdrop.classList.add("is-open");
    popupBackdrop.setAttribute("aria-hidden", "false");
    popupYesLink.focus({ preventScroll: true });
  }

  function closeRestaurantPopup() {
    popupBackdrop.classList.remove("is-open");
    popupBackdrop.setAttribute("aria-hidden", "true");
    setRandomBusy(false);
    if (state.selectedMarkerEl) {
      state.selectedMarkerEl.classList.remove("is-selected");
      state.selectedMarkerEl = null;
    }
  }

  /* ========================================================================
     啟動流程
     ======================================================================== */

  function updateRestaurantCounter(count) {
    const el = document.getElementById("restaurant-counter");
    if (!el) return;
    el.textContent = String(count);
    el.setAttribute("aria-label", "現有 " + count + " 間餐廳");
    el.hidden = false;
  }

  async function init() {
    renderBaseMap();
    updateViewportMetrics(false);

    // 初始置中於伊利沙伯醫院
    state.camX = mapGeo.hospital.x;
    state.camY = mapGeo.hospital.y;
    applyCameraTransform();
    setupInteractions();

    try {
      const response = await fetch("./data/data.json", { cache: "no-cache" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      const stations = Array.isArray(data.mtrStations) ? data.mtrStations : [];
      const restaurants = Array.isArray(data.restaurants) ? data.restaurants : [];

      renderMtrStations(stations);
      renderRestaurants(restaurants);
      randomSelectPool = restaurants;
      updateRestaurantCounter(restaurants.length);
      refineAllLabelPills();
      applyCameraTransform();

      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => {
          refineAllLabelPills();
          scheduleRender();
        });
      }
    } catch (err) {
      // 若使用者解壓縮 zip 後直接以本機 file:// 雙擊開啟 index.html，自動回退至內建初始資料以便即時預覽；部署至 GitHub Pages 時則一律讀取 data/data.json
      if (window.location.protocol === "file:" && window.HK_FALLBACK_DATA) {
        renderMtrStations(window.HK_FALLBACK_DATA.mtrStations || []);
        randomSelectPool = window.HK_FALLBACK_DATA.restaurants || [];
        renderRestaurants(randomSelectPool);
        refineAllLabelPills();
        applyCameraTransform();
        if (document.fonts && document.fonts.ready) {
          document.fonts.ready.then(() => {
            refineAllLabelPills();
            scheduleRender();
          });
        }
        return;
      }
      console.error("無法載入地圖資料檔 data/data.json：", err);
      showToast("無法載入餐廳及港鐵站資料，請確認透過網頁伺服器或 GitHub Pages 開啟。");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
