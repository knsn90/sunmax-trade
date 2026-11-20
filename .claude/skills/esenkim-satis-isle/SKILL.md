---
name: esenkim-satis-isle
description: Esenkim'in CANLI ihracat satışlarını uygulamaya işler. Kullanıcı "şu klasörü işle", "bu satışı sisteme gir", "SWB/dekont/fotoğrafları yükle", "Algharib dosyasını işle" ya da Dropbox'taki 02-ESENKİM/03-Satış-Müşteri altındaki bir satış klasörünü uygulamaya aktarmak istediğinde kullan. Uygulamanın kendi servislerini kişisel API anahtarıyla (ESENKIM_API_KEY) çağırır; doğrudan SQL yazmaz. Geçmiş/eski veri importu için bunu değil esenkim-import skill'ini kullan.
---

# Esenkim Satış İşleme (canlı satışlar)

Bir satış klasöründeki belgeleri okuyup uygulamaya **elle girilmiş gibi** işler: dosya, konteynerler, taslak
CI / PL / kalite sertifikası, ekler (Dropbox), taslak tahsilat. Sonunda özet + çelişki raporu verir.

## Kurallar (değişmez)

- **Yalnız CLI üzerinden yaz:** `node scripts/esenkim/run.mjs <eylem> '<json>'`. `execute_sql` / servis rolü ile
  Esenkim verisi YAZMA. CLI uygulamanın aynı servislerini kullanıcının yetkileriyle (RLS) çağırır ve her işlemi
  `api_audit_log`'a yazar; oluşturulan kayıtlar `created_via='claude_code'` etiketi alır.
- **Anahtar:** `ESENKIM_API_KEY` ortam değişkeninden okunur. Yoksa DUR ve kullanıcıya söyle:
  "Ayarlar → API Anahtarları'ndan anahtar oluşturup `~/.zshrc`'ye `export ESENKIM_API_KEY=…` ekleyin, Claude Code'u yeni terminalde açın."
  Anahtarı asla kendin üretme, isteme, yazdırma veya bir dosyaya kaydetme.
- **Taslak kuralı:** Hiçbir belgeyi onaylama. CI / PL / sertifika / tahsilat taslak kalır; onay ve final PDF kullanıcıda.
- **Çelişkide üzerine yazma:** `apply` varsayılan olarak yalnız sistemde BOŞ olan alanları doldurur. Dolu ve farklı
  alanları (çelişki) rapora yaz; kullanıcı onaylarsa `rowIds` ile uygula.
- **SUNPLUS'a dokunma.** `whoami` çıktısında `doc_profile` `export_container` değilse DUR.
- Tutar/numara uydurma. Belgede yoksa boş bırak, raporda "eksik" de.

## Akış

