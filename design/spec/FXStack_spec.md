# FXStack — Đặc tả giao diện và tính năng

Tài liệu bàn giao cho phần code. Mọi chữ hiển thị trên giao diện (nhãn nút, tiêu đề) giữ nguyên tiếng Anh như trong ngoặc kép.
Prototype bấm được: https://claude.ai/artifact/28TanfLXKUXsVNdZEJ4xRo (khung 1440 × 900, có chế độ sáng / tối).

---

## 0. Tóm tắt thay đổi so với bản trước

**Thêm mới**
- Màn khởi động có 3 bước, sau đó chọn tab và chọn workspace (cũ / mới).
- Thanh "Importing" ở đáy cửa sổ. File nào load xong thì hiện ngay, không chờ load hết.
- Chế độ preview thumbnail: Live / On hover / Off (cho máy yếu).
- Hộp thoại "Render settings" có 2 tab (Thumbnail render, Seq render), chọn animation từ nhiều file JSON cùng lúc, có "Match source".
- Bảng "Render" ở đáy màn JSON Preview, có 2 tab hàng đợi.
- Thanh công cụ của cột Folders: Show (lọc loại file), List / Tree, Import folder, Collapse / Expand all, Hide panel.
- Màn "VFX edit" (thay cho màn Split), kèm hộp thoại "VFX export settings".
- Công tắc bật / tắt cho từng hiệu ứng.
- Thanh so sánh trước / sau (Compare).
- Thanh BG có nút tải ảnh lên làm nền.

**Bỏ đi**
- Ô search ở thanh trên cùng (đã chuyển vào vùng thumbnail của Library).
- Danh sách Tags trong tab Folders (chỉ hiện khi bấm tab Tags).
- Nút "Open JSON Preview" trong khung preview.
- Màn Split.
- Hộp thoại "Thumbnail render queue".
- Dòng "PNG sequences" ở thanh bên không còn mở màn khác.
- Ở tab Thumbnail render: bỏ Frame rate, Thumbnail size, Saved to, Transparent background.

---

## 1. Thanh trên cùng (header, dùng chung mọi màn)

- Bên trái: logo FXStack.
- **Chính giữa**: 2 tab "JSON Preview" | "Library" (segmented control, căn giữa thật sự theo bề ngang cửa sổ, không lệch theo cột trái).
- Bên phải: "Packs" (số pack), nút Rescan, nút Sáng / Tối, nút Settings.
- Không còn ô search ở đây.

## 2. Màn khởi động

Chạy theo 3 bước. Mỗi bước có chấm trạng thái: đang chạy là vòng xoay xanh, xong là chấm xanh lá có dấu tick.

1. **Loading app**: thanh tiến độ chạy tới khoảng 38%, dòng chữ "Loading app · interface, icons, Spine runtime 3.8".
2. **Loading data**: thanh chạy tới 100%, đếm số FX: "Loading data · Pack_01 · 0 → 1,828 / 1,828 FX · tags · thumbnails".
3. **Choose workspace**: ẩn thanh tiến độ, hiện 2 thẻ lớn:
   - **"Preview VFX"**: mở JSON, PNG sequence, ảnh; kiểm tra animation; render thumbnail hoặc sequence. Có nhãn JSON / PNG SEQ / IMAGE.
   - **"Library"**: duyệt pack theo folder hoặc tag, search, preview, import vào Spine. Có chip "Pack_01 · 1,828 FX", "7 tags".

Bấm vào một thẻ thì thẻ đó mở ra 2 lựa chọn (thẻ kia đóng lại):
- **"Load previous workspace"**, dòng phụ mô tả lần trước. Ví dụ: "lrsc45.json · 3 folders open · 2 h ago", hoặc "Pack_01 · Group by tag · lrsc45 selected".
- **"New workspace"**: mở màn trống của tab đó (xem mục 3).

Chuyển tab bằng header lúc đang làm việc thì **không** hỏi lại workspace.

## 3. Màn trống (New workspace)

- **Library**: tiêu đề "Set up your VFX library", 2 nút:
  - "Choose Library folder…": vào Library.
  - "Import packs…": mở hộp thoại Packs.
