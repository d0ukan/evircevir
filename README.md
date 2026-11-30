# Canlı Çeviri

Windows için **tamamen yerel ve ücretsiz** canlı çeviri. API anahtarı yok, abonelik yok; her şey kendi ekran kartında çalışır.

- **Duyduğumu çevir:** Bilgisayarda çalan sesi (Zoom, Teams, Discord, YouTube, yayınlar) dinler, dilini kendisi tanır ve ekranın altında Türkçe altyazı gösterir.
- **Konuştuğumu sesli çevir:** Mikrofonuna Türkçe konuşursun; toplantıdaki karşı taraf seni seçtiğin dilde (örneğin İngilizce) yapay bir sesle duyar.

```
Bilgisayar sesi ─► cümle ayırma ─► Whisper (konuşma → metin) ─► Gemma (çeviri) ─► altyazı
Mikrofon ────────► cümle ayırma ─► Whisper ─► Gemma ─► Piper (metin → ses) ─► VB-Cable ─► toplantı uygulaması
```

> **Durum: ilk sürüm, Windows'ta henüz denenmedi.** Çekirdek mantık otomatik testlerden geçiyor; ses yakalama, GPU motorları ve sanal kablo ilk kez gerçek bir bilgisayarda çalışacak.

## Gereksinimler

- Windows 10/11, 64 bit
- NVIDIA ekran kartı (CUDA), en az ~12 GB VRAM önerilir. RTX 3090 ile rahat çalışır.
- [Node.js 22](https://nodejs.org) (çalıştırmak için)
- İlk kurulumda ~10 GB indirme (motorlar + modeller), sonrasında internet gerekmez
- Sesli çeviri için: [VB-Audio Virtual Cable](https://vb-audio.com/Cable/) (ücretsiz, bağış usulü) ve **kulaklık**

## Kurulum

```bash
git clone <bu repo>
cd canli-ceviri
npm install
npm start
```

1. Açılan pencerede **Eksik dosyaları indir**'e bas. Motorlar GitHub'dan, modeller Hugging Face'ten iner.
2. **Başlat**'a bas. Modeller ekran kartına yüklenir (ilk sefer 10-30 sn).

### Sesli çeviri için (B modu)

1. VB-Cable'ı kur, bilgisayarı yeniden başlat.
2. Uygulamada **Konuştuğumu sesli çevir**'i aç, **Eksik dosyaları indir** ile sesi indir.
3. **Sesin gideceği cihaz** olarak `CABLE Input` seçili olsun.
4. Zoom / Teams / Discord'da **mikrofon** olarak `CABLE Output` seç.
5. **Kulaklık tak.** Hoparlörle kullanırsan mikrofon karşı tarafın sesini de duyar ve onu da çevirir.
6. `Ctrl+Shift+M` ile mikrofon çevirisini duraklat / devam ettir.

## Bilinen sınırlar

- Gecikme: konuşmacı cümleyi bitirdikten sonra ~1-3 sn. Sesli çeviride karşı taraf sen sustuktan sonra seni duyar.
- Whisper sessizlikte bazen uydurma cümle üretir ("Altyazı M.K." gibi); bilinenler süzülüyor ama hepsi değil.
- Şimdilik yalnızca NVIDIA (CUDA). AMD/Intel (Vulkan) sonra eklenebilir.
- Seslendirme Piper ile yapılıyor: hızlı ama robotik duyulabilir.

## Geliştirme

```bash
npm test     # derler + çekirdek ve pipeline testleri
```

- `src/core` — saf mantık (cümle ayırma, filtreler, dil, katalog); testli
- `src/main` — Electron ana süreç: motor süreçleri, indirmeler, pipeline
- `src/renderer` — kontrol penceresi, altyazı penceresi, gizli ses yakalama sayfası

## Lisanslar

Bu proje MIT lisanslıdır. İndirilen bileşenlerin kendi lisansları vardır:

- [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [llama.cpp](https://github.com/ggml-org/llama.cpp), [Piper](https://github.com/rhasspy/piper): MIT
- Whisper modeli: MIT (OpenAI)
- Gemma 3 modeli: [Gemma Kullanım Şartları](https://ai.google.dev/gemma/terms)
- Piper sesleri: her sesin kendi lisansı var ([piper-voices](https://huggingface.co/rhasspy/piper-voices))
- VB-Cable: VB-Audio'nun lisansı; uygulamayla birlikte dağıtılmaz

Motor indirme ve süreç yönetimi kodunun bir kısmı [MindScript](https://github.com/lutfi0/MindScript)'ten uyarlanmıştır (MIT, Copyright (c) 2026 lutfi0).
