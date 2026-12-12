# NHIỆM VỤ: Thêm tính năng phân loại VFX thông minh vào VFX Library Tool (bản Spine, ~10.000 asset)

> File này dành cho Claude Code chạy trên máy người dùng.
> Đi kèm `vfx_taxonomy.json` (cùng thư mục). Đọc kỹ cả hai trước khi viết code.

## Bối cảnh đã xác nhận
- Thư viện có khoảng **10.000 VFX**, mỗi VFX là một **bundle Spine**: file skeleton `.json` + `.atlas` + texture `.png`.
- **1 bundle = 1 VFX.** Không có chuyện gộp chuỗi frame.
- Phân loại theo **vai trò gameplay RPG** vào **đúng 8 danh mục chính** (+ danh mục phụ + tag + SetID). `_Unsorted` là thùng đệm, không phải danh mục thứ 9.
- Nếu khám phá dự án thấy định dạng không đúng là Spine (ví dụ json không có khối `skeleton`), hãy dừng và hỏi người dùng.

---

## 0. Cách làm việc (BẮT BUỘC)

1. **Khám phá dự án trước**, tóm tắt những gì hiểu được rồi mới code. Bám phong cách code, ngôn ngữ, thư viện hiện có. Dự án trống thì hỏi (gợi ý Python).
2. **Không phá tính năng cũ.** Thêm module mới và tích hợp hợp lý.
3. **An toàn dữ liệu là ưu tiên số 1:**
   - Chế độ mặc định là **thư viện ảo**: file KHÔNG bị di chuyển, danh mục/tag nằm trong SQLite.
   - Sắp xếp vật lý (copy/move) chỉ khi người dùng chủ động, mặc định dry-run, có `move_log` và **Undo**.
   - Luôn di chuyển **cả bundle cùng nhau**, giữ nguyên tên file bên trong (atlas trỏ tới tên texture; game có thể tham chiếu theo tên/đường dẫn).
   - **Không đổi tên** mặc định. Nếu bật rename phải sửa `.atlas` tương ứng, kiểm tra bundle vẫn parse được, và cảnh báo về tham chiếu trong code game.
   - Không xóa, không ghi đè (trùng thì thêm hậu tố `_dup01`).
4. **Dữ liệu điều khiển hành vi.** Danh mục, từ khóa, trọng số, luật nhập nhằng, ngưỡng đều đọc từ `vfx_taxonomy.json`. Đổi JSON là đổi hành vi.
5. **Quy mô 10.000:** quét song song, có thanh tiến độ, **dừng và tiếp tục được**, quét tăng dần (chỉ xử lý bundle mới/đổi), lưu index bằng **SQLite**.
6. Làm theo từng giai đoạn ở mục 7, test sau mỗi giai đoạn, báo cáo ngắn khi xong.

---

## 1. Mô hình asset: Spine bundle

**Phát hiện bundle:** nhóm file theo tên gốc cùng thư mục; dùng `.atlas` để biết chính xác texture nào thuộc bundle.

**Báo cáo integrity** (chạy đầu tiên, không sửa gì): bundle thiếu atlas/texture, json không phải Spine, file mồ côi, atlas trỏ texture không tồn tại. Bundle lỗi → không phân loại, không di chuyển, liệt kê cho người dùng.

**Trích metadata từ skeleton `.json`:** phiên bản Spine, `width`/`height`, danh sách bone, slot (kèm `blend`), skin, **tên animation + thời lượng**, events, tên attachment (mesh/clipping...).
**Từ `.atlas`:** tên page, kích thước page, **tên region**.
Hỗ trợ Spine 3.x và 4.x. Gặp `.skel` nhị phân chưa đọc được thì dùng tín hiệu còn lại và ghi chú rõ.

---

## 2. Tính năng cần xây

### F1. Tokenizer
- Tách theo `_`, `-`, khoảng trắng, `.`, camelCase/PascalCase; giữ cả token ghép (`FireBallHit` → `fire`, `ball`, `hit`, `fireball`, `fireballhit`).
- Lowercase, bỏ số thứ tự và hậu tố version/rác (`v01`, `final`, `copy`).
- Tiếng Việt có dấu và không dấu so khớp như nhau.
- Khớp **theo token**, không khớp chuỗi con (`hit` không được trúng `white`).

