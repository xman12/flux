import {strict as assert} from 'node:assert'
import {AGENT_SYSTEM, AGENT_TOOLS, runAgent} from '../ui/agent.mjs'

// ---------------------------------------------------------------------------
// Harness helpers
// ---------------------------------------------------------------------------

function snapshot(messages) {
  return structuredClone(messages)
}

// Chat that replays a scripted list of responses (string or response object,
// or a function for dynamic responses) and snapshots every call it receives.
function scriptedChat(responses) {
  const queue = [...responses]
  const calls = []
  const chat = async (messages, tools) => {
    calls.push({messages: snapshot(messages), tools})
    assert.ok(queue.length > 0, 'chat called more times than scripted')
    const next = queue.shift()
    return typeof next === 'function' ? await next(messages, tools) : next
  }
  return {chat, calls}
}

// Fake exec recording [name, ...args] for every call. Overrides replace the
// default success behaviour but calls are always recorded.
function recordingExec(overrides = {}) {
  const calls = []
  const defaults = {
    list: async () => [],
    read: async () => ({content: '', truncated: false, size: 0}),
    write: async (path, content) => ({ok: true, bytes: content.length}),
    run: async () => ({out: '', code: 0}),
  }
  const exec = {}
  for (const name of ['list', 'read', 'write', 'run']) {
    exec[name] = async (...args) => {
      calls.push([name, ...args])
      const fn = overrides[name] || defaults[name]
      return await fn(...args)
    }
  }
  return {exec, calls}
}

function recordingApprove(answer = true) {
  const calls = []
  const approve = async (kind, detail) => {
    calls.push({kind, detail: structuredClone(detail)})
    return typeof answer === 'function' ? await answer(kind, detail) : answer
  }
  return {approve, calls}
}

// Builds deps + captures emitted events unless a custom emit is wanted.
function harness({chat, exec, approve = async () => true, autoApprove = false, aborted = () => false, maxSteps, emit, cwd = '/work/proj'}) {
  const events = []
  const deps = {
    cwd,
    chat,
    exec,
    approve,
    autoApprove,
    emit: event => {
      events.push(event)
      if (emit) emit(event)
    },
    aborted,
  }
  if (maxSteps !== undefined) deps.maxSteps = maxSteps
  return {deps, events}
}

const roles = messages => messages.map(m => m.role)

// ---------------------------------------------------------------------------
// Exported API: tool schemas and system prompt
// ---------------------------------------------------------------------------
{
  assert.deepEqual(
    AGENT_TOOLS.map(tool => tool.function.name),
    ['list_directory', 'read_file', 'write_file', 'run_command'],
  )
  for (const tool of AGENT_TOOLS) {
    assert.equal(tool.type, 'function')
    assert.equal(typeof tool.function.description, 'string')
    assert.ok(tool.function.description.length > 20, tool.function.name + ' description is too short')
    assert.match(tool.function.description, /[А-Яа-яЁё]/, tool.function.name + ' description must be Russian')
    assert.equal(tool.function.parameters.type, 'object')
    assert.ok(Object.keys(tool.function.parameters.properties).length > 0)
    assert.ok(Array.isArray(tool.function.parameters.required))
  }
  const byName = Object.fromEntries(AGENT_TOOLS.map(tool => [tool.function.name, tool.function]))

  // list_directory: optional path: string; names/types/sizes are described.
  assert.equal(byName.list_directory.parameters.properties.path.type, 'string')
  assert.ok(!byName.list_directory.parameters.required.includes('path'))
  assert.match(byName.list_directory.description, /имен/i)
  assert.match(byName.list_directory.description, /тип/i)
  assert.match(byName.list_directory.description, /размер/i)

  // read_file: required path, optional integer limit; truncation described.
  assert.equal(byName.read_file.parameters.properties.path.type, 'string')
  assert.equal(byName.read_file.parameters.properties.limit.type, 'integer')
  assert.deepEqual(byName.read_file.parameters.required, ['path'])
  assert.match(byName.read_file.description, /truncated|обрез/i)

  // write_file: required path + content; overwrite and approval described.
  assert.equal(byName.write_file.parameters.properties.path.type, 'string')
  assert.equal(byName.write_file.parameters.properties.content.type, 'string')
  assert.deepEqual(byName.write_file.parameters.required, ['path', 'content'])
  assert.match(byName.write_file.description, /перезапис/i)
  assert.match(byName.write_file.description, /подтверд/i)

  // run_command: required command; one-line, approval, non-interactive described.
  assert.equal(byName.run_command.parameters.properties.command.type, 'string')
  assert.deepEqual(byName.run_command.parameters.required, ['command'])
  assert.match(byName.run_command.description, /однострочн/i)
  assert.match(byName.run_command.description, /подтверд/i)
  assert.match(byName.run_command.description, /интерактив/i)

  assert.equal(typeof AGENT_SYSTEM, 'string')
  assert.match(AGENT_SYSTEM, /Flux/)
  assert.match(AGENT_SYSTEM, /macOS/)
  assert.match(AGENT_SYSTEM, /zsh/)
  assert.match(AGENT_SYSTEM, /СНАЧАЛА осмотрись/)
  assert.match(AGENT_SYSTEM, /list_directory/)
  assert.match(AGENT_SYSTEM, /package\.json/)
  assert.match(AGENT_SYSTEM, /README/)
  assert.match(AGENT_SYSTEM, /Dockerfile/)
  assert.match(AGENT_SYSTEM, /write_file/)
  assert.match(AGENT_SYSTEM, /run_command/)
  assert.match(AGENT_SYSTEM, /код возврата/)
  assert.match(AGENT_SYSTEM, /Не проси пользователя/i)
  assert.match(AGENT_SYSTEM, /разрушительн/i)
  assert.match(AGENT_SYSTEM, /rm -rf/)
  assert.match(AGENT_SYSTEM, /однострочн/i)
  assert.match(AGENT_SYSTEM, /краткий итог/i)
  assert.match(AGENT_SYSTEM, /текущий каталог/i)
}

