'use strict';

const { spawn } = require('child_process');
const fs       = require('fs');
const path     = require('path');

/**
 * SiteBuilder
 * Создаёт полноценный сайт через opencode Kimi K2.5 Free.
 * Этапы: структура → контент → стили → сборка → запуск.
 */
class SiteBuilder {
    constructor(config, log) {
        this.config  = config;
        this.log     = log;
        this.timeout = config.COMMAND_TIMEOUT || 600000;
    }

    async build(session, chatId, bot, send, runCmd) {
        const d         = session.siteData;
        const siteName  = this._slugify(d.name || `site-${Date.now()}`);
        const sitePath  = path.join(this.config.SITES_DIR, siteName);

        session.projectPath = sitePath;
        this.log.info(`[${chatId}] Начало сборки: ${siteName}`);

        try {
            // ── ШАГ 1: Создание директории ──
            await send(chatId, '📁 *Шаг 1/5* — Создание структуры проекта…');
            this._createProjectStructure(sitePath);
            await this._progress(bot, chatId, 1, 5, 'Структура создана');

            // ── ШАГ 2: npm init + зависимости ──
            await send(chatId, '📦 *Шаг 2/5* — Установка зависимостей…');
            this._writePackageJson(sitePath, siteName);
            await runCmd('npm install', sitePath, chatId);
            await this._progress(bot, chatId, 2, 5, 'Зависимости установлены');

            // ── ШАГ 3: Копирование AGENTS.md ──
            if (fs.existsSync(this.config.AGENTS_MD)) {
                fs.copyFileSync(
                    this.config.AGENTS_MD,
                    path.join(sitePath, 'AGENTS.md')
                );
                this.log.info(`[${chatId}] AGENTS.md скопирован`);
            }

            // ── ШАГ 3: Генерация структуры и сервера через opencode ──
            await send(chatId, '🤖 *Шаг 3/5* — opencode генерирует сервер и шаблоны…');
            const serverPrompt = this._buildServerPrompt(d, siteName);
            const serverOutput = await this._runOpencode(serverPrompt, sitePath, chatId);
            this.log.info(`[${chatId}] Сервер создан: ${serverOutput.substring(0, 100)}`);
            await this._progress(bot, chatId, 3, 5, 'Сервер и шаблоны готовы');

            // ── ШАГ 4: Генерация контента через opencode ──
            await send(chatId, '✍️ *Шаг 4/5* — AI пишет тексты для сайта…');
            const contentPrompt = this._buildContentPrompt(d, siteName);
            await this._runOpencode(contentPrompt, sitePath, chatId);
            await this._progress(bot, chatId, 4, 5, 'Контент написан');

            // ── ШАГ 5: Генерация CSS стилей ──
            await send(chatId, '🎨 *Шаг 5/5* — opencode создаёт уникальный дизайн…');
            const cssPrompt = this._buildCssPrompt(d, siteName);
            await this._runOpencode(cssPrompt, sitePath, chatId);
            
            // Проверяем, создался ли CSS, если нет — fallback
            const cssPath = path.join(sitePath, 'public/css/main.css');
            if (!fs.existsSync(cssPath) || fs.statSync(cssPath).size < 100) {
                this.log.warn(`[${chatId}] CSS не найден или пуст, создаю fallback`);
                this._createFallbackCss(sitePath);
            }
            
            await this._progress(bot, chatId, 5, 5, 'Дизайн создан');

            // ── ФИНАЛ ──
            const port = this._assignPort(siteName);
            this._writeDotEnv(sitePath, port);
            this._writePm2Config(sitePath, siteName, port);

            await send(chatId,
                `🎉 *Сайт \`${siteName}\` готов!*\n\n` +
                `📂 Путь: \`${sitePath}\`\n` +
                `🚀 Запуск:\n` +
                `\`\`\`\ncd ${sitePath}\nnode app.js\n\`\`\`\n` +
                `📡 Или через PM2:\n` +
                `\`\`\`\npm2 start ecosystem.config.js\n\`\`\`\n\n` +
                `🌐 После запуска: \`http://localhost:${port}\``
            );

            this.log.info(`[${chatId}] Сайт ${siteName} готов на порту ${port}`);
            return sitePath;

        } catch (error) {
            this.log.error(`[${chatId}] Ошибка сборки: ${error.message}`);

            // Частичный откат — не удаляем если уже что-то создано
            await send(chatId,
                `❌ *Ошибка на этапе сборки:*\n\`${error.message.substring(0, 200)}\`\n\n` +
                `Частичный результат в: \`${sitePath}\``
            );
            throw error;
        }
    }

