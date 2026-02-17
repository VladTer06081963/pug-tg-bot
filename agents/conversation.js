'use strict';

const { spawn } = require('child_process');

/**
 * AgentConversation
 * Ведёт осмысленный диалог с пользователем через opencode Kimi K2.5 Free.
 * Собирает данные о сайте через естественный разговор.
 */
class AgentConversation {
    constructor(config) {
        this.config = config;
        this.timeout = config.COMMAND_TIMEOUT || 60000;
    }

    /**
     * Начало брифинга — первый вопрос агента
     */
    async startBriefing(session) {
        session.history = [];
        session.siteData = {};
        session.questionCount = 0;

        const systemPrompt = this._buildSystemPrompt();
        const userMsg = 'Начни брифинг. Задай первый вопрос о сайте.';

        const response = await this._askOpencode(systemPrompt, userMsg, session.history);
        session.history.push({ role: 'assistant', content: response });
        session.questionCount = 1;

        return response;
    }

    /**
     * Продолжение диалога — обработка ответа пользователя
     * Возвращает { message, ready, siteData }
     */
    async continueDialog(session, userMessage, chatId) {
        session.history.push({ role: 'user', content: userMessage });
        session.questionCount = (session.questionCount || 0) + 1;

        // Извлекаем данные из ответа пользователя
        this._extractSiteData(session, userMessage);

        const systemPrompt = this._buildSystemPrompt(session);

        // Если уже задали 5 вопросов — форсируем завершение
        const forceComplete = session.questionCount >= 5;

        // Запрашиваем у opencode следующий шаг диалога
        const response = await this._askOpencode(systemPrompt, null, session.history, forceComplete);
        session.history.push({ role: 'assistant', content: response });

        // Извлекаем данные из блока [BRIEFING_COMPLETE] если есть
        this._extractFromCompleteBlock(session, response);

        // Проверяем — завершён ли брифинг (по блоку или по наличию ключевых полей)
        const ready = this._isBriefingComplete(session);

        return { message: response, ready, siteData: session.siteData };
    }

    _extractFromCompleteBlock(session, response) {
        const d = session.siteData;
        const completeMatch = response.match(/\[BRIEFING_COMPLETE\]([\s\S]*?)\[\/BRIEFING_COMPLETE\]/);
        if (!completeMatch) return;

        const block = completeMatch[1];
        const extract = (key) => {
            const m = block.match(new RegExp(`${key}:\\s*(.+)`));
            return m ? m[1].trim() : null;
        };

        d.name = extract('name') || d.name;
        d.type = extract('type') || d.type;
        d.description = extract('description') || d.description;
        d.style = extract('style') || d.style;
        d.pages = extract('pages') || d.pages;
    }

    // ==================== PRIVATE ====================

    _buildSystemPrompt(session) {
        const qNum = session?.questionCount || 0;
        const forceComplete = qNum >= 5;

        return `Ты — профессиональный веб-агент по созданию сайтов. Твоя задача — провести короткий брифинг (максимум 5 вопросов) и собрать информацию для создания сайта.

СТЕК: Node.js + Express + Pug + CSS.

ТВОЙ СТИЛЬ ОБЩЕНИЯ:
- Дружелюбно, живо, по-человечески
- Один вопрос за раз
- Используй примеры чтобы помочь клиенту определиться

ДАННЫЕ КОТОРЫЕ НУЖНО СОБРАТЬ (5 полей):
1. name — название проекта/компании
2. type — тип сайта (лендинг, магазин, блог, корпоративный, портфолио и т.д.)
3. description — что делает компания/проект (1-2 предложения)
4. style — стиль дизайна (минимализм, яркий, темный, corporate, playful, luxury)
5. pages — какие страницы нужны (например: главная, о нас, услуги, контакты)

ТЕКУЩИЙ ВОПРОС: ${qNum + 1} из 5${forceComplete ? ' — ЭТО ПОСЛЕДНИЙ ВОПРОС, НУЖНО ЗАВЕРШИТЬ' : ''}

ПРАВИЛА:
- Веди диалог последовательно: сначала name, потом type, description, style, pages
- Если на какой-то вопрос уже был ответ — переходи к следующему
- После 5-го вопроса ОБЯЗАТЕЛЬНО добавь блок [BRIEFING_COMPLETE]

БЛОК ЗАВЕРШЕНИЯ (добавляй после 5-го ответа):
[BRIEFING_COMPLETE]
name: значение
 type: значение
description: значение
style: значение
pages: значение через запятую
[/BRIEFING_COMPLETE]`;
    }

