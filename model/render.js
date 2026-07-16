/**
 * 🎨 渲染模块～ 负责把游戏状态截成好看的图片发给群友
 * puppeteer 截图为主，失败了自动降级合并转发，再失败就纯文字(´-ω-`)
 */

import puppeteer from '../../../lib/puppeteer/puppeteer.js'
import fs from 'node:fs/promises'
import path from 'node:path'
import Config from './config.js'
import { STATE } from './game.js'

const PLUGIN_NAME = 'soupbubble-plugin'

/**
 * 帮助菜单指令数据（与 apps/soupbubble.js 中的 rule 保持同步）
 * 修改指令说明/角色时只需更新此处，无需改动模板
 */
const HELP_COMMANDS = [
  { cmd: '#海龟汤', desc: '发起一局新游戏', role: '任意玩家' },
  { cmd: '#加入海龟汤', desc: '加入游戏（等待或游戏进行中均可）', role: '任意玩家' },
  { cmd: '#退出海龟汤', desc: '等待阶段退出游戏', role: '已加入' },
  { cmd: '#开始海龟汤 [难度] [类型]', desc: '开始游戏，可附加难度（简单/中等/困难）和类型', role: '发起人' },
  { cmd: '#提问 xxx', desc: '提出一个推理问题（是/否问题）', role: '游戏中玩家' },
  { cmd: '#猜汤底 xxx', desc: '提交你的最终猜测', role: '游戏中玩家' },
  { cmd: '#求提示', desc: '请求一条引导提示（每局有限次）', role: '游戏中玩家' },
  { cmd: '#投票公布', desc: '投票要求揭晓汤底', role: '游戏中玩家' },
  { cmd: '#换题', desc: '投票更换当前谜题', role: '游戏中玩家' },
  { cmd: '#海龟汤状态', desc: '查看当前游戏状态图', role: '任意玩家' },
  { cmd: '#公布汤底', desc: '直接揭晓汤底，结束本局', role: '发起人/主人' },
  { cmd: '#海龟汤结束', desc: '强制结束当前游戏', role: '发起人/主人' },
  { cmd: '#海龟汤帮助', desc: '查看本帮助', role: '任意玩家' },
]

async function removeTempHtml(saveId) {
  await fs.rm(
    path.join(process.cwd(), 'temp', 'html', PLUGIN_NAME, `${saveId}.html`),
    { force: true },
  ).catch(() => {})
}

async function screenshotWithCleanup(data) {
  try {
    return await puppeteer.screenshot(PLUGIN_NAME, data)
  } finally {
    if (data?.saveId) await removeTempHtml(data.saveId)
  }
}

export async function renderGame(game) {
  const data = buildRenderData(game)
  return screenshotWithCleanup({
    saveId: `chat-${game.groupId}`,
    imgType: 'png',
    tplFile: './plugins/soupbubble-plugin/resources/html/chat.html',
    _data: data,
  })
}

export async function renderHelp() {
  return screenshotWithCleanup({
    saveId: 'help',
    imgType: 'png',
    tplFile: './plugins/soupbubble-plugin/resources/html/help.html',
    _data: { commands: HELP_COMMANDS },
  })
}

/**
 * 构建合并转发消息节点（图片渲染失败时降级使用）
 */