    // ==================== PROMPTS ====================

    _buildServerPrompt(d, siteName) {
        const pages = (d.pages || 'главная, о нас, контакты')
            .split(',').map(p => p.trim());

        return `Создай полноценный Express.js сервер для сайта "${siteName}".

ОПИСАНИЕ ПРОЕКТА:
- Название: ${d.name || siteName}
- Тип: ${d.type || 'корпоративный сайт'}
- Описание: ${d.description || 'современный веб-сайт'}
- Аудитория: ${d.audience || 'широкая аудитория'}

СЛЕДУЙ ПРАВИЛАМ ИЗ AGENTS.md В ТЕКУЩЕЙ ДИРЕКТОРИИ.

СОЗДАЙ СЛЕДУЮЩИЕ ФАЙЛЫ:

1. app.js — Express сервер:
   - PORT из process.env (fallback 3000)
   - Маршруты для страниц: ${pages.map(p => `/${this._slugify(p)}`).join(', ')}
   - Главная на /
   - Статика из public/
   - 404 и 500 обработчики
   - view engine: pug, views/

2. views/layout.pug — базовый шаблон:
   - HTML5 семантика
   - Подключение /css/main.css и /js/main.js
   - Google Fonts (подобрать под стиль: ${d.style || 'modern'})
   - header с nav, main block content, footer
   - meta tags, favicon

3. views/index.pug и views для каждой страницы:
${pages.map(p => `   - views/${this._slugify(p)}.pug`).join('\n')}

4. public/js/main.js — минимальный JS:
   - Smooth scroll
   - Mobile menu toggle
   - Fade-in анимации при скролле (IntersectionObserver)

5. src/ директория для Sass (пустые файлы создаст следующий шаг)

НЕ СОЗДАВАЙ Sass файлы и не пиши контент — это сделают следующие шаги.`;
    }

    _buildContentPrompt(d, siteName) {
        const pages = (d.pages || 'главная, о нас, контакты')
            .split(',').map(p => p.trim());

        return `Наполни сайт "${d.name || siteName}" реальным осмысленным контентом.

ПРОЕКТ:
- Тип: ${d.type || 'бизнес'}
- Описание: ${d.description || 'современная компания'}
- Аудитория: ${d.audience || 'широкая аудитория'}
- Стиль: ${d.style || 'professional'}
- Особенности: ${d.features || 'стандартный набор'}

СЛЕДУЙ ПРАВИЛАМ ИЗ AGENTS.md.

ОБНОВИ PUG ШАБЛОНЫ с реальным контентом:

Для каждой страницы напиши:
- Заголовок H1 (цепляющий, под тематику)
- Подзаголовок или слоган
- 2-3 абзаца осмысленного текста (не Lorem ipsum)
- Блок с 3-4 преимуществами/услугами (с иконками emoji)
- CTA кнопка с призывом к действию

Страницы для наполнения:
${pages.map(p => `- ${p}: напиши релевантный контент`).join('\n')}

ВАЖНО:
- Контент на русском языке
- Живой, человеческий текст — не корпоративные штампы
- Конкретные факты и детали (придумай правдоподобные)
- Для типа "${d.type}" подбери соответствующий тон`;
    }

