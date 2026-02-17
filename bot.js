'use strict';

require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const { exec }    = require('child_process');
const fs          = require('fs');
const path        = require('path');
const { AgentConversation } = require('./agents/conversation');
const { SiteBuilder }       = require('./agents/builder');
const { Logger }            = require('./agents/logger');


// ==================== CONFIG ====================

const CONFIG = {
    TOKEN:        process.env.TELEGRAM_TOKEN,
    SITES_DIR:    path.resolve(process.env.SITES_DIR    || './sites'),
    LOG_FILE:     path.resolve(process.env.LOG_FILE     || './bot.log'),
    AGENTS_MD:    path.resolve('./AGENTS.md'),
    ALLOWED_USERS: process.env.ALLOWED_USERS
        ? process.env.ALLOWED_USERS.split(',').map(id => parseInt(id.trim()))
        : [],
    RATE_LIMIT_MAX:    15,
    RATE_LIMIT_WINDOW: 60000,
    COMMAND_TIMEOUT:   parseInt(process.env.COMMAND_TIMEOUT || '600000'),
};

if (!CONFIG.TOKEN) {
    console.error('❌ TELEGRAM_TOKEN не найден в .env');
    process.exit(1);
}

// ==================== INIT ====================

const log  = new Logger(CONFIG.LOG_FILE);
const bot  = new TelegramBot(CONFIG.TOKEN, { polling: true });

if (!fs.existsSync(CONFIG.SITES_DIR)) {
    fs.mkdirSync(CONFIG.SITES_DIR, { recursive: true });
}

// Хранилище сессий: userId → { stage, siteData, conversationHistory }
const sessions = new Map();

// Rate limiter
const rateMap = new Map();

// ==================== SECURITY ====================

function isAllowed(userId) {
    if (CONFIG.ALLOWED_USERS.length === 0) return true;
    return CONFIG.ALLOWED_USERS.includes(userId);
}

function isRateLimited(userId) {
    const now   = Date.now();
    const entry = rateMap.get(userId) || { count: 0, resetAt: now + CONFIG.RATE_LIMIT_WINDOW };
    if (now > entry.resetAt) { entry.count = 1; entry.resetAt = now + CONFIG.RATE_LIMIT_WINDOW; }
    else entry.count++;
    rateMap.set(userId, entry);
    return entry.count > CONFIG.RATE_LIMIT_MAX;
}

function sanitizeShell(str) {
    return String(str).replace(/'/g, `'\\''`).substring(0, 1000);
}

// ==================== SESSION ====================

function getSession(userId) {
    if (!sessions.has(userId)) {
        sessions.set(userId, {
            stage: 'idle',       // idle | briefing | building | done
            siteData: {},        // собранные данные о сайте
            history: [],         // история диалога для opencode
            projectPath: null,
        });
    }
    return sessions.get(userId);
}

function resetSession(userId) {
    sessions.delete(userId);
}

// ==================== HELPERS ====================

function send(chatId, text, extra = {}) {
    return bot.sendMessage(chatId, text, { parse_mode: 'Markdown', ...extra });
}

function sendMenu(chatId, text, keyboard) {
    return bot.sendMessage(chatId, text, {
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: keyboard },
    });
}

function runCmd(command, cwd, chatId) {
    return new Promise((resolve, reject) => {
        log.info(`[${chatId}] exec: ${command.substring(0, 80)}`);
        exec(command, { cwd, timeout: CONFIG.COMMAND_TIMEOUT }, (err, stdout, stderr) => {
            if (err) {
                log.error(`[${chatId}] ${err.message}`);
                reject(err);
                return;
            }
            if (stderr) log.warn(`[${chatId}] stderr: ${stderr.substring(0, 200)}`);
            resolve(stdout);
        });
    });
}

// ==================== MIDDLEWARE ====================

function guard(handler) {
    return async (msg, match) => {
        // Извлекаем данные в зависимости от типа объекта (Message или CallbackQuery)
        const isCallback = !!msg.data;
        const from       = msg.from;
        const chat       = isCallback ? (msg.message ? msg.message.chat : null) : msg.chat;

        if (!from || !chat) {
            log.warn('Получено странное сообщение без отправителя или чата');
            return;
        }

        const userId = from.id;
        const chatId = chat.id;

        if (!isAllowed(userId))    return send(chatId, '🚫 Доступ запрещён');
        if (isRateLimited(userId)) return send(chatId, '⏳ Слишком много запросов. Подождите минуту.');

        log.info(`[${chatId}] от ${userId}${isCallback ? ' (кнопка)' : ''}: ${(msg.text || msg.data || '').substring(0, 60)}`);

        try {
            await handler(msg, match);
        } catch (err) {
            log.error(`[${chatId}] необработанная ошибка: ${err.message}`);
            // Пытаемся отправить ошибку если возможно
            try {
                await send(chatId, `❌ Что-то пошло не так: \`${err.message.substring(0, 150)}\``);
            } catch (sendErr) {
                log.error(`Не удалось отправить сообщение об ошибке: ${sendErr.message}`);
            }
        }
    };
}

