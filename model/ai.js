/**
 * 🤖 AI 调用层～ 负责出题、裁判、猜底、主动提示四大功能
 * 全部走 OpenAI 兼容接口，有重试兜底，JSON 解析双保险(｀・ω・´)
 */

import Config from './config.js'

const historyByGroup = new Map()
const HISTORY_LIMIT = 20

function buildAvoidText(groupId) {
  const list = historyByGroup.get(String(groupId)) || []
  if (!list.length) return ''
  const items = list.map((p, i) =>
    `${i + 1}. 汤面：${p.soup}\n   汤底：${p.bottom}`
  ).join('\n')
  return `\n\n本群最近出过的谜题（严格避免重复或过于相似，汤面和汤底都不能相同或类似）：\n${items}`
}

function recordPuzzle(groupId, puzzle) {
  if (!puzzle || !groupId) return
  const key = String(groupId)
  if (!historyByGroup.has(key)) historyByGroup.set(key, [])
  const list = historyByGroup.get(key)
  list.push(puzzle)
  if (list.length > HISTORY_LIMIT) list.shift()
}

// ======== JSON 解析工具函数 ========

function parsePuzzle(text) {
  let obj
  try {
    obj = JSON.parse(text)
  } catch {
    const m = text.match(/\{[\s\S]*?\}/)
    if (!m) throw new Error(`AI 返回无法解析为 JSON: ${text.slice(0, 100)}`)
    obj = JSON.parse(m[0])
  }
  const soup = String(obj.soup || '').trim()
  const bottom = String(obj.bottom || '').trim()
  if (!soup || !bottom) throw new Error(`AI 返回缺少 soup/bottom 字段: ${text.slice(0, 100)}`)
  return { soup, bottom, difficulty: String(obj.difficulty || '') }
}

function parseJudge(text) {
  let obj
  try {
    obj = JSON.parse(text)
  } catch {
    const m = text.match(/\{[\s\S]*?\}/)
    if (!m) throw new Error(`AI 裁判返回无法解析为 JSON: ${text.slice(0, 100)}`)
    obj = JSON.parse(m[0])
  }
  const answer = String(obj.answer || '').trim()
  if (!['是', '不是', '无关'].includes(answer))
    throw new Error(`AI 裁判返回无效答案: ${answer}`)
  return { answer, hint: String(obj.hint || '').trim() }
}

function parseGuessJudge(text) {
  let obj
  try {
    obj = JSON.parse(text)
  } catch {
    const m = text.match(/\{[\s\S]*?\}/)
    if (!m) throw new Error(`AI 猜底判断返回无法解析为 JSON: ${text.slice(0, 100)}`)
    obj = JSON.parse(m[0])
  }
  // 接近度：0~100 的整数，表示猜测与汤底的吻合程度～
  const proximity = Math.min(100, Math.max(0, Number(obj.proximity) || 0))
  return {
    correct: Boolean(obj.correct),
    comment: String(obj.comment || '').trim(),
    proximity,
  }
}

function parseHint(text) {
  let obj
  try {
    obj = JSON.parse(text)
  } catch {
    const m = text.match(/\{[\s\S]*?\}/)
    if (!m) throw new Error(`AI 提示返回无法解析为 JSON: ${text.slice(0, 100)}`)
    obj = JSON.parse(m[0])
  }
  const hint = String(obj.hint || '').trim()
  if (!hint) throw new Error(`AI 提示返回为空: ${text.slice(0, 100)}`)
  return { hint }
}

// ======== HTTP 调用 ========

