"use strict";
/**
 * MODULE: chat-send-flow
 * 职责: 处理普通 chat 回复生成后的诊断、随机语音、敏感通知与最终发送。
 * 边界: 不调用 chat/Agent、不注册 middleware、不拥有队列；安全发送函数由调用方注入。
 * 状态: 无模块级状态。
 */
const context_1 = require("../diagnostics/message-trace/context");
const { logAffectRouterDiagnosticForOutputShadow, logStickerShadowSendDiagnostic, } = require('../diagnostics/diagnostics');
const { resolvePersona } = require('../persona/persona');
const { shouldTriggerRareVoiceWithDiagnostics, logRareVoiceEvent } = require('../diagnostics/rare-voice-diagnostics');
const { logStaleRandomSkip, safeSendRareVoice, canSendDuringSafeSendWindow } = require('../reply/safe-send');
const { notifySensitiveHandlers } = require('../behavior/sensitive');
const { isRandomReplyFresh } = require('../behavior/random-state');
function getChatSendErrorMessage(error) {
    return error instanceof Error ? error.message : String(error || 'unknown error');
}
function stripVoiceStyleTagText(reply) {
    const text = String(reply || '');
    return text.replace(/【语音风格[：:][^】]+】/g, '').trim() || text;
}
// 复用文本回复类型，只在确有语音提交时记录回执。
async function trySendRandomVoice({ ctx, liveSession, channelKey, currentUserId, reply, randomTriggered, inGuild, chatMeta, randomSendOptions, }) {
    if (!randomTriggered || !inGuild || chatMeta.rareConfirmed)
        return false;
    try {
        const { shouldTriggerRandomVoice, markChannelCooldown, synthesizeSpeech, sendVoiceMessage, resolvePersonaVoice, extractVoiceStyle, stripVoiceStyleTag, composeTtsStyle, } = require('../media/voice/tts');
        const { runVoiceTtsWithResourceGate } = require('../media/voice/tts-resource');
        if (!shouldTriggerRandomVoice(channelKey))
            return false;
        if (!canSendDuringSafeSendWindow(ctx, liveSession, 'random voice')) {
            (0, context_1.traceEvent)('send.blocked', { kind: chatMeta.traceKind || 'reply', reason: 'restricted' });
            return true;
        }
        const resolved = resolvePersona(channelKey, currentUserId);
        const voiceOpts = resolvePersonaVoice(resolved.name);
        const styleOverride = extractVoiceStyle(reply);
        voiceOpts.style = composeTtsStyle(voiceOpts.style, styleOverride);
        const ttsText = stripVoiceStyleTag(reply);
        const ttsDiagnostics = {
            traceKind: chatMeta.traceKind,
            diagnostics: {},
            logger: ctx.logger('dongxuelian-ai'),
            context: 'random-voice',
        };
        const ttsResult = await runVoiceTtsWithResourceGate({
            source: 'koishi-random-voice',
            owner: 'koishi-random-voice',
            channelKey,
            userId: currentUserId,
            context: 'random-voice',
            logger: ctx.logger('dongxuelian-ai'),
            run: () => synthesizeSpeech(ttsText, { ...voiceOpts, ...ttsDiagnostics }),
        });
        if (!ttsResult.ok)
            return false;
        const buf = ttsResult.value;
        if (!buf)
            return false;
        if (!isRandomReplyFresh(randomSendOptions)) {
            logStaleRandomSkip(ctx, 'random-voice', randomSendOptions);
            return true;
        }
        const sent = await sendVoiceMessage(liveSession, buf, ttsDiagnostics);
        if (!sent)
            return false;
        markChannelCooldown(channelKey);
        return true;
    }
    catch (err) {
        ctx.logger('dongxuelian-ai').warn(`random voice send failed, falling back to text: ${getChatSendErrorMessage(err)}`);
        return false;
    }
}
// 按原有顺序选择语音或文字，传递业务回复与失败提示的区分。
async function sendChatReplyFlow({ ctx, liveSession, channelKey, currentUserId, userText, reply, randomTriggered, inGuild, chatMeta = {}, randomSendOptions = {}, currentPersonaName = '', resolveBot, safeSendReplyWithFreshness, }) {
    const affectDiagnostic = logAffectRouterDiagnosticForOutputShadow(ctx, {
        personaName: currentPersonaName || '',
        userText,
        replyText: reply,
        randomTriggered,
        voiceCandidate: randomTriggered && inGuild && !chatMeta.rareConfirmed,
        channelKey,
    });
    logStickerShadowSendDiagnostic(ctx, {
        session: liveSession,
        channelKey,
        userId: currentUserId,
        messageId: liveSession.messageId || '',
        personaName: currentPersonaName || '',
        replyText: reply,
        isRandom: randomTriggered,
        affectDiagnostic,
    });
    if (await trySendRandomVoice({
        ctx,
        liveSession,
        channelKey,
        currentUserId,
        reply,
        randomTriggered,
        inGuild,
        chatMeta,
        randomSendOptions,
    })) {
        return;
    }
    if (inGuild && /别问了，这个我不聊/.test(reply)) {
        notifySensitiveHandlers(liveSession, channelKey, { throttle: true }).catch(() => {
            /* non-critical: sensitive notification failure must not block the visible reply */
        });
    }
    const finalReply = stripVoiceStyleTagText(reply);
    if (shouldTriggerRareVoiceWithDiagnostics(ctx, liveSession, chatMeta, randomTriggered ? 'random' : 'chat')) {
        if (randomTriggered && !isRandomReplyFresh(randomSendOptions)) {
            logRareVoiceEvent(ctx, liveSession, { stage: 'send_skipped', reason: 'stale_random_reply', sent: false });
            logStaleRandomSkip(ctx, 'rare-voice', randomSendOptions);
            return;
        }
        const allowRestrictedFallback = randomSendOptions.allowRestrictedFallback === true;
        const rareVoiceSent = await safeSendRareVoice(ctx, liveSession, { allowRestrictedFallback, traceKind: chatMeta.traceKind });
        if (rareVoiceSent)
            return;
    }
    return safeSendReplyWithFreshness(ctx, liveSession, finalReply, randomTriggered, resolveBot, {
        ...randomSendOptions,
        traceKind: chatMeta.traceKind,
        personaName: currentPersonaName || '',
    });
}
module.exports = {
    sendChatReplyFlow,
};