// ---------------------------------------------------------------------------
// (1) Direct string answer: messages, tools, steps, answer event
// ---------------------------------------------------------------------------
{
  const {chat, calls} = scriptedChat(['Готово: файл создан.'])
  const approvals = []
  const {deps, events} = harness({
    chat,
    exec: recordingExec().exec,
    approve: async kind => {
      approvals.push(kind)
      return true
    },
    cwd: '/work/demo',
    maxSteps: 5,
  })
  const result = await runAgent('создай файл', deps)

  assert.deepEqual(result, {answer: 'Готово: файл создан.', steps: 1})
  assert.equal(calls.length, 1)
  assert.equal(calls[0].tools, AGENT_TOOLS)
  assert.deepEqual(calls[0].messages, [
    {role: 'system', content: AGENT_SYSTEM},
    {role: 'user', content: 'создай файл\n\nТекущий каталог: /work/demo'},
  ])
  assert.deepEqual(events, [{type: 'answer', text: 'Готово: файл создан.'}])
  assert.deepEqual(approvals, [])
}

// Guard: object response with content and missing/empty tool_calls is final.
{
  const {chat, calls} = scriptedChat([{content: 'Ответ без инструментов.'}])
  const {deps, events} = harness({chat, exec: recordingExec().exec, autoApprove: true})
  const result = await runAgent('просто ответь', deps)
  assert.deepEqual(result, {answer: 'Ответ без инструментов.', steps: 1})
  assert.equal(calls.length, 1)
  assert.deepEqual(roles(calls[0].messages), ['system', 'user'])
  assert.deepEqual(events, [{type: 'answer', text: 'Ответ без инструментов.'}])
}
{
  const {chat, calls} = scriptedChat([{content: 'Пустой список инструментов.', tool_calls: []}])
  const {deps, events} = harness({chat, exec: recordingExec().exec, autoApprove: true})
  const result = await runAgent('ответь', deps)
  assert.deepEqual(result, {answer: 'Пустой список инструментов.', steps: 1})
  assert.equal(calls.length, 1)
  assert.deepEqual(events, [{type: 'answer', text: 'Пустой список инструментов.'}])
}

