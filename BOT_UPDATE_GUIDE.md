# Future Update Note (for Bots) — 自動新增餐廳與港鐵站操作指南

This internal guide specifies the **exact 4-step procedure** an automated bot or AI agent must follow when given **only a new restaurant name** (e.g. `"澳洲牛奶公司"` or `"華嫂冰室 (尖沙咀)"`) to add to this Hong Kong Food Map.

All dynamic restaurant and MTR data lives in a **single file**: `data/data.json`. No HTML, CSS, or JS changes are required when adding new restaurants or MTR stations.

---

## Step 1: Look Up the Google Maps Link

1. Search for the restaurant in **Hong Kong** to verify its exact branch/street address (and approximate latitude/longitude if available).
2. **Prefer a direct Google Maps place link** (`https://www.google.com/maps/place/...` or `https://maps.app.goo.gl/...`) when a verified, working direct place URL is available.
3. **Otherwise**, construct a clean Google Maps Search URL using the restaurant name, street/district (if known), and `"香港"`:
   ```text
   https://www.google.com/maps/search/?api=1&query=<URL-encoded Restaurant Name + Hong Kong>
   ```
   *Example:*
   - Input: `泰泰` (located at 佐敦庇利金街42號)
   - Fallback Search URL: `https://www.google.com/maps/search/?api=1&query=%E6%B3%B0%E6%B3%B0%20%E4%BD%90%E6%95%A6%E5%BA%87%E5%88%A9%E9%87%91%E8%A1%9742%E8%99%9F`

---

## Step 2: Assign the Most Suitable Category

Pick **exactly one** `category` string from the 13 supported categories below (case-sensitive match preferred):

