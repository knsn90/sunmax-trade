# Esenkim — İhracat, Belge Entegrasyonu ve Depo Modülü Planı

**Tarih:** 2026-11-20
**Pilot satış:** Algharib (Suudi Arabistan), ESN-2609015-02
**Pilot depo:** Ersan Grup Lojistik, Ankara / Kazan (`Amonyum_Klorur_Depo_Ekstresi.xlsx`)

## Hedef

1. Esenkim ihracat belgeleri (Commercial Invoice, Packing List, Quality Certificate) **yazılımın içinde**, bugün elle hazırlanan PDF'lerle aynı formatta üretilsin.
2. Gelen belgeler (Seaway Bill/B/L, ödeme dekontu, yükleme fotoğrafları, üretici sertifikası) yazılıma yüklensin. Alanlar otomatik okunup dosyaya işlensin.
3. Aynı işi iki yoldan yapabilelim, ikisi de **aynı servisten** geçsin:
   - **Elle:** uygulamada "Belge Yükle" → önizleme → onay.
   - **Claude Code:** klasörü göster, "işle" de. Claude Code yazılımın API'sini çağırır, belgeler yine yazılımda taslak olarak oluşur.
4. Depo stoğu, depolama faturaları ve depocu carisi yazılımda takip edilsin.
5. **SUNPLUS etkilenmesin.**

## Mevcut durum (tespit)

- Esenkim tenant'ında Algharib müşterisi **yok**. Esenkim'de yazılımda üretilmiş **hiç packing list yok**; tüm Esenkim kayıtları geçmiş import.
- Depoda açılışta duran 66 t (25–29.06.2026, 3 × 22 t) = DB'deki satışsız stok partileri **Amonyum P-56/57/58**. Depo modülü bunlara bağlanabilir.
- Tenant ayrımı yalnızca RLS ile yapılıyor; kodda firmaya göre dallanma yok. Belge şablonları (`src/lib/printDocument.ts`) SUNPLUS'a göre yazılmış: TIR/Vagon, Reels/ADMT, Bill To/Ship To.
- Packing list satırında yalnız `vehicle_plate / reels / admt / gross_weight_kg` var. Konteyner, mühür, net ve dara alanları yok.
- Gelen belge okuma altyapısı mevcut: `ai-form-fill`, `anthropic-proxy`, `smartfill.ts`. Dropbox yükleme de var: `dropbox` fonksiyonundaki `uploadDocument` ve `uploadAttachment`.

## Temel tasarım kararı: SUNPLUS'tan ayırma

Firma adına göre `if` yazmayacağız. Ayrımı **firma ayarındaki bir profille** yapacağız:

- Migration: `company_settings.doc_profile text default 'standard'`. Esenkim için değeri `'export_container'`.
- Kod `settings.doc_profile` değerine bakar. `'standard'` olan SUNPLUS **bugünkü kodla birebir aynı** çalışır.
- Yeni kolonların hepsi **nullable** olacak. SUNPLUS bu kolonları hiç görmez, mevcut ekranları değişmez.
- Esenkim'e özel şablonlar ayrı bir dosyada durur (`src/lib/print/esenkimExport.ts`), mevcut fonksiyonlara dokunulmaz.

### SUNPLUS koruma garantileri (kullanıcı kuralı: "SUNPLUS kesinlikle bozulmamalı")

- **Ayrı kod:** Esenkim'e özel bileşenler ayrı dosyalarda tutulur (`src/components/esenkim/…`, `src/lib/print/esenkimExport.ts`). Ortak dosyalara yalnızca tek satırlık profil kontrolü eklenir: `doc_profile === 'export_container' ? <EsenkimX/> : <mevcut/>`. Mevcut dal hiç değişmez.
- **Ayrı tablolar:** `quality_certificates`, `warehouses`, `stock_movements`, `storage_invoices`, `api_keys` yeni tablolar olur. SUNPLUS bunları hiç okumaz.
- **Ayrı servis:** `doc-intake` yeni bir edge function olur. Mevcut `dropbox`, `ai-form-fill` ve `anthropic-proxy` fonksiyonları değiştirilmez, yalnızca çağrılır.
- **Trigger'lar:** Mevcut trigger'ların gövdesi değişmez. Esenkim'in peşin/bakiye kuralı ayrı bir trigger olur ve yalnızca `doc_profile='export_container'` olan tenant'ta çalışır.
- **Migration testi:** Her migration önce geri alınan (rolled-back) bir simülasyonla SUNPLUS tenant'ında denenir. Satır sayıları ve obligation'lar değişmemeli.
- **Regresyon kontrolü (her faz sonu):** SUNPLUS'ta bir sipariş dosyası açılır. Proforma, CI ve PL çıktıları, Plakalar kartı ve Teslimat/obligation akışı değişmemiş olmalı. Ek olarak `tsc` çalıştırılır.
- **Gerekirse tam ayrım:** Ortak ekranda profil kontrolü karmaşıklaşırsa Esenkim'e ayrı bir sipariş detay sayfası açılır. Aynı veri kullanılır, ekran ayrı olur.

