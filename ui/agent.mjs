// Agent Mode loop for Flux.
// A natural-language task is solved by an LLM through tools: inspect the
// project, read/write files and run shell commands, iterating until a final
// answer. No DOM or external dependencies: importable in plain Node and safe
// to bundle into the web UI.
//
// Public API:
//   AGENT_TOOLS  - OpenAI tools array (four function tools)
//   AGENT_SYSTEM - Russian system prompt
//   runAgent(task, deps) -> {answer, steps}
//
// `steps` counts LLM calls consumed: a direct string answer is 1 step, an
// abort before any call is 0 steps, and exhausting maxSteps yields maxSteps.

export const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_directory',
      description:
        'Показать файлы и папки каталога относительно текущего каталога сессии. Возвращает имена, типы (файл/папка) и размеры.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Относительный путь к каталогу. Пустая строка или "." — текущий каталог.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description:
        'Прочитать текстовый файл. Возвращает содержимое, размер и признак обрезки (truncated), если файл слишком длинный.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Путь к файлу относительно текущего каталога.',
          },
          limit: {
            type: 'integer',
            description: 'Максимум символов для чтения (необязательно).',
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description:
        'Создать или полностью перезаписать файл с указанным содержимым; родительские каталоги создаются автоматически. Пользователь может попросить подтвердить запись.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Путь к файлу относительно текущего каталога.',
          },
          content: {
            type: 'string',
            description: 'Полное содержимое файла.',
          },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description:
        'Выполнить одну однострочную shell-команду в терминале пользователя и получить вывод и код возврата. Пользователь может попросить подтвердить запуск. Предпочитай короткие диагностические и сборочные команды; не запускай интерактивные команды.',
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'Одна однострочная shell-команда.',
          },
        },
        required: ['command'],
      },
    },
  },
]

export const AGENT_SYSTEM = `Ты автономный агент в терминале Flux на macOS (локальный zsh). Твоя задача — решить задачу пользователя самостоятельно, используя инструменты.

Правила:
- СНАЧАЛА осмотрись: вызови list_directory и прочитай ключевые файлы (package.json, README, Dockerfile, исходники), прежде чем создавать файлы.
- Создавай файлы инструментом write_file с полным содержимым.
- Выполняй команды через run_command, анализируй вывод и код возврата.
- Ошибки исправляй сам: читай сообщение об ошибке, меняй команду или файлы и пробуй снова.
- Не проси пользователя сделать то, что можешь сделать сам.
- Не выполняй разрушительные команды (rm -rf, сбросы) без явной необходимости из задачи.
- Команды должны быть однострочными.
- Учитывай текущий каталог из сообщения задачи.
- Когда задача решена, дай краткий итог обычным текстом без вызова инструментов: что создано/изменено/выполнено и что дальше.`

const DEFAULT_MAX_STEPS = 24
const STOP_ANSWER = 'Остановлено пользователем.'
const DENIED_ERROR = 'Отклонено пользователем'

// Same text as String(e.message || e), but safe for null/undefined/thrown values.
function errorText(e) {
  if (e && typeof e === 'object' && e.message) return String(e.message)
  return String(e)
}

function parseArgs(raw) {
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {
    // Malformed or non-object arguments behave as {}.
  }
  return {}
}

function safeEmit(emit, event) {
  if (typeof emit !== 'function') return
  try {
    emit(event)
  } catch {
    // A broken UI listener must never break the agent loop.
  }
}

function safeAborted(aborted) {
  if (typeof aborted !== 'function') return false
  try {
    return Boolean(aborted())
  } catch {
    return false
  }
}

function serialize(result) {
  try {
    const text = JSON.stringify(result)
    // exec.write may resolve to undefined; tool content must stay valid JSON.
    return text === undefined ? 'null' : text
  } catch (e) {
    return JSON.stringify({error: 'Не удалось сериализовать результат: ' + errorText(e)})
  }
}

function isErrorResult(result) {
  return Boolean(result && result.error)
}

function countEntries(result) {
  if (Array.isArray(result)) return result.length
  if (typeof result === 'string') {
    const trimmed = result.trim()
    return trimmed ? trimmed.split('\n').length : 0
  }
  if (result && typeof result === 'object') {
    for (const key of ['entries', 'items', 'files', 'children', 'list']) {
      const value = result[key]
      if (Array.isArray(value)) return value.length
      if (value && typeof value === 'object') return Object.keys(value).length
    }
    for (const key of ['count', 'total']) {
      if (typeof result[key] === 'number') return result[key]
    }
    // Possibly a plain name -> info map.
    return Object.keys(result).length
  }
  return 0
}

function readSummary(result) {
  let content
  let truncated = false
  if (typeof result === 'string') {
    content = result
  } else if (result && typeof result === 'object') {
    if (typeof result.content === 'string') content = result.content
    else if (typeof result.text === 'string') content = result.text
    truncated = Boolean(result.truncated ?? result.isTruncated ?? false)
  }
  let size
  if (typeof content === 'string') {
    size = content.length
  } else if (result && typeof result === 'object') {
    if (typeof result.size === 'number') size = result.size
    else if (typeof result.length === 'number') size = result.length
    else if (typeof result.bytes === 'number') size = result.bytes
  }
  if (size === undefined) size = 0
  return size + ' символов' + (truncated ? ', обрезано' : '')
}