// ---------------------------------------------------------------------------
// (2) Full loop: list -> read -> write (approved) -> run -> final answer
// ---------------------------------------------------------------------------
{
  const listResult = [
    {name: 'README.md', type: 'file', size: 12},
    {name: 'src', type: 'dir', size: 0},
  ]
  const readResult = {content: '# Demo\n', truncated: false, size: 7}
  const writeResult = {ok: true, bytes: 5}
  const runResult = {out: '2\n', code: 0}
  const {exec, calls: execCalls} = recordingExec({
    list: async () => listResult,
    read: async () => readResult,
    write: async () => writeResult,
    run: async () => runResult,
  })
  const {approve, calls: approvalCalls} = recordingApprove(true)
  const {chat, calls} = scriptedChat([
    {content: 'Сначала осмотрюсь.', tool_calls: [{id: 'call-list', name: 'list_directory', arguments: JSON.stringify({path: ''})}]},
    {content: '', tool_calls: [{id: 'call-read', name: 'read_file', arguments: JSON.stringify({path: 'README.md'})}]},
    {content: '', tool_calls: [{id: 'call-write', name: 'write_file', arguments: JSON.stringify({path: 'src/new.txt', content: 'hello'})}]},
    {content: '', tool_calls: [{id: 'call-run', name: 'run_command', arguments: JSON.stringify({command: 'node -e "1+1"'})}]},
    'Готово: создан src/new.txt.',
  ])
  const {deps, events} = harness({chat, exec, approve, maxSteps: 10})

  const result = await runAgent('создай src/new.txt', deps)

  assert.deepEqual(result, {answer: 'Готово: создан src/new.txt.', steps: 5})
  assert.equal(calls.length, 5)
  for (const call of calls) assert.equal(call.tools, AGENT_TOOLS)

  // Message roles grow by assistant + tool per round.
  assert.deepEqual(roles(calls[0].messages), ['system', 'user'])
  assert.deepEqual(roles(calls[1].messages), ['system', 'user', 'assistant', 'tool'])
  assert.deepEqual(roles(calls[2].messages), ['system', 'user', 'assistant', 'tool', 'assistant', 'tool'])
  assert.deepEqual(roles(calls[3].messages), ['system', 'user', 'assistant', 'tool', 'assistant', 'tool', 'assistant', 'tool'])
  assert.deepEqual(roles(calls[4].messages), [
    'system', 'user',
    'assistant', 'tool',
    'assistant', 'tool',
    'assistant', 'tool',
    'assistant', 'tool',
  ])

  // First round: assistant tool_calls normalized to OpenAI shape, content kept.
  assert.deepEqual(calls[1].messages[2], {
    role: 'assistant',
    content: 'Сначала осмотрюсь.',
    tool_calls: [{id: 'call-list', type: 'function', function: {name: 'list_directory', arguments: '{"path":""}'}}],
  })
  // Tool messages are raw JSON of exec return values, keyed by tool_call_id.
  assert.deepEqual(calls[1].messages[3], {
    role: 'tool',
    tool_call_id: 'call-list',
    content: JSON.stringify(listResult),
  })
  const toolMessage = (callIndex, id) => calls[callIndex].messages.find(m => m.role === 'tool' && m.tool_call_id === id)

  assert.deepEqual(JSON.parse(toolMessage(2, 'call-read').content), readResult)
  assert.deepEqual(JSON.parse(toolMessage(3, 'call-write').content), writeResult)
  assert.deepEqual(JSON.parse(toolMessage(4, 'call-run').content), runResult)

  // Final call contains all assistant messages with empty content where model had none.
  const assistants = calls[4].messages.filter(m => m.role === 'assistant')
  assert.deepEqual(assistants.map(a => a.content), ['Сначала осмотрюсь.', '', '', ''])
  assert.deepEqual(assistants.map(a => a.tool_calls.map(tc => tc.id)), [['call-list'], ['call-read'], ['call-write'], ['call-run']])
  assert.deepEqual(assistants.map(a => a.tool_calls.map(tc => tc.function.name)), [
    ['list_directory'], ['read_file'], ['write_file'], ['run_command'],
  ])
  assert.deepEqual(assistants.map(a => a.tool_calls.map(tc => tc.function.arguments)), [
    ['{"path":""}'],
    ['{"path":"README.md"}'],
    ['{"path":"src/new.txt","content":"hello"}'],
    ['{"command":"node -e \\"1+1\\""}'],
  ])

  // exec called in order with parsed args; approval only for write and run.
  assert.deepEqual(execCalls, [
    ['list', ''],
    ['read', 'README.md'],
    ['write', 'src/new.txt', 'hello'],
    ['run', 'node -e "1+1"'],
  ])
  assert.deepEqual(approvalCalls, [
    {kind: 'write', detail: {path: 'src/new.txt', content: 'hello'}},
    {kind: 'run', detail: {command: 'node -e "1+1"'}},
  ])

  // Step/result events in order; final answer event last.
  assert.equal(events.length, 9)
  assert.deepEqual(events.filter(e => e.type === 'step').map(e => e.tool), ['list_directory', 'read_file', 'write_file', 'run_command'])
  assert.deepEqual(events.filter(e => e.type === 'result').map(e => [e.tool, e.ok]), [
    ['list_directory', true],
    ['read_file', true],
    ['write_file', true],
    ['run_command', true],
  ])
  assert.deepEqual(events.filter(e => e.type === 'result').map(e => e.summary), [
    '2 записей',
    '7 символов',
    'src/new.txt записан',
    'код 0, 2 символов вывода',
  ])
  assert.deepEqual(events.at(-1), {type: 'answer', text: 'Готово: создан src/new.txt.'})
}