// ==================== /start ====================

bot.onText(/\/start/, guard(async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const name   = msg.from.first_name || 'друг';

    resetSession(userId);

    await sendMenu(chatId,
        `Привет, ${name}! 👋\n\n` +
        '*Я — агент по созданию сайтов.*\n\n' +
        'Расскажи мне о своём проекте, и я создам полноценный сайт на _Node.js + Express + Pug + CSS_ — ' +
        'с красивым дизайном и готовым контентом.\n\n' +
        '👇 С чего начнём?',
        [
            [{ text: '🚀 Создать новый сайт', callback_data: 'start_briefing' }],
            [{ text: '📂 Мои сайты',          callback_data: 'list_sites'    }],
            [{ text: 'ℹ️ Как это работает',   callback_data: 'how_it_works'  }],
        ]
    );
}));

// ==================== /help ====================

bot.onText(/\/help/, guard((msg) => {
    return send(msg.chat.id,
        '*📖 Команды*\n\n' +
        '`/start` — главное меню\n' +
        '`/new` — начать новый сайт\n' +
        '`/sites` — список сайтов\n' +
        '`/status` — статус текущей сборки\n' +
        '`/cancel` — отменить текущую задачу\n' +
        '`/reset` — сбросить сессию\n\n' +
        '*Во время брифинга* просто пиши — агент задаёт вопросы и собирает данные о сайте.'
    );
}));

// ==================== /new ====================

bot.onText(/\/new/, guard(async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;

    resetSession(userId);
    const session = getSession(userId);
    session.stage = 'briefing';

    const conv = new AgentConversation(CONFIG);
    const firstQuestion = await conv.startBriefing(session);

    await send(chatId, firstQuestion);
}));

// ==================== /sites ====================

bot.onText(/\/sites/, guard(async (msg) => {
    const chatId = msg.chat.id;
    await showSitesList(chatId);
}));

// ==================== /cancel ====================

bot.onText(/\/cancel/, guard(async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const session = getSession(userId);

    if (session.stage === 'idle') {
        return send(chatId, 'Нечего отменять — нет активной задачи.');
    }

    resetSession(userId);
    await send(chatId, '✖️ Задача отменена. Напиши /new чтобы начать заново.');
}));

// ==================== /reset ====================

bot.onText(/\/reset/, guard(async (msg) => {
    resetSession(msg.from.id);
    await send(msg.chat.id, '🔄 Сессия сброшена. Напиши /start чтобы начать.');
}));

// ==================== /status ====================

bot.onText(/\/status/, guard(async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const session = getSession(userId);

    const stageNames = {
        idle:     '💤 Ожидание',
        briefing: '💬 Брифинг — сбор данных',
        building: '⚙️ Сборка сайта',
        done:     '✅ Сайт готов',
    };

    let text = `*Статус:* ${stageNames[session.stage] || session.stage}\n`;

    if (session.siteData.name) {
        text += `*Проект:* \`${session.siteData.name}\`\n`;
    }
    if (session.siteData.type) {
        text += `*Тип сайта:* ${session.siteData.type}\n`;
    }
    if (session.projectPath) {
        text += `*Путь:* \`${session.projectPath}\`\n`;
    }

    await send(chatId, text);
}));

