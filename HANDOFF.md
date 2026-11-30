# Canlı Çeviri — Oturum Devir Notu

> **ÖNEMLİ:** Kod hiçbir GitHub reposuna push edilmedi. Sadece önceki oturumun konteynerinde yerel bir commit olarak duruyor (`9c3b75f`), o konteyner de silinecek. Kodu kurtarmanın yolu bu notla birlikte verilen **`canli-ceviri-kaynak.zip`** dosyası. Yeni oturumda ilk iş: zip'i aç, boş bir GitHub reposu oluştur, push et.

## 1. Kullanıcı ve çalışma tarzı

- Türkçe konuşuyor. Asistan değil **danışman** rolü istiyor:
  - Onaylama ya da övgüyle başlama yok. Hata veya risk varsa ilk cümlede söylenir.
  - Önemli iddialarda güven etiketi kullanılır: [Kesin] / [Muhtemel] / [Tahmin].
  - Giriş paragrafı yok.
  - Kullanıcı itiraz ederse, yeni bir bilgi sunmadıkça duruş korunur.
- Kullanıcı aksiyondan önce planı duymak istiyor ("işlemlere başlamadan önce anlat"). Büyük adımlardan önce kısa bir plan sunulmalı.
- Donanım: **Windows + NVIDIA RTX 3090 (24 GB VRAM)**.

## 1b. Kullanıcının hedefi (kendi sözleriyle)

Kullanıcının bu oturumdaki mesajları, sırasıyla ve aynen:

1. "şimdi bu repoyu incele mesela ben buna türkçe eklemek istiyorum : https://github.com/wquguru/cicada yapılabilir mi ?"
2. "peki mesela biz sıfırdan bir proje yapabilir miyiz ? yine amacı bu proje ile aynı olucak. bildiğin canlı çeviri gibi düşün."
3. "1. windows olarak başlarız ilk / 2. ücretsiz hatta api gerekmeden mesela bu repodaki gibi yapsak ? repo : https://github.com/lutfi0/MindScript / 3. sıfırdan yapabiliriz aslında ?"
4. "1. rtx3090 / 2. genelde her dilden türkçe olsun. ek olarak mesela ben türkçe konuşurken de ingilizce veya başka bir dile çevirsin / 3. evet boş yeni bir repo olucak"
5. (Kod yazılmaya başlanınca araya girdi) "hedefimi anladın mı ? şimdi biraz bana anlat bakalım ne olucak ? işlemlere ve aksiyona başlamadan önce"
6. "A ve B dediğin nedir ?"
7. "B yapıcaz"
8. "şimdi komple bu sessionda olan biten herşeyi bir dosya olarak ver başka sessionda kaldığımız yerden devam edeceğim"
9. "bütün herşey senin contextindekiler de dahil herşey mesela istediklerim hedeflerim amacım falan anlayacak mı ?"

**Hedefin özü:** Cicada gibi bir canlı çeviri uygulaması, ama sıfırdan ve kullanıcının kendi projesi olarak. Hedefin parçaları:
- Windows'ta çalışacak.
- Hiçbir ücretli servise ya da API anahtarına bağlı olmayacak; tamamen kendi RTX 3090'ında çalışacak.
- İki yönde çeviri yapacak:
  - Toplantı, video ve yayında duyduğu her dili Türkçe altyazıya çevirecek.
  - Kendisi Türkçe konuşunca, karşı taraf onu toplantıda İngilizce (ya da seçilen dilde) **sesli** duyacak. Yani bir simültane tercüman gibi çalışacak.

**Çıkarımlar** [Muhtemel]:
- Kullanıcı yazılım geliştirmede uzman değil gibi görünüyor ("A ve B nedir?" sorusu). Teknik terimleri sade Türkçeyle açıkla, kararları tablo ve örnekle sun.
- Kendi kontrolünü istiyor. Büyük işe girişmeden önce "ne olacak" diye soruyor; büyük adımlardan önce kısa plan ver, onay al.
- "Kendi projesi" olması önemli. Cicada'yı fork'lamak yerine sıfırdan yazmayı seçti.

## 2. Oturumun kısa tarihi

