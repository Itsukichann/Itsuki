import { exec } from 'node:child_process'
import vm from 'node:vm'
import syntax from 'syntax-error'
import { format, promisify, stripVTControlCharacters } from 'node:util'
import { createRequire } from 'node:module'
import { isOwnerOf } from '../../lib/guards.js'

const execAsync = promisify(exec)
const require = createRequire(import.meta.url)
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor

export async function RunExec(m, { suki, store, staff } = {}) {
  if (!isOwnerOf(m, staff)) return
  const input = String(m.body ?? '').trim()
  const match = input.match(/^(=>|~>|>|~|\$|%)\s*([\s\S]*)$/)
  if (!match) return

  const [, mode, rawCode] = match
  const code = rawCode?.trim()
  if (!code) return

  try {
    // Mode Evaluasi JS Penuh (> dan =>)
    if (mode === '>' || mode === '=>') {
      const body = mode === '=>' ? `return (${code})` : code
      const evaluate = new AsyncFunction('m', 'suki', 'store', 'require', body)
      const result = await evaluate(m, suki, store, require)

      const fallback = mode === '=>' ? 'undefined' : '✅ Success (No output)'
      await m.reply(result === undefined ? fallback : format(result))
      return
    }

    // Mode Evaluasi JS Terbatas (~ dan ~>)
    if (mode === '~' || mode === '~>') {
      const body = mode === '~>' ? `return (${code})` : code
      const result = await safeEval(`(async () => {\n${body}\n})()`, { m, suki, store })

      const fallback = mode === '~>' ? 'undefined' : '✅ Success (No output)'
      await m.reply(result === undefined ? fallback : format(result))
      return
    }

    // Mode Eksekusi Shell ($ dan %)
    if (mode === '$' || mode === '%') {
      await m.react('🕒')
      const { stdout, stderr } = await execAsync(code, { maxBuffer: 1024 * 1024 })
      const out = stdout?.toString() || ''
      const err = stderr?.toString() || ''

      if (mode === '$') {
        const output = [out, err].filter(Boolean).join('\n\n').trim()
        await m.reply(output || '✅ Success (No output)')
      } else {
        if (err) await m.reply(stripVTControlCharacters(err))
        if (out) await m.reply(stripVTControlCharacters(out))
        if (!out && !err) await m.reply('✅ Success (No output)')
      }
    }
  } catch (error) {
    let output = ''

    if (['>', '=>', '~', '~>'].includes(mode)) {
      const body = mode === '=>' || mode === '~>' ? `return (${code})` : code
      const wrappedCode = `(async () => {\n${body}\n})()`
      const syntaxError = syntax(wrappedCode)
      if (syntaxError) output += `${format(syntaxError)}\n\n`
    }

    output += format(error)
    await m.reply(output)
  }
}

/**
 * Restricted JavaScript evaluator untuk mode ~ dan ~>.
 * Catatan: node:vm bukan security boundary absolut untuk kode berbahaya.
 */
async function safeEval(code, extraContext = {}) {
  const sandbox = {
    console: { log() {}, error() {}, warn() {} },
    ...extraContext,
    eval() {
      throw new Error('eval is disabled')
    },
    Function() {
      throw new Error('Function constructor is disabled')
    },
    require() {
      throw new Error('require is disabled')
    },
    process: undefined,
    global: undefined,
    globalThis: undefined,
    constructor: undefined
  }

  const context = vm.createContext(sandbox)

  try {
    const script = new vm.Script(code)
    return await script.runInContext(context, { timeout: 1000 })
  } catch (error) {
    return `❌ ${error.message}`
  }
}