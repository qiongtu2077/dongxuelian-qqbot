const { withScenario } = require('./_setup')
const { checkSentIncludes, checkSentNonEmpty } = require('../helpers/assert')
const { h } = require('koishi')

// 为同一群内的不同发言人生成中间件会话。
function userSession(makeSession, userId, content, extra = {}) {
  return makeSession({
    userId,
    author: { id: userId, name: `u${userId}` },
    content,
    ...extra,
  })
}

// 验证复读开关、原文发送、表情和连续触发限制。
async function run(t) {
  t.section('scenario: repeat middleware')

  await withScenario({}, async ({ data, makeSession, run }) => {
    const enable = await run(makeSession({ content: '\u4e1c\u96ea\u83b2\u590d\u8bfb\u5f00' }))
    checkSentNonEmpty(t, 'scenario repeat switch enables in middleware', enable)
    t.check('scenario repeat switch writes enabled state', data.readJson('ai-repeat-enabled.json')['10001'] === true)

    await run(userSession(makeSession, '1001', '\u8349'))
    const textRepeat = await run(userSession(makeSession, '1002', '\u8349'))
    checkSentIncludes(t, 'scenario text repeat triggers for two users', textRepeat, '\u8349')

    // --- 原文排版与发送 --- //
    const original = '原来终末地是畜牧养殖公司'
    await run(userSession(makeSession, '1001', original))
    // makeSession 默认只保留数组消息，创建后再设置 Koishi 的消息容器。
    const splitSession = userSession(makeSession, '1002', original)
    splitSession.event.message = { elements: ['原来', '终末地是', '畜牧', '养殖', '公司'].map(text => h.text(text)) }
    const splitText = await run(splitSession)
    t.check('adjacent text segments match unsplit text without added spaces',
      splitText.sent.length === 1 && splitText.sent[0] === original, JSON.stringify(splitText.sent))

    const layout = '第一行  保留　全角空格\r\n\r\n\t第二行\n   缩进'
    await run(userSession(makeSession, '1001', '第一行 保留 全角空格 第二行 缩进'))
    const multiline = await run(userSession(makeSession, '1002', layout))
    t.check('whitespace-equivalent messages repeat the latest layout and line endings',
      multiline.sent.length === 1 && multiline.sent[0] === layout, JSON.stringify(multiline.sent))

    const parts = ['  开头', ' ', '  空格\n', '\n\t结尾  \n']
    const raw = parts.join('')
    const onebot = { event: { message: parts.map(text => ({ type: 'text', data: { text } })) } }
    await run(userSession(makeSession, '1001', raw, onebot))
    const edges = await run(userSession(makeSession, '1002', raw, onebot))
    const [delivery] = edges.internalCalls
    t.check('OneBot receives one exact text segment including leading and trailing whitespace',
      edges.sent.length === 0 && edges.internalCalls.length === 1 && delivery.method === 'sendGroupMsg'
        && delivery.groupId === '10001' && delivery.message.length === 1
        && delivery.message[0].type === 'text' && delivery.message[0].data.text === raw,
      JSON.stringify({ sent: edges.sent, calls: edges.internalCalls }))

    const literal = '原文  <b>不加粗</b>\nA & B'
    await run(userSession(makeSession, '1001', literal, { elements: [h.text(literal)] }))
    const markup = await run(userSession(makeSession, '1002', literal, { elements: [h.text(literal)] }))
    t.check('literal markup remains a single text element',
      markup.sent.length === 1 && markup.sent[0] === String(h.text(literal)), JSON.stringify(markup.sent))

    const filtered = '中国\n政府'
    await run(userSession(makeSession, '1001', filtered))
    const sensitive = await run(userSession(makeSession, '1002', filtered))
    t.check('repeat still filters sensitive matches across lines',
      !sensitive.sent.length && !sensitive.internalCalls.length, JSON.stringify(sensitive.sent))

    // --- 风控与连续触发限制 --- //
    const padded = '  发送失败不重发\n'
    await run(userSession(makeSession, '1001', padded))
    const failed = await run(userSession(makeSession, '1002', padded, { internalShouldFail: true }))
    t.check('failed OneBot text repeat does not retry with trimmed content',
      failed.sent.length === 0 && failed.internalCalls.length === 1
        && failed.logs.some(item => item.msg.includes('repeat send failed')), JSON.stringify(failed.sent))

    await run(userSession(makeSession, '1018', '\u98ce\u63a7\u590d\u8bfb'))
    const rateLimitedRepeat = await run(userSession(makeSession, '1019', '\u98ce\u63a7\u590d\u8bfb', {
      async send() {
        const error = new Error('retcode: 1200 risk control')
        error.retcode = 1200
        throw error
      },
    }))
    t.check('scenario repeat send risk control is swallowed', rateLimitedRepeat.sent.length === 0 && rateLimitedRepeat.logs.some(item => String(item.msg).includes('repeat send rate-limited')), JSON.stringify({ sent: rateLimitedRepeat.sent, logs: rateLimitedRepeat.logs }))

    await run(userSession(makeSession, '1001', '\u540c\u4e00\u4e2a\u4eba'))
    const sameUser = await run(userSession(makeSession, '1001', '\u540c\u4e00\u4e2a\u4eba'))
    t.check('scenario same user repeat does not trigger', sameUser.sent.length === 0, JSON.stringify(sameUser.sent))

    await run(userSession(makeSession, '1003', '\u540c\u7ec4A'))
    const groupFirst = await run(userSession(makeSession, '1004', '\u540c\u7ec4A'))
    checkSentIncludes(t, 'scenario repeat group triggers first match', groupFirst, '\u540c\u7ec4A')
    const groupDuplicate = await run(userSession(makeSession, '1005', '\u540c\u7ec4A'))
    t.check('scenario repeat group blocks duplicate trigger', groupDuplicate.sent.length === 0, JSON.stringify(groupDuplicate.sent))

    await run(userSession(makeSession, '1006', '\u6362\u4e00\u53e5'))
    const groupReset = await run(userSession(makeSession, '1007', '\u6362\u4e00\u53e5'))
    checkSentIncludes(t, 'scenario repeat new text can trigger after previous group', groupReset, '\u6362\u4e00\u53e5')

    await run(userSession(makeSession, '1008', '\u540c\u7ec4A'))
    const oldTextNewGroup = await run(userSession(makeSession, '1009', '\u540c\u7ec4A'))
    checkSentIncludes(t, 'scenario repeat old text can trigger after group changes', oldTextNewGroup, '\u540c\u7ec4A')

    await run(userSession(makeSession, '1013', '[CQ:face,id=76]'))
    const faceRepeat = await run(userSession(makeSession, '1014', '[CQ:face,id=76]'))
    checkSentIncludes(t, 'scenario QQ face repeat triggers after text group', faceRepeat, '<face id="76"/>')
    const faceDuplicate = await run(userSession(makeSession, '1015', '[CQ:face,id=76]'))
    t.check('scenario QQ face repeat blocks duplicate in same group', faceDuplicate.sent.length === 0, JSON.stringify(faceDuplicate.sent))

    await run(userSession(makeSession, '1015a', '[CQ:mface,emoji_package_id=1,emoji_id=42,key=hello,summary=Hi]', {
      event: {
        sender: { role: 'member' },
        message: [{ type: 'mface', data: { emoji_package_id: 1, emoji_id: 42, key: 'hello', summary: 'Hi' } }],
      },
    }))
    const mfaceRepeat = await run(userSession(makeSession, '1015b', '[CQ:mface,emoji_package_id=1,emoji_id=42,key=hello,summary=Hi]', {
      event: {
        sender: { role: 'member' },
        message: [{ type: 'mface', data: { emoji_package_id: 1, emoji_id: 42, key: 'hello', summary: 'Hi' } }],
      },
    }))
    t.check(
      'scenario QQ mface repeat sends via onebot internal segment',
      mfaceRepeat.sent.length === 0
        && mfaceRepeat.internalCalls.some(call => call.method === 'sendGroupMsg'
          && Array.isArray(call.message)
          && call.message.length === 1
          && call.message[0]
          && call.message[0].type === 'mface'
          && String(call.message[0].data?.emoji_id || '') === '42'
          && String(call.message[0].data?.summary || '') === 'Hi'),
      JSON.stringify({ sent: mfaceRepeat.sent, internalCalls: mfaceRepeat.internalCalls }),
    )
    const mfaceDuplicate = await run(userSession(makeSession, '1015c', '[CQ:mface,emoji_package_id=1,emoji_id=42,key=hello,summary=Hi]', {
      event: {
        sender: { role: 'member' },
        message: [{ type: 'mface', data: { emoji_package_id: 1, emoji_id: 42, key: 'hello', summary: 'Hi' } }],
      },
    }))
    t.check('scenario QQ mface repeat blocks duplicate in same group', mfaceDuplicate.sent.length === 0 && mfaceDuplicate.internalCalls.length === 0, JSON.stringify(mfaceDuplicate.internalCalls))

    await run(userSession(makeSession, '1016', '[CQ:face,id=76]\u54c8\u54c8\u54c8'))
    const mixedFace = await run(userSession(makeSession, '1017', '[CQ:face,id=76]\u54c8\u54c8\u54c8'))
    t.check('scenario mixed face text is not sent as pure face', !mixedFace.sent.some(item => String(item).includes('<face id="76"/>')), JSON.stringify(mixedFace.sent))

    await run(userSession(makeSession, '1011', '[CQ:image,file=a.jpg]', {
      event: { sender: { role: 'member' }, message: [{ type: 'image', data: { file: 'a.jpg' } }] },
    }))
    const imageRepeat = await run(userSession(makeSession, '1012', '[CQ:image,file=a.jpg]', {
      event: { sender: { role: 'member' }, message: [{ type: 'image', data: { file: 'a.jpg' } }] },
    }))
    t.check('scenario image repeat unsupported', imageRepeat.sent.length === 0, JSON.stringify(imageRepeat.sent))

    const disable = await run(makeSession({ content: '\u4e1c\u96ea\u83b2\u590d\u8bfb\u5173' }))
    checkSentNonEmpty(t, 'scenario repeat switch disables in middleware', disable)
    t.check('scenario repeat switch writes disabled state', data.readJson('ai-repeat-enabled.json')['10001'] === false)
  })

  await withScenario({}, async ({ makeSession }) => {
    const repeat = require('../../lib/behavior/repeat')
    const lines = repeat.buildRepeatCandidate({
      elements: [h.text('甲'), h('br'), h('br'), h.text('  乙')],
    }, '甲 乙')
    t.check('explicit breaks keep blank lines and indentation', lines.reply === '甲\n\n  乙', JSON.stringify(lines))
    const blank = repeat.buildRepeatCandidate({ content: ' \n\t　' }, '')
    t.check('whitespace-only messages cannot trigger a repeat', !blank.supported, JSON.stringify(blank))

    const enabled = repeat.getRepeatEnabledCache()
    const candidate = { key: 'text:pure-repeat', reply: 'pure-repeat', kind: 'text', supported: true }

    const cooldownChannel = 'pure-repeat-cooldown'
    enabled[cooldownChannel] = true
    repeat.checkGroupRepeat(userSession(makeSession, '2001', 'pure-repeat'), candidate, cooldownChannel, '2001', 100000)
    const firstTrigger = repeat.checkGroupRepeat(userSession(makeSession, '2002', 'pure-repeat'), candidate, cooldownChannel, '2002', 100100)
    t.check('scenario repeat pure function triggers first match', !!firstTrigger && firstTrigger.reply === 'pure-repeat', JSON.stringify(firstTrigger))
    const duplicateBlocked = repeat.checkGroupRepeat(userSession(makeSession, '2003', 'pure-repeat'), candidate, cooldownChannel, '2003', 101000)
    t.check('scenario repeat pure function blocks duplicate same group', duplicateBlocked === null, JSON.stringify(duplicateBlocked))

    const nextCandidate = { key: 'text:next-repeat', reply: 'next-repeat', kind: 'text', supported: true }
    repeat.checkGroupRepeat(userSession(makeSession, '2004', 'next-repeat'), nextCandidate, cooldownChannel, '2004', 101100)
    const nextTrigger = repeat.checkGroupRepeat(userSession(makeSession, '2005', 'next-repeat'), nextCandidate, cooldownChannel, '2005', 101200)
    t.check('scenario repeat pure function triggers after text changes', !!nextTrigger && nextTrigger.reply === 'next-repeat', JSON.stringify(nextTrigger))

    repeat.checkGroupRepeat(userSession(makeSession, '2006', 'pure-repeat'), candidate, cooldownChannel, '2006', 101300)
    const oldTextNewGroup = repeat.checkGroupRepeat(userSession(makeSession, '2007', 'pure-repeat'), candidate, cooldownChannel, '2007', 101400)
    t.check('scenario repeat pure function allows old text in new group', !!oldTextNewGroup && oldTextNewGroup.reply === 'pure-repeat', JSON.stringify(oldTextNewGroup))

    const windowChannel = 'pure-repeat-window'
    enabled[windowChannel] = true
    repeat.checkGroupRepeat(userSession(makeSession, '2011', 'pure-repeat'), candidate, windowChannel, '2011', 200000)
    const expiredWindow = repeat.checkGroupRepeat(userSession(makeSession, '2012', 'pure-repeat'), candidate, windowChannel, '2012', 321001)
    t.check('scenario repeat window expiry blocks old message', expiredWindow === null, JSON.stringify(expiredWindow))

    const faceCandidate = repeat.buildRepeatCandidate(userSession(makeSession, '2021', '[CQ:face,id=76]'), '', { hasVisual: true })
    t.check('scenario QQ face repeat candidate remains pure face', faceCandidate.reply === '<face id="76"/>', JSON.stringify(faceCandidate))
    const mfaceCandidate = repeat.buildRepeatCandidate(userSession(makeSession, '2022', '[CQ:mface,emoji_package_id=1,emoji_id=42,key=hello,summary=Hi]', {
      event: {
        message: [{ type: 'mface', data: { emoji_package_id: 1, emoji_id: 42, key: 'hello', summary: 'Hi' } }],
      },
    }), '【QQ表情包】', { hasVisual: true })
    t.check('scenario QQ mface repeat candidate keeps stable emoji key', mfaceCandidate.supported && mfaceCandidate.kind === 'mface' && mfaceCandidate.key === 'mface:42', JSON.stringify(mfaceCandidate))
  })
}

module.exports = { run }