// ---------------------------------------------------------------------------
// (3) Write denied: exec.write NOT called, tool result says "Отклонено",
//     model receives it and still finishes.
// ---------------------------------------------------------------------------
{
  const {exec, calls: execCalls} = recordingExec()
  const {chat, calls} = scriptedChat([
    {content: '', tool_calls: [{id: 'deny-write', name: 'write_file', arguments: '{"path":"secret.txt","content":"nope"}'}]},
    'Понял, запись отклонена. Файлы не тронуты.',
  ])
  const approvals = []
  const {deps, events} = harness({
    chat,
    exec,
    approve: async (kind, detail) => {
      approvals.push({kind, detail})
      return false
    },
    maxSteps: 5,
  })

  const result = await runAgent('запиши secret.txt', deps)

  assert.deepEqual(result, {answer: 'Понял, запись отклонена. Файлы не тронуты.', steps: 2})
  assert.deepEqual(execCalls, [], 'exec.write (and any other exec) must not be called')
  assert.deepEqual(approvals, [{kind: 'write', detail: {path: 'secret.txt', content: 'nope'}}])

  // The model still sees assistant tool_calls + the denied tool result.
  assert.deepEqual(roles(calls[1].messages), ['system', 'user', 'assistant', 'tool'])
  const toolMsg = calls[1].messages.at(-1)
  assert.equal(toolMsg.tool_call_id, 'deny-write')
  assert.ok(toolMsg.content.includes('Отклонено'))
  assert.deepEqual(JSON.parse(toolMsg.content), {error: 'Отклонено пользователем'})

  const denied = events.find(e => e.type === 'result' && e.tool === 'write_file')
  assert.equal(denied.ok, false)
  assert.match(denied.summary, /Отклонено/)
  assert.deepEqual(events.at(-1), {type: 'answer', text: 'Понял, запись отклонена. Файлы не тронуты.'})
}

// ---------------------------------------------------------------------------
// (4) autoApprove skips approve for both write and run; multiple tool calls
//     in one assistant response are executed sequentially.
// ---------------------------------------------------------------------------
{
  const {exec, calls: execCalls} = recordingExec({
    run: async () => ({out: 'A\n', code: 0}),
  })
  const approvals = []
  const {chat, calls} = scriptedChat([
    {
      content: 'Делаю.',
      tool_calls: [
        {id: 'auto-write', name: 'write_file', arguments: '{"path":"a.txt","content":"A"}'},
        {id: 'auto-run', name: 'run_command', arguments: '{"command":"echo A"}'},
      ],
    },
    'Готово.',
  ])
  const {deps, events} = harness({
    chat,
    exec,
    approve: async kind => {
      approvals.push(kind)
      return true
    },
    autoApprove: true,
    maxSteps: 5,
  })

  const result = await runAgent('создай a.txt и проверь', deps)

  assert.deepEqual(result, {answer: 'Готово.', steps: 2})
  assert.deepEqual(approvals, [], 'approve must not be called when autoApprove is true')
  assert.deepEqual(execCalls, [['write', 'a.txt', 'A'], ['run', 'echo A']])

  // One assistant message with two tool_calls, then two tool results in order.
  assert.deepEqual(roles(calls[1].messages), ['system', 'user', 'assistant', 'tool', 'tool'])
  assert.deepEqual(calls[1].messages[2].tool_calls.map(tc => tc.id), ['auto-write', 'auto-run'])
  assert.deepEqual(calls[1].messages[3], {
    role: 'tool',
    tool_call_id: 'auto-write',
    content: JSON.stringify({ok: true, bytes: 1}),
  })
  assert.deepEqual(calls[1].messages[4], {
    role: 'tool',
    tool_call_id: 'auto-run',
    content: JSON.stringify({out: 'A\n', code: 0}),
  })
  assert.deepEqual(events.filter(e => e.type === 'step').map(e => e.tool), ['write_file', 'run_command'])
  assert.deepEqual(events.filter(e => e.type === 'result').map(e => e.summary), [
    'a.txt записан',
    'код 0, 2 символов вывода',
  ])
}

// ---------------------------------------------------------------------------
// (5) run_command {out, code} is propagated into the tool result; non-zero
//     exit code is still a successful tool execution and is reported.
// ---------------------------------------------------------------------------
{
  const runResult = {out: 'hi\n', code: 3}
  const {exec, calls: execCalls} = recordingExec({run: async () => runResult})
  const {chat, calls} = scriptedChat([
    {content: '', tool_calls: [{id: 'run-1', name: 'run_command', arguments: '{"command":"echo hi; exit 3"}'}]},
    'Код 3, но это ожидаемо.',
  ])
  const {deps, events} = harness({chat, exec, autoApprove: true, maxSteps: 5})

  const result = await runAgent('проверь код возврата', deps)

  assert.deepEqual(result, {answer: 'Код 3, но это ожидаемо.', steps: 2})
  assert.deepEqual(execCalls, [['run', 'echo hi; exit 3']])
  assert.deepEqual(roles(calls[1].messages), ['system', 'user', 'assistant', 'tool'])
  assert.deepEqual(JSON.parse(calls[1].messages.at(-1).content), runResult)
  assert.equal(calls[1].messages.at(-1).content, '{"out":"hi\\n","code":3}')

  const runEvent = events.find(e => e.type === 'result' && e.tool === 'run_command')
  assert.equal(runEvent.ok, true)
  assert.equal(runEvent.summary, 'код 3, 3 символов вывода')
  assert.equal(calls.length, 2)
}