export function buildForwardNodes(game) {
  const botId = String(Bot?.uin || 2854196310)
  const nodes = []

  let header = `【海龟汤 · ${buildStateLabel(game)}】`
  if (game.soup) header += `\n\n汤面：${game.soup}`
  if (game.difficulty) header += `\n难度：${game.difficulty}`
  if (game.state === STATE.ENDED && game.bottom) header += `\n\n汤底：${game.bottom}`
  nodes.push({ nickname: '海龟汤', user_id: botId, message: header })

  const allMessages = game.messages || []
  const maxMessages = Math.max(1, Number(Config.get().game?.maxMessages ?? 40))
  const messages = allMessages.length > maxMessages ? allMessages.slice(-maxMessages) : allMessages

  for (const m of messages) {
    if (m.type === 'qa') {
      let text = `Q：${m.question}\nA：${m.answer}`
      if (m.hint) text += `\n提示：${m.hint}`
      nodes.push({ nickname: m.nickname || '玩家', user_id: String(m.userId || botId), message: text })
    } else if (m.type === 'guess') {
      let text = `猜汤底：${m.guess}\n${m.correct ? '✅ 正确！' : '❌ 不正确'}`
      if (m.proximity != null && !m.correct) text += `（接近度 ${m.proximity}%）`
      if (m.comment) text += `\n${m.comment}`
      nodes.push({ nickname: m.nickname || '玩家', user_id: String(m.userId || botId), message: text })
    } else if (m.type === 'hint') {
      let text = `💡 提示：${m.content}`
      if (m.remaining != null) text += `\n（剩余 ${m.remaining} 次）`
      nodes.push({ nickname: '海龟汤', user_id: botId, message: text })
    } else if (m.type === 'system') {
      nodes.push({ nickname: '海龟汤', user_id: botId, message: m.content })
    } else if (m.type === 'win') {
      nodes.push({ nickname: '海龟汤', user_id: botId, message: `🎉 ${m.content}` })
    }
  }

  const statusText = buildStatusText(game)
  if (statusText || game.players.length) {
    let footer = statusText || ''
    if (game.players.length) {
      const sorted = [...game.players].sort((a, b) => b.score - a.score)
      const scores = sorted.map((p, i) => `${i + 1}.${p.nickname} ${p.score}分`).join('  ')
      footer += (footer ? '\n\n' : '') + `积分榜：${scores}`
    }
    nodes.push({ nickname: '海龟汤', user_id: botId, message: footer })
  }

  return nodes
}

function buildRenderData(game) {
  const ended = game.state === STATE.ENDED
  const stateLabel = buildStateLabel(game)

  const players = [...game.players].sort((a, b) => b.score - a.score).map((p, i) => ({
    rank: i + 1,
    nickname: p.nickname,
    avatar: p.avatar,
    score: p.score,
    questionsAsked: p.questionsAsked,
    isSolver: game.solvedBy === p.userId,
  }))

  const allMessages = game.messages || []
  const maxMessages = Math.max(1, Number(Config.get().game?.maxMessages ?? 40))
  const truncated = allMessages.length > maxMessages
  const messages = truncated ? allMessages.slice(-maxMessages) : allMessages

  return {
    stateLabel,
    statusText: buildStatusText(game),
    ended,
    players,
    messages,
    truncated,
    omittedCount: truncated ? allMessages.length - maxMessages : 0,
    soup: game.soup || '',
    bottom: game.bottom || '',
    difficulty: game.difficulty || '',
    qaCount: game.qaHistory?.length || 0,
    guessCount: game.guessHistory?.length || 0,
    hintCount: game.hintCount || 0,
    hintLimit: Config.get().game?.hintLimit ?? 3,
  }
}

function buildStateLabel(game) {
  switch (game.state) {
    case STATE.WAITING:
      return `等待玩家加入 (${game.players.length})`
    case STATE.PLAYING:
      return '推理中'
    case STATE.ENDED:
      return game.solvedBy ? '谜题已破' : '游戏结束'
    default:
      return ''
  }
}

function buildStatusText(game) {
  if (game.state === STATE.WAITING) {
    const n = game.players.length
    const need = game.config.minPlayers
    if (n < need) return `还需 ${need - n} 人，发送 #加入海龟汤 参与`
    return `人数已就绪（${n}人），发起人可发送 #开始海龟汤`
  }
  if (game.state === STATE.PLAYING) {
    const parts = [`提问 ${game.qaHistory?.length || 0} 次`]
    if (game.guessHistory?.length) parts.push(`猜测 ${game.guessHistory.length} 次`)
    parts.push(`发送 #提问 你的问题 来推理`)
    parts.push(`发送 #猜汤底 你的答案 来揭晓`)
    return parts.join(' · ')
  }
  if (game.state === STATE.ENDED) {
    if (game.solvedBy) {
      const solver = game.players.find(p => p.userId === game.solvedBy)
      return `恭喜 ${solver?.nickname || '未知'} 猜出汤底！(+${game.config.solveScore}分)`
    }
    return '无人猜出正确答案'
  }
  return ''
}
