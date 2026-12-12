# Earth3D

Ứng dụng **dạy học vị trí các nước trên quả địa cầu 3D**, chạy **hoàn toàn offline**
trên Android, thiết kế riêng cho **OPPO Find N5 ở tư thế ngang (landscape)**.

Mục tiêu thiết kế: **ít chữ, nhiều icon, gọn** — trẻ nhìn là hiểu ngay, không phải đọc.

---

## 1. Tính năng

| Nhóm | Mô tả |
|---|---|
| **Quả địa cầu 3D** | 241 lãnh thổ, tô màu theo **châu lục** (mỗi châu một họ màu riêng), đường biên giới và bờ biển vẽ kiểu nét đứt chạy được. |
| **Chọn nước** | Chạm vào bản đồ để chọn. Ở chế độ *Tập trung*, các nước khác mờ đi và quả cầu bay tới đúng vị trí. |
| **Tìm kiếm** | Gõ có dấu hoặc không dấu đều ra (`viet` → **Việt Nam**). Có cờ, tên và châu lục. |
| **Thẻ thông tin** | Diện tích, dân số, thủ đô — rút gọn cho đọc nhanh. |
| **Tấm chi tiết** | 4 nhóm: **Tổng quan / Địa lý / Kinh tế / Xã hội**; 4 chỉ số quan trọng hiện ngay không cần đổi tab. |
| **Chế độ hỏi đáp** | 6 dạng câu hỏi lấy từ dữ liệu thật: cờ, thủ đô, diện tích, châu lục, khu vực, dân số. Luôn 4 lựa chọn, 3 đáp án sai **cùng châu lục** để câu hỏi có sức phân biệt thật. |
| **Lớp hiển thị** | Bật/tắt: biển, nổi đất, quầng khí, xích đạo, lưới 30°, tên nước, tập trung, tự xoay. Lựa chọn được **nhớ lại**. |
| **Chế độ không gian** | Nền tối, viền sáng. |
| **Chú giải màu** | 6 màu tương ứng 6 châu lục. |
| **Đọc thành thanh** | Nút loa đọc tên nước bằng tiếng Việt (TTS). |

### Phím tắt (bàn phím)

`/` tìm · `R` ngẫu nhiên · `H` về đầu · `Y` lớp hiển thị · `L` chú giải · `Q` hỏi đáp · `Esc` đóng

---

## 2. Chạy thử trên máy tính

```bash
npm install          # puppeteer-core + sharp (chỉ dùng cho kiểm thử và build icon)
npm run serve        # http://localhost:8899
```

> Phải qua `http://` chứ không phải `file://`, vì ứng dụng dùng **ES module** và `fetch`.

Kiểm thử tự động (mô phỏng khung ngang của Find N5, chụp ảnh từng trạng thái):

```bash
npm run shoot        # ảnh nằm trong .shots/
```

Các bài kiểm tra khác:

```bash
npm run audit             # audit offline: cú pháp JS, đường dẫn import/tài nguyên, Git LFS
node tools/htmlcheck.mjs   # kiểm tra phần tử UI có bị lồng nhầm không
node tools/csscheck.mjs    # xem trình duyệt parse được bao nhiêu rule CSS
node tools/quizcheck.mjs   # kiểm tra chế độ hỏi đáp
node tools/diag.mjs        # in lỗi console + trạng thái DOM
```

Các bài kiểm tra Puppeteer dùng Chrome/Chromium/Edge tìm thấy trên `PATH`;
đặt `BROWSER_PATH` nếu trình duyệt ở vị trí riêng. Server dev bind `0.0.0.0`
để có thể xem qua môi trường preview.

---

## 3. Đóng gói APK

### Yêu cầu

* **JDK 17 trở lên** (Android Studio đi kèm là đủ)
* **Android SDK** — đặt biến môi trường `ANDROID_HOME`

### Build

```bat
build-apk.bat
```

Tương đương thủ công:

```bat
node tools\sync-android.mjs      :: copy web\ -> android\app\src\main\assets\www + sinh icon
cd android
gradlew.bat assembleDebug
```

APK nằm ở `android/app/build/outputs/apk/debug/`.

### Bản phát hành

```bat
keytool -genkey -v -keystore earth3d.jks -keyalg RSA -keysize 2048 -validity 10000 -alias earth3d
```


---

## 4. Vì sao chạy offline được

* Ứng dụng **không khai báo quyền `INTERNET`** trong `AndroidManifest.xml` — về mặt kỹ thuật
  nó *không thể* gọi ra mạng.
