# Hither

macOS menü çubuğu uygulaması. Tauri v2 + Vue 3 + TypeScript + Vite. Ürün ve mimari planı: [docs/PLAN.md](docs/PLAN.md) — işe başlamadan oku.

## Aşama kuralı

**Bir aşamanın kapısı geçilmeden sonrakine geçme.** Aşamalar ve kapı kriterleri `docs/PLAN.md` → "Yol haritası" tablosunda (M0 İskelet → M1 Gelen → M2 Giden → M3 Agentlar → M4 Öneriler → M5 Dağıtım). Bir oturumda yalnızca istenen aşama yapılır; sonraki aşamanın kodu "hazırlık" adıyla da yazılmaz.

## Mimari ilkeler

1. **Rust ince kabuk.** Yalnızca işletim sistemine dokunan işler: tray, popover pencere, keychain, `gh auth token`, bildirim, hook dinleyicisi, `~/.claude/settings.json` okuma/yazma. Hedef 300 satırdı; test ve boş satırlar hariç ~920 satır (süreç başlatma, hook dinleyicisi, dosya yazımı izinli eklentilerle TS'e taşınamıyor). Yeni Rust kodu eklemeden önce TS'e taşınabilir mi diye bak.
2. **Mantık saf TypeScript'te** ve Vitest ile test edilir. Tauri API'sine dokunan kod `src/native.ts` ve `src/ui` ile sınırlı kalır; `src/core` ve `src/sources` Tauri'den bağımsızdır.
3. **Bağımlılıklar minimum.** UI kütüphanesi ve Pinia yok; durum için `reactive()`.
   - Rust'ta izinli: `tauri-plugin-positioner`, `tauri-plugin-global-shortcut` (JS: `@tauri-apps/plugin-global-shortcut`), `tauri-plugin-notification`, `tauri-plugin-store`, `tauri-plugin-http`, `tauri-plugin-updater`, `keyring`, `tiny_http`, `objc2-user-notifications` (yanında `block2`, `objc2-foundation`; yalnız bildirim izni okuma) (`serde_json` zaten Tauri'nin bağımlılığı).
   - Bunların dışında bir paket (JS ya da Rust) eklemeden önce sor.
4. **Panel penceresi kapatılmaz, yalnızca gizlenir.** Webview'daki zamanlayıcı arka planda çalışmaya devam eder.
5. **Hiçbir hata boş liste olarak gösterilmez.** Her hata panelde görünür bir satırdır (`src/core/errors.ts` → `Banner`). "Bakamadım" ≠ "bekleyen yok".

## Şeritler

| Şerit | Sekme | Kaynaklar | Aşama |
| --- | --- | --- | --- |
| Gelen | Pull Requests | GitHub (GHBar'ın beş araması + bahsedilmeler ve atananlar; agent PR'ları "Agent" etiketiyle) | M1 |
| Giden | Ship | GitHub CI, Forge, Sentry | M2 |
| Agentlar (varsayılan kapalı) | Agents | Claude Code hook'ları | M3 |
| Öneriler | sekme yok; satır menüsünde (sağ tık ya da ⋯) | Diğer şeritlerin sinyallerinden deterministik kurallar | M4 |

Her kaynak `src/sources/<kaynak>/` altında, verisini tek tipe (`Signal`, `src/core/types.ts`) çevirir.

## Yapı