    _buildCssPrompt(d, siteName) {
        const styleGuide = this._getStyleGuide(d.style, d.colors);

        return `Создай УНИКАЛЬНЫЙ, КРАСИВЫЙ CSS дизайн для сайта "${d.name || siteName}".

ДИЗАЙН ПАРАМЕТРЫ:
- Стиль: ${d.style || 'modern'}
- Цвета/настроение: ${d.colors || 'нейтральная гамма'}
- Тип проекта: ${d.type || 'бизнес'}

${styleGuide}

СЛЕДУЙ ПРАВИЛАМ ИЗ AGENTS.md.

СОЗДАЙ ОДИН ФАЙЛ: public/css/main.css

СТРУКТУРА CSS:

1. CSS Variables (:root):
   - --color-primary, --color-secondary
   - --color-bg, --color-bg-dark
   - --color-text, --color-text-secondary
   - --font-base, --font-heading
   - --space-sm, --space-md, --space-lg, --space-xl
   - --radius-sm, --radius-md
   - --transition-fast, --transition-normal

2. Reset (сброс стилей):
   - * { margin, padding, box-sizing }
   - body базовые стили
   - h1-h6, p, a, ul/ol стили

3. Layout:
   - .header — sticky с backdrop-filter: blur()
   - .nav и .nav__link с hover эффектами
   - .main — центрирование контента
   - .footer — стильный футер
   - .container — max-width, padding

4. Components:
   - .hero — полноэкранная секция с градиентным фоном
   - .hero__title, .hero__subtitle
   - .btn, .btn--primary с hover/active состояниями
   - .card — карточки с hover трансформациями
   - .section — общие секции

5. Utilities:
   - .text-center, .text-gradient
   - .fade-in анимация (@keyframes)
   - Мобильное меню (.mobile-menu, .hamburger)

6. Media Queries (mobile-first):
   - @media (min-width: 768px) — tablet
   - @media (min-width: 1024px) — desktop

ТРЕБОВАНИЯ:
- Используй только стандартный CSS (НЕ Sass)
- БЭМ именование классов
- Плавные transitions (0.3s)
- Hover эффекты для всех интерактивных элементов
- НЕ используй transition: all
- Уникальный дизайн — не Bootstrap
- Файл должен быть валидным CSS`;
    }

    _getStyleGuide(style, colors) {
        const guides = {
            'минимализм': `
НАПРАВЛЕНИЕ: Clean Minimalism
- Много white space, строгая сетка
- 1-2 акцентных цвета максимум
- Тонкие border, без теней
- Шрифт: Playfair Display + Inter или DM Sans`,

            'dark': `
НАПРАВЛЕНИЕ: Dark Premium
- Тёмный фон (#0a0a0f или #111118)
- Неоновые акценты или gold/copper
- Glow эффекты для CTA
- Backdrop blur для карточек
- Шрифт: Syne или Space Grotesk + JetBrains Mono`,

            'luxury': `
НАПРАВЛЕНИЕ: Luxury Editorial
- Кремовый или чёрный фон
- Gold (#c9a84c) или platinum акценты
- Serif шрифт для заголовков: Cormorant Garamond
- Thin borders, изящные детали
- Большие отступы, воздух`,

            'playful': `
НАПРАВЛЕНИЕ: Playful Creative
- Яркие цвета, неожиданные сочетания
- Скруглённые формы, blob shapes
- Анимированные элементы
- Шрифт: Nunito или Quicksand + Comfortaa`,

            'corporate': `
НАПРАВЛЕНИЕ: Corporate Modern
- Синяя гамма (#1a56db или #2563eb)
- Чистые линии, структура
- Профессиональные иконки
- Шрифт: Plus Jakarta Sans + IBM Plex Sans`,
        };

        const key = Object.keys(guides).find(k =>
            (style || '').toLowerCase().includes(k)
        );

        return key
            ? guides[key]
            : `НАПРАВЛЕНИЕ: Modern Professional\n- Цветовое настроение: ${colors || 'нейтральное'}\n- Чистый современный дизайн\n- Хорошая читаемость`;
    }

    // ==================== OPENCODE ====================