- **Preview VFX**: tiêu đề "Open VFX to preview", mô tả "Open a folder, or pick JSON, PNG sequence and image files. Every file inside a folder is listed, and shows up as it loads." 2 nút:
  - "Open Folder…": sang JSON Preview với cây thư mục trống, rồi import thư mục (thanh Importing chạy, file hiện dần).
  - "Open Files…": sang JSON Preview.
  - Có thêm dòng nhỏ "or drag files and folders here".
- Chọn "Load previous workspace" sau đó thì khôi phục cây thư mục cũ.

## 4. Thanh "Importing" (đáy cửa sổ)

- Cao 48px, nằm sát đáy cửa sổ, trượt lên khi bắt đầu import.
- Nội dung:
  - icon xoay
  - chữ "Importing"
  - tên ("pack Hero_Skills" / "folder Imported_FX")
  - thanh tiến độ
  - "x / N files"
  - tên file đang đọc (mono)
  - "Files show up as they load"
  - nút "Cancel"
- **Mỗi file load xong là hiện ngay** trong cây thư mục / lưới, không đợi load hết.
- Xong: icon thành dấu tick xanh lá, chữ "Done", thanh xanh lá, "Every file is ready". Khoảng 1.8 giây sau thì trượt xuống và biến mất.
- Cancel: dừng lại, giữ những file đã thêm, báo "Import cancelled · x of N files were added".
- Toast (thông báo góc phải) tự đẩy lên khi thanh đang hiện.
- Mỗi lúc chỉ chạy một import. Nếu đang có import khác thì báo "An import is already running".
- **Add pack (Library)**: thêm dòng pack vào thanh bên (số đếm tăng dần) và một nhóm mới ở đầu lưới, tiêu đề "Hero_Skills · importing…". Thẻ thêm dần vào nhóm, kể cả PNG sequence có nhãn SEQ. Xong thì hiện chữ "Done" màu xanh lá rồi ẩn đi.

## 5. Library

### 5.1 Thanh bên
- Segmented "Folders" | "Tags".
  - **Folders**: cây thư mục, dòng "PNG sequences" (icon sequence, số lượng).
  - **Tags**: danh sách tag kèm màu và số lượng, cuối danh sách có "New tag". Tags **không** hiện trong tab Folders.
- Dòng "PNG sequences" là **bộ lọc**: lưới chỉ hiện PNG sequence, không mở màn khác. Bấm Pack_01 hoặc folder khác thì bỏ lọc. Bộ lọc này kết hợp được với ô search.
- Chân thanh bên: thanh "Thumbnails 92%" và dòng "146 FX chưa có thumbnail · Render". Bấm "Render" thì mở Render settings ở tab Thumbnail render.
- Chuột phải vào folder: hộp thoại xóa thư mục.

### 5.2 Thanh đường dẫn
- Breadcrumb Library / Pack_01.
- Segmented "Group by tag" | "Grid".
- Nút chế độ preview thumbnail (icon mắt + "Live" / "On hover" / "Off"). Bấm để chuyển vòng qua 3 chế độ.
- Nút sắp xếp "Date added", nút đổi kiểu lưới.

### 5.3 Ô search (nằm trong vùng thumbnail)
- Đặt ở đầu vùng lưới, trên nhóm đầu tiên. Cao 40px, placeholder "Search FX, animation or tag", gợi ý phím "Ctrl + F".
- Lọc ngay khi gõ, theo tên, animation, tag hoặc tên nhóm.
- Nhóm nào không còn thẻ khớp thì ẩn cả nhóm.
- Không có kết quả: hiện "No FX match “…”".
- Ctrl + F (khi đang ở Library) thì focus vào ô này.

### 5.4 Lưới
- 6 cột. Vùng lưới cuộn được.
- **Thẻ JSON và thẻ PNG sequence nằm chung lưới.**
  - Thẻ PNG seq có nhãn xanh lá "SEQ 24f" ở góc, dòng phụ "PNG seq · 24 frames · 24 fps".
  - Thẻ VFX vừa xuất mới có nhãn "NEW".