// ==================== СВОБОДНЫЙ ТЕКСТ (диалог агента) ====================

bot.on('message', guard(async (msg) => {
    if (!msg.text || msg.text.startsWith('/')) return;

    const chatId  = msg.chat.id;
    const userId  = msg.from.id;
    const session = getSession(userId);
    const text    = msg.text.trim();

    // Если не в активной стадии — подсказываем
    if (session.stage === 'idle') {
        return sendMenu(chatId,
            'Напиши /new чтобы начать создание сайта, или выбери действие:',
            [
                [{ text: '🚀 Создать сайт', callback_data: 'start_briefing' }],
                [{ text: '📂 Мои сайты',    callback_data: 'list_sites'    }],
            ]
        );
    }

    // Стадия брифинга — осмысленный диалог через opencode
    if (session.stage === 'briefing') {
        const typingMsg = await send(chatId, '💭 _Думаю…_');
        const conv = new AgentConversation(CONFIG);
        const response = await conv.continueDialog(session, text, chatId);

        // Удаляем "думаю" и отправляем ответ
        try { await bot.deleteMessage(chatId, typingMsg.message_id); } catch {}

        if (response.ready) {
            // Брифинг завершён — показываем саммари и кнопку запуска
            await send(chatId, response.message);
            await sendMenu(chatId,
                `*Отлично! Готов создать сайт со следующими параметрами:*\n\n${formatSiteData(session.siteData)}\n\n_Запустить сборку?_`,
                [
                    [{ text: '🚀 Да, собирать!',  callback_data: 'build_site'      }],
                    [{ text: '✏️ Изменить данные', callback_data: 'restart_briefing'}],
                    [{ text: '❌ Отменить',         callback_data: 'cancel'          }],
                ]
            );
            session.stage = 'confirming';
        } else {
            await send(chatId, response.message);
        }
        return;
    }

    if (session.stage === 'building') {
        return send(chatId, '⚙️ Сайт сейчас собирается… Подожди немного.');
    }

    if (session.stage === 'done') {
        return sendMenu(chatId,
            'Сайт уже готов! Что сделать?',
            [
                [{ text: '🆕 Создать новый сайт', callback_data: 'start_briefing' }],
                [{ text: '📂 Список сайтов',      callback_data: 'list_sites'    }],
            ]
        );
    }
}));

// ==================== CALLBACK КНОПКИ ====================

