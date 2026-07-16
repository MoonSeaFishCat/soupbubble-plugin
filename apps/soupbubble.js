/**
 * 🍲 海龟汤指令入口～ 所有玩家指令都从这里进来
 * 负责权限校验、消息收发、渲染降级，具体逻辑交给 model/ 处理哦(｡･ω･｡)
 */

import plugin from '../../../lib/plugins/plugin.js'
import * as Game from '../model/game.js'
import { renderGame, renderHelp, buildForwardNodes } from '../model/render.js'

export class Soupbubble extends plugin {
  constructor() {
    super({
      name: '海龟汤',
      dsc: '海龟汤（情境猜谜）游戏',
      event: 'message',
      priority: 500,
      rule: [
        { reg: /^#?(海龟汤|发起海龟汤)$/, fnc: 'create' },
        { reg: /^#?加入海龟汤$/, fnc: 'join' },
        { reg: /^#?退出海龟汤$/, fnc: 'quit' },
        { reg: /^#?开始海龟汤(\s+.+)?$/, fnc: 'start' },
        { reg: /^#?海龟汤结束$/, fnc: 'end' },
        { reg: /^#?(公布汤底|揭晓汤底)$/, fnc: 'reveal' },
        { reg: /^#?海龟汤状态$/, fnc: 'status' },
        { reg: /^#?海龟汤帮助$/, fnc: 'help' },
        { reg: /^#?提问\s*[\s\S]+$/, fnc: 'ask' },
        { reg: /^#?猜汤底\s*[\s\S]+$/, fnc: 'guess' },
        { reg: /^#?(求提示|海龟汤提示)$/, fnc: 'hint' },
        { reg: /^#?(投票公布|举手揭晓|投票揭晓)$/, fnc: 'voteReveal' },
        { reg: /^#?(换题|举报谜题|投票换题)$/, fnc: 'voteSkip' },
      ],
    })
  }

  async create(e) {
    if (!e.isGroup) return e.reply('请在群聊中发起游戏', true)
    const nickname = e.sender?.card || e.sender?.nickname || String(e.user_id)
    const r = await Game.createGame(e.group_id, String(e.user_id), nickname)
    if (r.error) return e.reply(r.error, true)
    await this.render(e, r.game)
    return true
  }

  async join(e) {
    if (!e.isGroup) return e.reply('请在群聊中加入游戏', true)
    const nickname = e.sender?.card || e.sender?.nickname || String(e.user_id)
    const r = await Game.addPlayer(e.group_id, String(e.user_id), nickname)
    if (r.error) return e.reply(r.error, true)
    await this.render(e, r.game)
    return true
  }

  async quit(e) {
    if (!e.isGroup) return false
    const r = Game.removePlayer(e.group_id, String(e.user_id))
    if (r.error) return e.reply(r.error, true)
    if (r.dismissed) return e.reply('发起人退出，游戏已取消')
    await this.render(e, r.game)
    return true
  }

  async start(e) {
    if (!e.isGroup) return false
    const game = Game.getGame(e.group_id)
    if (!game || game.state === 'ended') return e.reply('本群还未发起游戏', true)
    if (game.state !== 'waiting') return e.reply('游戏已开始，无需重复开始', true)
    if (String(e.user_id) != game.initiator) return e.reply('只有发起人可以开始游戏', true)
    if (game.players.length < game.config.minPlayers)
      return e.reply(`人数不足，至少需要 ${game.config.minPlayers} 人`, true)
    // 🔒 流程锁～ 覆盖等待输入 + 生成的整段窗口，拦截发起人重复「开始海龟汤」哦(｡･ω･｡)ﾉ
    if (game._starting) return e.reply('正在开始中，请稍候片刻哦～', true)

    let difficulty = null
    let category = null
    const argMatch = e.msg.match(/^#?开始海龟汤\s+(.+)$/)
    if (argMatch) {
      const parsed = parseStartArgs(argMatch[1].trim())
      difficulty = parsed.difficulty
      category = parsed.category
    }

    game._starting = true
    try {
      if (!category) {
        await e.reply(
          '请在 15 秒内回复谜题类型（如「悬疑」「校园」「日常」），也可附加难度（简单/中等/困难），或回复「跳过」使用默认。\n期间请勿发送其他命令',
        )
        const reply = await this.awaitContext(false, 15)
        if (reply && reply !== false) {
          const msg = (reply.msg || '').trim()
          if (
            msg &&
            !msg.startsWith('#') &&
            !isSkipWord(msg) &&
            msg.length <= 30 &&
            String(reply.group_id) === String(e.group_id)
          ) {
            const parsed = parseStartArgs(msg)
            difficulty = difficulty || parsed.difficulty
            category = parsed.category
          }
        }
      }

      await runStart(e.group_id, String(e.user_id), category, difficulty, async m => e.reply(m, true))
    } finally {
      // 无论成功失败都要解锁，避免卡死后再也开不了游戏～
      if (Game.getGame(e.group_id) === game) game._starting = false
    }
    return true
  }

  async reveal(e) {
    if (!e.isGroup) return false
    const game = Game.getGame(e.group_id)
    if (!game) return e.reply('本群没有进行中的游戏', true)
    if (game.state !== 'playing') return e.reply('游戏未在进行中，无法公布汤底', true)
    if (String(e.user_id) != game.initiator && !e.isMaster)
      return e.reply('只有发起人或主人可以公布汤底，普通玩家可以用 #投票公布 发起投票哦', true)
    const r = Game.revealAnswer(e.group_id)
    if (r.error) return e.reply(r.error, true)
    await e.reply(`发起人公布了汤底：\n${game.bottom}`, true)
    await this.render(e, r.game)
    return true
  }

  async end(e) {
    if (!e.isGroup) return false
    const game = Game.getGame(e.group_id)
    if (!game) return e.reply('本群没有进行中的游戏', true)
    if (String(e.user_id) != game.initiator && !e.isMaster)
      return e.reply('只有发起人或主人可以强制结束', true)
    Game.endGame(e.group_id)
    return e.reply('游戏已结束')
  }

  async status(e) {
    if (!e.isGroup) return false
    const game = Game.getGame(e.group_id)
    if (!game) return e.reply('本群没有进行中的游戏', true)
    await this.render(e, game)
    return true
  }

  async ask(e) {
    if (!e.isGroup) return false
    const game = Game.getGame(e.group_id)
    if (!game) return false
    if (game._skipping) return e.reply('正在换题中，请稍后再提问哦～', true)
    const question = buildContent(e).replace(/^#?提问\s*/, '').trim()
    if (!question) return e.reply('请输入问题，例如 #提问 死者是自杀的吗？', true)
    const thinkingMsg = await e.reply('正在思考...', true)
    const r = await Game.askQuestion(e.group_id, String(e.user_id), question)
    await recallMsg(e.group_id, thinkingMsg)
    if (r.error) return e.reply(r.error, true)
    await this.render(e, r.game)
    return true
  }

  async guess(e) {
    if (!e.isGroup) return false
    const game = Game.getGame(e.group_id)
    if (!game) return false
    if (game._skipping) return e.reply('正在换题中，请稍后再猜哦～', true)
    const guess = buildContent(e).replace(/^#?猜汤底\s*/, '').trim()
    if (!guess) return e.reply('请输入你的猜测，例如 #猜汤底 死者其实是被误杀的', true)
    const judgingMsg = await e.reply('正在评判...', true)
    const r = await Game.submitGuess(e.group_id, String(e.user_id), guess)
    await recallMsg(e.group_id, judgingMsg)
    if (r.error) return e.reply(r.error, true)
    if (r.solved) {
      await e.reply(`🎉 ${r.solver.nickname} 猜对了！汤底揭晓：\n${r.game.bottom}`, true)
    } else {
      // 展示接近度，让玩家有方向感～
      const proximity = r.proximity ?? 0
      const bar = buildProximityBar(proximity)
      await e.reply(`猜测不准确，继续推理！\n接近度：${bar} ${proximity}%`, true)
    }
    await this.render(e, r.game)
    return true
  }

  async hint(e) {
    if (!e.isGroup) return false
    const game = Game.getGame(e.group_id)
    if (!game) return e.reply('本群没有进行中的游戏', true)
    const hintingMsg = await e.reply('正在生成提示...', true)
    const r = await Game.requestHint(e.group_id, String(e.user_id))
    await recallMsg(e.group_id, hintingMsg)
    if (r.error) return e.reply(r.error, true)
    const remaining = r.remaining
    await e.reply(
      `💡 提示：${r.hint}\n（本局剩余提示次数：${remaining} 次）`,
      true,
    )
    await this.render(e, r.game)
    return true
  }

  async voteReveal(e) {
    if (!e.isGroup) return false
    const r = Game.voteReveal(e.group_id, String(e.user_id))
    if (r.error) return e.reply(r.error, true)
    if (r.revealed) {
      await e.reply(
        `✅ 投票通过（${r.voted}/${r.total}），汤底揭晓：\n${Game.getGame(e.group_id)?.bottom || ''}`,
        true,
      )
      await this.render(e, r.game)
    } else {
      await e.reply(
        `已投票（${r.voted}/${r.needed}，还需 ${r.needed - r.voted} 票），发送 #投票公布 支持揭晓汤底`,
        true,
      )
    }
    return true
  }

  async voteSkip(e) {
    if (!e.isGroup) return false
    const skippingMsg = await e.reply('收到换题投票，正在处理...', true)
    const r = await Game.voteSkip(e.group_id, String(e.user_id))
    await recallMsg(e.group_id, skippingMsg)
    if (r.error) return e.reply(r.error, true)
    if (r.passed) {
      await e.reply(`🔄 换题成功！谜题已更换，发送 #提问 继续推理～`, true)
      await this.render(e, r.game)
    } else {
      await e.reply(
        `已投票（${r.voted}/${r.needed}，还需 ${r.needed - r.voted} 票），发送 #换题 支持更换谜题`,
        true,
      )
    }
    return true
  }

  async help(e) {
    try {
      const img = await renderHelp()
      if (img) return e.reply(img)
      return e.reply('帮助图片渲染失败', true)
    } catch (err) {
      logger?.error(`[海龟汤] 帮助渲染失败`, err)
      return e.reply('帮助图片渲染失败：' + (err?.message || err), true)
    }
  }

  async render(e, game) {
    try {
      const img = await renderGame(game)
      if (img) return await e.reply(img)
    } catch (err) {
      logger?.error(`[海龟汤] 图片渲染失败，尝试合并转发`, err)
    }
    await replyGameForward(e, game)
  }
}

// ======== External Tick ========

Game.setExternalTick(async (game, type, extra) => {
  try {
    if (!game.groupId) return
    const g = Bot.pickGroup?.(game.groupId)
    if (!g?.sendMsg) return

    if (type === 'wait-timeout') {
      await g.sendMsg('等待超时，本局海龟汤已自动结束。发 #海龟汤 重新发起')
      return
    }

    if (type === 'game-warn') {
      await g.sendMsg(`还有 ${extra?.secondsLeft ?? 30} 秒本局海龟汤即将结束，汤底将揭晓！`)
      return
    }

    if (type === 'game-timeout') {
      await g.sendMsg(`游戏超时！汤底揭晓：\n${game.bottom}`)
    }

    try {
      const img = await renderGame(game)
      if (img) { await g.sendMsg(img); return }
    } catch (err) {
      logger?.error(`[海龟汤] 超时推送图片渲染失败，尝试合并转发`, err)
    }
    await sendGameForward(g, game)
  } catch (err) {
    logger?.error(`[海龟汤] 超时自动推进发送失败`, err)
  }
})

// ======== Utilities ========

async function recallMsg(groupId, msg) {
  try {
    const g = Bot.pickGroup?.(groupId)
    if (g && msg?.message_id) await g.recallMsg(msg.message_id)
  } catch {}
}

async function replyGameForward(e, game) {
  try {
    const nodes = buildForwardNodes(game)
    const forward = await e.bot?.makeForwardMsg?.(nodes) || await Bot.makeForwardMsg?.(nodes)
    if (forward) return await e.reply(forward)
  } catch (err) {
    logger?.error(`[海龟汤] 合并转发发送失败`, err)
  }
  await e.reply('图片渲染失败，请稍后重试或发送 #海龟汤状态 查看', true)
}

async function sendGameForward(group, game) {
  try {
    const nodes = buildForwardNodes(game)
    const forward = await group.makeForwardMsg?.(nodes) || await Bot.makeForwardMsg?.(nodes)
    if (forward) return await group.sendMsg(forward)
  } catch (err) {
    logger?.error(`[海龟汤] 合并转发发送失败`, err)
  }
}

async function runStart(groupId, initiatorId, category, difficulty, reply) {
  const game = Game.getGame(groupId)
  if (!game || game.state !== 'waiting') return reply('本群状态异常，无法开始')
  if (game.players.length < game.config.minPlayers)
    return reply(`人数不足，至少需要 ${game.config.minPlayers} 人`)

  const parts = ['正在']
  if (category) parts.push(`以「${category}」类型`)
  if (difficulty) parts.push(`（${difficulty}难度）`)
  parts.push('生成谜题，大概需要 1 分钟，请稍后...')
  await reply(parts.join(''))

  const r = await Game.startGame(groupId, initiatorId, category, difficulty)
  if (r.error) return reply(r.error)

  await reply(`谜题已生成！游戏开始，发送 #提问 来推理，发送 #猜汤底 来揭晓`)
  try {
    const img = await renderGame(r.game)
    if (img) return await reply(img)
  } catch (err) {
    logger?.error(`[海龟汤] 开始渲染失败，尝试合并转发`, err)
  }
  try {
    const nodes = buildForwardNodes(r.game)
    const forward = await Bot.makeForwardMsg?.(nodes)
    if (forward) await reply(forward)
  } catch (err) {
    logger?.error(`[海龟汤] 开始合并转发也失败`, err)
  }
}

// 把接近度数字变成一个可爱的进度条(≧∇≦)/
function buildProximityBar(proximity) {
  const filled = Math.round(proximity / 10)
  const empty = 10 - filled
  return '█'.repeat(filled) + '░'.repeat(empty)
}

function isSkipWord(s) {
  const lower = String(s).toLowerCase()
  return ['跳过', '默认', '不指定', 'skip', 'no', '无'].includes(lower)
}

const DIFFICULTY_MAP = {
  '简单': '简单', 'easy': '简单',
  '中等': '中等', 'medium': '中等', '普通': '中等',
  '困难': '困难', 'hard': '困难', '难': '困难',
}

function parseStartArgs(text) {
  if (!text) return { difficulty: null, category: null }
  const parts = String(text).split(/\s+/).filter(Boolean)
  let difficulty = null
  const categoryParts = []
  for (const part of parts) {
    const mapped = DIFFICULTY_MAP[part.toLowerCase()]
    if (mapped) {
      difficulty = mapped
    } else {
      categoryParts.push(part)
    }
  }
  const category = categoryParts.join(' ').slice(0, 30) || null
  return { difficulty, category }
}

function buildContent(e) {
  if (!Array.isArray(e.message)) return e.msg || ''
  let text = ''
  for (const seg of e.message) {
    if (seg.type === 'text') text += seg.text || ''
    else if (seg.type === 'at') text += seg.text || `@${seg.qq}`
  }
  return text || e.msg || ''
}
