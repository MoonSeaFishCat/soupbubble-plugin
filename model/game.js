/**
 * 🎮 海龟汤核心游戏逻辑～
 * 负责游戏状态机、玩家管理、提问/猜底/提示/投票/换题等全流程
 * 纯内存状态机 + Redis 积分持久化，重启不丢分(｡･ω･｡)ﾉ
 */

import Config from './config.js'
import { generatePuzzle, judgeQuestion, judgeGuess, generateHint } from './ai.js'
import { getScore, setScore, getGroupScores } from './score.js'

const games = {}

export const STATE = {
  WAITING: 'waiting',
  PLAYING: 'playing',
  ENDED: 'ended',
}

let externalTick = null
export function setExternalTick(fn) {
  externalTick = fn
}

// 难度等级表～ 简单 < 中等 < 困难，数字越大越烧脑(๑•̀ㅂ•́)و✧
const DIFFICULTY_RANK = { '简单': 1, '中等': 2, '困难': 3 }

// 只有难度「大于中级」(也就是困难)才给玩家被动小提示，简单和中等要自己动脑哦～
function shouldShowHint(difficulty) {
  return (DIFFICULTY_RANK[difficulty] || 0) > DIFFICULTY_RANK['中等']
}

function notify(game, type, extra) {
  try {
    externalTick?.(game, type, extra)
  } catch (err) {
    logger?.error(`[海龟汤] tick 回调异常`, err)
  }
}

function clearTimer(game) {
  if (game?._timer) { clearTimeout(game._timer); game._timer = null }
  if (game?._warnTimer) { clearTimeout(game._warnTimer); game._warnTimer = null }
}

function getWarnBefore() {
  return Math.max(0, Number(Config.get().game?.warnBefore ?? 30))
}

function scheduleWaitTimeout(game) {
  clearTimer(game)
  const sec = Math.max(30, Number(Config.get().game?.waitTimeout ?? 300))
  game._timer = setTimeout(() => onWaitTimeout(game), sec * 1000)
}

function scheduleGameTimeout(game) {
  clearTimer(game)
  const sec = Math.max(60, Number(Config.get().game?.gameTimeout ?? 600))
  const warn = getWarnBefore()
  game._timer = setTimeout(() => onGameTimeout(game), sec * 1000)
  if (warn > 0 && sec > warn) {
    game._warnTimer = setTimeout(() => {
      game._warnTimer = null
      if (game.state === STATE.PLAYING) notify(game, 'game-warn', { secondsLeft: warn })
    }, (sec - warn) * 1000)
  }
}

function onWaitTimeout(game) {
  if (game.state !== STATE.WAITING) return
  clearTimer(game)
  delete games[game.groupId]
  notify(game, 'wait-timeout')
}

function onGameTimeout(game) {
  if (game.state !== STATE.PLAYING) return
  clearTimer(game)
  game.state = STATE.ENDED
  game.messages.push({ type: 'system', content: `游戏超时，汤底揭晓：${game.bottom}` })
  notify(game, 'game-timeout')
}

// ======== CRUD ========

export function getGame(groupId) {
  return games[groupId]
}

export async function createGame(groupId, initiatorId, nickname) {
  if (games[groupId] && games[groupId].state !== STATE.ENDED)
    return { error: '本群已有游戏进行中，请发送 #加入海龟汤 加入游戏' }
  if (games[groupId]) clearTimer(games[groupId])

  const gameCfg = Config.get().game || {}
  games[groupId] = {
    groupId,
    state: STATE.WAITING,
    initiator: initiatorId,
    players: [],
    soup: null,
    bottom: null,
    difficulty: null,
    qaHistory: [],
    guessHistory: [],
    messages: [],
    solvedBy: null,
    // 投票公布汤底的投票集合：Set<userId>
    revealVotes: new Set(),
    // 换题举报集合：Set<userId>
    skipVotes: new Set(),
    // 提问节流：userId -> 上次提问时间戳
    lastAskTime: {},
    config: {
      minPlayers: gameCfg.minPlayers ?? 2,
      maxPlayers: gameCfg.maxPlayers ?? 20,
      solveScore: gameCfg.solveScore ?? 5,
      maxQuestionsPerPlayer: gameCfg.maxQuestionsPerPlayer ?? 0,
      askCooldown: gameCfg.askCooldown ?? 10,
      revealVoteRatio: gameCfg.revealVoteRatio ?? 0.6,
      skipVoteRatio: gameCfg.skipVoteRatio ?? 0.6,
    },
    createdAt: Date.now(),
  }
  return addPlayer(groupId, initiatorId, nickname)
}