- Trạng thái thẻ: thường, hover (nổi lên, hiện nút Play / Import / ⋯), đang chọn (viền xanh, dấu tick), cần render lại, đang render (thanh %), chưa có thumbnail.
- Double-click tên thẻ: đổi tên.

### 5.5 Khung preview bên phải (360px)
Từ trên xuống:

1. **Tên FX** và đường dẫn (mono), ví dụ "Pack_01 / lrsc45 / lrsc45.json". PNG seq thì hiện "…/images · 24 frames".
2. **Vùng xem** (co giãn theo chiều cao còn lại):
   - Góc trái trên: chip "Playing original · full res".
   - Góc phải dưới: chip zoom "100%".
3. **Điều khiển**:
   - Pause / Play (đổi icon).
   - Restart (phát lại từ đầu).
   - "Loop" bật / tắt, mặc định bật, màu xanh khi bật.
   - Tốc độ 0.5× / 1× / 1.5× / 2×, bấm để chuyển vòng.
4. **Thanh BG** (xem mục 11). Ở khung này nút tải ảnh chỉ hiện icon vì chỗ hẹp.
5. **"Animation" và "Skin"** (2 dropdown). Ẩn khi chọn PNG seq.
6. **Thông tin** (lưới 3 cột):
   - JSON: Spine, Thumbnail, Duration (ví dụ "0.50 s · 20 fps"), File size.
   - PNG seq: Type (PNG SEQ), Frames, Size, FPS.
7. **"THIS THUMBNAIL'S TAGS"**: chip tag có nút × để gỡ, nút "+ Add tag" viền nét đứt.
8. **Hàng nút cuối**:
   - JSON: **"Edit VFX"** (bên trái) + **"Import to Spine"** (nút chính, chiếm phần còn lại).
   - PNG seq: **"Edit"** (bên trái) + "Import to Spine".
   - Dưới hàng nút có dòng chú thích: "Copies the path and reveals the skeleton file so you can drop it into the Spine Editor".

Không còn nút "Open JSON Preview", "Open in Split", "Show in Explorer" trong khung này.

Bấm thẻ trong lưới thì cập nhật toàn bộ khung (tên, đường dẫn, video, animation, thông tin, tag, nút Edit).

### 5.6 Chế độ preview thumbnail (cho máy yếu)
- **Live**: mọi thẻ đang hiện trên màn hình đều phát video.
- **On hover**: chỉ thẻ đang có chuột ở trên mới phát.
- **Off**: không video nào trong lưới phát. Thẻ hiện nền tĩnh và chữ mờ "Preview off".
- Áp dụng cho mọi thumbnail nhỏ: thẻ lưới, ô ảnh, mini icon trong cây, ô trong hàng đợi. **Không** áp dụng cho khung preview lớn.
- Đổi được ở nút trên thanh đường dẫn và ở Settings → "Performance" → "Thumbnail previews". App nhớ lựa chọn.

## 6. JSON Preview (tab "Preview VFX")

### 6.1 Thanh công cụ trên
- "Open Folder", "Open Files".
- Chip pack mặc định "Default: Pack_01 ×".
- Dropdown Skeleton.
- Thông số "Spine 3.8.75 · 5 anims · 38 bones · 41 slots".
- "Inspector".
- **"Render…"** (nút chính): mở hộp thoại Render settings.

### 6.2 Cột Folders (260px)
**Thanh nút**, theo thứ tự trái sang phải:

1. **Show** (icon file). Bấm thì xổ ra bảng "Show file types" với 3 ô tick:
   - JSON (Skeleton .json)
   - IMG (Image .png .jpg)
   - SEQ (PNG sequence)

   Mỗi loại có số lượng. **Mặc định tick cả 3.** Có link "Show all" và dòng "Default: all ticked". Nút sáng xanh khi bảng đang mở hoặc khi có loại đang bị bỏ tick. Bấm ra ngoài thì đóng bảng.
2. **List**: đổi giữa dạng cây (mặc định, nút sáng) và danh sách phẳng.
3. **Import folder** (icon folder +): import thư mục, có thanh Importing, file hiện dần.
4. **Collapse / Expand all**.
5. **Hide panel**: thu cột còn 48px, chỉ còn nút này.