bot.on('callback_query', guard(async (callbackQuery) => {
    const chatId = callbackQuery.message.chat.id;
    const userId = callbackQuery.from.id;
    const data   = callbackQuery.data;

    await bot.answerCallbackQuery(callbackQuery.id);

    const session = getSession(userId);

    if (data === 'start_briefing') {
        resetSession(userId);
        const s = getSession(userId);
        s.stage = 'briefing';
        const conv = new AgentConversation(CONFIG);
        const firstQ = await conv.startBriefing(s);
        return send(chatId, firstQ);
    }

    if (data === 'restart_briefing') {
        session.siteData = {};
        session.history  = [];
        session.stage    = 'briefing';
        const conv = new AgentConversation(CONFIG);
        const firstQ = await conv.startBriefing(session);
        return send(chatId, firstQ);
    }

    if (data === 'list_sites') {
        return showSitesList(chatId);
    }

    if (data === 'how_it_works') {
        return send(chatId,
            '*Как работает агент:*\n\n' +
            '1️⃣ *Брифинг* — я задаю вопросы о твоём сайте: тематика, стиль, страницы, цвета\n\n' +
            '2️⃣ *Генерация* — opencode создаёт полноценную структуру файлов\n\n' +
            '3️⃣ *Контент* — AI пишет осмысленные тексты под твою тематику\n\n' +
            '4️⃣ *Стили* — генерируется уникальный CSS дизайн под твой запрос\n\n' +
            '5️⃣ *Результат* — готовый сайт на сервере, можно сразу открывать\n\n' +
            'Стек: Node.js + Express + Pug + CSS'
        );
    }

    if (data === 'build_site') {
        if (session.stage !== 'confirming') return;
        session.stage = 'building';

        await send(chatId, '🚀 *Начинаю сборку сайта!*\n\nЭто займёт 2–5 минут. Буду отправлять обновления по ходу.');

        const builder = new SiteBuilder(CONFIG, log);
        await builder.build(session, chatId, bot, send, runCmd);

        session.stage = 'done';
        return;
    }

    if (data === 'cancel') {
        resetSession(userId);
        return send(chatId, '✖️ Отменено. Напиши /new чтобы начать заново.');
    }

    if (data.startsWith('delete_site:')) {
        const siteName = data.split(':')[1];
        return sendMenu(chatId,
            `⚠️ Удалить сайт \`${siteName}\`? Это необратимо.`,
            [
                [
                    { text: '✅ Удалить',  callback_data: `confirm_delete:${siteName}` },
                    { text: '❌ Отмена',   callback_data: 'list_sites'                 },
                ],
            ]
        );
    }

    if (data.startsWith('confirm_delete:')) {
        const siteName = data.split(':')[1];
        const sitePath = path.join(CONFIG.SITES_DIR, siteName);
        if (fs.existsSync(sitePath)) {
            fs.rmSync(sitePath, { recursive: true, force: true });
            log.info(`[${chatId}] Удалён сайт: ${siteName}`);
            return send(chatId, `🗑️ Сайт \`${siteName}\` удалён.`);
        }
        return send(chatId, '⚠️ Сайт не найден.');
    }
}));

// ==================== HELPERS ====================

async function showSitesList(chatId) {
    if (!fs.existsSync(CONFIG.SITES_DIR)) {
        return send(chatId, '📂 Сайтов пока нет. Напиши /new чтобы создать первый!');
    }

    const sites = fs.readdirSync(CONFIG.SITES_DIR)
        .filter(p => {
            try { return fs.statSync(path.join(CONFIG.SITES_DIR, p)).isDirectory(); }
            catch { return false; }
        });

    if (sites.length === 0) {
        return sendMenu(chatId, '📂 *Сайтов пока нет*\n\nСоздай первый!', [
            [{ text: '🚀 Создать сайт', callback_data: 'start_briefing' }],
        ]);
    }

    const list = sites.map(s => {
        const stat = fs.statSync(path.join(CONFIG.SITES_DIR, s));
        return `📁 *${s}* — ${stat.mtime.toLocaleDateString('ru-RU')}`;
    }).join('\n');

    const keyboard = sites.map(s => ([
        { text: `🗑️ ${s}`, callback_data: `delete_site:${s}` }
    ]));

    return bot.sendMessage(chatId, `📂 *Сайты (${sites.length}):*\n\n${list}`, {
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: keyboard },
    });
}

function formatSiteData(d) {
    const lines = [];
    if (d.name)        lines.push(`📌 *Название:* ${d.name}`);
    if (d.type)        lines.push(`🏷️ *Тип:* ${d.type}`);
    if (d.description) lines.push(`📝 *Описание:* ${d.description}`);
    if (d.style)       lines.push(`🎨 *Стиль:* ${d.style}`);
    if (d.colors)      lines.push(`🎨 *Цвета:* ${d.colors}`);
    if (d.pages)       lines.push(`📄 *Страницы:* ${d.pages}`);
    if (d.audience)    lines.push(`👥 *Аудитория:* ${d.audience}`);
    return lines.join('\n');
}

// ==================== ERRORS ====================

bot.on('polling_error', err => log.error(`Polling: ${err.code} — ${err.message}`));

process.on('uncaughtException', err => log.error(`Uncaught: ${err.message}`));

process.on('SIGINT', () => {
    log.info('Остановка...');
    bot.stopPolling();
    process.exit(0);
});

log.info(`Бот запущен. Сайты: ${CONFIG.SITES_DIR}`);
