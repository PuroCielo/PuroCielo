# Вход в SoundCloud

Кнопка в профиле включается после настройки. Привязка сохраняется на устройстве для текущего пользователя Puro Cielo. Токены SoundCloud клиенту не передаются. Сервер получает только /me и не сохраняет токены. Повторный вход обновляет профиль. Сеанс входа живёт пять минут, плеер должен оставаться открытым.

1. Выберите HTTPS-адрес Worker. [Зарегистрируйте приложение SoundCloud](https://developers.soundcloud.com/docs/api/register-app) с адресом возврата `https://<адрес Worker>/callback`. Для новой регистрации SoundCloud требует Artist Pro.
2. В этом каталоге создайте базу командой `wrangler d1 create puro-soundcloud-login`. Скопируйте wrangler.toml.example в wrangler.toml и укажите database_id и ORIGIN без завершающего слеша.
3. Выполните `wrangler d1 execute puro-soundcloud-login --remote --file=schema.sql`. Задайте секреты через `wrangler secret put CLIENT_ID` и `wrangler secret put CLIENT_SECRET`. Не добавляйте их в репозиторий или клиент. Отключите запись URL с кодами авторизации в журналы. Ограничьте частоту запросов к /start и /finish.
4. Выполните `wrangler deploy`. В web/js/soundcloud-login.js задайте loginOrigin равным ORIGIN. Пересоберите плеер командой `node web/build.js` из корня проекта.
5. Проверьте согласие и отказ на реальном аккаунте на сайте, Android и Windows до выпуска. Тесты с имитацией сервиса запускаются через `node --test worker/soundcloud/login.test.mjs` на Node 24 и `npm test --prefix web`.