    _runOpencode(prompt, cwd, chatId) {
        return new Promise((resolve, reject) => {
            const safe = prompt.substring(0, 4000);
            
            const env = { 
                ...process.env, 
                PATH: process.env.PATH + ':/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/Users/vlad/.nvm/versions/node/v20.18.0/bin'
            };

            const model = 'opencode/minimax-m2.5-free';
            this.log.info(`[${chatId}] Opencode: ${model}`);

            const child = spawn('opencode', ['run', '--model', model, safe], {
                timeout: this.timeout,
                cwd,
                env,
                stdio: ['ignore', 'pipe', 'pipe']
            });

            let stdout = '';
            let stderr = '';

            child.stdout.on('data', (data) => {
                stdout += data.toString();
            });

            child.stderr.on('data', (data) => {
                stderr += data.toString();
            });

            child.on('error', (err) => {
                this.log.error(`[${chatId}] Opencode error: ${err.message}`);
                reject(new Error(`Opencode failed: ${err.message}`));
            });

            child.on('close', (code) => {
                if (code !== 0 && code !== null) {
                    this.log.error(`[${chatId}] Opencode exit code: ${code}`);
                    if (stderr) this.log.error(`[Stderr]: ${stderr}`);
                    reject(new Error(`Opencode failed with code ${code}`));
                    return;
                }
                
                let output = stdout.trim()
                    .replace(/▣ Code · .+/g, '')
                    .replace(/> build · .+/g, '')
                    .replace(/# New session .+/g, '')
                    .replace(/\x1b\[[0-9;]*m/g, '')  // Remove ANSI escape codes
                    .trim();

                resolve(output);
            });
        });
    }

    // ==================== HELPERS ====================

    _createProjectStructure(sitePath) {
        const dirs = [
            '',
            'src/js',
            'src/img',
            'views/components',
            'public/css',
            'public/js',
            'public/img',
        ];
        dirs.forEach(d => {
            const p = path.join(sitePath, d);
            if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
        });
    }

    _writePackageJson(sitePath, siteName) {
        const pkg = {
            name: siteName,
            version: '1.0.0',
            description: 'Generated by Telegram Site Agent',
            main: 'app.js',
            scripts: {
                start: 'node app.js',
                dev:   'nodemon app.js',
            },
            dependencies: {
                express: '^4.18.2',
                pug:     '^3.0.2',
                dotenv:  '^16.3.1',
            },
            devDependencies: {
                nodemon: '^3.0.2',
            },
        };
        fs.writeFileSync(
            path.join(sitePath, 'package.json'),
            JSON.stringify(pkg, null, 2)
        );
    }

    _writeDotEnv(sitePath, port) {
        fs.writeFileSync(
            path.join(sitePath, '.env'),
            `PORT=${port}\nNODE_ENV=production\n`
        );
        fs.writeFileSync(
            path.join(sitePath, '.env.example'),
            `PORT=${port}\nNODE_ENV=development\n`
        );
    }

    _writePm2Config(sitePath, siteName, port) {
        const config = {
            apps: [{
                name:   siteName,
                script: 'app.js',
                cwd:    sitePath,
                env: { NODE_ENV: 'production', PORT: port },
                restart_delay: 3000,
                max_restarts:  10,
            }],
        };
        fs.writeFileSync(
            path.join(sitePath, 'ecosystem.config.js'),
            `module.exports = ${JSON.stringify(config, null, 2)};`
        );
    }

    _createFallbackCss(sitePath) {
        const fallbackCss = `/* Fallback styles - generated when CSS creation failed */
:root {
  --color-primary: #2563eb;
  --color-secondary: #1e40af;
  --color-bg: #ffffff;
  --color-bg-dark: #f3f4f6;
  --color-text: #1f2937;
  --color-text-secondary: #6b7280;
  --font-base: system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  --font-heading: system-ui, -apple-system, sans-serif;
  --space-sm: 0.5rem;
  --space-md: 1rem;
  --space-lg: 2rem;
  --space-xl: 4rem;
  --radius-sm: 0.25rem;
  --radius-md: 0.5rem;
  --transition-fast: 0.15s ease;
  --transition-normal: 0.3s ease;
}

* { margin: 0; padding: 0; box-sizing: border-box; }

html { scroll-behavior: smooth; }

body {
  font-family: var(--font-base);
  color: var(--color-text);
  line-height: 1.6;
  background: var(--color-bg);
}

a { text-decoration: none; color: inherit; }

img { max-width: 100%; height: auto; }

h1, h2, h3, h4, h5, h6 {
  font-family: var(--font-heading);
  font-weight: 700;
  line-height: 1.2;
  margin-bottom: var(--space-md);
}

h1 { font-size: 2.5rem; }
h2 { font-size: 2rem; }
p { margin-bottom: var(--space-md); }

.header {
  position: sticky;
  top: 0;
  background: rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid #e5e7eb;
  z-index: 100;
  padding: var(--space-md) var(--space-lg);
}

.header__nav {
  display: flex;
  justify-content: space-between;
  align-items: center;
  max-width: 1200px;
  margin: 0 auto;
}

.nav__link {
  padding: var(--space-sm) var(--space-md);
  transition: color var(--transition-normal);
}
.nav__link:hover { color: var(--color-primary); }

.hero {
  min-height: 80vh;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  text-align: center;
  padding: var(--space-xl) var(--space-lg);
  background: linear-gradient(135deg, var(--color-bg) 0%, var(--color-bg-dark) 100%);
}

.hero__title { font-size: 3rem; margin-bottom: var(--space-md); }
.hero__subtitle { font-size: 1.25rem; color: var(--color-text-secondary); }

.btn {
  display: inline-block;
  padding: var(--space-sm) var(--space-lg);
  border-radius: var(--radius-md);
  font-weight: 500;
  cursor: pointer;
  border: none;
  transition: background-color var(--transition-normal), transform var(--transition-normal);
}

.btn--primary {
  background: var(--color-primary);
  color: white;
}
.btn--primary:hover {
  background: var(--color-secondary);
  transform: translateY(-2px);
}

.card {
  background: white;
  border-radius: var(--radius-md);
  padding: var(--space-lg);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
  transition: transform var(--transition-normal);
}
.card:hover { transform: translateY(-4px); }

.section {
  padding: var(--space-xl) var(--space-lg);
  max-width: 1200px;
  margin: 0 auto;
}

.footer {
  padding: var(--space-xl) var(--space-lg);
  background: var(--color-bg-dark);
  text-align: center;
  margin-top: var(--space-xl);
}

@media (min-width: 768px) {
  h1 { font-size: 3rem; }
  h2 { font-size: 2.5rem; }
}

@media (min-width: 1024px) {
  h1 { font-size: 3.5rem; }
}
`;
        fs.writeFileSync(path.join(sitePath, 'public/css/main.css'), fallbackCss);
        this.log.info(`[${sitePath}] Создан fallback CSS`);
    }

    _assignPort(siteName) {
        // Детерминированный порт на основе имени (3001–3999)
        let hash = 0;
        for (const c of siteName) hash = (hash * 31 + c.charCodeAt(0)) & 0xffff;
        return 3001 + (hash % 999);
    }

    _slugify(str) {
        return String(str)
            .toLowerCase()
            .replace(/[а-яё]/g, c => ({
                а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'zh',з:'z',
                и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',
                с:'s',т:'t',у:'u',ф:'f',х:'h',ц:'ts',ч:'ch',ш:'sh',
                щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
            }[c] || c))
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .substring(0, 40)
            || `site-${Date.now()}`;
    }

    async _progress(bot, chatId, step, total, label) {
        const filled  = '█'.repeat(step);
        const empty   = '░'.repeat(total - step);
        const percent = Math.round((step / total) * 100);
        try {
            await bot.sendMessage(chatId,
                `${filled}${empty} ${percent}% — ${label}`,
                { parse_mode: 'Markdown' }
            );
        } catch {}
    }
}

module.exports = { SiteBuilder };