- `src-tauri/src/lib.rs` — tray (Mark All as Seen, Settings, Quit), popover (konum `placement.rs`: ikonun altında, mantıksal noktalarla), ayarlar penceresi, `set_tray` (sayı + normal/alert/error ikon), `open_url`, `copy_text`, `reveal_panel`
- `src-tauri/src/notifications.rs` — `notification_permission` (macOS bildirim izni: allowed / denied / not-determined; `.app` paketi dışında `unknown`), `open_notification_settings`
- `src-tauri/src/gh.rs` — `gh_token` (tam yollar → PATH, 5 sn watchdog)
- `src-tauri/src/secret.rs` — `secret_get/set/delete` (Keychain)
- `src-tauri/src/hooks.rs` — Claude Code, Codex, Copilot CLI ve opencode hook dinleyicisi (`127.0.0.1:47811`; ajan ve iTerm oturumu header'dan), `agent_config_read/write` (`~/.claude/settings.json`, `~/.codex/hooks.json` yedekli; Hither'ın kendi dosyaları `~/.copilot/hooks/hither.json`, `~/.config/opencode/plugins/hither.js` yedeksiz; atomik, izinleri genişletmez), `agent_config_remove` (yalnız bu iki dosya)
- `src-tauri/src/launch.rs` — seçili terminalde (iTerm, Terminal, Ghostty, Warp) `claude` başlatma, `gh pr checkout`, sekmeye odak (iTerm oturum kimliği, Ghostty klasör; AppleScript, `Entitlements.plist` + `Info.plist`), yalnız okuma araçlı `claude -p`, `git_repo`, şablon dosyaları
- `src-tauri/src/process.rs` — zaman aşımlı süreç çalıştırıcı ve ikili bulucu (gh, claude)
- `src/core` — tipler, hatalar, ayarlar, `RefreshGate`, filtreleme, `SeenStore`, bildirim planı, `board` (çok kaynaklı yenileme döngüsü), `recovery` (CI düzeldi), `http`, `openable`, `waiting` (bekleyen ajan kuyruğu, hatırlatma, kısayolla sırayla gezme), `shortcut` (global kısayol metni), `tray-blink` (yeni öğede ikon üç kez yanıp söner; panel açılana kadar noktalı ikon `board.ts`'te)
- `src/sources/github` — sorgu kurucu, GraphQL istemcisi (CI + izlenen branch'ler, profil ve kota dahil), cevap ayrıştırıcı, `githubSource`; `account.ts` kota görünürlüğü ve repo sayaçları (`repos.json`); `activity.ts` GitHub Notifications'tan "New Activity" (yalnız okuma, `If-Modified-Since`)
- `src/sources/forge`, `src/sources/sentry` — Ship adapter'ları; token'lar Keychain'de (`forge-token`, `sentry-token`)
- `src/sources/claude-code` — Claude Code, Codex, Copilot CLI ve opencode oturumlarından Agents sinyalleri; durum makinesi `core/sessions.ts`, hook dosyaları (Claude `http`, Codex ve Copilot `curl` komutu, opencode `fetch` eklentisi) `core/claude-settings.ts`
- `src/sources/github/device-flow.ts`, `src/ui/github-auth.ts` — gh olmadan GitHub girişi (OAuth device flow, token Keychain'de `github-token`; yoksa `gh auth token`); `src/ui/Welcome.vue` ilk açılış penceresi
- `src/lanes.ts` — şerit başına bölüm sırası, başlıklar, bildirim olayları (`EVENTS`: Settings'te olay bazında seçilir; bildirim ve menü çubuğu sayısı aynı seçimi izler)
- `src/core/suggestions.ts` — satır başına Claude aksiyonu kuralları (sonuç, hata ve klasör sorusu `src/ui/SuggestionsView.vue`'da, listenin üstünde); `core/templates.ts` — kimlik-only prompt şablonları; `core/repo.ts` — git remote → owner/name
- `src/ui` — Vue bileşenleri ve Tauri'ye bağlanan runtime (`board-runtime.ts`, `suggestions-runtime.ts`, `settings-store.ts`). Panel GHBar düzeninde (`LaneTabs`, `SignalRow`, `lanes.ts` → `chipFor`, `core/filtering.ts` → `flattenLane`); Settings üç sekme (General, GitHub, Connections) ve her birinde `Advanced`
- `_ref/ghbar` — GHBar referans kopyası (git'e girmez). Kod kopyalanmaz; dosya yorumlarındaki kararlar okunur, testler spesifikasyon olarak çevrilir.

## Dağıtım

- `scripts/release.sh` — universal derleme (rustup'ın `cargo`'su, `--target universal-apple-darwin`), imza, notarization, updater imzası, `latest.json` (arm64 ve x86_64 aynı paket), Homebrew cask; `release/<version>/` altına yazar. Yayınlamaz (tag, `gh release`, tap push kullanıcıya ait).
- Sürüm tek yerde: `package.json` (`tauri.conf.json` oradan okur; `Cargo.toml` sürümünü de eşit tut).
- `site/` — tanıtım sayfası; `.github/workflows/pages.yml` yayınlar.

## Komutlar

- `npm test` — Vitest
- `cd src-tauri && cargo test` — Rust birim testleri
- `npm run tauri dev` / `npm run tauri build`
- `scripts/security-check.sh` — yayın öncesi güvenlik kontrolleri: hook dinleyicisi (çalışan uygulamaya karşı), CSP, `claude -p` araçları