**Cây thư mục hiện tất cả file bên trong.**
- Mỗi file có nhãn loại: JSON (xanh dương), IMG (xanh ngọc), SEQ kèm số frame (xanh lá).
- Thư mục hiện số file khớp bộ lọc. Thư mục không còn file khớp thì ẩn.
- Ô "Search files…" lọc theo tên.
- Chân cột: danh sách "Recent".

### 6.3 Cột Skins / Animations
- Chip skin.
- Danh sách animation có ô tick và chấm trạng thái thumbnail: Rendered (xanh lá), Stale (vàng), None (xám).
- Dòng gợi ý "Tick to add to the thumbnail queue".

### 6.4 Vùng xem
- Breadcrumb nổi.
- Thanh BG.
- Thanh phát: thanh thời gian, frame trước / sau, pause, restart, fps, Loop, tốc độ, Fit, zoom.

### 6.5 Bảng "Render" ở đáy (thay cho "Thumbnail Render Queue")
- Mở: cao 236px. Thu gọn: 46px. Đổi chiều cao có hiệu ứng trượt.
- **Thanh đầu bảng**:
  - "Hide" / "Show"
  - tiêu đề "Render"
  - 2 tab "Thumbnail render" | "Seq render", mỗi tab có số việc còn lại
  - ETA
  - "Clear done" (khi có việc đã xong)
  - "Render settings" (mở hộp thoại ở đúng tab đang xem)
  - "Start (n)" / "Pause"
- **Mỗi tab có hàng đợi riêng và chạy độc lập.** Mỗi dòng gồm:
  - thumbnail
  - tên ("lrsc45 · end" hoặc tên file ZIP) và dòng phụ ("Thumbnail · WebM loop" hoặc "2 anim · 66 frames · PNG Sequence (ZIP)")
  - thanh tiến độ
  - trạng thái: Queued / Rendering x% / Paused x% / Done
  - dung lượng ước tính
  - nút cuối dòng: chưa xong thì là × (bỏ khỏi hàng đợi); xong thì Seq là "Download ZIP", Thumbnail là "Show in Explorer"
- Việc thumbnail xong: animation đó chuyển sang trạng thái Rendered (chấm xanh lá).
- Cả tab xong: toast "Thumbnail render finished" / "Seq render finished".
- Không có việc: "No thumbnail jobs yet. Open Render settings, pick animations from any JSON files, then add them here."

## 7. Hộp thoại "Render settings"

Mở từ "Render…" (JSON Preview), "Render" (chân thanh bên Library), "Render all" (hộp thoại Packs), hoặc "Render settings" (bảng Render).

- Rộng 1120px.
- Tiêu đề "Render settings", dòng phụ thay theo tab, kèm số file và số animation đang chọn.
- **2 tab**: "Thumbnail render" | "Seq render". Cạnh tên tab có số animation đang chọn. **Lựa chọn của mỗi tab tách riêng.**

### 7.1 Cột trái (dùng chung bố cục cho 2 tab)
- "Animations x/y", "Select all", "Clear". Tab Thumbnail có thêm "Missing & stale" (chọn nhanh animation chưa có thumbnail hoặc đã cũ).
- Ô "Filter files or animations", nút "+ JSON files" (thêm file JSON vào danh sách).
- **Danh sách nhiều file JSON cùng lúc**, mỗi file:
  - mũi tên mở / đóng
  - ô tick cả file (3 trạng thái: không tick / tick hết / tick một phần)
  - tên file
  - dòng phụ "Spine 3.8 · 30 fps · 460×388"; file không có fps thì hiện màu vàng "no fps → 30"
  - số đã chọn / tổng

  Bên dưới mỗi file là danh sách animation (ô tick, tên, "1.10s · 33f"). Tab Thumbnail có thêm chấm trạng thái.
- Chân cột: "Estimated total frames", tổng số frame, dung lượng ước tính.

### 7.2 Tab "Thumbnail render": chỉ còn Format
- 3 thẻ định dạng:
  - "WebM loop": video ngắn lặp, đúng thứ lưới đang phát.
  - "Animated WebP": nhẹ hơn cho máy yếu.
  - "PNG still": một frame, nhẹ nhất.