async function callAI(systemPrompt, userContent, timeoutSec) {
  const cfg = Config.get().ai || {}
  if (!cfg.apiUrl || !cfg.apiKey) {
    throw new Error('AI apiUrl 或 apiKey 未配置')
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), (timeoutSec || cfg.timeout || 30) * 1000)

  const body = {
    model: cfg.model,
    temperature: cfg.temperature ?? 1.1,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
    response_format: { type: 'json_object' },
    stream: false,
  }

  try {
    const res = await fetch(cfg.apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status} ${res.statusText} ${text}`)
    }
    const data = await res.json()
    const content = data?.choices?.[0]?.message?.content
    if (!content) throw new Error('AI 返回为空')
    return content
  } finally {
    clearTimeout(timer)
  }
}

async function callAiWithRetry(systemPrompt, userContent, parser) {
  const cfg = Config.get().ai || {}
  const retries = Math.max(1, Number(cfg.retryCount ?? 3))
  let lastErr
  for (let i = 1; i <= retries; i++) {
    try {
      const text = await callAI(systemPrompt, userContent)
      return parser(text)
    } catch (err) {
      lastErr = err
      logger?.warn(`[海龟汤] AI 调用第 ${i}/${retries} 次失败：${err?.message || err}`)
    }
  }
  throw lastErr
}

// ======== 对外导出的功能函数 ========

export async function generatePuzzle(groupId, category, difficulty) {
  const cfg = Config.get()
  const systemPrompt = cfg.ai?.puzzleSystemPrompt || ''
  let userPrompt = cfg.ai?.puzzleUserPrompt || ''
  if (category) {
    userPrompt += `\n\n本局指定谜题类型/范围为「${category}」，请围绕此类型生成谜题。`
  }
  if (difficulty) {
    userPrompt += `\n\n本局指定难度为「${difficulty}」，请严格生成该难度的谜题，不要随机选取其他难度。`
  }
  const avoid = buildAvoidText(groupId)
  if (avoid) userPrompt += avoid
  userPrompt += '\n\n重要：请确保生成的谜题与上述已有谜题完全不同，汤面情境和汤底真相都要有本质区别，不能换个说法就算新题。'

  const puzzle = await callAiWithRetry(systemPrompt, userPrompt, parsePuzzle)
  recordPuzzle(groupId, puzzle)
  return puzzle
}

export async function judgeQuestion(bottom, soup, question) {
  const cfg = Config.get()
  const systemPrompt = cfg.ai?.judgeSystemPrompt || ''
  const userContent = `汤面：${soup}\n\n汤底：${bottom}\n\n玩家提问：${question}\n\n请判断这个问题的答案是"是"、"不是"还是"无关"。请直接返回 JSON。`
  return callAiWithRetry(systemPrompt, userContent, parseJudge)
}

/**
 * 判断猜底是否正确，并返回接近度(0~100)和评语～
 * 接近度让玩家知道自己离答案有多近，比冷冰冰的"不对"更友好哦(*ゝ∀・)
 */
export async function judgeGuess(bottom, guess) {
  const cfg = Config.get()
  const systemPrompt = cfg.ai?.guessSystemPrompt || ''
  const userContent = `汤底（真相）：${bottom}\n\n玩家的猜测：${guess}\n\n请判断这个猜测是否正确，并给出接近度（0~100的整数）。请直接返回 JSON。`
  return callAiWithRetry(systemPrompt, userContent, parseGuessJudge)
}

/**
 * 主动生成一条提示线索～ 给卡关的玩家一点方向感，但不能直接透露汤底哦(´-ω-`)
 * @param {string} bottom - 汤底
 * @param {string} soup - 汤面
 * @param {Array}  qaHistory - 已有的问答历史，避免提示内容重复
 */
export async function generateHint(bottom, soup, qaHistory) {
  const cfg = Config.get()
  const systemPrompt = cfg.ai?.hintSystemPrompt || DEFAULT_HINT_SYSTEM_PROMPT
  const historyText = qaHistory?.length
    ? '\n\n已有问答记录：\n' + qaHistory.slice(-10).map(q => `Q:${q.question} A:${q.answer}`).join('\n')
    : ''
  const userContent = `汤面：${soup}\n\n汤底：${bottom}${historyText}\n\n请根据玩家已有的推理进度，给出一条引导性提示（不能直接说出汤底）。直接返回 JSON。`
  return callAiWithRetry(systemPrompt, userContent, parseHint)
}

// 默认提示系统提示词，用户在 config.yaml 里覆盖的话会优先用配置的～
const DEFAULT_HINT_SYSTEM_PROMPT = `你正在主持一场"海龟汤"游戏。玩家遇到了困难，请给出一条引导性提示。

要求：
1. 提示要引导玩家朝正确方向思考，但绝对不能直接说出汤底或核心真相
2. 提示应该是一个方向性暗示，如"可以从人物身份入手"或"想想事件发生的时间"
3. 结合玩家已有的问答记录，提示还没有被探索到的角度
4. 只返回 JSON：{"hint":"提示内容"}`