### F2. Chấm điểm danh mục
Nguồn tín hiệu và hệ số (trong `scoring` + `spine_signals`): tên file ×2.0, thư mục ×1.5, **tên animation ×1.5**, tên region/attachment ×1.0, đường dẫn `images` ×1.0, tên slot/bone ×0.5. Từ khóa mạnh +3, yếu +1.

**Quy trình theo nhóm trước, từng file sau** (quan trọng với 10.000 asset, vì tên file thường vô nghĩa kiểu `vfx_0042.json`):
1. Gom bundle theo thư mục/pack, phân loại ở cấp nhóm.
2. Chấm điểm từng bundle (có kế thừa tín hiệu từ nhóm).
3. Bundle lệch nhóm thì xét riêng.
4. Áp F3 nếu hai danh mục đầu sát nhau.
5. Gán **tier tin cậy** (`confidence_tiers`): high → tự xếp; medium → tự xếp + gắn cờ kiểm tra lướt; low → `_Unsorted` kèm 2 gợi ý.

Mỗi kết quả phải có **lý do giải thích được**: token khớp, nguồn tín hiệu, điểm từng danh mục, luật đã áp.

### F3. Giải quyết nhập nhằng
Thứ tự, trúng bước nào dừng: (1) `ambiguity_rules` trong JSON; (2) kế thừa ngữ cảnh thư mục/pack; (3) `decision_tree` 8 câu dùng tín hiệu có sẵn (lifecycle, tên animation...); (4) quy tắc chốt: ưu tiên danh mục người làm game tìm đầu tiên, không xác định được thì `_Unsorted`.

### F4. Danh mục phụ
Chấm điểm bằng `sub_keywords`. Không chắc thì không gán, không đoán.

### F5. Tag (làm theo pha)
- **Pha 1:** `element`, `size`, `lifecycle` (đủ tin cậy).
- **Pha 2** (khi benchmark ổn): `intent`, `performance`, `color`.
- **Lifecycle từ tên animation** (`lifecycle_rules`): start+loop+end → StartLoopEnd; chỉ loop/idle → Loop; một animation ngắn hoặc tên hit/burst/play → Instant; không rõ → để trống.
- **Size từ `skeleton.width/height`** theo percentile của cả thư viện (`size_rules`), lưu ngưỡng vào DB.
- **Performance** từ số bone/slot/mesh/slot additive/pixel atlas (`performance_rules`).
- Tag kỹ thuật Spine bổ sung: `glow` (nhiều slot additive), `mesh`, `clipping`.
- Tag không xác định thì để trống.

### F6. SetID
Gom nhiều bundle của cùng một skill (ví dụ `Fireball_Cast`, `Fireball_Projectile`, `Fireball_Hit`) bằng: token chung sau khi bỏ từ chỉ giai đoạn; thư mục cha trùng tên skill; hoặc người dùng gán tay. Tìm theo SetID trả ra cả bộ dù nằm ở nhiều danh mục.

### F7. Review theo nhóm và học từ người dùng
Với ~10.000 asset, hàng chờ có thể lên tới hàng nghìn, nên **không duyệt từng file**:
- Gom hàng chờ theo thư mục/pack/mẫu tên/tên animation giống nhau; một nút "áp dụng cho cả nhóm".
- Sắp xếp nhóm theo số bundle bị ảnh hưởng (lớn trước).
- Mỗi lựa chọn của người dùng được lưu vào `user_overrides` (token → danh mục + số lần xác nhận) và **áp ngược lên các bundle tương tự** trong thư viện. Không sửa `vfx_taxonomy.json` gốc; xem/xóa được từng override.
- Mâu thuẫn giữa các lần chọn thì hỏi lại, không tự quyết.

### F8. Index SQLite và tìm kiếm
Bảng asset: đường dẫn bundle, các file thành phần, category, subcategory, tags, SetID, điểm, tier, lý do, trạng thái (auto / flagged / user-confirmed / review), thời điểm. Tìm theo danh mục, tag (kết hợp nhiều tag), SetID, từ khóa, tên animation.

