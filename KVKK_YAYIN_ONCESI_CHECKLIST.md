# Etkinlik başvuru formu ve KVKK notları

Bu sürümde Beeyond ve MindOn etkinlik başvuru formu açıktır. Okul yönetiminin form için resmî onayı bulunmadığı ana sayfada ve KVKK sayfasında açıkça belirtilir; site okulun resmî kayıt sistemi olarak tanıtılmaz.

## Formda alınan asgari bilgiler

- Etkinlik tercihi (Beeyond / MindOn)
- Ad ve soyad
- Telefon numarası
- E-posta adresi
- Okul (MEB dizininde aranabilir; listede çıkmayan okul elle girilebilir)
- Sınıf

MindOn için yalnızca 9–12. sınıf başvuruları kabul edilir. Beeyond için tarafımıza ayrıca bir sınıf kısıtı verilmediğinden Hazırlık, 9–12. sınıf, Mezun/Üniversite ve Diğer seçenekleri bulunur; başvurunun kabulü organizasyon ekibinin değerlendirmesine bağlıdır. Kimlik numarası, doğum tarihi, ev adresi, sağlık bilgisi, fotoğraf veya serbest metin alanı istenmez.

## Form ve kayıt güvenliği

- Yayındaki sitede kayıtlar Supabase'e (AB), bilgisayarda çalışan sürümde SQLite'a yazılır; kişisel alanlar AES-256-GCM ile şifrelenir. Yurt dışı aktarım (Vercel, Supabase) için KVKK 9. madde ayrıca değerlendirilmelidir.
- Yönetim paneli, 24 karakter ve üzeri yönetici parolası ile şifreleme anahtarı gerektirir.
- Başvuru veritabanı site dosyalarının dışında tutulur; otomatik ve manuel yedekler bulunur.
- Kayıtlar ilgili etkinliğin bitişinden 30 gün sonra veritabanı ve mevcut yedeklerden temizlenir.
- KVKK bilgilendirmesi formun hemen yanında sunulur. Başvuruda “Aydınlatma Metni’ni okudum ve bilgilendirildim” kutusu zorunludur; kutu yalnızca metnin sürümünü ve okunduğu zamanı kaydeder, açık rıza olarak değerlendirilmez. Ayrı açık rıza gerektiren başka bir amaç tanımlanmamıştır.
- Okulun resmî onayı bulunmadığı bilgisi saklanmaz veya tersine çevrilmez.

## Önemli hukuki not

KVKK aydınlatma yükümlülüğünde veri sorumlusunun kimliği, işleme amaçları, aktarım grupları, toplama yöntemi ve hukuki sebep ile ilgili kişi hakları açıklanmalıdır. Bu sürüm başvuruların amacını, alanlarını, teknik saklamasını, yetkili erişimi ve iletişim kanalını açıklar; ancak kulüp başvuru sürecinde amaç ve vasıtaları fiilen belirleyen gerçek/tüzel veri sorumlusunun kimliği okul tarafından teyit edilmediği için bu dosya hukuki uygunluk garantisi değildir. Okul/MEB/İTÜ, formun veri sorumlusu veya resmî onay vereni olarak gösterilmez.

Cloudflare Quick Tunnel kullanıldığında Cloudflare ağı bağlantı ve istek üst verilerini işleyebilir. Gerçek başvuru verileriyle internet yayını öncesinde hizmet sağlayıcı ve varsa yurt dışı aktarım değerlendirilmelidir. Teknik güvenlik önlemleri tek başına veri işleme faaliyetini hukuka uygun hâle getirmez.

## Resmî kaynaklar

- KVKK – Aydınlatma yükümlülüğü: https://www.kvkk.gov.tr/Icerik/2033/Aydinlatma-Yukumlulugu-
- KVKK – Aydınlatmanın yerine getirilmesine ilişkin kamuoyu duyurusu: https://www.kvkk.gov.tr/Icerik/6765/AYDINLATMA-YUKUMLULUGUNUN-YERINE-GETIRILMESI-HAKKINDA-KAMUOYU-DUYURUSU
- KVKK – İlgili kişinin hakları: https://www.kvkk.gov.tr/Icerik/2036/Ilgili-Kisinin-Haklari
- KVKK – Veri güvenliğine ilişkin yükümlülükler: https://www.kvkk.gov.tr/Icerik/2040/Veri-Guvenligine-Iliskin-Yukumlulukler


## Alan biçimi kontrolleri

- Telefon alanı Türkiye numaralarında otomatik boşluklandırılır ve sunucuda tekrar biçim kontrolünden geçer. Bu kontrol hattın aktif olduğunu veya başvuru sahibine aitliğini doğrulamaz.
- E-posta adresi temel e-posta biçim kontrolünden geçer; posta kutusuna erişim doğrulaması yapılmaz.
- Okul önerileri MEB'in herkese açık okul dizininden arama ile alınır; özel okul veya dizinde bulunmayan kurumlar elle girilebilir.
