# İTÜ MTAL Girişimcilik Kulübü Web Sitesi

Node.js 22.16 veya üzeri gerekir. Site kulübün tanıtımı ve MindOn’27 bireysel/delegasyon başvuruları içindir; okulun resmî kayıt sistemi olarak tanıtılmaz. Okul yönetiminin başvuru formu için resmî onayı bulunmadığı sayfada açıkça belirtilir.

## Windows'ta başlatma

1. ZIP'i çıkart.
2. `start-site.bat` dosyasına çift tıkla.
3. İlk çalıştırmada yönetici parolası ve şifreleme anahtarı güvenli şekilde oluşturulur. Yönetici parolasını güvenli bir yere kaydet.
4. Site `http://127.0.0.1:3000`, yönetim paneli `http://127.0.0.1:3000/admin`, KVKK sayfası `http://127.0.0.1:3000/privacy` adresinde açılır.

## MindOn’27 başvuruları

- Başvurular 10 Ocak 2027 tarihinde açılır. Tek dönem vardır; erken veya geç başvuru yoktur.
- Ücret bireysel başvuruda 450 TL, delegasyon başvurusunda kişi başı 425 TL'dir. Ücretler `application-pricing.json` dosyasından değiştirilir.
- Formların doğrudan adresleri: `/#bireysel-basvuru` ve `/#delegasyon-basvurusu`.
- Bireysel başvuruda tek katılımcının bilgileri alınır.
- Delegasyon başvurusunda delegasyon adı ve 2–30 üyenin isim, soy isim, okul, sınıf, telefon ve e-posta bilgileri ayrı ayrı girilir.
- Önceki girişimcilik etkinliği deneyimi, motivasyon mektubu ve PR beklentileri delegasyon için ortak yanıtlanır.
- Motivasyon mektubu en az 200 kelime olmalıdır.
- Alerji/özel durum alanı isteğe bağlıdır. Bu alana bilgi girilirse ilgili katılımcıdan ayrı açık rıza alınır.
- MindOn başvurularında 9–12. sınıf seçilebilir.
- Başvuru 10 Ocak 2027 öncesinde hem formda hem sunucu tarafında kapalıdır.

## Yayın (Vercel ve Supabase)

`main` dalı Vercel'de yayınlanır. Vercel'in diski kalıcı olmadığı için başvurular orada Supabase'e yazılır; tablo `supabase/migrations/` içindedir. Vercel projesinde şu ortam değişkenleri gerekir:

- `SUPABASE_URL` ve `SUPABASE_SECRET_KEY`: Supabase projesinin adresi ve gizli anahtarı.
- `ADMIN_PASSWORD`: en az 24 karakter.
- `DATA_ENCRYPTION_KEY`: 64 karakter hex. Kaybolursa başvurular okunamaz; güvenli bir yerde ayrıca sakla ve başvuru geldikten sonra değiştirme.
- `CRON_SECRET`: en az 16 karakter. Etkinlikten 30 gün sonra kayıtları silen günlük görev için.

Bunlar eksikse site açılır ama başvuru almaz. Bu sürümde panelden yedekleme ve MEB okul araması yoktur; okul adı elle yazılır, başvurular CSV olarak indirilebilir. Silinen başvuru geri alınamaz.

## Yönetim paneli

`/admin` adresinde başvurular görüntülenir. Bireysel veya delegasyon başvuruları, her üyenin bilgileri, ortak yanıtlar, başvuru ücreti ve KVKK kayıtları gösterilir. Durum değiştirilebilir, CSV indirilebilir, başvuru silinebilir ve veritabanı yedeği oluşturulabilir.

## Veritabanı ve yedekleme

Windows varsayılan veritabanı `%APPDATA%\ITUMTAL-Girisimcilik-Kulubu\data\applications.sqlite` konumundadır. Veritabanı proje klasörünün dışında tutulur; ZIP'i yenilemek başvuruları silmez. Başvuru verileri AES-256-GCM ile şifrelenir. Otomatik ve manuel yedekleme vardır. `credentials.json` dosyasını ve içindeki şifreleme anahtarını kaybetme veya paylaşma.

## Yeni Etiler kampüsü fotoğrafları

- `public/assets/school-campus.webp` kulübün sağladığı yeni bina havadan görünümüdür.
- `campus-courtyard.webp` ve `campus-corridor.webp` gerçek yeni Etiler kampüs fotoğraflarıdır. Sunucu ilk kez internet erişimi bulduğunda indirir ve `public/assets` içine kaydeder. Sonraki açılışlarda yerel dosyalar kullanılır.
- Fotoğraf kaynakları `ASSET_CREDITS.md` dosyasında listelenmiştir. Eski okul binası fotoğrafları sayfada kullanılmaz.

## Cloudflare Quick Tunnel

Önce `start-site.bat` ile sunucuyu aç. İkinci PowerShell penceresinde `start-cloudflare-tunnel.bat` dosyasını çalıştır. `cloudflared` kurulu olmalıdır: https://developers.cloudflare.com/tunnel/downloads/ . Quick Tunnel geçici erişim sağlar; kalıcı kullanım için alan adına bağlı adlandırılmış Tunnel gerekir.

## KVKK

Başvuru formunun KVKK aydınlatma metni `/privacy` adresindedir. Aydınlatma kutusu ile alerji/özel durum alanındaki ayrı açık rıza birbirinden ayrıdır. Reşit olmayan katılımcılar için veli/yasal temsilci sürecinin fiilen tamamlanması gerekir. Bu yazılım teknik güvenlik önlemleri sağlar ancak tek başına hukuki uygunluk garantisi vermez.

## Tasarım dosyaları

- `public/styles.css` görünüm, `public/motion.js` kaydırma hareketleri ve arka plan ışığı, `public/scene.js` 3B arıdır.
- `public/scene.js` derlenmiş dosyadır; kaynağı `scene/` klasöründedir. Değişiklikten sonra `scene` içinde `npm install` ve `npm run build` çalıştır. Siteyi yalnızca açmak için buna gerek yoktur.
- Cihazda "hareketi azalt" ayarı açıksa veya WebGL yoksa sayfa sabit arı çizimiyle açılır.