export async function addPlayer(groupId, userId, nickname) {
  const game = games[groupId]
  if (!game || game.state === STATE.ENDED)
    return { error: '本群还未发起游戏，请先 #海龟汤' }
  if (game.players.find(p => p.userId == userId)) return { error: '你已经在游戏中' }
  if (game.players.length >= game.config.maxPlayers)
    return { error: `人数已达上限 ${game.config.maxPlayers} 人` }

  // 从 Redis 读取历史积分，让老玩家的分数能接上来～
  const score = await getScore(groupId, userId)

  game.players.push({
    userId: String(userId),
    nickname: nickname || String(userId),
    avatar: `https://q1.qlogo.cn/g?b=qq&nk=${userId}&s=100`,
    score,
    questionsAsked: 0,
  })
  if (game.state === STATE.WAITING) {
    scheduleWaitTimeout(game)
  } else {
    game.messages.push({ type: 'system', content: `${nickname} 加入了游戏` })
  }
  return { ok: true, game }
}

export function removePlayer(groupId, userId) {
  const game = games[groupId]
  if (!game || game.state === STATE.ENDED) return { error: '本群还未发起游戏' }
  if (game.state !== STATE.WAITING) return { error: '游戏已开始，无法退出' }
  const idx = game.players.findIndex(p => p.userId == userId)
  if (idx < 0) return { error: '你不在游戏中' }
  game.players.splice(idx, 1)
  if (game.players.length === 0 || userId == game.initiator) {
    clearTimer(game)
    delete games[groupId]
    return { ok: true, dismissed: true }
  }
  return { ok: true, game }
}

export function endGame(groupId) {
  if (!games[groupId]) return { error: '本群没有进行中的游戏' }
  clearTimer(games[groupId])
  delete games[groupId]
  return { ok: true }
}

// ======== 游戏流程 ========

export async function startGame(groupId, operatorId, category, difficulty) {
  const game = games[groupId]
  if (!game) return { error: '本群还未发起游戏' }
  if (game.state !== STATE.WAITING) return { error: '游戏已开始' }
  // 🔒 同步占位锁～ 拦截发起人重复开始，防止两次生成互相覆盖(๑•̀ㅂ•́)و✧
  if (game._generating) return { error: '谜题正在生成中，请稍候片刻哦～' }
  if (operatorId != game.initiator) return { error: '只有发起人可以开始游戏' }
  if (game.players.length < game.config.minPlayers)
    return { error: `人数不足，至少需要 ${game.config.minPlayers} 人` }

  game._generating = true
  let puzzle
  try {
    puzzle = await generatePuzzle(groupId, category, difficulty)
  } catch (err) {
    game._generating = false
    logger?.error(`[海龟汤] 生成谜题失败：${err?.message || err}`)
    return { error: '生成谜题失败，请重试' }
  }
  game._generating = false

  game.soup = puzzle.soup
  game.bottom = puzzle.bottom
  game.difficulty = puzzle.difficulty
  game.state = STATE.PLAYING
  game.qaHistory = []
  game.guessHistory = []
  game.solvedBy = null
  game.messages = []
  game.revealVotes = new Set()
  game.skipVotes = new Set()
  game.lastAskTime = {}

  game.messages.push({ type: 'system', content: `汤面：${game.soup}` })
  if (game.difficulty) {
    game.messages.push({ type: 'system', content: `难度：${game.difficulty}` })
  }
  game.messages.push({
    type: 'system',
    content: `游戏开始！发送 #提问 你的问题 来推理，发送 #猜汤底 你的答案 来揭晓`,
  })

  scheduleGameTimeout(game)
  return { ok: true, game }
}