- Ghi chú: "Size and frame rate follow the FXStack thumbnail standard, so every card in the Library looks the same. Only the format is yours to pick."
- Chú thích màu trạng thái Rendered / Stale / None.
- **Không có** Frame rate, Thumbnail size, Saved to, Transparent background.
- Chuẩn thumbnail (kích thước, fps) do app quy định. Prototype tạm dùng 384 px · 20 fps để ước tính.

### 7.3 Tab "Seq render"
- **Export Format** (4 thẻ):
  - PNG Sequence (ZIP)
  - Sprite Sheet (PNG + JSON)
  - Animated GIF (ZIP)
  - WebM Video (VP9)
- **Frame Rate (FPS)**: "Match source" | 15 | 24 | 30 | 60. Mặc định Match source.
- **Resolution (px)**: "Match source" | 512 | 768 | 1024 | 2048. Mặc định Match source.
- **Match source**: app tự đọc từng file JSON trước khi render.
  - FPS lấy từ `skeleton.fps`.
  - Kích thước lấy từ khung skeleton (`width × height`).
  - File không có fps thì dùng 30, đánh dấu màu vàng có dấu *.

  Khi đang chọn Match source thì hiện bảng nhỏ File / FPS / Size của các file đang chọn.
- **Camera Framing**: "Uniform Bounds" | "Per Animation".
- **Margin Padding**: thanh kéo 0–40%, có ô số "12 %".
- **"Transparent Background (Alpha)"**: ô tick.
- **Output**: "One ZIP per file" | "One ZIP for all".
- **Output folder**: "Next to each JSON · _seq/" (hoặc "D:\SPINE\Exports" khi chọn một ZIP chung), có "Change…".

### 7.4 Chân hộp thoại
- Trái: "Processed locally — your files never leave your device."
- Phải: "Close" và **"Add to Render Queue (n)"** (mờ khi chưa chọn gì).
- **Bấm "Add to Render Queue"**:
  1. hộp thoại đóng lại
  2. nếu đang ở màn khác thì tự chuyển sang JSON Preview
  3. bảng Render ở đáy **trồi lên** (thu gọn rồi mở ra có hiệu ứng), mở đúng tab vừa thêm
  4. việc tự bắt đầu chạy
  5. toast "Added n jobs to the Render queue"

  Với tab Thumbnail: tạo một việc cho mỗi animation, rồi bỏ chọn các animation đã đưa vào hàng đợi. Với tab Seq: tạo một việc cho mỗi file ZIP.

## 8. Màn PNG sequence edit
- **Cột trái**: rail thu gọn.
- **Lưới**: Hit / Skill, có ô search.
- **Khung preview**:
  - nền caro
  - chip "Sequence autoplay · 24 fps", "frame 10 / 24"
  - thanh phát: Pause, Loop, 1×, thanh thời gian, **"Compare"** (xem mục 10)
  - **thanh BG** (xem mục 11), mặc định Transparent
- Tags, thông số.
- **Bảng Edit**:
  - tab Color / Optimize / Size / Export
  - "Saved presets" nằm trong tab Color
  - **mỗi mục hiệu ứng có công tắc** (xem mục 9)
  - chân bảng: "Overwrite" và "Save as New"

## 9. Công tắc bật / tắt hiệu ứng
- Áp dụng ở cả PNG sequence edit và VFX edit.
- Công tắc nằm đầu tiêu đề từng mục: **Change Color, Gradient Remap, Clean frames, Alpha Edge, Change Size, Resample.** (Tab Export là phần xuất file, không có công tắc. Tone curves nằm bên trong Change Color.)
- Mặc định bật. Tắt thì nội dung của mục mờ đi, không chỉnh được, và hiệu ứng không được áp dụng (không bake khi export, không lưu vào preset).

## 10. Compare (thanh so sánh trước / sau)
- Có ở khung preview của **PNG sequence edit** và **VFX edit**.
- Là nút bật / tắt "Compare" trên thanh phát. **Chỉ khi bật mới hiện thanh trượt.**
- Khi bật:
  - đường chia dọc màu trắng có tay nắm tròn "‹›"
  - nhãn "BEFORE" bên trái, "AFTER" bên phải
  - kéo (pointer / chạm) qua lại trên khung để đổi vị trí chia