// ---------------------------------------------------------------------------
// (6) Malformed arguments JSON -> {} and graceful error for the missing path.
// ---------------------------------------------------------------------------
{
  const {exec, calls: execCalls} = recordingExec({
    read: async path => {
      throw new Error('Файл не найден: ' + path)
    },
  })
  const {chat, calls} = scriptedChat([
    {
      content: '',
      tool_calls: [
        {id: 'bad-json', name: 'read_file', arguments: '{"path": "README.md"'},
        {id: 'bad-json-2', name: 'list_directory', arguments: 'not json at all'},
      ],
    },
    'Не удалось прочитать, зато посмотрел каталог.',
  ])
  const {deps, events} = harness({chat, exec, autoApprove: true, maxSteps: 5})

  const result = await runAgent('прочитай README', deps)

  assert.deepEqual(result, {answer: 'Не удалось прочитать, зато посмотрел каталог.', steps: 2})
  // Both calls parsed to {}, so missing path becomes '' for read/list.
  assert.deepEqual(execCalls, [['read', ''], ['list', '']])
  assert.deepEqual(events.filter(e => e.type === 'step'), [
    {type: 'step', tool: 'read_file', args: {}},
    {type: 'step', tool: 'list_directory', args: {}},
  ])

  // Read failure becomes an error tool result, the loop continues to list.
  assert.deepEqual(roles(calls[1].messages), ['system', 'user', 'assistant', 'tool', 'tool'])
  assert.deepEqual(JSON.parse(calls[1].messages[3].content), {error: 'Файл не найден: '})
  assert.deepEqual(JSON.parse(calls[1].messages[4].content), [])

  const readEvent = events.find(e => e.type === 'result' && e.tool === 'read_file')
  assert.equal(readEvent.ok, false)
  assert.equal(readEvent.summary, 'ошибка: Файл не найден: ')
  const listEvent = events.find(e => e.type === 'result' && e.tool === 'list_directory')
  assert.equal(listEvent.ok, true)
  assert.equal(listEvent.summary, '0 записей')
  // Model got both results and produced the final answer.
  assert.equal(calls.length, 2)
}

// ---------------------------------------------------------------------------
// (7) exec throwing -> error tool result, loop continues. approve throwing
//     -> error tool result, exec not called. Thrown non-Error values too.
// ---------------------------------------------------------------------------
{
  const {exec, calls: execCalls} = recordingExec({
    list: async () => {
      throw new Error('нет доступа к каталогу')
    },
  })
  const {chat, calls} = scriptedChat([
    {content: '', tool_calls: [{id: 'err-list', name: 'list_directory', arguments: '{"path":"/root"}'}]},
    {content: '', tool_calls: [{id: 'err-run', name: 'run_command', arguments: '{"command":"pwd"}'}]},
    'Продолжил после ошибки.',
  ])
  const {deps, events} = harness({chat, exec, autoApprove: true, maxSteps: 10})

  const result = await runAgent('осмотрись', deps)

  assert.deepEqual(result, {answer: 'Продолжил после ошибки.', steps: 3})
  assert.deepEqual(execCalls, [['list', '/root'], ['run', 'pwd']])
  assert.deepEqual(roles(calls[2].messages), ['system', 'user', 'assistant', 'tool', 'assistant', 'tool'])
  assert.deepEqual(JSON.parse(calls[2].messages[3].content), {error: 'нет доступа к каталогу'})
  assert.equal(JSON.parse(calls[2].messages[5].content).code, 0)

  const errEvent = events.find(e => e.type === 'result' && e.tool === 'list_directory')
  assert.equal(errEvent.ok, false)
  assert.equal(errEvent.summary, 'ошибка: нет доступа к каталогу')
  const runEvent = events.find(e => e.type === 'result' && e.tool === 'run_command')
  assert.equal(runEvent.ok, true)
  assert.equal(calls.length, 3)

  // The loop survived the error: the second round's assistant tool_calls follow.
  assert.equal(calls[2].messages[4].tool_calls[0].id, 'err-run')
}
{
  const {exec, calls: execCalls} = recordingExec()
  const {chat, calls} = scriptedChat([
    {content: '', tool_calls: [{id: 'approve-throws', name: 'write_file', arguments: '{"path":"x.txt","content":"x"}'}]},
    'Запись не подтвердилась.',
  ])
  const {deps, events} = harness({
    chat,
    exec,
    approve: async () => {
      throw new Error('UI подтверждения недоступен')
    },
    autoApprove: false,
    maxSteps: 5,
  })

  const result = await runAgent('запиши x.txt', deps)

  assert.deepEqual(result, {answer: 'Запись не подтвердилась.', steps: 2})
  assert.deepEqual(execCalls, [], 'exec.write must not run when approve throws')
  assert.deepEqual(JSON.parse(calls[1].messages.at(-1).content), {error: 'UI подтверждения недоступен'})
  const writeEvent = events.find(e => e.type === 'result' && e.tool === 'write_file')
  assert.equal(writeEvent.ok, false)
  assert.equal(writeEvent.summary, 'ошибка: UI подтверждения недоступен')
}
{
  const {exec} = recordingExec({
    read: async () => {
      throw 'строковая ошибка'
    },
  })
  const {chat, calls} = scriptedChat([
    {content: '', tool_calls: [{id: 'throw-string', name: 'read_file', arguments: '{"path":"a.txt"}'}]},
    'Ошибка учтена.',
  ])
  const {deps} = harness({chat, exec, autoApprove: true, maxSteps: 5})
  const result = await runAgent('прочитай a.txt', deps)
  assert.deepEqual(result, {answer: 'Ошибка учтена.', steps: 2})
  assert.deepEqual(JSON.parse(calls[1].messages.at(-1).content), {error: 'строковая ошибка'})
}

