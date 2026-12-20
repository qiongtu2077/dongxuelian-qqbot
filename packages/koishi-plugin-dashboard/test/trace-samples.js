'use strict'
const {join} = require('node:path')
const {createTraceStore} = require('../../koishi-plugin-dongxuelian-ai/lib/diagnostics/message-trace/storage')
const {TRACE_CODES} = require('../../koishi-plugin-dongxuelian-ai/lib/diagnostics/message-trace/types')

const samples = [
  ['skipped','not_triggered','正常跳过','未满足回复条件'],
  ['replied','protocol_confirmed','已回复','正常回复已获协议确认'],
  ['blocked','blacklist','规则拦截','发送者命中黑名单'],
  ['skipped','random_miss','正常跳过','本次未命中随机回复'],
  ['failed','queue_full','回复失败','队列已满，未能入队'],
  ['recovered','fallback_confirmed','已自动恢复','备用模型接管，正常回复已获协议确认'],
  ['failed','chat_failed','回复失败','未能生成正常回复'],
  ['failed','empty_response','回复失败','模型没有返回有效回复'],
  ['send_failed','protocol_rejected','发送失败','协议明确拒绝发送'],
  ['partial','part_rejected','部分成功','部分回复已确认，其余部分被协议拒绝'],
  ['unknown','send_result_unknown','结果未知','已提交回复，无法确认发送结果'],
  ['cancelled','queue_timeout','已取消','排队超过等待时限'],
]

async function seedTraces(dir, now=Date.now()) {
  const writer=createTraceStore(join(dir,'message-trace'),{now:()=>now})
  const start=new Date(now).setHours(0,0,0,0)
  const ids=[]
  try {
    writer.anonymous()
    for (const [i,[status,reason]] of samples.entries()) {
      const at=Math.max(start,now-60000+i*1000)
      const id=(i+1).toString(16).padStart(32,'0')
      ids.push(id)
      const events=[]
      const emit=(code,fields={})=>events.push({code,module:TRACE_CODES[code],at:at+events.length,...fields})
      emit('message.received')
      const row={id,status,reason,at,updatedAt:at+500,channelId:'10001',senderId:'81234',senderName:'示例昵称',
        messageTypes:['text'],direct:false,pendingSends:0,incomplete:false,events}
      if (status==='skipped') emit('rule.skip',{reason})
      else {
        row.trigger='mention'
        emit('message.trigger',{target:'mention'})
        row.preview='示例正文'
      }
      if (status==='blocked') emit('rule.block',{reason})
      if (reason==='queue_full') { emit('queue.rejected',{reason}); emit('send.confirmed',{kind:'notice'}) }
      if (status==='cancelled') emit('turn.cancelled',{reason})
      const model={model:'primary',provider:'example',requestId:id,purpose:'chat'}
      if (status==='recovered' || reason==='chat_failed') {
        emit('model.failure',{...model,reason:'TIMEOUT'})
        emit('model.fallback',{...model,model:'backup',fallback:true})
        emit(status==='recovered'?'model.success':'model.failure',{...model,model:'backup',fallback:true,reason:status==='failed'?'HTTP_503':undefined})
      }
      if (reason==='empty_response') emit('model.empty',{...model,reason:'EMPTY_RESPONSE'})
      if (status==='replied' || status==='recovered') {
        row.firstConfirmedAt=at+(status==='replied'?100:300)
        row.replyParts=2
        for (const part of [1,2]) emit('send.confirmed',{kind:'reply',part,at:row.firstConfirmedAt+part-1})
      }
      if (status==='partial') {
        row.replyParts=1
        emit('send.confirmed',{kind:'reply',part:1})
      }
      if (status==='partial' || status==='send_failed') {
        row.failedParts=1
        emit('send.rejected',{kind:'reply',part:status==='partial'?2:1,reason:'protocol_rejected'})
      }
      if (status==='unknown') emit('send.unknown',{kind:'reply',part:1,reason:'no_receipt'})
      writer.enqueue(row)
    }
    writer.enqueue({id:'f'.repeat(32),at:now-86400001,updatedAt:now-86400001,reason:'random_miss',status:'skipped',events:[],pendingSends:0,incomplete:false})
  } finally { await writer.close() }
  return ids
}
module.exports={samples,seedTraces}