---

## Faz 1 — Konteyner bazlı sevkiyat verisi (migration 079)

`trade_files` tablosuna eklenecek kolonlar (nullable):

| Kolon | Örnek (Algharib) |
|---|---|
| `booking_no` | GEZGMACJED9060 |
| `voyage_no` | 2631 (`vessel_name` zaten var: CUL HOCHIMINH) |
| `etd` | 2026-09-30 |
| `shipped_on_board_date` | 2026-10-04 (Seaway Bill'den) |
| `transshipment` | No transshipment in Turkey |
| `final_delivery` | Jeddah, Saudi Arabia |
| `equipment` | 2 x 40' HC |
| `carrier_name`, `forwarder_id` | Emkay Line / G-MAC Denizcilik (service_provider) |

`packing_list_items` tablosuna eklenecek kolonlar (nullable; SUNPLUS satırları bunları boş bırakır):

`container_no`, `seal_no`, `container_type`, `net_weight_kg`, `tare_kg`, `truck_plate`. Konteyneri taşıyan TIR plakası depo çıkışıyla eşleşmek için gerekli: TEMU880566-6 → 33 NK 799.

`transport_plates` (araç kartı) Esenkim'de **konteyner kartı** olarak görünür. Satır alanları: konteyner no, mühür, tip, çekici plakası, big bag sayısı, net / dara / brüt. Kartla packing list arasındaki iki yönlü senkron aynen kalır.

**Doğrulama:** Konteyner numarasının ISO 6346 kontrol hanesi hesaplanır. TEMU880566-**6** ve CLHU900800-**4** geçerli; yanlış yazılan numaralar uyarı verir.

## Faz 2 — Esenkim belge şablonları

Mevcut PDF'ler birebir örnek alınacak.

1. **Commercial Invoice** (`ESN-INV-<dosya>`): satıcı ve shipper, consignee (Attn / Tel / Email), banka bloğu (döviz hesabı), kısmi sevkiyat, transport mode, POL/POD, menşe/varış ülkesi, Incoterms 2020, ödeme koşulu ve yeri, Vessel/Voyage, ETD, Booking, transshipment, sigorta. Kalem satırı: Net / Brüt / Miktar (MT) / Fiyat / Tutar. Altında konteyner tablosu, notlar (verilen belgeler listesi dahil) ve **tutar yazıyla**. Tutar yazıyla İngilizce ve para birimine göre üretilir: "Twenty-eight thousand eight hundred Euro and twenty Cents".
2. **Packing List** (`ESN-PL-<dosya>`): sevkiyat başlık bloğu ve konteyner tablosu (No / Container / Seal / Type / Packages / Net / Tare / Gross / TOTAL). Altında ambalaj açıklaması, kantar notu ve imza.
3. **Belge numarası:** `ESN-INV-{YYMMxxx}-{NN}` / `ESN-PL-…` / proforma `ESN-{YYMMxxx}-{NN}`. Esenkim'in mevcut serisiyle uyumlu, `company_settings` üzerinden yönetilir.
4. **Para birimi:** EUR destekli. Banka hesabı fatura para birimine göre otomatik seçilir (bank_accounts).
5. Taslak / onay / Dropbox'a yükle akışı SUNPLUS'takiyle aynı. Mevcut `buildFullHtml` ve print penceresi tekrar kullanılır.

## Faz 3 — Kalite sertifikası (Certificate of Analysis)

- Yeni tablo `quality_certificates`: `cert_no` (sıralı, örn. 137), trade_file_id, product, standard (GOST 2210-73), hs_code, batch_no, net_weight, packing, manufacturing_date, `parameters jsonb` (parametre / norm / gerçek değer).
- **Ürün bazında şablon:** Amonyum klorür için 11 parametrelik norm listesi üründe saklanır. Yeni sertifikada norm otomatik gelir, yalnız gerçek değerler girilir. Değerler üretici sertifikasından AI ile de okunabilir.
- **Tutarlılık kontrolü** (bugünkü hata örneğine karşı): Sertifikadaki net ağırlık / saflık ile fatura farklıysa uyarı verilir. Mevcut örnekte sertifika 22 t ve %99.61, fatura 50,35 t ve %99.5.

## Faz 4 — Ödeme planı: peşinat + "fatura eksi peşin" bakiye

- Proformada `advance_rate` (%30) → peşin yükümlülüğü = proforma tutarı × %30. Algharib'de 50 MT × 572 × %30 = **8.580 EUR**.
- Final fatura kesilince bakiye yükümlülüğü = **fatura toplamı − tahsil edilen peşinat**. Algharib'de 28.800,20 − 8.580 = **20.220,20 EUR**; dekontla birebir tutuyor.
- Bu kural `doc_profile='export_container'` ile sınırlı. SUNPLUS'ın obligation trigger'ı (migration 078) değişmez; Esenkim için ayrı bir koşul dalı eklenir.
- **Dekont eşleştirme:** Yüklenen dekonttan tutar, tarih, gönderen, referans (PO20975) ve banka masrafı okunur. Açık yükümlülükle eşleştirilip tahsilat (`receipt`) taslağı oluşturulur. Banka masrafı (50 SAR + KDV) ayrı satır olur.

## Faz 5 — Gelen belge girişi (elle)

Sipariş detayında **"Belge Yükle"** (sürükle-bırak, çoklu dosya):

1. Dosya Dropbox'taki dosya klasörüne yüklenir ve ek kaydı açılır (`trade_file_attachments` + `doc_kind`).
2. AI belge türünü tanır: `bill_of_lading` / `seaway_bill`, `payment_receipt`, `loading_photo`, `supplier_coa`, `customs_declaration`, `freight_invoice`, `insurance_policy`, `other`.
3. Belge türüne göre alanlar çıkarılır:
   - **SWB/B/L:** B/L no, yükleme tarihi, gemi/sefer, konteyner ve mühür no, brüt, navlun ödemeli/varışta, varıştaki yerel masraflar.
   - **Dekont:** tutar, para birimi, tarih, referans, masraf.
   - **Fotoğraf:** EXIF tarihi; ayrıca görseldeki konteyner no ve plaka okunur, konteyner satırına bağlanır.
4. **Fark önizlemesi:** "Sistemde / Belgede / Uygula?" tablosu gösterilir. Çelişkiler kırmızıyla işaretlenir; örnek: ETD 30.09, yükleme 04.10. Kullanıcı onaylayınca alanlar yazılır.
5. **Eksik belge listesi** (Belgeler kartında): CIF + konteyner için beklenen set gösterilir: Proforma, Final CI, PL, CoA, Menşe, B/L/SWB, Sigorta poliçesi, Gümrük beyannamesi, Kantar fişi, Peşin + bakiye dekontu, Navlun faturası. Bir satır, ilgili belge yüklenince yeşile döner.

## Faz 6 — Claude Code entegrasyonu (aynı servis)

Claude Code veritabanına doğrudan SQL yazmaz; Faz 5'teki **aynı servisleri** çağırır. Böylece elle yapılan iş ile Claude Code'un yaptığı iş birebir aynı kayıtları üretir.

1. **Edge function `doc-intake`** (tenant'a bağlı, tüm yazmalar audit log'a düşer):
   - `findOrCreateCustomer`, `createTradeFile` / `updateTradeFile`
   - `upsertShipment` (konteynerler), `createDraftDocuments` (CI / PL / CoA taslakları)
   - `attachFile` (Dropbox + ek kaydı + belge türü), `extractDocument` (AI okuma, sonucu döner)
   - `proposePayment` (dekont → tahsilat taslağı), `addStockMovement`
2. **Kimlik:** Ayarlar → "API Anahtarları" bölümünden kişiye ve tenant'a özel, iptal edilebilir anahtar üretilir. Anahtar hash'li saklanır. **Anahtarı ortam değişkenine kullanıcı kendisi koyar**; Claude Code şifre ya da anahtar girmez.
3. **Taslak kuralı:** Claude Code'un oluşturduğu her belge `draft` olarak düşer ve "Claude Code ile oluşturuldu" etiketi taşır. Onaylama ve Dropbox'a final PDF yükleme her zaman uygulamada kullanıcı onayıyla yapılır. Gerekirse sonraki adımda bu da API'ye açılabilir.
4. **Proje skill'i `esenkim-satis-isle`** (`.claude/skills/`): "Şu klasörü işle" deyince sırasıyla:
   - klasördeki her dosyayı okur ve sınıflar;
   - dosya yoksa açar, varsa günceller;
   - konteyner ve ağırlıkları yazar;
   - taslak CI / PL / CoA oluşturur;
   - gelen belgeleri ek olarak yükler;
   - dekontları tahsilat taslağına çevirir;
   - depo çıkışlarını eşler;
   - kullanıcıya özet ve çelişki raporu verir.
5. Mevcut `esenkim-import` skill'i (geçmiş veri) ayrı kalır. Yeni skill canlı satışlar içindir.

## Faz 7 — Depo modülü

Ersan ekstresindeki 4 sayfanın karşılığı:

- `warehouses` (Ersan Lojistik Ankara/Kazan F Blok; depocu = service_provider; birim fiyat 15 USD / kap / ay; faturalama kuralı).
- `stock_movements`: tarih, hareket (giriş/çıkış), tür (açılış / giriş / yurt içi / ihracat / numune / iade), plaka, teslim eden, teslim alan, kap, kg/kap, giriş kg, çıkış kg, palet ±, tutanak (var / bekleniyor + dosya), açıklama, `trade_file_id`, `packing_list_item_id`.
- **Otomatik bağlantı:** İhracat packing list'i onaylanınca her konteyner için çıkış hareketi önerilir. Kantar ağırlığı ile depodaki kap × kg farkı gösterilir; Algharib'de 50.000 / 50.350 kg.
- `storage_invoices`: dönem, fatura no, kap, USD tutar, KDV, kur, TL toplam, ödeme durumu → `svc_inv` işlemi.
- **Mutabakat (otomatik):** Ay sonu stok kapı × birim fiyat ile faturalanan karşılaştırılır. Sapma ve mahsup notları tutulur (Temmuz +44 kap örneği).
- **Ekranlar:** Depo ekstresi (Mono rapor stili), güncel stok KPI'ları (kg / kap / palet / açık bakiye), bekleyen tutanaklar listesi, Excel çıktısı (mevcut xlsx'in birebir karşılığı).
- **İlk veri:** `Amonyum_Klorur_Depo_Ekstresi.xlsx` import edilir: 22 hareket, 5 fatura, 3 ödeme, palet alımı.