### F9. Phát hiện trùng lặp
Trùng tên (sau chuẩn hóa) và trùng nội dung (so kích thước trước, hash texture/skeleton sau, có cache). Báo cáo nhóm trùng, đặc biệt trùng giữa các danh mục khác nhau. Chỉ cảnh báo, không tự xóa/gộp.

### F10. Xem trước (tùy chọn, pha cuối)
Thumbnail từ texture atlas là đủ cho duyệt nhanh. Xem trước animation thật cần runtime Spine (spine-ts/spine-webgl hoặc runtime tương ứng của engine); chỉ làm nếu dự án đã có sẵn, hỏi người dùng trước.

### F11. Benchmark độ chính xác (làm sớm)
Người dùng tự gán đáp án cho **300-500 bundle đại diện** vào `ground_truth.csv`. Lệnh `benchmark` báo: độ chính xác theo từng danh mục, ma trận nhầm lẫn, tỉ lệ vào `_Unsorted`, từ khóa gây nhầm nhiều nhất. Mục tiêu khoảng 85-90% ở tier high+medium. Chỉnh JSON/logic đến khi đạt rồi mới chạy toàn bộ.

---

## 3. Giao diện (CLI tối thiểu, hoặc tích hợp UI sẵn có)

```
vfxsort check    <nguồn>            # integrity: bundle lỗi/mồ côi
vfxsort scan     <nguồn>            # quét + phân loại vào SQLite (thư viện ảo), có thể resume
vfxsort benchmark                   # đo độ chính xác với ground_truth.csv
vfxsort review                      # duyệt hàng chờ theo nhóm
vfxsort search --cat 2 --tag fire --set Fireball --anim loop
vfxsort explain  <bundle>           # vì sao bundle này vào danh mục đó
vfxsort dupes    <nguồn>
vfxsort export   --dest <thư mục> [--copy|--move] [--dry-run]   # chỉ khi muốn sắp xếp vật lý
vfxsort undo
```
Nếu dự án đã có GUI, tích hợp vào đó và hỏi chỗ gắn nếu chưa rõ.

---

## 4. Gợi ý cấu trúc module

```
classifier/
  taxonomy.py   tokenizer.py   spine_reader.py   atlas_reader.py
  bundler.py    scorer.py      resolver.py       tagger.py
  setid.py      review.py      indexer.py (SQLite)   dupes.py
  organizer.py  benchmark.py   cli.py
tests/
```
Validate JSON khi nạp (thiếu trường, trùng id, từ khóa rỗng) và báo lỗi rõ ràng.

---

## 5. Test bắt buộc

**Phân loại theo tên/ngữ cảnh** (tên bundle → danh mục kỳ vọng):

| Đầu vào | Kỳ vọng |
|---|---|
| `Fireball_Projectile` | 2, tag fire |
| `FireballHit_M` | 3, tag fire |
| `sword_slash_trail` | 1 |
| `Burning_Status_Loop` | 5, lifecycle Loop |
| `Freeze_Enemy` | 5 |
| `IceShard_Fly` | 2 |
| `Blizzard_Zone` | 4 |
| `Snowfall_Loop` | 7 |
| `Campfire_Loop` | 7 |
| `HealCircle_Ground` | 4 |
| `Heal_Character` | 5 |
| `Summon_Circle_Rune` | 4 |
| `Summon_Spawn_Burst` | 6 |
| `Portal_Idle_Loop` | 7 |
| `Teleport_Blink` | 6 |
| `Dust_Run_Footstep` | 6 |
| `Dust_Explosion_Debris` | 3 |
| `Sparkle_Pickup_Item` | 8 |
| `Sparkle_Ambient_Forest` | 7 |
| `LevelUp_Burst` | 8 |
| `Shield_Active_Aura` | 5 |
| `Shield_Block_Hit` | 3 |
| `chém_kiếm_01` / `hoi_mau_ban_than` / `lua_trai_loop` | 1 / 5 / 7 |
| `white_texture` | KHÔNG trúng `hit` |
| `Lightning_Chain_Bolt` / `Lightning_Strike_Zone` | 2 / 4 |
| `effect_01` (không thông tin) | `_Unsorted` |