1. `whoami` → doğru kullanıcı / Esenkim tenant'ı mı kontrol et.
2. **Klasörü tara.** Her dosyayı oku (PDF'leri ve fotoğrafları doğrudan Read ile) ve sınıflandır:
   `seaway_bill`, `bill_of_lading`, `payment_receipt`, `loading_photo`, `supplier_coa`, `customs_declaration`,
   `freight_invoice`, `insurance_policy`, `certificate_of_origin`, `weighbridge_ticket`, `other`.
   Uygulamanın kendi ürettiği belgeler (proforma, commercial invoice, packing list, quality certificate PDF'leri)
   ek olarak YÜKLENMEZ — sistemde zaten var/üretilecek; yalnız karşılaştırmada kullan.
3. **Dosyayı bul / aç.**
   - `find-file {"query":"ESN-2609015"}` (dosya no, proforma no veya müşteri ref).
   - Yoksa: `find-customer` → yoksa `create-customer` (ad, ülke, şehir, adres belgeden). `find-product`.
     `create-file {file_no, customer_id, product_id, tonnage_mt, file_date, customer_ref}` →
     `convert-to-sale {fileId, data:{supplier_id, selling_price, purchase_price, port_of_loading, port_of_discharge, incoterms, sale_currency, advance_rate, payment_terms, transport_mode:"sea", …}}`.
     Alış fiyatı / tedarikçi belgede yoksa kullanıcıya sor; uydurma.
   - Sonra `get-file {fileId}` ile mevcut durumu al. `dropbox_folder_path` boşsa ekleri yükleyemezsin →
     kullanıcıdan uygulamada Ekler bölümünden klasör bağlamasını iste, diğer adımlara devam et.
4. **Sipariş bilgileri:** SWB/B/L'den `update-file {fileId, patch:{…}}` — yalnız boş alanlar. İzinli alanlar:
   booking_no, voyage_no, vessel_name, carrier_name, bl_number, shipped_on_board_date (YYYY-MM-DD), etd, eta,
   port_of_loading, port_of_discharge, incoterms, payment_terms, advance_rate, equipment, goods_description,
   packing_description, country_of_origin, insurance_terms, … (CLI hata verirse tam listeyi döner).
5. **Konteynerler:** `upsert-containers {fileId, containers:[{container_no, seal_no, type:"40' HC", truck_plate, packages, net_kg, tare_kg, gross_kg}]}`.
   Kaynak: packing list / SWB / kantar; çekici plakası yükleme fotoğrafından. `check` ≠ `ok` ise (ISO 6346 kontrol
   hanesi) raporla.
6. **Taslak belgeler:** `generate-docs {fileId}` (eksik CI + PL'yi oluşturur; mevcutsa dokunmaz). Konteyner
   değiştiyse `refresh-docs {fileId}` (yalnız taslakları yeniler). Belge tarihi varsayılan olarak ETD / gemiye
   yükleme (geçmişteyse) ya da bugündür; orijinal CI/PL elinizdeyse tarihini `set-doc-date {fileId, date:"YYYY-MM-DD"}`
   ile ikisine birlikte yazın.
7. **Kalite sertifikası:** sertifika yoksa `create-coa {fileId, batch_no, manufacturing_date, actuals:{"<parametre adı>":"<değer>"}}`.
   Değerler üretici analizinden (supplier_coa) gelir; yoksa actuals verme. `unmatched_actuals` boş değilse raporla.
8. **Ekleri yükle:** her gelen belge için `attach {fileId, path:"<tam yol>", extracted:{…}}`.
   `extracted` alanları (bilinmeyen = null): doc_kind, confidence (0..1), summary (Türkçe tek cümle), bl_number,
   shipped_on_board_date, vessel_name, voyage_no, booking_no, carrier_name, port_of_loading, port_of_discharge,
   freight_terms, containers:[{container_no, seal_no, type, packages, net_kg, gross_kg}], amount, currency,
   payment_date, reference, sender, bank_charge, bank_charge_currency, photo_container_no, photo_truck_plate,
   photo_taken_at, document_no, document_date, batch_no.
   Sonra SWB/B/L ve fotoğraflar için `apply {fileId, attachmentId}` → `skipped_conflicts` ve `notes`'u rapora al.
9. **Dekontlar:** `propose-payment {fileId, amount, currency, date, reference, fee, fee_currency, sender, source:"<dosya adı>"}`.
   `duplicate` dönerse yeniden oluşturma, raporla. Para birimi plan ile farklıysa hata döner → raporla.
   `payment-plan {fileId}` ile peşinat/bakiye durumunu kontrol et.
10. **Son kontrol:** `get-file {fileId}` → `missing_docs`.

## Rapor (kullanıcıya, Türkçe)

- Dosya: no, müşteri, durum; ne oluşturuldu / güncellendi (taslak olduğunu belirt).
- Konteyner tablosu (no, mühür, net/brüt, plaka).
- **Çelişkiler:** sistemde / belgede / öneri (ör. "ETD 30.09 girilmiş, SWB'ye göre yükleme 04.10").
- Tutarlılık: CI toplamı = PL net × fiyat; sertifika net ağırlığı = PL; konteyner sayısı SWB = PL.
- Ödeme: peşinat / bakiye beklenen vs tahsil; eşleşmeyen dekontlar.
- Eksik belgeler (`missing_docs`) ve kullanıcının uygulamada yapması gerekenler (onaylar, Dropbox klasörü bağlama).

## Notlar

- CLI çıktısı JSON: `{ok, result}` ya da `{ok:false, error}`. Hata olursa sebebini oku, tekrar denemeden önce düzelt.
- Depo hareketleri (Ersan) Faz 7'de gelecek; şimdilik raporda "depo eşleştirme bekliyor" olarak belirt.