* Toàn bộ dữ liệu nằm trong `android/app/src/main/assets/www/` và được phục vụ qua
  `WebViewAssetLoader` trên miền ảo `https://appassets.androidplatform.net`. Nhờ dùng
  `https` ảo này mà ES module, `fetch` và `localStorage` hoạt động y hệt trên web.
* Dữ liệu World Bank đã được **chụp sẵn** vào `data/wb-snapshot.json` bằng
  `tools/fetch-wb-data.mjs` — không gọi API lúc chạy.

---

## 5. Cấu trúc

```
web/                     ← mã nguồn ứng dụng web (chính là app)
  index.html
  manifest.webmanifest
  src/
    data.js              tải & chuẩn hoá dữ liệu
    geo.js               lat/lon → vec3, tessellation, bbox hit-test
    palette.js           bảng màu theo châu lục
    globe.js             lõi Three.js: dựng đất, chọn, bay, nhãn, render loop
    labels.js            lớp nhãn nổi + chống chồng lấn
    quiz.js              chế độ hỏi đáp
    ui.js                nối DOM ↔ globe
    styles.css           hệ thiết kế
  data/                  countries-50m.json, countries.json, wb-snapshot.json
  vendor/                three.module.js (r128), topojson-client
  icons/

android/                 ← vỏ WebView cho APK
  app/src/main/assets/www/   (sinh tự động từ web/ — KHÔNG sửa tay)
  app/src/main/java/com/earth3d/app/MainActivity.java

tools/
  serve.mjs              máy chủ tĩnh cho dev
  sync-android.mjs       đồng bộ web/ → assets/www + sinh icon launcher
  make-icons.mjs         sinh icon PNG từ icon.svg
  fetch-wb-data.mjs      chụp số liệu World Bank
  shoot.mjs              kiểm thử + chụp ảnh
  diag.mjs csscheck.mjs probe.mjs htmlcheck.mjs quizcheck.mjs
```

> `android/app/src/main/assets/www/` được **sinh ra từ `web/`**. Luôn sửa ở `web/`
> rồi chạy `node tools/sync-android.mjs`, đừng sửa trực tiếp trong `assets/`.

---

## 6. Ghi chú kỹ thuật

**Three.js phải là bản ES module.** `globe.js` và `geo.js` dùng
`import * as THREE from '../vendor/three.module.js'`. Nếu dùng nhầm bản UMD
(`three.min.js`), UMD sẽ gán vào `this` — mà trong ES module `this` là `undefined`
— và ứng dụng sẽ hỏng với lỗi rất khó đoán.

**TopoJSON phải nạp bằng `<script>` cổng** (không phải module) vì bản phát hành là
UMD; nó tạo global `window.topojson`.

**Quả địa cầu không bị bóp dẹt.** `globe.js` gọi `resize()` ngay khi khởi tạo;
nếu bỏ, `camera.aspect` còn mặc định bằng 1 và quả cầu sẽ ra hình bầu dục.

**Giảm bớt độ nổi cao của đất.** Bản gốc nâng đất lên bán kính 1.018 (cao hơn mặt
nước ~130km). Khi bay tới nước nhỏ, các "vách" đó lộ ra như mảnh kính tối.
Bản này dùng 1.0055 (~35km) — vẫn thấy rõ đất nổi ở cự ly toàn cầu, nhưng khi
phóng to thì bề mặt phẳng và sạch.

**Hit-test dùng bbox prefilter** nên nhanh hơn nhiều so với quét toàn bộ vòng polygon.

**Governor độ phân giải.** Đo thời gian khung hình theo cửa sổ ~2.2s; khung hình
chậm thì hạ DPR, dư thì nâng lên — giữ mượt trên Find N5 mà không phải tự đặt cứng.

---

## 7. Giấy phép dữ liệu

* Hình hình học: [Natural Earth](https://www.naturalearthdata.com/) 50m (public domain),
  xử lý qua `topojson-client`.
* Thông tin quốc gia: `restcountries`-style dataset (`countries.json`).
* Chỉ số: World Bank Open Data (CC BY 4.0).
* Three.js r128 — MIT.
* topojson-client — ISC.

Toàn bộ đã đóng gói cục bộ; không có request ra ngoài nào lúc chạy.
Thêm `signingConfigs` vào `android/app/build.gradle`, rồi `gradlew.bat assembleRelease`.