export async function askQuestion(groupId, userId, question) {
  const game = games[groupId]
  if (!game) return { error: '本群没有进行中的游戏' }
  if (game.state !== STATE.PLAYING) return { error: '游戏未在进行中' }

  const player = game.players.find(p => p.userId == userId)
  if (!player) return { error: '你不在本局游戏中' }

  if (game.config.maxQuestionsPerPlayer > 0 && player.questionsAsked >= game.config.maxQuestionsPerPlayer)
    return { error: `你已达到提问上限 ${game.config.maxQuestionsPerPlayer} 次` }

  // 提问节流：冷却时间内不能连续提问(｀•ω•´)
  const cooldown = game.config.askCooldown || 0
  if (cooldown > 0) {
    const last = game.lastAskTime[userId] || 0
    const elapsed = (Date.now() - last) / 1000
    if (elapsed < cooldown) {
      const remaining = Math.ceil(cooldown - elapsed)
      return { error: `提问太频繁啦，请等待 ${remaining} 秒后再问哦～` }
    }
  }

  const q = question.trim()
  if (!q || q.length < 2) return { error: '问题内容太短' }
  if (q.length > 200) return { error: '问题太长，请控制在 200 字以内' }

  let result
  try {
    result = await judgeQuestion(game.bottom, game.soup, q)
  } catch (err) {
    logger?.error(`[海龟汤] AI 裁判响应失败：${err?.message || err}`)
    return { error: 'AI 裁判响应失败，请重试' }
  }

  player.questionsAsked++
  game.lastAskTime[userId] = Date.now()

  // 简单/中等难度不给被动提示，只有困难题才保留 hint～
  const hint = shouldShowHint(game.difficulty) ? (result.hint || null) : null

  game.qaHistory.push({
    userId: player.userId,
    nickname: player.nickname,
    avatar: player.avatar,
    question: q,
    answer: result.answer,
    hint,
    timestamp: Date.now(),
  })

  game.messages.push({
    type: 'qa',
    userId: player.userId,
    nickname: player.nickname,
    avatar: player.avatar,
    question: q,
    answer: result.answer,
    hint,
  })

  return { ok: true, game, answer: result }
}

export async function submitGuess(groupId, userId, guess) {
  const game = games[groupId]
  if (!game) return { error: '本群没有进行中的游戏' }
  if (game.state !== STATE.PLAYING) return { error: '游戏未在进行中' }

  const player = game.players.find(p => p.userId == userId)
  if (!player) return { error: '你不在本局游戏中' }

  const g = guess.trim()
  if (!g || g.length < 2) return { error: '猜测内容太短' }
  if (g.length > 500) return { error: '猜测内容太长，请控制在 500 字以内' }

  let result
  try {
    result = await judgeGuess(game.bottom, g)
  } catch (err) {
    logger?.error(`[海龟汤] AI 猜底判断失败：${err?.message || err}`)
    return { error: 'AI 裁判响应失败，请重试' }
  }

  game.guessHistory.push({
    userId: player.userId,
    nickname: player.nickname,
    avatar: player.avatar,
    guess: g,
    correct: result.correct,
    comment: result.comment || null,
    proximity: result.proximity ?? 0,
    timestamp: Date.now(),
  })

  game.messages.push({
    type: 'guess',
    userId: player.userId,
    nickname: player.nickname,
    avatar: player.avatar,
    guess: g,
    correct: result.correct,
    comment: result.comment || null,
    proximity: result.proximity ?? 0,
  })

  if (result.correct) {
    clearTimer(game)
    game.state = STATE.ENDED
    game.solvedBy = player.userId
    player.score += game.config.solveScore
    // 持久化获胜者积分到 Redis～
    await setScore(groupId, player.userId, player.score)
    game.messages.push({
      type: 'win',
      content: `${player.nickname} 猜出了汤底！\n完整汤底：${game.bottom}`,
    })
    return { ok: true, game, solved: true, solver: player }
  }

  return { ok: true, game, solved: false, proximity: result.proximity }
}

export async function revealAnswer(groupId) {
  const game = games[groupId]
  if (!game) return { error: '本群没有进行中的游戏' }
  if (game.state !== STATE.PLAYING) return { error: '游戏未在进行中' }
  clearTimer(game)
  game.state = STATE.ENDED
  game.messages.push({ type: 'system', content: `发起人公布了汤底：${game.bottom}` })
  return { ok: true, game }
}

// ======== 主动求提示 ========

/**
 * 玩家主动求提示，有冷却控制避免刷屏
 * 每局限制最多求 hintLimit 次，默认 3 次
 */
