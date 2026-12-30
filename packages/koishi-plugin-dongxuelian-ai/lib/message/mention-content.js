"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.captureMentionContent = captureMentionContent;
exports.mentionPlainText = mentionPlainText;
/**
 * MODULE: 群聊提及消息的图文内容。
 * 职责：将 OneBot 原消息转成可回显的有序消息段，供收录和历史回读共用。
 * 边界：不下载图片，不保存原始事件，不发消息。无模块级状态。
 */
const koishi_plugin_adapter_onebot_1 = require("koishi-plugin-adapter-onebot");
const koishi_1 = require("koishi");
const { redactSensitiveText } = require('../core/redactor');
const { validatePublicHttpUrl } = require('../core/utils');
const MEDIA_LABELS = { record: '[语音]', audio: '[语音]', video: '[视频]', file: '[文件]', forward: '[聊天记录]', br: '\n' };
// --- 原始消息收录 --- //
// 只保留转发需要的字段，图片用公开地址，避免把本机路径、内嵌图片或整份报文写入群缓存。
function captureMentionContent(event, content = '', nickname = '') {
    const source = event.message;
    const elements = typeof source === 'string' || Array.isArray(source)
        ? koishi_plugin_adapter_onebot_1.CQCode.parse(source)
        : koishi_1.h.parse(content);
    const segments = [];
    for (const { type, attrs } of elements) {
        if (type === 'text') {
            segments.push({ type, data: { text: redactSensitiveText(attrs.content) } });
        }
        else if (type === 'at') {
            const qq = String(attrs.qq ?? attrs.id ?? '');
            if (/^\d+$/.test(qq))
                segments.push({ type, data: { qq, ...(attrs.name ? { name: String(attrs.name) } : {}) } });
            else
                segments.push({ type: 'text', data: { text: '@全体成员' } });
        }
        else if (type === 'face') {
            segments.push({ type, data: { id: String(attrs.id) } });
        }
        else if (type === 'image' || type === 'img' || type === 'mface') {
            // 仅有平台文件编号时也保留图片位置，查询时可从同一条原消息补回地址。
            let file = '';
            try {
                file = validatePublicHttpUrl(attrs.url || attrs.src || attrs.file).href;
            }
            catch { /* 不可公开访问的地址不得交给转发接口。 */ }
            segments.push({ type: 'image', data: { file } });
        }
        else if (type !== 'reply' && type !== 'quote') {
            // 不重放引用指令、文件等会产生额外操作的协议段。
            segments.push({ type: 'text', data: { text: MEDIA_LABELS[type] || '[消息]' } });
        }
    }
    if (!segments.length)
        return;
    const sentAt = typeof event.time === 'number' && event.time > 0 ? event.time * 1000 : undefined;
    return { sentAt, nickname: nickname.replace(/\s+/g, ' ').trim() || undefined, segments };
}
// --- 转发失败时的纯文本 --- //
// 保留原消息的换行和段顺序，图片地址及签名不直接发到群里。
function mentionPlainText(segments) {
    return segments.map(segment => {
        switch (segment.type) {
            case 'text': return segment.data.text;
            case 'at': return '@' + (segment.data.name || segment.data.qq);
            case 'image': return '[图片]';
            case 'face': return '[表情]';
        }
    }).join('');
}