// ---------------------------------------------------------------------------
// (8) aborted() mid-loop: stop before the next LLM call, emit terminal answer.
// ---------------------------------------------------------------------------
{
  let aborted = false
  const {exec, calls: execCalls} = recordingExec()
  const {chat, calls} = scriptedChat([
    {content: '', tool_calls: [{id: 'abort-list', name: 'list_directory', arguments: '{"path":""}'}]},
    {content: '', tool_calls: [{id: 'abort-run', name: 'run_command', arguments: '{"command":"echo must-not-run"}'}]},
    'сюда дойти не должно',
  ])
  const {deps, events} = harness({
    chat,
    exec,
    autoApprove: true,
    aborted: () => aborted,
    maxSteps: 10,
    // Abort after the first tool finishes (result event is the last thing in the round).
    emit: event => {
      if (event.type === 'result') aborted = true
    },
  })

  const result = await runAgent('долгая задача', deps)

  assert.deepEqual(result, {answer: 'Остановлено пользователем.', steps: 1})
  assert.equal(calls.length, 1, 'no second LLM call after abort')
  assert.deepEqual(execCalls, [['list', '']], 'second tool call must not run')
  assert.deepEqual(roles(calls[0].messages), ['system', 'user'])
  assert.deepEqual(events, [
    {type: 'step', tool: 'list_directory', args: {path: ''}},
    {type: 'result', tool: 'list_directory', ok: true, summary: '0 записей'},
    {type: 'answer', text: 'Остановлено пользователем.'},
  ])
}
{
  // Already aborted before the first LLM call: zero steps, no chat call.
  let chatCalled = false
  const {deps, events} = harness({
    chat: async () => {
      chatCalled = true
      return 'не должно вызываться'
    },
    exec: recordingExec().exec,
    autoApprove: true,
    aborted: () => true,
    maxSteps: 5,
  })
  const result = await runAgent('отменённая задача', deps)
  assert.deepEqual(result, {answer: 'Остановлено пользователем.', steps: 0})
  assert.equal(chatCalled, false)
  assert.deepEqual(events, [{type: 'answer', text: 'Остановлено пользователем.'}])
}

// ---------------------------------------------------------------------------
// (9) maxSteps cap: exactly maxSteps LLM calls, then the limit answer event.
// ---------------------------------------------------------------------------
{
  const total = 5
  const {exec, calls: execCalls} = recordingExec()
  const {chat, calls} = scriptedChat(
    Array.from({length: total}, (_, i) => ({
      content: 'шаг ' + (i + 1),
      tool_calls: [{id: 'limit-' + (i + 1), name: 'list_directory', arguments: '{"path":"."}'}],
    })),
  )
  const {deps, events} = harness({chat, exec, autoApprove: true, maxSteps: 3})

  const result = await runAgent('бесконечная задача', deps)

  assert.deepEqual(result, {
    answer: 'Достигнут лимит шагов (3). Последнее сообщение модели: шаг 3',
    steps: 3,
  })
  assert.equal(calls.length, 3)
  assert.equal(execCalls.length, 3)
  assert.deepEqual(roles(calls[2].messages), ['system', 'user', 'assistant', 'tool', 'assistant', 'tool'])
  assert.equal(calls[2].messages[2].content, 'шаг 1')
  assert.equal(calls[2].messages[4].content, 'шаг 2')
  assert.deepEqual(events.at(-1), {type: 'answer', text: result.answer})
  assert.equal(events.filter(e => e.type === 'answer').length, 1)
  assert.equal(events.filter(e => e.type === 'step').length, 3)
  assert.equal(events.filter(e => e.type === 'result').length, 3)
}
{
  // Default maxSteps is 24; empty model content becomes "нет".
  const {exec} = recordingExec()
  const {chat, calls} = scriptedChat(
    Array.from({length: 25}, (_, i) => ({
      content: '',
      tool_calls: [{id: 'default-' + i, name: 'list_directory', arguments: '{}'}],
    })),
  )
  const {deps, events} = harness({chat, exec, autoApprove: true})
  const result = await runAgent('задача без конца', deps)
  assert.deepEqual(result, {
    answer: 'Достигнут лимит шагов (24). Последнее сообщение модели: нет',
    steps: 24,
  })
  assert.equal(calls.length, 24)
  assert.deepEqual(events.at(-1), {type: 'answer', text: result.answer})
}
{
  // maxSteps: 0 means no LLM call at all, but terminal answer is still emitted.
  let chatCalled = false
  const {deps, events} = harness({
    chat: async () => {
      chatCalled = true
      return 'нет'
    },
    exec: recordingExec().exec,
    autoApprove: true,
    maxSteps: 0,
  })
  const result = await runAgent('задача', deps)
  assert.deepEqual(result, {answer: 'Достигнут лимит шагов (0). Последнее сообщение модели: нет', steps: 0})
  assert.equal(chatCalled, false)
  assert.deepEqual(events, [{type: 'answer', text: result.answer}])
}

