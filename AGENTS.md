# AGENTS.md — Telegram Site Builder Agent

Этот файл читается opencode  **автоматически** при запуске в любой директории.
Следуй всем правилам без исключений.

---

## 🏗️ Стек и архитектура

**Сервер:** Node.js + Express 4.x
**Шаблоны:** Pug (2 пробела, БЭМ классы, extends layout)
**Стили:** CSS (custom properties, modern, без препроцессоров)
**JS:** Vanilla ES6+, без фреймворков

---

## 📁 Структура каждого сайта

```text
site-name/
├── app.js                    ← Express сервер
├── .env                      ← PORT, NODE_ENV
├── .env.example
├── package.json
├── ecosystem.config.js       ← PM2 конфиг
├── AGENTS.md                 ← этот файл (скопирован)
├── views/
│   ├── layout.pug            ← базовый шаблон
│   ├── index.pug             ← главная
│   ├── [page].pug            ← остальные страницы
│   └── components/           ← переиспользуемые блоки
├── src/
│   ├── js/
│   │   └── main.js
│   └── img/
└── public/
    ├── css/main.css          ← стили
    ├── js/main.js
    └── img/
```

---

## ✅ Правила Pug шаблонов

- Отступы строго 2 пробела
- Все страницы: `extends layout`
- HTML5 семантика: `header`, `nav`, `main`, `section`, `article`, `footer`
- БЭМ классы: `.header__nav`, `.card__title`, `.btn--primary`
- Изображения: `loading="lazy"`, `width`, `height` обязательно
- `layout.pug` содержит preconnect для Google Fonts

---

## ✅ Правила CSS

- Mobile-first медиазапросы
- CSS custom properties в `:root` для всех цветов, шрифтов, отступов
- `transition` — только конкретные свойства, **не** `transition: all`
- БЭМ именование классов
- Максимальная специфичность — 2 класса
- НЕ используй `!important`

---

## ✅ Правила app.js

```javascript
'use strict';
require('dotenv').config();
const express = require('express');
const path    = require('path');

const app  = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'pug');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));

// Маршруты
app.get('/', (req, res) => res.render('index', { title: 'Главная' }));

// 404
app.use((req, res) => res.status(404).render('404', { title: 'Не найдено' }));

// 500
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).render('500', { title: 'Ошибка' });
});

app.listen(PORT, () => console.log(`Сервер: http://localhost:${PORT}`));
```

---

## 🎨 Правила дизайна (ПРИОРИТЕТ)

Это ключевые требования — дизайн должен быть **запоминающимся**:

- Выбери ОДНО чёткое направление и выполни его мастерски
- Google Fonts — подбирай под тематику, не Inter/Roboto
- CSS custom properties для всех цветов (`--color-primary`, `--color-bg`)
- Hero секция — полноэкранная, с фоновым эффектом (gradient mesh, noise, паттерн)
- Sticky header с `backdrop-filter: blur()`
- Карточки с hover трансформациями
- Кнопки с плавными переходами и состоянием active
- Анимации появления через `@keyframes` + `animation-delay`
- **Запрещено:** Bootstrap, Tailwind, любые UI фреймворки

---

## ✍️ Правила контента

- Русский язык
- Живые, человеческие тексты — не корпоративные штампы
- Конкретные детали (цифры, факты — можно придумать правдоподобные)
- H1 — цепляющий, под тематику
- Призыв к действию на каждой странице
- Emoji в заголовках секций — уместно и умеренно

---

## 🚫 Запрещено

- `Lorem ipsum` и любые заглушки в контенте
- `transition: all`
- Инлайн стили в Pug
- `!important` в CSS
- ID селекторы в CSS
- jQuery и сторонние JS библиотеки (кроме специального запроса)
- Bootstrap, Tailwind, UI фреймворки
- CSS препроцессоры (Sass, Less, Stylus)

---

## 🧠 Правила для opencode

Opencode склонна к планированию — это нормально. Ограничения:

- План: максимум 5 строк, без лишних объяснений
- После плана — сразу создавай файлы
- Если файл существует — редактируй, не пересоздавай
- Не описывай сделанное — только результат

---

## ✔️ Definition of Done

Сайт считается готовым когда:

- [ ] `node app.js` запускается без ошибок
- [ ] Все страницы рендерятся (нет `ENOENT`, нет `SyntaxError`)
- [ ] CSS валидный (нет синтаксических ошибок)
- [ ] Нет Lorem ipsum в контенте
- [ ] Header и footer на всех страницах
- [ ] Mobile меню работает