function runSummary(result) {
  let out = ''
  let code
  if (typeof result === 'string') {
    out = result
  } else if (result && typeof result === 'object') {
    if (typeof result.out === 'string') out = result.out
    else if (result.out != null) out = String(result.out)
    else if (typeof result.output === 'string') out = result.output
    else if (result.output != null) out = String(result.output)
    if (result.code != null) code = result.code
    else if (result.exitCode != null) code = result.exitCode
    else if (result.status != null) code = result.status
  }
  return 'код ' + (code === undefined ? '?' : code) + ', ' + out.length + ' символов вывода'
}

function summarize(tool, args, result) {
  if (isErrorResult(result)) return 'ошибка: ' + String(result.error)
  switch (tool) {
    case 'list_directory':
      return countEntries(result) + ' записей'
    case 'read_file':
      return readSummary(result)
    case 'write_file':
      return String(args.path || 'файл') + ' записан'
    case 'run_command':
      return runSummary(result)
    default:
      return 'готово'
  }
}

// Runs one tool call. Approval failures, exec failures and unknown tools are
// all reported as {error} values; only unexpected errors bubble to the caller
// which converts them as well.
async function executeTool(tool, args, deps) {
  const exec = deps.exec || {}
  switch (tool) {
    case 'list_directory':
      return await exec.list(args.path || '')
    case 'read_file':
      return await exec.read(args.path || '')
    case 'write_file': {
      const {path, content} = args
      if (!deps.autoApprove) {
        const ok = await deps.approve('write', {path, content})
        if (!ok) return {error: DENIED_ERROR}
      }
      return await exec.write(path, content)
    }
    case 'apply_service': {
      if(!exec.applyService)throw new Error('Сервис не настроен.')
      return await exec.applyService()
    }
    case 'run_command': {
      const {command} = args
      if (!deps.autoApprove) {
        const ok = await deps.approve('run', {command})
        if (!ok) return {error: DENIED_ERROR}
      }
      return await exec.run(command)
    }
    default:
      if(typeof tool==='string'&&tool.startsWith('mcp_')&&exec.mcp)return await exec.mcp(tool,deps.raw)
      return {error: 'Неизвестный инструмент: ' + tool}
  }
}

export async function runAgent(task, deps) {
  const d = deps || {}
  const cwd = d.cwd == null ? '' : String(d.cwd)
  const maxSteps = d.maxSteps == null ? DEFAULT_MAX_STEPS : d.maxSteps
  const autoApprove = Boolean(d.autoApprove)
  const emit = d.emit
  const exec = d.exec || {}
  // Without an explicit approval callback we must not write or run anything.
  // Bind so approval methods keep their receiver when called by the loop.
  const approve = typeof d.approve === 'function' ? d.approve.bind(d) : async () => false

  const messages = [
    {role: 'system', content: d.environment ? AGENT_SYSTEM.replace('на macOS (локальный zsh)',()=>d.environment) : AGENT_SYSTEM},
    {role: 'user', content: task + '\n\nТекущий каталог: ' + cwd},
  ]

  if(d.instructions)messages[0].content+='\n'+d.instructions
  let steps = 0
  let lastContent = ''

  for (let round = 0; round < maxSteps; round++) {
    if (safeAborted(d.aborted)) {
      safeEmit(emit, {type: 'answer', text: STOP_ANSWER})
      return {answer: STOP_ANSWER, steps}
    }

    // Chat failures propagate to the caller; everything else is handled here.
    const resp = await d.chat(messages, d.tools||AGENT_TOOLS)
    steps++

    if (typeof resp === 'string') {
      safeEmit(emit, {type: 'answer', text: resp})
      return {answer: resp, steps}
    }

    const content = resp && resp.content ? resp.content : ''
    lastContent = content
    const calls = resp && Array.isArray(resp.tool_calls) ? resp.tool_calls : []

    // No tool calls (missing/empty) with model content: final answer.
    if (calls.length === 0) {
      safeEmit(emit, {type: 'answer', text: content})
      return {answer: content, steps}
    }

    messages.push({
      role: 'assistant',
      content: content || '',
      tool_calls: calls.map(call => ({
        id: call.id,
        type: 'function',
        function: {name: call.name, arguments: call.arguments},
      })),
    })

    for (const call of calls) {
      if (safeAborted(d.aborted)) break
      const name = call.name
      const args = parseArgs(call.arguments)
      safeEmit(emit, {type: 'step', tool: name, args})

      let result
      try {
        result = await executeTool(name, args, {exec, approve, autoApprove,raw:call.arguments})
      } catch (e) {
        if(e?.stopTask)throw e
        result = {error: errorText(e)}
      }

      const ok = !isErrorResult(result)
      const summary = summarize(name, args, result)
      safeEmit(emit, {type: 'result', tool: name, ok, summary})
      messages.push({role: 'tool', tool_call_id: call.id, content: serialize(result)})
    }
  }

  const limitAnswer =
    'Достигнут лимит шагов (' + maxSteps + '). Последнее сообщение модели: ' + (lastContent || 'нет')
  safeEmit(emit, {type: 'answer', text: limitAnswer})
  return {answer: limitAnswer, steps}
}