1. Kullanıcı önce [wquguru/cicada](https://github.com/wquguru/cicada) reposuna Türkçe eklemeyi sordu. Cicada çok platformlu bir canlı çeviri uygulaması (Apache-2.0).
   - Arayüz çevirisi 5 platformda ~1680 satırlık string dosyası demek.
   - Türkçe dil listelerinde yok (`Sources/Cicada/Languages.swift`).
   - Mac'te tanıma Apple SpeechTranscriber ile yapılıyor; Türkçe desteği belirsiz.
2. Kullanıcı **sıfırdan bir proje** istedi. Kararlar:
   - Platform: önce **Windows**.
   - Maliyet: **ücretsiz, API'siz, tamamen yerel**. Referans olarak [lutfi0/MindScript](https://github.com/lutfi0/MindScript) gösterdi.
   - MindScript: MIT lisanslı, Windows için Electron + whisper.cpp + llama.cpp kullanan bir **dikte** uygulaması. Canlı çeviri yapmıyor ama motor indirme ve süreç yönetimi kodu uyarlandı.
3. Çeviri yönleri:
   - Duyulan **her dilden Türkçeye** altyazı.
   - Kullanıcı Türkçe konuşunca **İngilizceye (veya başka bir dile)** çeviri.
4. "A mı B mi" sorusunda kullanıcı **B'yi** seçti: karşı taraf toplantıda yapay sesi duyacak (sanal mikrofon). A, yani yazılı çeviri, zaten B'nin içinde (altyazı).
5. Uygulama yazıldı, test edildi, yerelde commit'lendi. **Push edilmedi**, çünkü kullanıcı repo adını vermedi.

## 3. Mimari

```
Sistem sesi (Electron getDisplayMedia + audio:'loopback') ─┐
Mikrofon (getUserMedia) ───────────────────────────────────┤
   → AudioWorklet (mono, ~100 ms parçalar) → IPC → ana süreç
   → Downsampler (→16 kHz) → Segmenter (enerji VAD: draft + final)
   → WhisperQueue (final'ler önce, her akış için yalnız en yeni draft)
   → whisper-server.exe (port 17995, /inference, verbose_json)
   → cleanTranscript (halüsinasyon filtresi)
   → algılanan dil == hedef dil ise çeviri atlanır, değilse llama-server.exe (port 17996, /v1/chat/completions)
   → altyazı penceresi
   → speak akışı ise Piper (stdin → --output_dir wav) → gizli sayfa setSinkId ile "CABLE Input"a çalar
```

- **Modeller:**
  - Konuşma: `ggml-large-v3-turbo.bin` (ggerganov/whisper.cpp HF).
  - Çeviri: `gemma-3-12b-it-Q4_K_M.gguf` (unsloth/gemma-3-12b-it-GGUF HF).
  - Ses: Piper sesleri (rhasspy/piper-voices). Varsayılan İngilizce ses `en_US-lessac-medium`.
- **Motorlar:**
  - whisper.cpp `b5454` CUDA zip.
  - llama.cpp `b12034` CUDA zip; CUDA DLL'leri whisper klasöründen kopyalanıyor.
  - Piper `2023.11.14-2` Windows zip.
  - Linkleri `src/core/catalog.ts` içinde. GitHub linkleri doğrulandı; HF linkleri **doğrulanamadı**, çünkü konteynerden Hugging Face'e erişim engelliydi.
- **Sesli çeviri:** VB-Cable ile çalışıyor; kullanıcı kendisi kurar. Toplantı uygulamasında mikrofon olarak "CABLE Output" seçilir. **Kulaklık şart.**
  - "Kendim de duyayım" (monitor) açıkken çalma süresince her iki akış susturuluyor, böylece kendi sesini tekrar çevirmiyor.
- **Kısayol:** `Ctrl+Shift+M` mikrofon çevirisini duraklatır / devam ettirir.

## 4. Dosya haritası

| Dosya | Görev |
|---|---|
| `src/core/audio.ts` | WAV kodlama, Downsampler, rms, concat |
| `src/core/segmenter.ts` | Enerji tabanlı VAD; draft (~900 ms'de bir, yalnızca konuşurken) ve final (600 ms sessizlik ya da 9 sn üst sınır) |
| `src/core/text.ts` | Halüsinasyon listesi, cleanTranscript, çeviri prompt'u, cleanTranslation, looksRunaway |
| `src/core/languages.ts` | 18 dil; Whisper'ın döndürdüğü tam isim veya kodu ISO koduna çeviren normalizeLang |
| `src/core/catalog.ts` | Motor ve model URL'leri; dil başına bir Piper sesi (12 dil) |
| `src/shared/types.ts` | Settings ve IPC tipleri |
| `src/main/settings.ts` | userData/settings.json, varsayılanlarla birleştirme |
| `src/main/assets.ts` | İndirme ve kurulum adımları (missingSteps), hazır olma kontrolleri (MindScript'ten uyarlama) |
| `src/main/servers.ts` | Whisper, Llama (HTTP sunucu süreçleri), Piper (uzun ömürlü stdin süreci) |
| `src/main/pipeline.ts` | Stream başına segmenter, WhisperQueue, çeviri, sıralı final zinciri |
| `src/main/main.ts` | Pencereler, izinler, loopback handler, IPC, kısayol, `CC_SMOKE` duman testi modu |
| `src/preload/*.ts` | control / overlay / capture köprüleri |
| `src/renderer/control/` | Türkçe kontrol penceresi |
| `src/renderer/overlay/` | Şeffaf, tıklamayı geçiren, her zaman üstte altyazı penceresi |
| `src/renderer/capture/` | Gizli sayfa: ses yakalama (+ pcm-worklet) ve kabloya çalma kuyruğu |
| `test/core.test.mjs`, `test/pipeline.test.mjs` | 17 test, hepsi geçiyor (`npm test`) |

Yığın: Electron 45.5.0, TypeScript 5.9, Node 22. Çalışma zamanında harici bağımlılık yok.

## 5. Doğrulanma durumu

**Doğrulanan** [Kesin]:
- 17 birim ve pipeline testi geçiyor.
- Kontrol ve altyazı pencereleri Linux/Xvfb'de ekran görüntüsüyle kontrol edildi.
- GitHub engine zip linkleri 200 dönüyor.

**Windows'ta hiç çalışmadı.** İlk denemede kırılabilecek noktalar:
1. Sistem sesi yakalama (`getDisplayMedia` + loopback; yedek olarak eski `chromeMediaSource:'desktop'` yöntemi var) [Muhtemel çalışır].
2. HF model ve ses URL'leri [Muhtemel doğru]. Yanlışsa kontrol penceresindeki "Gelişmiş" bölümünden değiştirilebilir.
3. whisper-server'ın algılanan dili döndürdüğü alan (`detected_language` / `language`; tam isim mi kod mu) [Tahmin]. Yanlışsa Türkçe konuşma gereksiz yere "çevrilir".
4. Piper'ın `--output_dir` modunda her satır için wav yolunu stdout'a yazması [Muhtemel].
5. Şeffaf altyazı penceresi GPU yükü altında takılabilir (MindScript bu yüzden opak pencereye geçmişti).
6. llama.cpp b12034 argümanları (`-fa on`, `-np 2`, `-c 8192`) [Muhtemel geçerli].

## 6. Sıradaki adımlar

1. Zip'i aç, kullanıcıdan repo adını al, push et:
   ```bash
   git remote add origin https://github.com/<kullanıcı>/<repo>.git && git push -u origin main
   ```
   Zip `.git` klasörünü içeriyor, commit geçmişi korunuyor.
2. Kullanıcı Windows'ta `npm install` → `npm start` → **Eksik dosyaları indir** → **Başlat** adımlarını uygular. Önce **Duyduğumu çevir** modunu bir YouTube videosuyla dener, sonra kontrol penceresindeki Günlük'ü yapıştırır.
3. Günlüğe göre düzeltme yapılır (öncelik 5. bölümdeki liste).
4. Sonra sesli çeviri denenir: VB-Cable kurulur, "Sesi dene" butonu, ardından gerçek toplantı.
5. İleride yapılabilecekler:
   - Bas-konuş tuşu (global key-up dinleme gerekir; MindScript'in `keyhold.ts` dosyası örnek olabilir).
   - Vulkan (AMD/Intel) desteği.
   - Daha doğal ses (Kokoro gibi; Türkçe sesi yok) ya da ses klonlama (XTTS gibi; ticari olmayan lisans).
   - Kurulum dosyası (.exe) için electron-builder.
   - Toplantı geçmişi ve kayıt.
