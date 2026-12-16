# Puro Cielo

Слушайте свою музыку из папки, находите песни по строчке текста и продолжайте с того места, где остановились. Для локального прослушивания регистрация не нужна.

**[Открыть плеер](https://purocielo.github.io/PuroCielo/app/)** · [Скачать для Windows](https://purocielo.github.io/PuroCielo/#download) · [Скачать APK](https://github.com/PuroCielo/PuroCielo/releases/latest/download/PuroCielo.apk) · [Что нового](CHANGELOG.md)

![Главная страница Puro Cielo с музыкальной библиотекой](assets/shot-home.jpg)

| Сейчас играет | Статистика прослушиваний |
| --- | --- |
| ![Обложка и управление треком](assets/shot-np.jpg) | ![Статистика в плеере](assets/shot-stats.jpg) |

## Первые три шага

1. Откройте плеер и добавьте несколько файлов или выберите **Медиатека → Папка**. Постоянный доступ к папке зависит от браузера.
2. Запустите песню. Сохраните её в избранное или добавьте в «Послушать позже».
3. Для синхронизации войдите в один аккаунт на обоих устройствах и добавьте на них те же файлы. Синхронизируются лайки, плейлисты и настройки. Музыка остаётся на устройствах.

## Как установить

| Устройство | Способ |
| --- | --- |
| Windows 10 и новее | Скачайте PuroCielo-Setup.exe на [сайте](https://purocielo.github.io/PuroCielo/#download). |
| Android 8 и новее | Установите [последний APK](https://github.com/PuroCielo/PuroCielo/releases/latest/download/PuroCielo.apk). [Как обновиться](android/README.md) |
| iPhone и iPad | В Safari откройте [плеер](https://purocielo.github.io/PuroCielo/app/), выберите «Поделиться» → «На экран Домой» → «Добавить». [Инструкция Apple](https://support.apple.com/ru-ru/guide/iphone/iphea86e5236/ios) |
| Linux и macOS | Откройте веб-плеер или попробуйте [экспериментальную сборку](ports/README.md). |

[Данные и конфиденциальность](https://purocielo.github.io/PuroCielo/privacy.html) · [Сообщить об ошибке или предложить идею](https://github.com/PuroCielo/PuroCielo/issues/new/choose) · [Условия использования](LICENSE)

## Быстрый запуск для разработки

Для работы с текущим кодом можно скачать только последний снимок ветки. В старых тегах есть крупные установщики.

~~~sh
git clone --depth 1 --single-branch https://github.com/PuroCielo/PuroCielo.git
cd PuroCielo/web
npm install
npx playwright install chromium
npm run build
npm test
~~~

Откройте собранный файл `app/index.html` из корня проекта. Для проверки сервис-воркера используйте локальный HTTP-сервер. Проверки браузера, Android, Windows и SoundCloud автоматически запускаются при открытии запроса на слияние в main.

## Где что лежит
- `index.html`, `site-i18n.js`, `auth.js`, `assets/` — сайт (лендинг, RU/EN, вход в аккаунт, скриншоты, превью для ссылок)
- `web/` — **исходники веб-плеера** (их и правьте):
  - `web/js/*.js` — модули, `web/css/styles.css` — стили, `web/index.src.html` — разметка
  - `web/package.json` — **версия всего проекта** (сайт, плеер, Android)
  - `node web/build.js` — собирает плеер (нужен TypeScript: `npm install в каталоге web`)
- Собранное (руками не править, перезаписывается сборкой):
  - `app/` — плеер на сайте (один файл, открывается и двойным кликом)
  - `android/app/src/main/assets/www/` — плеер внутри Android-приложения
- `android/` — оболочка для Android; `worker/lyrics-proxy.js` — свой сервер текстов (Cloudflare Worker)
- `AUTH-SETUP.md` — настройка входа и синхронизации (Firebase)

## Сборка и выпуск
При пуше в `web/**` или `android/**` GitHub Actions (**Build**) сам собирает плеер и APK и выкладывает APK в
[Releases](https://github.com/PuroCielo/PuroCielo/releases). Кнопка на сайте всегда ведёт на последний APK.
Установщик для Windows собирается из `windows/` и тех же исходников `web/` через **Release Windows**, проверяется запуск упакованного приложения и публикуется в отдельном релизе `windows-…`. Подробнее — `windows/README.md`.

Чтобы выпустить новую версию: поменяйте `version` в `web/package.json` и запушьте.