- Bên trái là bản gốc, bên phải là bản đã chỉnh. Hai bên đồng bộ thời gian phát, pause cùng lúc.
- Nền bên trái theo đúng BG đang chọn.

## 11. Thanh BG (khung preview)
- Thứ tự: "BG", 4 màu sẵn (#0B0F17, #334155, #E2E8F0, #16A34A), vạch ngăn, nền trong suốt (ô caro), ô cầu vồng chọn màu tùy ý (color picker), **nút "Image" để tải ảnh lên làm nền**, chip hiện mã màu / "Transparent" / tên file ảnh.
- Ảnh tải lên phủ kín khung (cover, căn giữa). Nút Image sáng xanh khi đang dùng ảnh. Có toast "Background image set".
- Có ở: khung preview Library (nút Image chỉ có icon), PNG sequence edit, VFX edit.

## 12. VFX edit (thay cho Split)

Mở bằng nút "Edit VFX" ở khung preview của Library, mở đúng VFX đang chọn.

- **Thanh đường dẫn**: "Back to library", Pack_01 / lrsc1 – lrsc500 / **tên.json**, chip "VFX edit", dropdown **"Animation"** (action / hit / loop / end; chọn thì phát lại từ đầu).
- **Đã xóa cột Animations** bên trái. Vùng xem rộng ra.
- **Vùng xem**: chip "VFX edit · preview autoplays", thanh BG ở góc phải trên, thanh phát ở đáy (Pause, Loop, **Compare**, thanh thời gian, frame).
- **Dải "Images folder"** ở đáy: lọc All / Sequence / Singles, có nút "Hide" để thu gọn.
- **Bảng bên phải (400px)**, từ trên xuống:
  1. Đầu bảng: "VFX edit", tên file, nhãn "Edited", nút đóng (về Library).
  2. Thẻ file: mini preview, tên, "Spine 3.8.75 · 4 animations · 38 bones".
  3. **"Saved presets"**, **đặt trên các tab**. Có số lượng, bấm thì xổ danh sách preset; chọn một preset thì áp dụng ngay và chuyển về tab Color.
  4. **"Save preset"**, nút cạnh Saved presets. Mở ô nhập tên (mặc định "My preset n"), Cancel / "Save preset". Lưu mọi hiệu ứng đang bật và giá trị của chúng.
  5. **"Apply to all items in this folder"**, có dòng phụ "lrsc1 – lrsc500 · 412". Mở bảng xác nhận:
     - nội dung: áp thiết lập hiện tại cho mọi VFX trong thư mục chứa file đang mở; hiệu ứng đang tắt thì bỏ qua
     - ô tick "Back up originals to .vfx_backup/" (mặc định tick)
     - Cancel / "Apply to 412 items"
  6. Tab Color / Optimize / Size / Export. Nội dung giống PNG sequence edit, có công tắc từng hiệu ứng.
  7. Chân bảng: **"Export VFX…"**, dòng "Backup: .vfx_backup/ · Auto ON".

## 13. Hộp thoại "VFX export settings"

Mở từ "Export VFX…". Rộng 560px.

- **2 lựa chọn** (radio):
  - **"Overwrite this VFX"**: "tên.json is replaced. The old file goes to .vfx_backup/".
  - **"Save as a new VFX"**: "Copies skeleton, atlas and images under a new name". Có ô nhập tên (mặc định "tên_edit", đuôi ".json"). Enter để export.
- **Ghi chú**: "The exported VFX is saved automatically in the same folder as the original VFX." Bên dưới có dòng hiện đường dẫn đầy đủ của file sẽ tạo, cập nhật khi gõ tên.
- Chân hộp thoại: "Cancel" / **"Export"**.
- **Khi đang export**:
  - khóa phần lựa chọn
  - thanh tiến độ và phần trăm
  - bước đang chạy: Reading skeleton → Applying Change Color → Applying Gradient Remap → Applying Alpha Edge → Writing atlas → Saving images → Saving JSON
  - nút "Exporting…" bị khóa; Cancel dừng lại, không ghi gì
- **Khi xong**: dấu tick xanh lá, "Exported tên.json", thanh xanh lá, và 2 nút:
  - **"Open in Explorer"**: mở thư mục chứa file.
  - **"Open in Library"**:
    1. đóng hộp thoại và màn VFX edit
    2. chuyển sang Library
    3. **tự chọn VFX vừa xuất** và hiện trong khung preview, cuộn tới thẻ đó

    Nếu là VFX mới thì thêm thẻ ngay cạnh thẻ gốc, có nhãn "NEW". Nếu ghi đè thì chọn lại thẻ gốc.

  Chân hộp thoại chỉ còn "Close".

## 14. Hộp thoại "Import to Spine"
- Segmented: **"Current Project"** | **"Choose Another Project"** (trước đây là "Open in Spine" / "Choose a file").
- File .spine đang mở: "char_nojunui_01.spine · Spine 4.1.24 · 2 skeletons", chấm xanh lá.
- Dòng xác nhận đã lưu trong Spine.
- Hai lựa chọn: "A · New skeleton" / "B · Merge into a skeleton". Dropdown "Into char_nojunui2", ghi chú cách gộp.
- "Ready: the import takes a few seconds."
- Cancel / Import. Xong thì toast "Imported … · Reopened in Spine · backup saved".

## 15. Các hộp thoại khác (giữ như cũ)
- **Add pack**:
  - kéo thả thư mục hoặc "Choose…"
  - đường dẫn, số skeleton / PNG sequence / thiếu thumbnail
  - tên pack
  - 3 chế độ: Move into Library / Copy into Library / Use it where it is
  - "Render missing thumbnails after adding"
  - Bấm "Add pack" thì chạy thanh Importing (mục 4).
- **Packs**: Library folder, danh sách pack (LIBRARY / IMPORTED, pack lỗi màu đỏ). Nút "Render all" mở Render settings ở tab Thumbnail; nút "Add pack".
- **Rename**: double-click tên. Enter lưu, Esc hủy. Báo lỗi khi trùng tên.
- **Delete folder**: chuyển vào Recycle Bin, giữ tag, cảnh báo phụ thuộc.
- **Settings**: Appearance (Light / Dark / System) và **Performance → Thumbnail previews: Live / On hover / Off**.

## 16. Thiết kế chung
- Font: Outfit (chữ thường), JetBrains Mono (số, đường dẫn, mã).
- Bo góc: 5–6px cho nút và ô nhập, 8–12px cho thẻ và hộp thoại.
- Màu chính:

  | Vai trò | Sáng | Tối |
  |---|---|---|
  | Màu chính (blue) | #1557FF | #2E6AFF |
  | Nền app (bg) | #F2F5F9 | #0F141C |
  | Mặt (surface) | #FFFFFF | #161C26 |
  | Viền (line) | #E3E8EF | #262F3D |
  | Chữ (ink) | #1B2230 | #E6EBF3 |
  | Chữ phụ (ink2) | #5E6A7A | #9CA8BA |

  Màu trạng thái: xanh lá #2DB868 (xong), vàng #FFC22E (cũ / cảnh báo), đỏ #EF4A40 (lỗi). Nền thumbnail #121827 (sáng) / #0A0E15 (tối).
- Nhãn loại file: JSON xanh dương, IMG xanh ngọc, SEQ xanh lá.
- Chuyển động:
  - hộp thoại mở 220 ms
  - toast 260 ms
  - bảng Render trượt 300 ms
  - thanh Importing trượt 260 ms
  - không dùng hiệu ứng nảy

## 17. Còn cần quyết định / giả định trong prototype
- Chuẩn thumbnail (kích thước, fps): prototype tạm dùng 384 px · 20 fps. Cần thay bằng chuẩn thật của app.
- Dung lượng ước tính, tiến độ render / export / import đều là số giả lập.
- Phần "AFTER" của Compare trong prototype chỉ là bộ lọc màu cố định. App thật cần hiển thị đúng kết quả chỉnh sửa.
- Số lượng thư mục "lrsc1 – lrsc500 · 412" ở Apply to all là dữ liệu mẫu. App thật đếm theo thư mục chứa file đang mở.
