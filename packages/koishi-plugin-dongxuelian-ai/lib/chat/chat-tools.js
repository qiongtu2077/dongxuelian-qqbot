"use strict";
/**
 * MODULE: Chat 轻量工具调用。
 * 职责: 定义 Chat 模式可用的轻量工具、执行逻辑、轻/重分流。
 * 边界: 不调用 AI API、不发送消息、不写对话历史。
 * 状态: 无。
 */
const { getMemorySummary } = require('../conversation');
const { readGroupContext } = require('../routing/group-scene-index');
const { filterExternalToolDefinitions, buildExternalToolPolicyHint } = require('../routing/external-tool-policy');
const { isToolEnabled, REMINDER_API_ENABLED } = require('../agent/config');
const safety = require('../agent/safety');
const pending = require('../agent/pending');
const toolPolicy = require('./chat-tool-policy');
const CHAT_TOOL_TIMEOUT_MS = 3000;
const CHAT_TOOL_ANALYZE_TIMEOUT_MS = 25000;
const CHAT_TOOLS_TOTAL_DEADLINE_MS = 5000;
const DEFAULT_CHAT_TOOL_CHANNEL = 'qq';
const { createRandomImageDemand } = require('../media/image/image-random-demand');
const chat_turn_budget_1 = require("../lifecycle/chat-turn-budget");
function getChatToolErrorMessage(error) {
    return error instanceof Error ? error.message : String(error || 'unknown error');
}
function getArgString(args, key) {
    const value = args[key];
    return value === null || value === undefined ? '' : String(value);
}
function getArgNumber(args, key) {
    const value = args[key];
    return typeof value === 'number' ? value : Number(value);
}
function parsePositiveInt(value, fallback) {
    const parsed = parseInt(String(value === null || value === undefined ? '' : value), 10);
    return Number.isFinite(parsed) ? parsed : fallback;
}
function resolveChatToolChannel(options = {}) {
    return String(options.channel || options.toolChannel || DEFAULT_CHAT_TOOL_CHANNEL).trim() || DEFAULT_CHAT_TOOL_CHANNEL;
}
function isChatToolAllowed(channel, name) {
    if (!name)
        return false;
    return isToolEnabled(channel || DEFAULT_CHAT_TOOL_CHANNEL, name);
}
// 按频道和本轮图片权限暴露聊天工具。
function getChatToolDefinitions(options = {}) {
    const tools = [
        {
            type: 'function',
            function: {
                name: 'get_current_time',
                description: '获取当前日期和时间',
                parameters: { type: 'object', properties: {}, required: [] },
            },
        },
        {
            type: 'function',
            function: {
                name: 'calculate',
                description: '计算数学表达式，支持加减乘除、幂运算、括号',
                parameters: {
                    type: 'object',
                    properties: { expression: { type: 'string', description: '数学表达式，如 123*456 或 (2+3)*5' } },
                    required: ['expression'],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'search_memory',
                description: '搜索对当前用户的记忆',
                parameters: { type: 'object', properties: {}, required: [] },
            },
        },
        {
            type: 'function',
            function: {
                name: 'web_search',
                description: '联网搜索实时或近期信息。用户问“最新/最近/当前/现在/热门/比较火/趋势/排行/推荐/版本更新/新角色/新闻/视频”等时间敏感内容，或你不确定答案是否会过期时，应先调用。',
                parameters: {
                    type: 'object',
                    properties: { query: { type: 'string', description: '搜索关键词' } },
                    required: ['query'],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'web_fetch',
                description: '读取用户提供的公开 http/https 链接正文。适合用户让你看链接、总结网页、核对网页内容或判断链接里写了什么；用户问视频/帖子/网页的评论区或外部反应时，也应先尝试工具判断能否拿到依据。没有具体 URL 时不要调用，改用 web_search。',
                parameters: {
                    type: 'object',
                    properties: {
                        url: { type: 'string', description: '要读取的公开 http/https URL' },
                        maxChars: { type: 'number', description: '最多返回多少正文字符，可省略' },
                    },
                    required: ['url'],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'read_image_history',
                description: '查看群聊最近出现的图片记录（URL + 时间戳 + 是否已分析）。已分析的图片会附带内容描述。',
                parameters: {
                    type: 'object',
                    properties: { limit: { type: 'number', description: '返回最近几张，默认 5' } },
                    required: [],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'read_group_context',
                description: '只读检索当前群最近公开聊天片段。当前热窗口不够解释“刚才/之前/那个/这张图/那个文件/真的吗/评价一下”等短句或追问时再调用；结果是旧背景，只能帮助理解当前指代，不能主动翻旧话题。',
                parameters: {
                    type: 'object',
                    properties: {
                        query: { type: 'string', description: '要寻找的旧话题、对象或短句指代' },
                        sceneId: { type: 'string', description: '可选，目录中的 scene id' },
                        timeHint: { type: 'string', description: '可选，大致时间，例如刚才/十分钟前/01:50' },
                        anchorType: { type: 'string', enum: ['any', 'message', 'bot_reply', 'image', 'file', 'voice'], description: '可选，想找的锚点类型' },
                        maxAgeMinutes: { type: 'number', description: '最多回看多少分钟，随机回复默认应较小' },
                        reason: { type: 'string', description: '为什么当前消息需要旧群聊上下文' },
                    },
                    required: [],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'analyze_file',
                description: '读取并分析当前会话里用户发送过的文件。只有用户明确问文件内容、文件里说了什么、读一下文件、总结刚才文件，或用“那个文件/里面”指向近期文件时才调用。不要主动翻旧文件。',
                parameters: {
                    type: 'object',
                    properties: {
                        messageId: { type: 'string', description: '可选，文件消息 ID；不确定时留空让工具选择最近文件' },
                        keyword: { type: 'string', description: '可选，文件名或用户提到的关键词' },
                    },
                    required: [],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'analyze_historical_image',
                description: '按当前问题读取本轮清单以外的历史图片。传入原消息编号时读取该消息全部图片；需要新细节时设置 force=true。明确交互关联的当前图及直接引用图已由程序固定读取，无需工具决定；随机回复仅能处理当前选定图片。',
                parameters: {
                    type: 'object',
                    properties: {
                        messageId: { type: 'string', description: '图片消息 ID（从 read_image_history 获取）' },
                        question: { type: 'string', description: '用户关于这张图的问题' },
                        force: { type: 'boolean', description: '已有摘要无法回答本次细节时为 true；可直接用摘要回答时为 false' },
                    },
                    required: [],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'create_reminder',
                description: '创建一次性提醒。用户明确要求“几分钟后提醒我/明天提醒/到点叫我”时调用；不要在闲聊或随机主动回复中调用。',
                parameters: {
                    type: 'object',
                    properties: {
                        delayMinutes: { type: 'number', description: '多少分钟后提醒，例如 10' },
                        dueAt: { type: 'string', description: '绝对时间，ISO 或可解析日期字符串' },
                        text: { type: 'string', description: '提醒内容，例如 起床' },
                    },
                    required: ['text'],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'list_reminders',
                description: '查看当前会话/当前用户待触发的一次性提醒。用户问“我设了哪些提醒/还有什么提醒”时调用。',
                parameters: {
                    type: 'object',
                    properties: { limit: { type: 'number', description: '最多返回多少条，默认 10' } },
                    required: [],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'cancel_reminder',
                description: '取消当前会话/当前用户的一次性提醒。用户说“取消提醒/删掉刚才提醒/别提醒了”时调用。',
                parameters: {
                    type: 'object',
                    properties: {
                        id: { type: 'string', description: '提醒 id，可从 list_reminders 获取' },
                        keyword: { type: 'string', description: '按提醒内容关键词取消' },
                        latest: { type: 'boolean', description: '是否取消最近一条匹配提醒，默认 true' },
                    },
                    required: [],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'create_uploaded_file_variant',
                description: '基于当前会话最近上传的文件创建安全副本、改文件名，并可发回当前 QQ 群/私聊。用户明确要求“把刚才文件重命名/改名/另存为/发给我”时调用；不要用于任意本地文件。',
                parameters: {
                    type: 'object',
                    properties: {
                        messageId: { type: 'string', description: '可选，文件消息 ID；不确定时留空使用最近文件' },
                        keyword: { type: 'string', description: '可选，按文件名关键词选择近期文件' },
                        name: { type: 'string', description: '新文件名，例如 1.txt；不带后缀会沿用原后缀' },
                        sendBack: { type: 'boolean', description: '是否发回当前会话，默认 true' },
                    },
                    required: ['name'],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'create_scheduled_task',
                description: REMINDER_API_ENABLED
                    ? '创建一次性或周期定时任务。用户要求每天/每周/每隔一段时间执行、定时说话、定时总结、定时分析、到点运行 agent 时调用。短的一次性提醒也可以用 create_reminder。'
                    : '创建周期定时任务或定时运行 agent。一次性文字提醒已停用，不要代为设置或承诺提醒。',
                parameters: {
                    type: 'object',
                    properties: {
                        mode: { type: 'string', enum: ['once', 'cron'], description: 'once 一次性，cron 周期任务' },
                        type: { type: 'string', enum: ['text', 'agent'], description: 'text 直接发文本；agent 到点运行 agent prompt' },
                        schedule: { type: 'string', description: '五字段 cron，例如每天 8 点为 0 8 * * *；最小间隔 10 分钟' },
                        runAt: { type: 'string', description: '一次性触发时间，ISO 或可解析日期字符串' },
                        delayMinutes: { type: 'number', description: '多少分钟后触发一次性任务' },
                        title: { type: 'string', description: '任务标题' },
                        prompt: { type: 'string', description: '到点发送或交给 agent 执行的内容' },
                        scheduleText: { type: 'string', description: '用户可读时间描述，例如 每天 08:00' },
                    },
                    required: ['prompt'],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'list_scheduled_tasks',
                description: '查看当前会话/当前用户可见的定时任务。用户问“有哪些定时任务/每天任务/周期任务”时调用。',
                parameters: {
                    type: 'object',
                    properties: {
                        status: { type: 'string', description: 'active/paused/done/failed/all，默认 active' },
                        limit: { type: 'number', description: '最多返回多少条' },
                    },
                    required: [],
                },
            },
        },
        {
            type: 'function',
            function: {
                name: 'get_scheduled_task',
                description: '查看当前用户/当前会话里的某个定时任务详情和最近执行历史。需要任务 id；不确定时先 list_scheduled_tasks。',
                parameters: { type: 'object', properties: { id: { type: 'string', description: '定时任务 id' } }, required: ['id'] },
            },
        },
        {
            type: 'function',
            function: {
                name: 'pause_scheduled_task',
                description: '暂停当前用户/当前会话里的定时任务。需要任务 id；不确定时先 list_scheduled_tasks。',
                parameters: { type: 'object', properties: { id: { type: 'string', description: '定时任务 id' } }, required: ['id'] },
            },
        },
        {
            type: 'function',
            function: {
                name: 'resume_scheduled_task',
                description: '恢复当前用户/当前会话里的定时任务。需要任务 id；不确定时先 list_scheduled_tasks。',
                parameters: { type: 'object', properties: { id: { type: 'string', description: '定时任务 id' } }, required: ['id'] },
            },
        },
        {
            type: 'function',
            function: {
                name: 'delete_scheduled_task',
                description: '删除当前用户/当前会话里的定时任务。需要任务 id；不确定时先 list_scheduled_tasks。',
                parameters: { type: 'object', properties: { id: { type: 'string', description: '定时任务 id' } }, required: ['id'] },
            },
        },
        {
            type: 'function',
            function: {
                name: 'run_scheduled_task_now',
                description: '立即试跑当前用户/当前会话里的定时任务一次。需要任务 id；不确定时先 list_scheduled_tasks。',
                parameters: { type: 'object', properties: { id: { type: 'string', description: '定时任务 id' } }, required: ['id'] },
            },
        },
    ];
    const channel = resolveChatToolChannel(options);
    const enabledTools = tools.filter(tool => isChatToolAllowed(channel, tool.function?.name || ''));
    const filtered = options.randomTriggered
        ? enabledTools.filter(tool => !toolPolicy.isRandomReplyBlockedTool(tool.function?.name || '')
            && (!!options.selectedImageMessageId || !['read_image_history', 'analyze_historical_image'].includes(tool.function.name)))
        : enabledTools;
    return filterExternalToolDefinitions(filtered, options.userText || options.currentText || '');
}
function isLightweightTool(name) {
    return toolPolicy.isLightweightTool(name);
}
function isHeavyTool(name) {
    return toolPolicy.isHeavyTool(name);
}
function isAnalysisTimeoutTool(name) {
    return name === 'analyze_historical_image' || name === 'analyze_file';
}
function isToolTimeoutError(error) {
    return getChatToolErrorMessage(error) === 'tool timeout';
}
function buildChatToolFailureContent(name, error) {
    if (name === 'analyze_file' && isToolTimeoutError(error)) {
        return '文件仍在分析或处理超时，可稍后再读取。';
    }
    return '工具执行失败';
}
function executeGetCurrentTime() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    return `${now.getFullYear()}年${pad(now.getMonth() + 1)}月${pad(now.getDate())}日 星期${weekdays[now.getDay()]} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}
function executeCalculate(args = {}) {
    const expr = getArgString(args, 'expression').trim();
    if (!expr)
        return '请提供数学表达式';
    if (expr.length > 200)
        return '表达式过长';
    if (/[^0-9+\-*/().%^, \t]/.test(expr))
        return '表达式包含不支持的字符';
    try {
        const sanitized = expr.replace(/\^/g, '**');
        const result = Function('"use strict"; return (' + sanitized + ')')();
        if (!Number.isFinite(result))
            return '计算结果无效（可能除以零或溢出）';
        return String(result);
    }
    catch (e) {
        return '计算失败：' + (e instanceof Error ? e.message : '表达式格式错误');
    }
}
async function executeSearchMemory(context = {}) {
    const { userId, channelKey } = context;
    if (!userId || !channelKey)
        return '无法获取用户信息';
    const summary = await getMemorySummary(userId, channelKey);
    return summary || '没有找到相关记忆';
}
function guardDangerousChatTool(name = '', args = {}, context = {}, channel = DEFAULT_CHAT_TOOL_CHANNEL) {
    if (!toolPolicy.isDangerousChatActionTool(name))
        return '';
    const safeResult = safety.check(name);
    if (safeResult.allowed)
        return '';
    if (safeResult.action === 'confirm') {
        const channelKey = String(context.channelKey || '');
        const userId = String(context.userId || '');
        if (!channelKey || !userId)
            return `工具 ${name} 需要确认，但当前缺少用户或频道信息，未执行。`;
        const pendingId = pending.setPendingTool(channelKey, userId, {
            toolName: name,
            args,
            channel,
            resume: {
                userMessage: context.userText || context.currentText || '',
                userName: context.userName || '',
            },
        });
        const argsSummary = pending.summarizePendingArgs ? pending.summarizePendingArgs(name, args) : name;
        return `工具 '${name}' 需要确认（ID: ${pendingId}）。参数：${argsSummary}\n请回复“确认工具 ${pendingId}”来执行。`;
    }
    return safeResult.error || `工具 ${name} 未通过安全检查，未执行。`;
}
// 执行本轮获准工具，图片目标须经过随机或双候选范围校验。
async function executeChatTool(toolCall, context = {}) {
    (0, chat_turn_budget_1.assertChatTurnActive)();
    context.signal?.throwIfAborted();
    const name = toolCall?.function?.name || '';
    const channel = resolveChatToolChannel(context);
    if (!isChatToolAllowed(channel, name))
        return `工具 ${name || 'unknown'} 当前渠道未启用。`;
    let args = {};
    try {
        args = JSON.parse(toolCall?.function?.arguments || '{}');
    }
    catch {
        /* non-critical: invalid model tool JSON is treated as empty args and tool-level guards decide outcome */
    }
    if (!toolPolicy.isExplicitChatWriteActionAllowed(name, args, context)) {
        return `工具 ${name} 未执行：当前用户消息没有明确的写状态意图。`;
    }
    const dangerousBlocked = guardDangerousChatTool(name, args, context, channel);
    if (dangerousBlocked)
        return dangerousBlocked;
    switch (name) {
        case 'get_current_time':
            return executeGetCurrentTime();
        case 'calculate':
            return executeCalculate(args);
        case 'search_memory':
            return executeSearchMemory(context);
        case 'read_group_context': {
            const ck = context.channelKey || '';
            if (!ck)
                return '无法获取当前群聊频道。';
            const maxAgeMinutes = context.randomTriggered
                ? Math.min(Math.max(parsePositiveInt(args.maxAgeMinutes, 30), 1), 30)
                : Math.min(Math.max(parsePositiveInt(args.maxAgeMinutes, 60), 1), 24 * 60);
            const maxScenes = context.randomTriggered ? 1 : 2;
            return readGroupContext(ck, {
                ...args,
                maxAgeMinutes,
                maxScenes,
            });
        }
        case 'read_image_history': {
            const { getRecentImages, getImageEntry } = require('../media/image/image-store');
            const ck = context.channelKey || '';
            if (!ck)
                return '无法获取频道信息';
            const limit = Math.min(Math.max(parsePositiveInt(args.limit, 5), 1), 10);
            // 随机参与只暴露已经选定的一张图，不能借一次门控遍历频道图片。
            const selected = context.randomTriggered && context.selectedImageMessageId ? await getImageEntry(ck, context.selectedImageMessageId) : null;
            const images = context.randomTriggered ? (selected ? [{ ...selected, messageId: context.selectedImageMessageId }] : []) : await getRecentImages(ck, limit);
            if (!images.length)
                return '最近没有图片记录。';
            return images.map((img, i) => {
                const time = new Date(img.ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
                const state = { pending: '识图排队中', failed: '本次识图失败', cancelled: '本次识图已取消', completed: '本次识图已完成' }[img.analysisStatus] || '';
                const status = [img.analyzed ? `已有摘要: ${(img.analysis || '').slice(0, 80)}` : '没有客观摘要', state].filter(Boolean).join('；');
                return `${i + 1}. [${time}] msgId=${img.messageId} ${status}`;
            }).join('\n');
        }
        case 'analyze_file': {
            const analyzeFile = require('../agent/tools/analyze-file');
            return analyzeFile.execute(args, context);
        }
        case 'analyze_historical_image': {
            const msgId = getArgString(args, 'messageId').trim();
            if (!context.randomTriggered && context.preparedImageMessageIds?.includes(msgId))
                return context.preparedImageEvidence || '本轮关联图片已经完成程序读取，请依据现有证据回答。';
            if (context.randomTriggered && (!context.selectedImageMessageId || msgId !== context.selectedImageMessageId))
                return '随机回复只能读取当前选定的图片，不能读取其他历史图片。';
            let randomAuthorization = null;
            if (context.randomTriggered) {
                if (!context.isImageReplyFresh?.())
                    return '本轮随机图片话题已经过时，未安排新的识图。';
                randomAuthorization = createRandomImageDemand(context.channelKey || '', msgId, Number(context.randomImageExpiresAt));
                if (!randomAuthorization)
                    return '本轮随机图片话题已经过时，未安排新的识图。';
            }
            const analyzeImage = require('../agent/tools/analyze-image');
            return analyzeImage.execute(args, { channelKey: context.channelKey, userId: context.userId, source: context.randomTriggered ? 'random-image' : 'history-tool', entry: 'chat-tool-analyze-historical-image', randomAuthorization, signal: context.signal });
        }
        case 'create_reminder': {
            const reminder = require('../agent/tools/create-reminder');
            return reminder.execute(args, context);
        }
        case 'list_reminders': {
            const { listRemindersTool } = require('../agent/tools/reminder-tools');
            return listRemindersTool.execute(args, context);
        }
        case 'cancel_reminder': {
            const { cancelReminderTool } = require('../agent/tools/reminder-tools');
            return cancelReminderTool.execute(args, context);
        }
        case 'create_scheduled_task': {
            const { createScheduledTaskTool } = require('../agent/tools/scheduled-task-tools');
            return createScheduledTaskTool.execute(args, context);
        }
        case 'list_scheduled_tasks': {
            const { listScheduledTasksTool } = require('../agent/tools/scheduled-task-tools');
            return listScheduledTasksTool.execute(args, context);
        }
        case 'get_scheduled_task': {
            const { getScheduledTaskTool } = require('../agent/tools/scheduled-task-tools');
            return getScheduledTaskTool.execute(args, context);
        }
        case 'pause_scheduled_task': {
            const { pauseScheduledTaskTool } = require('../agent/tools/scheduled-task-tools');
            return pauseScheduledTaskTool.execute(args, context);
        }
        case 'resume_scheduled_task': {
            const { resumeScheduledTaskTool } = require('../agent/tools/scheduled-task-tools');
            return resumeScheduledTaskTool.execute(args, context);
        }
        case 'delete_scheduled_task': {
            const { deleteScheduledTaskTool } = require('../agent/tools/scheduled-task-tools');
            return deleteScheduledTaskTool.execute(args, context);
        }
        case 'run_scheduled_task_now': {
            const { runScheduledTaskNowTool } = require('../agent/tools/scheduled-task-tools');
            return runScheduledTaskNowTool.execute(args, context);
        }
        case 'create_uploaded_file_variant': {
            const variant = require('../agent/tools/create-uploaded-file-variant');
            return variant.execute(args, context);
        }
        default:
            return null;
    }
}
// 工具短上限与整轮截止取最小值；作用域内等待真实工具退出后才继续。
async function handleChatToolCalls(toolCalls, context = {}) {
    if (!Array.isArray(toolCalls) || !toolCalls.length)
        return { results: [], heavyTools: [] };
    const results = [];
    const heavyTools = [];
    const deadline = Date.now() + CHAT_TOOLS_TOTAL_DEADLINE_MS;
    const maxToolCalls = Number.isFinite(Number(context.maxToolCalls))
        ? Math.max(0, Number(context.maxToolCalls))
        : context.randomTriggered ? 1 : Infinity;
    let handledToolCalls = 0;
    for (const tc of toolCalls) {
        (0, chat_turn_budget_1.assertChatTurnActive)();
        const name = tc?.function?.name || '';
        if (handledToolCalls >= maxToolCalls) {
            results.push({ tool_call_id: tc.id, role: 'tool', content: `工具 ${name || 'unknown'} 未执行：当前场景工具预算已用完。` });
            continue;
        }
        handledToolCalls++;
        if (!isChatToolAllowed(resolveChatToolChannel(context), name)) {
            results.push({ tool_call_id: tc.id, role: 'tool', content: `工具 ${name} 当前渠道未启用。` });
            continue;
        }
        if (isHeavyTool(name)) {
            heavyTools.push(tc);
            continue;
        }
        if (Date.now() >= deadline)
            break;
        const timeout = isAnalysisTimeoutTool(name) ? CHAT_TOOL_ANALYZE_TIMEOUT_MS : CHAT_TOOL_TIMEOUT_MS;
        const turn = (0, chat_turn_budget_1.currentChatTurn)();
        const stage = turn?.openStage('tool', timeout, turn.sendWindow());
        let timer;
        try {
            const resultPromise = executeChatTool(tc, { ...context, signal: stage?.signal || context.signal });
            const result = stage ? await turn.own(resultPromise) : await Promise.race([resultPromise,
                new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('tool timeout')), timeout); })]);
            (0, chat_turn_budget_1.assertChatTurnActive)();
            if (stage?.signal.aborted)
                throw new Error('tool timeout');
            results.push({ tool_call_id: tc.id, role: 'tool', content: String(result || '') });
        }
        catch (err) {
            (0, chat_turn_budget_1.assertChatTurnActive)();
            console.warn('[chat-tools] lightweight tool failed:', name || 'unknown', getChatToolErrorMessage(err));
            results.push({ tool_call_id: tc.id, role: 'tool', content: buildChatToolFailureContent(name, err) });
        }
        finally {
            clearTimeout(timer);
            stage?.close();
        }
    }
    return { results, heavyTools };
}
// 提供有限媒体候选和语义选择规则，不用短句或关键词决定是否识图。
function getChatToolSystemHint(channelKey, options = {}) {
    const channel = resolveChatToolChannel(options);
    const can = (name) => {
        if (options.randomTriggered && toolPolicy.isRandomReplyBlockedTool(name))
            return false;
        if (options.randomTriggered && !options.selectedImageMessageId && ['read_image_history', 'analyze_historical_image'].includes(name))
            return false;
        return isChatToolAllowed(channel, name);
    };
    const hintParts = ['你有辅助工具可用。只在确实需要时自主调用，不要告诉用户你使用了工具，把结果自然融入回复。大多数闲聊不需要工具，直接回复即可。'];
    if (can('web_search') || can('web_fetch')) {
        if (can('web_search'))
            hintParts.push('遇到会随时间变化的问题，例如最新、最近、当前、现在、热门、比较火、趋势、排行、推荐、版本更新、新角色、新闻、视频等，不要凭记忆编答案，应先调用 web_search。');
        if (can('web_fetch'))
            hintParts.push('用户给出具体公开 URL 并要求查看、总结、核对网页内容时，应调用 web_fetch 读取正文。');
        if (can('web_search') && can('web_fetch'))
            hintParts.push('web_search 负责找候选来源并尽量打开正文，web_fetch 负责读取指定 URL；如果没有“正文质量：usable”的可靠正文，要直接说明没有拿到可靠结果，并给出可继续搜索或换链接的方向。');
    }
    if (can('read_group_context'))
        hintParts.push('read_group_context 只能查当前群公开旧片段，适合当前短句或追问接不上时理解“刚才/之前/那个/这张图/那个文件”等指代；工具结果是旧背景，不代表当前话题，不能主动翻旧账。');
    if (can('read_image_history'))
        hintParts.push('历史图片只在本轮问题需要时查看，先复用已有摘要；需要摘要之外的细节时用 analyze_historical_image 传入当前问题并设置 force=true。没有结果不能声称已看过图片。');
    if (options.preparedImageMessageIds?.length)
        hintParts.push('本轮当前消息和直接引用消息中的全部图片、图片附件已由程序处理，依据逐目标状态与视觉证据回答；不要重复读取这些目标。历史图片工具仅用于清单之外的后续查询。');
    if (options.randomTriggered && options.selectedImageMessageId)
        hintParts.push(`本轮已获准接图片话题，唯一允许图片目标为 ${options.selectedImageMessageId}，可围绕该图自然回应；不能查看其他图片。`);
    if (can('create_reminder'))
        hintParts.push('用户明确要求“几分钟后提醒我/明天提醒/到点叫我”时必须调用 create_reminder。');
    if (can('create_scheduled_task'))
        hintParts.push('用户要求周期性执行、每天/每周/每隔一段时间说话、总结、分析、运行 agent 时，调用 create_scheduled_task。');
    if (can('list_scheduled_tasks') || can('pause_scheduled_task') || can('resume_scheduled_task') || can('delete_scheduled_task') || can('run_scheduled_task_now'))
        hintParts.push('用户要求查看/暂停/恢复/取消/删除/试跑定时任务时调用对应 scheduled task 工具。');
    if (can('create_reminder') || can('create_scheduled_task'))
        hintParts.push('只有工具结果表示创建成功后，才能说提醒或定时任务已设置。');
    if (can('create_uploaded_file_variant'))
        hintParts.push('用户明确要求把近期上传文件改名、另存副本、发回时可以调用 create_uploaded_file_variant。');
    hintParts.push('随机主动回复绝对不要创建提醒、定时任务或文件副本。');
    let hint = hintParts.join('');
    const policyHint = buildExternalToolPolicyHint(options.userText || options.currentText || '');
    if (policyHint)
        hint += `\n${policyHint}`;
    if (channelKey) {
        try {
            const { getRecentFilesCached } = require('../media/file/file-store');
            const files = getRecentFilesCached(channelKey, 10).filter(f => !f.skipped);
            if (files.length > 0) {
                const analyzed = files.filter(file => file.analyzed).length;
                const fileHints = [];
                if (can('analyze_file'))
                    fileHints.push('如果用户明确问"读文件"、"文件里面说了什么"、"刚才那个文件"等，可用 analyze_file');
                if (can('create_uploaded_file_variant'))
                    fileHints.push('如果用户明确要求"把刚才文件改名/重命名/另存为/发给我"，可用 create_uploaded_file_variant');
                if (fileHints.length)
                    hint += `\n[文件上下文] 当前会话最近有${files.length}个文件记录（${analyzed}个已分析）。${fileHints.join('；')}；闲聊或没有指向文件时不要调用。`;
            }
        }
        catch {
            /* non-critical: cached file hint is best-effort and missing cache must not block chat */
        }
    }
    if (channelKey) {
        try {
            const { getRecentImagesCached } = require('../media/image/image-store');
            const recent = getRecentImagesCached(channelKey, 10);
            if (recent.length > 0) {
                const analyzed = recent.filter(img => img.analyzed).length;
                if (can('read_image_history')) {
                    hint += options.randomTriggered
                        ? `\n[图片上下文] 只允许查看选定图片 ${options.selectedImageMessageId}。`
                        : `\n[图片上下文] 本群最近有${recent.length}张图片记录（${analyzed}张已分析）。由当前问题的语义判断是否需要历史图片；不能仅因附近出现图片或消息较短就读图。需要时先查有限候选，引用追问绑定原图片编号，目标不唯一时自然澄清，不逐张识别试探。已有摘要足够则直接复用，其他情况才传当前问题识图。`;
                }
            }
        }
        catch {
            /* non-critical: cached image hint is best-effort and missing cache must not block chat */
        }
    }
    return hint;
}
module.exports = {
    getChatToolDefinitions,
    resolveChatToolChannel,
    isChatToolAllowed,
    isLightweightTool,
    isHeavyTool,
    executeChatTool,
    handleChatToolCalls,
    getChatToolSystemHint,
    CHAT_TOOLS_TOTAL_DEADLINE_MS,
};
