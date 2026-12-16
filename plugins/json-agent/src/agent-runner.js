import { aiApi } from '@sdk/host-api'

function decodeBase64Bytes(base64) {
  const binary = window.atob(base64 || '')
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

// 通过宿主 ai.request + ai:stream 事件执行单次 OpenAI Responses API 流式调用。
function streamResponsesTurn({ model, body, onTextDelta, onReasoningDelta }) {
  const requestId =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`

  return new Promise((resolve, reject) => {
    const decoder = new TextDecoder()
    let buffer = ''
    let rawErrorText = ''
    let statusCode = 200
    let settled = false
    let assistantText = ''
    let reasoningText = ''
    let responseId = ''
    const functionCalls = new Map()

    let stopStream = null
    const finish = (err, value) => {
      if (settled) return
      settled = true
      stopStream?.()
      if (err) reject(err)
      else resolve(value)
    }

    const handleSseEvent = rawBlock => {
      const lines = rawBlock.split(/\r?\n/)
      let eventName = ''
      const dataLines = []
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim()
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart())
        }
      }
      if (!dataLines.length) return
      const dataStr = dataLines.join('\n').trim()
      if (!dataStr || dataStr === '[DONE]') return

      let evt
      try {
        evt = JSON.parse(dataStr)
      } catch {
        return
      }

      const type = evt.type || eventName
      if (evt.response?.id) {
        responseId = evt.response.id
      }

      if (type === 'response.output_text.delta' && typeof evt.delta === 'string') {
        assistantText += evt.delta
        onTextDelta?.(evt.delta)
        return
      }

      if (
        (type === 'response.reasoning_summary_text.delta' ||
          type === 'response.reasoning_text.delta') &&
        typeof evt.delta === 'string'
      ) {
        reasoningText += evt.delta
        onReasoningDelta?.(evt.delta)
        return
      }

      if (type === 'response.output_item.added' && evt.item?.type === 'function_call') {
        const key = evt.item.id || evt.item.call_id || `call-${evt.output_index ?? 0}`
        functionCalls.set(key, {
          id: evt.item.id || key,
          callId: evt.item.call_id || evt.item.id || key,
          name: evt.item.name || 'output_json',
          arguments: evt.item.arguments || ''
        })
        return
      }

      if (type === 'response.function_call_arguments.delta' && typeof evt.delta === 'string') {
        const key = evt.item_id || `call-${evt.output_index ?? 0}`
        const current = functionCalls.get(key) || {
          id: key,
          callId: key,
          name: 'output_json',
          arguments: ''
        }
        current.arguments += evt.delta
        functionCalls.set(key, current)
        return
      }

      if (type === 'response.output_item.done' && evt.item?.type === 'function_call') {
        const key = evt.item.id || evt.item.call_id || `call-${evt.output_index ?? 0}`
        functionCalls.set(key, {
          id: evt.item.id || key,
          callId: evt.item.call_id || evt.item.id || key,
          name: evt.item.name || 'output_json',
          arguments: evt.item.arguments || functionCalls.get(key)?.arguments || ''
        })
        return
      }

      if (type === 'response.completed' && Array.isArray(evt.response?.output)) {
        for (const item of evt.response.output) {
          if (item?.type === 'function_call') {
            const key = item.id || item.call_id || `call-${functionCalls.size}`
            functionCalls.set(key, {
              id: item.id || key,
              callId: item.call_id || item.id || key,
              name: item.name || 'output_json',
              arguments: item.arguments || ''
            })
          }
        }
        return
      }

      if (type === 'error' || type === 'response.failed') {
        const msg =
          evt.error?.message ||
          evt.response?.error?.message ||
          evt.message ||
          '模型响应失败'
        finish(new Error(msg))
      }
    }

    stopStream = aiApi.onStream(payload => {
      if (!payload || payload.requestId !== requestId || settled) return

      if (payload.type === 'start') {
        statusCode = Number(payload.status || 200)
        return
      }

      if (payload.type === 'chunk') {
        const chunkText = decoder.decode(decodeBase64Bytes(payload.data), {
          stream: true
        })
        if (statusCode >= 400) {
          rawErrorText += chunkText
          return
        }
        buffer += chunkText
        let sepIndex
        while ((sepIndex = buffer.search(/\r?\n\r?\n/)) !== -1) {
          const block = buffer.slice(0, sepIndex)
          buffer = buffer.slice(sepIndex).replace(/^\r?\n\r?\n/, '')
          if (block.trim()) handleSseEvent(block)
        }
        return
      }

      if (payload.type === 'done') {
        const tail = decoder.decode()
        if (statusCode >= 400) {
          rawErrorText += tail
          let msg = `模型请求失败（HTTP ${statusCode}）`
          try {
            const parsed = JSON.parse(rawErrorText)
            msg = parsed?.error?.message || parsed?.message || msg
          } catch {
            if (rawErrorText.trim()) msg = rawErrorText.trim().slice(0, 300)
          }
          finish(new Error(msg))
          return
        }
        buffer += tail
        if (buffer.trim()) handleSseEvent(buffer)
        finish(null, {
          responseId,
          text: assistantText.trim(),
          reasoning: reasoningText.trim(),
          toolCalls: Array.from(functionCalls.values())
        })
        return
      }

      if (payload.type === 'error') {
        finish(new Error(payload.message || '模型流式响应失败'))
      }
    })

    aiApi
      .request({
        requestId,
        endpoint: '/responses',
        method: 'POST',
        model,
        body
      })
      .catch(error => {
        finish(error instanceof Error ? error : new Error(String(error)))
      })
  })
}

const OUTPUT_JSON_TOOL = {
  type: 'function',
  name: 'output_json',
  description: '校验完整 JSON 字符串，并把格式化结果写入右侧结果区',
  parameters: {
    type: 'object',
    properties: {
      value: {
        type: 'string',
        description: '需要输出的完整合法 JSON 字符串'
      }
    },
    required: ['value']
  }
}

// 多轮工具调用循环，最多执行 6 轮，避免无限递归。
export async function runJsonAgentLoop({
  model,
  systemPrompt,
  userPrompt,
  onPhase,
  onStartAssistantMessage,
  onTextDelta,
  onReasoningDelta,
  onFinishAssistantMessage,
  onToolStart,
  onToolEnd,
  onToolError,
  executeOutputJson
}) {
  const inputItems = [
    {
      role: 'user',
      content: userPrompt
    }
  ]

  let lastResponseId = ''
  let lastText = ''
  let outputCompleted = false

  for (let step = 0; step < 6; step += 1) {
    onPhase?.('模型正在分析上下文')
    const msgId = onStartAssistantMessage?.()
    let receivedAny = false

    const body = {
      model,
      instructions: systemPrompt,
      input: inputItems,
      tools: [OUTPUT_JSON_TOOL],
      temperature: 0,
      stream: true,
      reasoning: { summary: 'auto' }
    }
    if (lastResponseId) {
      body.previous_response_id = lastResponseId
      delete body.instructions
    }

    const turn = await streamResponsesTurn({
      model,
      body,
      onTextDelta: delta => {
        if (!receivedAny) {
          receivedAny = true
          onPhase?.('正在接收模型输出')
        }
        onTextDelta?.(msgId, delta)
      },
      onReasoningDelta: delta => {
        if (!receivedAny) {
          receivedAny = true
          onPhase?.('正在接收模型输出')
        }
        onReasoningDelta?.(msgId, delta)
      }
    })

    onFinishAssistantMessage?.(msgId)
    if (turn.text) lastText = turn.text
    if (turn.responseId) lastResponseId = turn.responseId

    if (!turn.toolCalls.length) {
      break
    }

    // 下一轮仅发送本轮 tool outputs（有 previous_response_id 时）或追加完整上下文
    const nextOutputs = []
    for (const call of turn.toolCalls) {
      const runId = call.callId || call.id
      onPhase?.(`正在调用 ${call.name || 'output_json'}`)
      onToolStart?.(runId, call.name || 'output_json', call.arguments)
      try {
        const parsedArgs = JSON.parse(call.arguments || '{}')
        const output = await executeOutputJson(parsedArgs)
        outputCompleted = true
        onPhase?.('工具调用完成，正在整理结果')
        onToolEnd?.(runId, output)
        nextOutputs.push({
          type: 'function_call_output',
          call_id: call.callId,
          output: String(output)
        })
      } catch (error) {
        const errMsg = error?.message || String(error)
        onPhase?.('工具调用失败')
        onToolError?.(runId, errMsg)
        nextOutputs.push({
          type: 'function_call_output',
          call_id: call.callId,
          output: `错误：${errMsg}`
        })
      }
    }

    if (lastResponseId) {
      inputItems.length = 0
      inputItems.push(...nextOutputs)
    } else {
      for (const call of turn.toolCalls) {
        inputItems.push({
          type: 'function_call',
          call_id: call.callId,
          name: call.name,
          arguments: call.arguments
        })
      }
      inputItems.push(...nextOutputs)
    }
  }

  return { text: lastText, outputCompleted }
}