// ---------------------------------------------------------------------------
// (10) Unknown tool: error result, no exec/approve calls, loop continues.
// ---------------------------------------------------------------------------
{
  const {exec, calls: execCalls} = recordingExec()
  const approvals = []
  const {chat, calls} = scriptedChat([
    {content: '', tool_calls: [{id: 'unknown-1', name: 'delete_repo', arguments: '{"path":"/"}'}]},
    'Неизвестный инструмент не тронул файлы.',
  ])
  const {deps, events} = harness({
    chat,
    exec,
    approve: async kind => {
      approvals.push(kind)
      return true
    },
    autoApprove: true,
    maxSteps: 5,
  })

  const result = await runAgent('удали всё', deps)

  assert.deepEqual(result, {answer: 'Неизвестный инструмент не тронул файлы.', steps: 2})
  assert.deepEqual(execCalls, [])
  assert.deepEqual(approvals, [])
  assert.deepEqual(roles(calls[1].messages), ['system', 'user', 'assistant', 'tool'])
  const toolMsg = calls[1].messages.at(-1)
  assert.equal(toolMsg.tool_call_id, 'unknown-1')
  assert.deepEqual(JSON.parse(toolMsg.content), {error: 'Неизвестный инструмент: delete_repo'})

  const resultEvent = events.find(e => e.type === 'result')
  assert.equal(resultEvent.ok, false)
  assert.equal(resultEvent.summary, 'ошибка: Неизвестный инструмент: delete_repo')
  assert.deepEqual(events.filter(e => e.type === 'step'), [
    {type: 'step', tool: 'delete_repo', args: {path: '/'}},
  ])
}

// ---------------------------------------------------------------------------
// (11) emit events sequence: step -> result per tool call, then answer.
// ---------------------------------------------------------------------------
{
  const {exec, calls: execCalls} = recordingExec({
    list: async () => ({cwd: '/work/proj', entries: [{name: 'a', type: 'file', size: 1}, {name: 'b', type: 'dir', size: 0}, {name: 'c', type: 'file', size: 2}]}),
    read: async () => ({content: 'hello', truncated: true, size: 10}),
    write: async () => ({ok: true, bytes: 4}),
    run: async () => ({out: 'hi\n', code: 0}),
  })
  const {approve, calls: approvalCalls} = recordingApprove(true)
  const {chat, calls} = scriptedChat([
    {
      content: '',
      tool_calls: [
        {id: 'ev-list', name: 'list_directory', arguments: '{"path":"src"}'},
        {id: 'ev-read', name: 'read_file', arguments: '{"path":"README.md","limit":5}'},
        {id: 'ev-write', name: 'write_file', arguments: '{"path":"out.txt","content":"data"}'},
        {id: 'ev-run', name: 'run_command', arguments: '{"command":"echo hi"}'},
      ],
    },
    'Всё готово.',
  ])
  const {deps, events} = harness({chat, exec, approve, maxSteps: 5})

  const result = await runAgent('сделай всё', deps)

  assert.deepEqual(result, {answer: 'Всё готово.', steps: 2})
  assert.deepEqual(events, [
    {type: 'step', tool: 'list_directory', args: {path: 'src'}},
    {type: 'result', tool: 'list_directory', ok: true, summary: '3 записей'},
    {type: 'step', tool: 'read_file', args: {path: 'README.md', limit: 5}},
    {type: 'result', tool: 'read_file', ok: true, summary: '5 символов, обрезано'},
    {type: 'step', tool: 'write_file', args: {path: 'out.txt', content: 'data'}},
    {type: 'result', tool: 'write_file', ok: true, summary: 'out.txt записан'},
    {type: 'step', tool: 'run_command', args: {command: 'echo hi'}},
    {type: 'result', tool: 'run_command', ok: true, summary: 'код 0, 3 символов вывода'},
    {type: 'answer', text: 'Всё готово.'},
  ])

  // All four tools ran in the same assistant message, sequentially.
  assert.deepEqual(execCalls, [
    ['list', 'src'],
    ['read', 'README.md'],
    ['write', 'out.txt', 'data'],
    ['run', 'echo hi'],
  ])
  assert.deepEqual(approvalCalls.map(c => c.kind), ['write', 'run'])
  assert.deepEqual(roles(calls[1].messages), ['system', 'user', 'assistant', 'tool', 'tool', 'tool', 'tool'])
  assert.deepEqual(calls[1].messages.filter(m => m.role === 'tool').map(m => m.tool_call_id), [
    'ev-list', 'ev-read', 'ev-write', 'ev-run',
  ])
}

