# Вход через Google, почту и другие способы (Firebase)

Всё это бесплатно и делается один раз. Нужен только аккаунт Google.

## 1. Создайте проект
1. Откройте https://console.firebase.google.com и нажмите **Create a project** (название: `purocielo`, Google Analytics можно выключить).

## 2. Включите способы входа
1. Слева **Build → Authentication → Get started → Sign-in method**.
2. Включите **Email/Password** (первый переключатель, «Email link» не нужен) и **Google** (выберите почту поддержки).
3. **GitHub** (по желанию): в Firebase откройте GitHub → скопируйте «callback URL». На github.com → Settings → Developer settings → OAuth Apps → New OAuth App: Homepage — адрес вашего сайта, Callback — тот URL. Полученные Client ID и Client secret вставьте обратно в Firebase.
4. **Microsoft** (по желанию): аналогично через Azure App registrations.

## 3. Разрешите адрес сайта
**Authentication → Settings → Authorized domains → Add domain**: добавьте `purocielo.github.io` (адрес вашего GitHub Pages без `https://` и без пути; смотрите в Settings → Pages) и свой домен, если он есть.

## 4. Включите базу данных для ников
1. **Build → Firestore Database → Create database** → режим **Production** → регион на ваш выбор.
2. Откройте **Rules**. Правила находятся в [firestore.rules](firestore.rules). Перед публикацией сравните их с действующими правилами проекта. Проверьте регистрацию, вход и синхронизацию в эмуляторе. Изменения в GitHub Pages не обновляют правила Firestore автоматически.

Так два человека не смогут занять одинаковый ник даже одновременно.

## 5. Скопируйте ключи в сайт
1. **Project settings (шестерёнка) → General → Your apps → значок Web `</>`** → введите название → Register app.
2. Скопируйте блок `firebaseConfig`.
3. На GitHub откройте файл `firebase-config.js` → карандаш → вставьте значения `apiKey`, `authDomain`, `projectId`, `appId` → Commit.

Через минуту блок «Аккаунт» на сайте заработает. Ключ `apiKey` не секретный, его можно хранить в репозитории.
