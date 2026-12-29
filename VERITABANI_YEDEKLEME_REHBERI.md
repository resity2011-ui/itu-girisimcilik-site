# Veritabanı ve yedekleme rehberi

Bu proje başvuru kayıtlarını JSON dosyasına değil SQLite veritabanına yazar. Başvuru kayıtlarındaki kişisel alanlar AES-256-GCM ile şifrelenir.

## Windows'ta veriler nerede?

Varsayılan veritabanı:

```text
%APPDATA%\ITUMTAL-Girisimcilik-Kulubu\data\applications.sqlite
```

Varsayılan yedek klasörü:

```text
%APPDATA%\ITUMTAL-Girisimcilik-Kulubu\data\backups
```

Bunlar `itu_girisimcilik_site` proje klasörünün dışındadır. ZIP'i yeniden çıkarmak veya site kodunu değiştirmek bu klasörleri normalde silmez.

## Veri kaybına karşı koruma

- SQLite işlemleri transaction, WAL günlükleme ve `synchronous=FULL` ile yapılır.
- Her başvuru ve durum değişikliğinden sonra güncel anlık yedek yenilenir.
- Sunucu açılırken ve her 6 saatte bir zaman damgalı yedek alınır.
- Yönetim panelinden elle yedek alınabilir ve doğrulanmış yedekten geri yüklenebilir.
- Normal kaldırma işleminden önce kurtarma kopyası alınır.
- "Tamamen sil" işlemi, talep edilen kayıt bütün SQLite yedeklerinden de çıkarıldıktan sonra tamamlanır.
- Eski `applications.enc` / `applications.json` dosyaları, SQLite aktarımı ve şifreli migration yedeği doğrulanmadan kaldırılmaz.

Bu önlemler yanlışlıkla proje klasörünün değiştirilmesi ve tekil dosya bozulması riskini azaltır; ancak bilgisayarın veya diskin fiziksel arızasına karşı aynı diskteki yedekler yeterli değildir.

## İkinci diske yedek almak (önerilir)

Bilgisayarında gerçekten bulunan ayrı bir disk seç. Örneğin E: sürücüsü varsa PowerShell'de sunucuyu başlatmadan önce:

```powershell
$env:BACKUP_DIR = 'E:\ITUMTAL_Girisimcilik_Yedekleri'
```

Sonra normal sunucu başlatma komutunu çalıştır. `E:` yoksa bu örneği kullanma; kendi harici diskinin sürücü harfini yaz. Yedek klasörüne yalnızca yetkili kişiler erişebilmelidir. Okulun onayladığı şifreli, ayrı bir yedekleme alanı varsa onu kullan.

## Başlatma örneği

Node.js 22.16 veya üzeri gerekir. PowerShell'de:

```powershell
$env:ADMIN_PASSWORD = 'EN_AZ_24_KARAKTERLIK_GUCLU_BIR_PAROLA'
$env:DATA_ENCRYPTION_KEY = 'ILK_KEZ_URETILEN_64_HEX_ANAHTAR'
$env:BACKUP_DIR = 'E:\ITUMTAL_Girisimcilik_Yedekleri'
node server.js
```

`BACKUP_DIR` isteğe bağlıdır; örnek sürücü gerçekten mevcut değilse bu satırı kaldır.

## Şifreleme anahtarını kaybetme

`DATA_ENCRYPTION_KEY` 64 hex karakterlik 32 baytlık anahtardır. Aynı veritabanı ve yedekleri her açışta **aynı anahtar** ile çözülür. Her başlatmada yeni anahtar üretme. Anahtarı parola yöneticisi veya okulun onayladığı güvenli kasada, veritabanı ve yedeklerden ayrı tut. Anahtar kaybolursa şifreli başvuru bilgileri geri getirilemez.

İlk kurulumda anahtarı bir kez üretmek için:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Çıkan değeri güvenli kasaya kaydettikten sonra aynı değeri `DATA_ENCRYPTION_KEY` olarak kullan.

## Eski sürümde kayıt varsa

Önceki sürümde `data\applications.enc` kullandıysan, eski sürümdeki `DATA_ENCRYPTION_KEY` değerini yeni sürümü başlatmadan önce gir. Yeni sürüm eski dosyayı SQLite'a aktarır, doğrulanmış şifreli migration yedeği aldıktan sonra eski dosyayı kaldırır. Eski anahtarı bilmiyorsan eski dosyayı silme ve yeni sürümle üzerine yazma.

## Yönetim paneli

`/admin` sayfasında:

- Veritabanı bütünlüğü ve başvuru sayısı görüntülenir.
- "Şimdi yedek oluştur" ile elle yedek alınır.
- Seçili yedek doğrulanıp geri yüklenebilir.
- "Kaldır" normal silmedir ve kısa süreli kurtarma kopyası oluşturur.
- "Tamamen sil" kayıt kişisel verilerini mevcut veritabanı ve yedeklerinden çıkarır.

Yedek geri yüklemek seçilen snapshot'tan sonraki başvuruları canlı veritabanından kaldırabilir. Önce güncel yedek al; emin değilsen geri yükleme yapma.