    async _askOpencode(systemPrompt, userMessage, history, forceComplete = false) {
        const messages = [...history];
        if (userMessage) {
            messages.push({ role: 'user', content: userMessage });
        }

        const lastUserMsg = messages.filter(m => m.role === 'user').pop();
        const prompt = lastUserMsg ? lastUserMsg.content : 'Продолжи диалог.';

        const historyContext = messages.slice(-6)
            .map(m => `${m.role === 'user' ? 'Клиент' : 'Агент'}: ${m.content}`)
            .join('\n');

        const completeInstruction = forceComplete ? '\n\nВАЖНО: Это был 5-й вопрос. Сейчас ты ДОЛЖЕН добавить блок [BRIEFING_COMPLETE] в конце ответа.' : '';

        const fullPrompt = `${systemPrompt}

ИСТОРИЯ ДИАЛОГА:
${historyContext}

Ответь на последнее сообщение клиента. Один вопрос или завершение брифинга.${completeInstruction}`;

        return await this._execOpencode(fullPrompt);
    }

    _execOpencode(prompt) {
        return new Promise((resolve) => {
            const safe = prompt.substring(0, 3000);
            
            // Настройка окружения
            const env = { 
                ...process.env, 
                PATH: process.env.PATH + ':/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/Users/vlad/.nvm/versions/node/v20.18.0/bin'
            };

            const model = 'opencode/minimax-m2.5-free';
            
            console.log(`[Opencode Exec] Запуск с моделью ${model}...`);

            const child = spawn('opencode', ['run', '--model', model, safe], {
                timeout: this.timeout,
                cwd: this.config.SITES_DIR,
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
                console.error(`[Opencode Error]:`, err.message);
                if (err.code === 'ENOENT') {
                    console.log('Критическая ошибка: команда opencode не найдена.');
                }
                resolve(this._fallbackResponse());
            });

            child.on('close', (code) => {
                if (code !== 0 && code !== null) {
                    console.error(`[Opencode Error]: Exit code ${code}`);
                    if (stderr) console.error(`[Stderr]:`, stderr);
                    resolve(this._fallbackResponse());
                    return;
                }

                let output = stdout.trim()
                    .replace(/▣ Code · .+/g, '')
                    .replace(/> build · .+/g, '')
                    .replace(/# New session .+/g, '')
                    .replace(/\x1b\[[0-9;]*m/g, '')  // Remove ANSI escape codes
                    .trim();

                if (!output) {
                    console.warn('[Opencode Warning] Пустой ответ');
                    resolve(this._fallbackResponse());
                } else {
                    resolve(output);
                }
            });
        });
    }

    _fallbackResponse() {
        return 'Расскажи подробнее о своём проекте — что это за сайт и для кого?';
    }

    _extractSiteData(session, userMessage) {
        const d = session.siteData;
        const lower = userMessage.toLowerCase();
        const qNum = session.questionCount || 0;

        // Определяем какое поле заполняем на основе номера вопроса
        if (qNum === 1) {
            // Первый вопрос — название
            if (!d.name) d.name = userMessage.trim().substring(0, 50);
        } else if (qNum === 2) {
            // Второй — тип сайта
            const types = ['портфолио', 'блог', 'лендинг', 'магазин', 'ресторан',
                           'агентство', 'стартап', 'корпоративный', 'личный', 'визитка',
                           'сайт-визитка', 'интернет-магазин', 'бизнес'];
            for (const t of types) {
                if (lower.includes(t)) { d.type = t; break; }
            }
            if (!d.type) d.type = 'лендинг'; // default
        } else if (qNum === 3) {
            // Третий — описание
            if (!d.description) d.description = userMessage.trim().substring(0, 200);
        } else if (qNum === 4) {
            // Четвёртый — стиль
            const styles = ['минимализм', 'dark', 'light', 'luxury', 'corporate',
                            'creative', 'playful', 'modern', 'vintage', 'яркий', 'темный'];
            for (const s of styles) {
                if (lower.includes(s)) { d.style = s; break; }
            }
            if (!d.style) d.style = 'modern';
        } else if (qNum === 5) {
            // Пятый — страницы
            if (lower.includes('главн')) d.pages = userMessage.trim();
            else if (!d.pages) d.pages = 'главная, о нас, контакты';
        }
    }

    _isBriefingComplete(session) {
        // Проверяем наличие блока завершения в последнем ответе агента
        const lastAssistant = session.history
            .filter(m => m.role === 'assistant')
            .pop();

        const hasCompleteBlock = lastAssistant &&
            lastAssistant.content.includes('[BRIEFING_COMPLETE]') &&
            lastAssistant.content.includes('[/BRIEFING_COMPLETE]');

        if (hasCompleteBlock) return true;

        // Fallback: если задано 5+ вопросов и есть ключевые поля — считаем готовым
        const d = session.siteData;
        const hasKeyFields = d.name && d.type && d.description;
        const enoughQuestions = (session.questionCount || 0) >= 5;

        if (enoughQuestions && hasKeyFields) {
            // Добавляем значения по умолчанию для недостающих полей
            if (!d.style) d.style = 'modern';
            if (!d.pages) d.pages = 'главная, о нас, контакты';
            return true;
        }

        return false;
    }
}

module.exports = { AgentConversation };