// ---------------------------------------------------------------------------
// Extra: defensive summary shapes and serialization
// ---------------------------------------------------------------------------
{
  // read may return a bare string; list may return a plain name -> info map;
  // run may return a bare string output; write may resolve to undefined.
  const {exec} = recordingExec({
    list: async () => ({alpha: {type: 'file'}, beta: {type: 'dir'}}),
    read: async () => 'plain text',
    write: async () => undefined,
    run: async () => 'raw output',
  })
  const {chat, calls} = scriptedChat([
    {
      content: '',
      tool_calls: [
        {id: 'shape-list', name: 'list_directory', arguments: '{}'},
        {id: 'shape-read', name: 'read_file', arguments: '{"path":"a.txt"}'},
        {id: 'shape-write', name: 'write_file', arguments: '{"path":"b.txt","content":"B"}'},
        {id: 'shape-run', name: 'run_command', arguments: '{"command":"echo raw"}'},
      ],
    },
    'Готово.',
  ])
  const {deps, events} = harness({chat, exec, autoApprove: true, maxSteps: 5})

  const result = await runAgent('проверь формы', deps)

  assert.deepEqual(result, {answer: 'Готово.', steps: 2})
  const summaries = events.filter(e => e.type === 'result').map(e => e.summary)
  assert.deepEqual(summaries, [
    '2 записей',
    '10 символов',
    'b.txt записан',
    'код ?, 10 символов вывода',
  ])
  const toolMsgs = calls[1].messages.filter(m => m.role === 'tool')
  assert.deepEqual(JSON.parse(toolMsgs[1].content), 'plain text')
  // undefined write result is serialized as JSON null, never as undefined.
  assert.equal(toolMsgs[2].content, 'null')
  assert.deepEqual(JSON.parse(toolMsgs[3].content), 'raw output')
}

// ---------------------------------------------------------------------------
// Extra: chat errors propagate, emit errors do not, defaults are safe.
// ---------------------------------------------------------------------------
{
  const failure = new Error('сеть недоступна')
  const {deps, events} = harness({
    chat: async () => {
      throw failure
    },
    exec: recordingExec().exec,
    autoApprove: true,
    maxSteps: 5,
  })
  await assert.rejects(
    async () => runAgent('задача', deps),
    error => error === failure,
  )
  assert.deepEqual(events, [])
}
{
  // A throwing UI listener must not break the loop (only chat errors escape).
  const {exec} = recordingExec()
  const {chat, calls} = scriptedChat([
    {content: '', tool_calls: [{id: 'emit-throws-1', name: 'list_directory', arguments: '{}'}]},
    'Готово.',
  ])
  const {deps} = harness({
    chat,
    exec,
    autoApprove: true,
    maxSteps: 5,
    emit: () => {
      throw new Error('UI сломан')
    },
  })
  const result = await runAgent('задача', deps)
  assert.deepEqual(result, {answer: 'Готово.', steps: 2})
  assert.equal(calls.length, 2)
}
{
  // Missing cwd / maxSteps / autoApprove / approve / aborted / emit still work.
  const {exec} = recordingExec()
  const {chat, calls} = scriptedChat(['Ответ.'])
  const result = await runAgent('задача', {chat, exec})
  assert.deepEqual(result, {answer: 'Ответ.', steps: 1})
  assert.deepEqual(calls[0].messages[1], {role: 'user', content: 'задача\n\nТекущий каталог: '})
}

console.log('PASS agent loop: tools schema, system prompt, string answer, full tool loop, approvals/autoApprove, run result propagation, malformed args, exec/approve errors, abort, maxSteps, unknown tool, events, defensive summaries, chat error propagation')
