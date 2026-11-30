---
name: stok-isle
description: Sunmax (SUNPLUS) depo stoğunu uygulamaya işler ve dağıtır. Kullanıcı "yeni stok geldi, gir", "şu parti depoya girdi", "depo giriş belgesini/Excel'ini işle", "stok durumu ne", "vagon planı", "sırayı değiştir, önce X yüklensin", "bu siparişi Çağlayan'a bağla", "vagon kapasitesi değişti", "şu vagon yüklendi" dediğinde kullan. Uygulamanın kendi servislerini kişisel API anahtarıyla (SUNMAX_API_KEY) çağırır; doğrudan SQL yazmaz. Esenkim satışları için değil (onlar esenkim-satis-isle).
---

# Stok İşleme (Sunmax / SUNPLUS)

Ekrandaki **Stok** sayfasında elle yapılan her işin aynısını Claude Code ile yapar. Ajanın yazdığı kayıt ile
ekrandan girilen kayıt aynıdır; hesaplar (kalan, yeterlilik, vagon planı) ekrandaki fonksiyonlardan gelir.

## Kurallar (değişmez)

- **Yalnız CLI üzerinden yaz:** `ESENKIM_API_KEY="$SUNMAX_API_KEY" node scripts/esenkim/run.mjs <eylem> '<json>'`.
  `execute_sql` / servis rolü ile stok verisi YAZMA. CLI kullanıcının yetkileriyle (RLS) çalışır, her işlemi
  `api_audit_log`'a yazar (Ayarlar → API Anahtarları'nda görünür); ajanın girdiği stok girişleri `created_via='claude_code'` alır.
- **Anahtar:** `SUNMAX_API_KEY` ortam değişkeni. Yoksa DUR ve kullanıcıya söyle:
  "Ayarlar → API Anahtarları'ndan anahtar oluşturup `~/.zshrc`'ye `export SUNMAX_API_KEY=…` ekleyin, Claude Code'u yeni terminalde açın."
  Anahtarı asla üretme, isteme, yazdırma, dosyaya kaydetme. Varlığını yalnız `[ -n "$SUNMAX_API_KEY" ] && echo var` ile kontrol et.
- **Önce `whoami`:** `doc_profile` `export_container` ise (Esenkim) DUR — yanlış anahtar.
- **Miktarlar kg:** `admt_kg` = net ADMT (kg), `gross_kg` = brüt (kg). Ton verme; CLI kendisi tona çevirir.
  1 unit = 8 balya (balya boşsa unit × 8 sayılır). Unit başına 500–5.000 kg dışı reddedilir: belgeyi tekrar oku;
  gerçekten doğruysa kullanıcıya sorup `force:true`.
- **Uydurma yok.** Belgede olmayan değeri boş bırak (tarih, balya) ve raporda "eksik" de.
- **Silme / değiştirme onaylı:** `stock-delete-receipt`, `stock-update-receipt`, `stock-set-capacity`, `stock-set-sequence`
  ve `stock-set-order-warehouse` öncesi ne değişeceğini (önce → sonra) kullanıcıya göster, açık "evet" al.
  Yeni giriş eklemek (`stock-add-receipt`) kullanıcı istediyse onay gerektirmez; `duplicate` dönerse yeniden ekleme, raporla.

## Eylemler

| Eylem | JSON | Ne yapar |
|---|---|---|
| `whoami` | `{}` | kullanıcı / şirket / doc_profile |
| `stock-warehouses` | `{}` | depolar, kapasite |
| `stock-view` | `{"warehouse":"Çağlayan","product":"…"?}` | stok (gelen/yüklenen/beklemede/kalan/toplam), siparişler **dağıtım sırasıyla** (`order`), eksik, vagon planı |
| `stock-receipts` | `{"warehouse":"…","product":"…"?}` | girişler (id'lerle) |
| `stock-add-receipt` | `{"warehouse","product","part_name","receipt_date":"YYYY-MM-DD","units","bales"?,"gross_kg","admt_kg","notes"?}` | yeni parti girişi |
| `stock-update-receipt` | `{"id","patch":{…aynı alanlar}}` | girişi düzelt |
| `stock-delete-receipt` | `{"id"}` | girişi sil |
| `stock-set-order-warehouse` | `{"file_no","warehouse"}` (`null` = bağlantıyı kaldır) | siparişi depoya bağla; talebi stoğa girer |
| `stock-set-sequence` | `{"warehouse","order":["SNP-…","SNP-…"]}` | listedekiler bu sırayla en öne; diğerleri eski sırada |
| `stock-set-plate-status` | `{"plate_id","status":"planned"\|"pending"\|"loaded","loaded_date"?}` | vagon yükleme durumu |
| `stock-set-capacity` | `{"warehouse","groups":[{"count":4,"units":24}],"units":20}` | vagon kapasitesi |

Depo ve ürün id ya da ad (parça) ile verilebilir; belirsizse CLI seçenekleri döner — kullanıcıya sor.

## Akışlar

**Yeni stok geldi (belge / Excel / mesaj):**
1. `whoami` → `stock-warehouses` → doğru depo.
2. Belgeyi oku (PDF/fotoğraf: Read; Excel: openpyxl). Her parti için: ürün, part adı, geliş tarihi, unit, balya, brüt kg, net ADMT kg.
3. `stock-receipts` ile aynı part daha önce girilmiş mi bak.
4. Her parti için `stock-add-receipt`.
5. `stock-view` → yeni toplam stok, siparişlerin yeterliliği, vagon sayısı.

**Dağıtım:** Stok, depoya bağlı siparişlere **dağıtım sırasıyla** verilir (varsayılan: dosya tarihi). Sıra değişecekse
`stock-view`'deki mevcut sırayı göster, yeni sırayı onaylat, `stock-set-sequence`. Sipariş depoda görünmüyorsa
`stock-set-order-warehouse`.

**Yükleme:** Vagon plakaları sipariş dosyasının nakliye planında girilir (ekran). Ajan yalnız mevcut plakanın durumunu
değiştirir: Planlandı stoktan düşmez; Beklemede ve Yüklendi düşer.

## Rapor (kullanıcıya, Türkçe)

- Ne eklendi / değişti (part, unit, kg) — `duplicate` ve atlananlar ayrı.
- Depo özeti: toplam stok (unit · kg), açık talep, fark.
- Sipariş tablosu (sıra, dosya no, müşteri, kalan unit/kg, eksik).
- Vagon planı: vagon sayısı ve kapasite (ör. "28 vagon — 4 × 24, sonrası 20").
- Eksik / şüpheli bilgiler.