## Faz 8 — Pilot: Algharib ESN-2609015-02'yi sisteme gir

Bu satış, yeni akışın **uçtan uca testi** olarak Claude Code skill'i ile işlenir:

- Müşteri Algharib Alduwaliya Trading Est. (Dammam, Rahim Ali).
- Dosya: 50,35 MT, 572 EUR, CIF Jeddah, %30/70, Mersin → Jeddah.
- 2 konteyner, taslak CI / PL / CoA.
- SWB, dekont ve 4 fotoğraf ek olarak yüklenir.
- 20.220,20 EUR tahsilat girilir. Peşin dekontu yoksa eksik olarak işaretlenir.

Sonra üretilen CI/PL, elle hazırlanan PDF'lerle **yan yana karşılaştırılır**. Hedef: alan alan aynı.

10.11.2026'daki 3 konteynerlik ihracat (75 t) ayrı bir satış. Belgeleri gelince aynı akıştan geçer.

---

## Sıra ve tahmini iş

| Faz | İçerik | Bağımlılık |
|---|---|---|
| 1 | Profil + konteyner kolonları (migration) | — |
| 2 | CI / PL şablonları | 1 |
| 3 | Kalite sertifikası | 1 |
| 4 | Peşin / bakiye + dekont | 1 |
| 5 | Belge yükleme + AI okuma (elle) | 1, 4 |
| 6 | `doc-intake` API + anahtar + skill | 5 |
| 7 | Depo modülü + Ersan import | 1 |
| 8 | Algharib pilotu | 2–6 |

Her faz ayrı commit olarak gelir; deploy yalnızca "deploy" denince yapılır. Her fazın sonunda SUNPLUS'ta bir sipariş dosyası açılıp ekranın ve çıktının değişmediği kontrol edilir (regresyon kontrolü).

## Açık sorular (varsayılanla ilerlenebilir)

1. Proforma numarası `ESN-2609015-02` içindeki `-02`: aynı müşteriye ikinci sevkiyat mı, revizyon mu? **Varsayılan:** sevkiyat sırası.
2. Kalite sertifikası Esenkim antetiyle mi çıksın, üretici sertifikası mı ek olsun? **Varsayılan:** ikisi de; Esenkim antetli olan üretilir, üreticininki ek olarak yüklenir.
3. Menşe şahadetnamesi ve sigorta poliçesi dışarıdan mı geliyor? **Varsayılan:** dışarıdan gelir, yükleme olarak takip edilir; yazılım üretmez.