**Test đặc thù Spine** (tạo bundle giả nhỏ để test):
- `vfx_0042.json` (tên vô nghĩa) có animation `start`, `loop`, `end` → lifecycle StartLoopEnd.
- `vfx_0043.json` tên vô nghĩa, nằm trong `Fire_Pack/Explosions/`, animation `explode` → danh mục 3, lifecycle Instant, tag fire (kế thừa từ thư mục).
- Bundle có animation `idle` loop duy nhất, nằm trong `Ambient/` → 7, lifecycle Loop.
- Bundle có hầu hết slot `blend: additive` → tag `glow`.
- Bundle thiếu `.atlas` → vào báo cáo integrity, không bị phân loại hay di chuyển.
- Json không phải Spine → bị bỏ qua, ghi lỗi, không dừng lượt quét.
- Atlas trỏ tới texture không tồn tại → báo lỗi.

**Test an toàn và quy mô:**
- Chế độ thư viện ảo và dry-run không thay đổi file nào trên đĩa.
- `export --move` rồi `undo` trả cây thư mục về đúng ban đầu; bundle luôn đi cùng nhau.
- Rename (nếu bật) giữ bundle vẫn parse được và atlas khớp texture.
- Hai bundle trùng tên đích không ghi đè nhau.
- Ngắt giữa chừng khi `scan` rồi chạy lại: tiếp tục đúng chỗ, không trùng bản ghi.
- Chạy lại `scan` khi không có thay đổi: gần như tức thì.
- Tạo thư viện giả ~10.000 bundle nhỏ để đo thời gian và bộ nhớ.

Nếu một test thất bại, sửa dữ liệu JSON hoặc logic và báo người dùng đã đổi gì. Không sửa kỳ vọng test cho qua.

---

## 6. Tiêu chí nghiệm thu
- [ ] Toàn bộ test ở mục 5 đạt.
- [ ] Danh mục/từ khóa/trọng số/ngưỡng đọc từ JSON; đổi JSON là đổi hành vi.
- [ ] Mặc định thư viện ảo, không đụng file gốc; export có dry-run, log, Undo; bundle không bao giờ bị tách.
- [ ] `check` phát hiện bundle lỗi/mồ côi.
- [ ] `benchmark` chạy được, có báo cáo theo danh mục và ma trận nhầm lẫn.
- [ ] Review theo nhóm, có học và áp ngược lên bundle tương tự.
- [ ] `explain` giải thích rõ lý do.
- [ ] Quét 10.000 bundle có tiến độ, resume được, quét lại tăng dần nhanh.
- [ ] Có README ngắn: cách chạy, cách chỉnh JSON, quy trình khuyến nghị.

---

## 7. Thứ tự thực hiện (dừng báo cáo sau mỗi giai đoạn)

1. **Khám phá** dự án + tóm tắt + đề xuất chỗ tích hợp; xác nhận định dạng Spine; hỏi các câu ở mục 8.
2. **Nền tảng:** nạp/validate JSON, bundler, spine/atlas reader, `check` (integrity), tokenizer, SQLite schema.
3. **Phân loại:** scorer theo nhóm, resolver, danh mục phụ, tier tin cậy, tag pha 1, SetID.
4. **Benchmark:** `benchmark` + hướng dẫn người dùng tạo `ground_truth.csv`; cùng người dùng chỉnh JSON đến khi đạt độ chính xác.
5. **Vận hành:** scan toàn bộ (resume, tăng dần), review theo nhóm + học, `search`, `explain`.
6. **Hoàn thiện:** dupes, export vật lý an toàn + undo, tag pha 2, thumbnail (nếu có), README, test quy mô 10.000.

---

## 8. Câu hỏi cho người dùng nếu chưa rõ
- Phiên bản Spine đang dùng là gì (3.x hay 4.x)? Có file `.skel` nhị phân lẫn trong thư viện không?
- Game/engine nào load các bundle này, và code có tham chiếu theo **tên/đường dẫn file** không? (quyết định có an toàn để di chuyển vật lý hay chỉ nên dùng thư viện ảo)
- Thư viện hiện tổ chức thế nào: theo pack/nguồn mua, theo thư mục tự đặt, hay phẳng một chỗ?
- Muốn CLI hay tích hợp vào giao diện sẵn có?
- Có sẵn runtime Spine trong dự án để làm xem trước animation không?