| `category` value in JSON | UI Chinese Label | When to choose this category |
| :--- | :--- | :--- |
| `"Café"` | 咖啡店 | Specialty coffee shops, western-style cafés, brunch cafés, tea rooms |
| `"Cha Chaan Teng"` | 茶餐廳 | Hong Kong-style cafés (茶餐廳 / 冰室), pineapple bun, HK milk tea, macaroni soup |
| `"Japanese"` | 日本菜 | Sushi, izakaya, donburi, tonkatsu, omakase, teppanyaki, Japanese定食 (note: pure ramen shops can use `"Noodle"` or `"Japanese"`, prefer `"Japanese"` unless noodle-focused) |
| `"Korean"` | 韓國菜 | Korean BBQ, bibimbap, fried chicken, army stew, Korean street food |
| `"Noodle"` | 粉麵 | Cart noodles (車仔麵), wonton noodles (雲吞麵), beef brisket noodles,米線 (TamJai/Yunnan), pho, ramen |
| `"Dim Sum / Chinese"` | 點心／中菜 | Dim sum teahouses (飲茶點心), Cantonese roast meats (燒味), Chiu Chow, Shanghainese, Sichuan, claypot rice |
| `"Hotpot"` | 火鍋 | Cantonese hotpot, Sichuan spicy hotpot, Taiwanese/Japanese shabu-shabu, chicken pot (雞煲) |
| `"Thai"` | 泰國菜 | Thai restaurants, Tom Yum, Pad Thai, Thai skewers/grill |
| `"Fast Food"` | 快餐 | Burgers, fried chicken chains, quick-service takeaway chains (McDonald's, KFC, Café de Coral, Fairwood, Mos Burger) |
| `"Bakery & Dessert"` | 烘焙及甜品 | Bakeries, cake shops, Cantonese sweet soups (糖水舖), ice cream, waffles, bubble tea/dessert cafés |
| `"Vegetarian / Healthy"` | 素食／健康餐 | Vegetarian/vegan restaurants, salad/poke bowls, low-GI/healthy meal boxes |
| `"Curry"` | 咖喱 | Curry rice, curry specialty shops, Japanese curry, Hong Kong curry (咖喱 / 咖哩). Do not use this for an existing restaurant unless it is meant to be curry. |
| `"Others"` | 其他 | Southeast Asian non-curry specialty (e.g. Malaysian / Indian / Vietnamese non-noodle), Western steakhouse, Italian, Mexican, fusion, or anything not covered above |

---

## Step 3: Determine a Reasonable Approximate `x` / `y` Position

The map covers **all of Hong Kong** using a single, consistent linear coordinate system (`x` increases East/right, `y` increases South/down, `200 units ≈ 1 km`, `1 unit ≈ 5 meters`) anchored at **Queen Elizabeth Hospital (`伊利沙伯醫院`) = `(6500, 5200)`**.

### 3A. Coordinate Formula (from Latitude & Longitude)
If you know the restaurant's approximate WGS84 `(lat, lng)`:
```javascript
x = Math.round(6500 + (lng - 114.1745) * 20600);
y = Math.round(5200 - (lat - 22.3088) * 22226);
```
*(Valid Hong Kong map bounds: `x` in `500..11100`, `y` in `300..8200`.)*

### 3B. Reference Anchor Coordinates (Preserve Visual Relationships!)
Always verify that your computed `(x, y)` sits on the **correct side** of nearby main streets, MTR stations, and Queen Elizabeth Hospital:

- **Core Center**:
  - **伊利沙伯醫院 (Queen Elizabeth Hospital)**: `(6500, 5200)`
- **Focused Kowloon Street Centerlines**:
  - `彌敦道` (Nathan Road, north-to-south spine): runs from `x = 6372` (at Prince Edward `y = 4851`) → `x = 6395` (Mong Kok `y = 4967`) → `x = 6422` (Yau Ma Tei `y = 5104`) → `x = 6442` (Jordan `y = 5289`) → `x = 6453` (TST `y = 5442`).
    - *Rule:* Locations **west** of Nathan Road (e.g. 庇利金街, 上海街, 廟街, 廣東道) MUST have `x` **smaller** than Nathan Road at that `y`. Locations **east** of Nathan Road (e.g. THE FOREST / 奶路臣街東段, 通菜街, 花園街, 加連威老道) MUST have `x` **larger** than Nathan Road at that `y`.
  - `太子道西` (Prince Edward Rd W): `y ≈ 4845`
  - `亞皆老街` (Argyle St): `y ≈ 4965`
  - `奶路臣街` (Nelson St): `y ≈ 4986`
  - `窩打老道` (Waterloo Rd): passes `(6422, 5104)` going northeast toward `(6556, 4962)`
  - `衛理道` (Wylie Rd): loops north/east of QEH around `(6475..6530, 5120..5195)`
  - `加士居道` (Gascoigne Rd): runs immediately **south** of QEH along `y ≈ 5225..5250` (`x = 6432..6585`)
  - `公主道` (Princess Margaret Rd): runs **east** of QEH along `x ≈ 6580`
  - `佐敦道` (Jordan Rd): `y ≈ 5275..5290`
  - `柯士甸道` (Austin Rd): `y ≈ 5335`
  - `梳士巴利道` (Salisbury Rd, TST waterfront): `y ≈ 5505` (do not place TST land restaurants south of `y = 5515`, which is Victoria Harbour!)
- **10 Built-in MTR Stations**:
  - `太子` (Prince Edward): `(6372, 4851)`
  - `旺角東` (Mong Kok East): `(6461, 4907)`
  - `旺角` (Mong Kok): `(6395, 4967)`
  - `油麻地` (Yau Ma Tei): `(6422, 5104)`
  - `何文田` (Ho Man Tin): `(6669, 5187)`
  - `佐敦` (Jordan): `(6442, 5289)`
  - `柯士甸` (Austin): `(6337, 5302)`
  - `紅磡` (Hung Hom): `(6646, 5331)`
  - `尖沙咀` (Tsim Sha Tsui): `(6453, 5442)`
  - `尖東` (East Tsim Sha Tsui): `(6498, 5498)`
- **Other Hong Kong Districts (for expansion across HK)**:
  - Central (`中環`): `~(6120, 5795)` | Wan Chai (`灣仔`): `~(6480, 5880)` | Causeway Bay (`銅鑼灣`): `~(6690, 5840)` | Quarry Bay (`鰂魚涌`): `~(7260, 5660)` | Aberdeen (`香港仔`): `~(6100, 6540)`
  - Sham Shui Po (`深水埗`): `~(6190, 4710)` | Kowloon City (`九龍城`): `~(6810, 4740)` | Kwun Tong (`觀塘`): `~(7550, 5120)` | Tseung Kwan O (`將軍澳`): `~(8260, 5210)`
  - Tsuen Wan (`荃灣`): `~(5320, 3810)` | Sha Tin (`沙田`): `~(6790, 3590)` | Tai Po (`大埔`): `~(6330, 2040)` | Tuen Mun (`屯門`): `~(2430, 3330)` | Yuen Long (`元朗`): `~(3530, 2180)` | Sai Kung (`西貢`): `~(8500, 3540)` | Tung Chung (`東涌`): `~(1690, 5630)`

### 3C. Anti-Overlap Visual Nudging Rule
After computing `(x, y)`, check existing entries in `data/data.json`:
- Keep at least **`24–32` units** separating a new restaurant from an existing restaurant, MTR station, or `(6500, 5200)` (the hospital) so round icons stay airy and readable at the default 1 km zoom, while preserving the correct side of the street.

---

## Step 4: Add the New Entry to `data/data.json`

Append a JSON object to the `"restaurants"` array in `data/data.json` using this exact schema:

```json
{
  "name": "餐廳中文名稱",
  "x": 6414,
  "y": 5304,
  "category": "Thai",
  "googleMapsLink": "https://www.google.com/maps/search/?api=1&query=..."
}
```

### Checklist Before Saving `data/data.json`
- [ ] Valid UTF-8 JSON syntax (no trailing commas!).
- [ ] `name` is the Chinese display name shown on the map and popup.
- [ ] `x` and `y` are integers preserving street/MTR/hospital visual relationships.
- [ ] `category` matches one of the 13 exact category names in Step 2.
- [ ] `googleMapsLink` starts with `https://` (direct Google Maps place link preferred, or search URL with Hong Kong context).

*(Optional: To add a new MTR station later, append `{ "name": "銅鑼灣", "x": 6690, "y": 5840 }` to `"mtrStations"` in `data/data.json` using the same coordinate formula.)*