export async function requestHint(groupId, userId) {
  const game = games[groupId]
  if (!game) return { error: '本群没有进行中的游戏' }
  if (game.state !== STATE.PLAYING) return { error: '游戏未在进行中' }

  const player = game.players.find(p => p.userId == userId)
  if (!player) return { error: '你不在本局游戏中' }

  const cfg = Config.get().game || {}
  const limit = cfg.hintLimit ?? 3
  if (!game.hintCount) game.hintCount = 0
  if (game.hintCount >= limit) return { error: `本局提示次数已用完（最多 ${limit} 次）` }

  // 求提示冷却，防止短时间内反复申请
  const hintCooldown = cfg.hintCooldown ?? 60
  const lastHintTime = game.lastHintTime || 0
  const elapsed = (Date.now() - lastHintTime) / 1000
  if (elapsed < hintCooldown) {
    return { error: `提示冷却中，请等待 ${Math.ceil(hintCooldown - elapsed)} 秒` }
  }

  let result
  try {
    result = await generateHint(game.bottom, game.soup, game.qaHistory)
  } catch (err) {
    logger?.error(`[海龟汤] 生成提示失败：${err?.message || err}`)
    return { error: '生成提示失败，请稍后重试' }
  }

  game.hintCount++
  game.lastHintTime = Date.now()
  game.messages.push({
    type: 'hint',
    content: result.hint,
    remaining: limit - game.hintCount,
  })

  return { ok: true, game, hint: result.hint, remaining: limit - game.hintCount }
}

// ======== 投票公布汤底 ========

/**
 * 玩家投票要求公布汤底，达到比例门槛后自动揭晓
 * 投票比例在 config 里可配 revealVoteRatio，默认 60%
 */
export function voteReveal(groupId, userId) {
  const game = games[groupId]
  if (!game) return { error: '本群没有进行中的游戏' }
  if (game.state !== STATE.PLAYING) return { error: '游戏未在进行中' }

  const player = game.players.find(p => p.userId == userId)
  if (!player) return { error: '你不在本局游戏中' }
  if (game.revealVotes.has(userId)) return { error: '你已经投过票了' }

  game.revealVotes.add(userId)
  const total = game.players.length
  const voted = game.revealVotes.size
  const ratio = game.config.revealVoteRatio
  const needed = Math.ceil(total * ratio)

  if (voted >= needed) {
    // 票数够了！直接揭晓汤底～
    clearTimer(game)
    game.state = STATE.ENDED
    game.messages.push({
      type: 'system',
      content: `玩家投票通过，汤底揭晓：${game.bottom}`,
    })
    return { ok: true, game, revealed: true, voted, total }
  }

  return { ok: true, game, revealed: false, voted, needed, total }
}

// ======== 换题/举报 ========

/**
 * 玩家举报谜题有问题（如逻辑错误、出题太差），投票过半后换一道新题
 * 仅在等待 AI 重新出题期间暂停提问
 */
export async function voteSkip(groupId, userId) {
  const game = games[groupId]
  if (!game) return { error: '本群没有进行中的游戏' }
  if (game.state !== STATE.PLAYING) return { error: '游戏未在进行中' }

  const player = game.players.find(p => p.userId == userId)
  if (!player) return { error: '你不在本局游戏中' }
  if (game.skipVotes.has(userId)) return { error: '你已经投过换题票了' }

  game.skipVotes.add(userId)
  const total = game.players.length
  const voted = game.skipVotes.size
  const ratio = game.config.skipVoteRatio
  const needed = Math.ceil(total * ratio)

  if (voted < needed) {
    return { ok: true, passed: false, voted, needed, total }
  }

  // 票数达标，开始换题！临时锁定状态防止并发提问
  game._skipping = true
  game.skipVotes = new Set()
  game.messages.push({ type: 'system', content: '换题投票通过，正在重新生成谜题...' })

  let puzzle
  try {
    puzzle = await generatePuzzle(groupId, null, game.difficulty)
  } catch (err) {
    game._skipping = false
    logger?.error(`[海龟汤] 换题生成失败：${err?.message || err}`)
    return { error: '换题失败，请稍后重试' }
  }

  // 替换谜题，保留玩家、积分、定时器
  game.soup = puzzle.soup
  game.bottom = puzzle.bottom
  game.difficulty = puzzle.difficulty
  game.qaHistory = []
  game.guessHistory = []
  game.hintCount = 0
  game.lastHintTime = 0
  game.revealVotes = new Set()
  game.messages.push({ type: 'system', content: `新汤面：${game.soup}` })
  if (game.difficulty) {
    game.messages.push({ type: 'system', content: `难度：${game.difficulty}` })
  }
  game._skipping = false

  // 重置游戏超时计时器
  scheduleGameTimeout(game)

  return { ok: true, passed: true, game, voted, total }
}
