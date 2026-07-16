/**
 * 🍮 海龟汤积分持久化模块～
 * 用 Redis 把每个群的积分存下来，机器人重启也不会丢分啦(｡･ω･｡)
 * Redis 不可用时会自动降级到内存，保证游戏照常能玩～
 */

// Redis 键前缀，每个群一个 Hash：field=用户ID，value=积分
const KEY_PREFIX = 'soupbubble:scores:'

// 内存兜底缓存～ 当 Redis 抽风时用它顶着(๑•̀ㅂ•́)و
const memoryCache = {}

function redisKey(groupId) {
  return `${KEY_PREFIX}${groupId}`
}

// 拿到全局 redis 实例，拿不到就返回 null 走内存降级
function getRedis() {
  return (typeof redis !== 'undefined' && redis) ? redis : null
}

/**
 * 读取某个群某个玩家的积分～
 * @returns {Promise<number>}
 */
export async function getScore(groupId, userId) {
  const uid = String(userId)
  const r = getRedis()
  if (r) {
    try {
      const val = await r.hGet?.(redisKey(groupId), uid) ?? await r.hget?.(redisKey(groupId), uid)
      if (val != null) return Number(val) || 0
    } catch (err) {
      logger?.warn(`[海龟汤] 读取积分失败，降级内存：${err?.message || err}`)
    }
  }
  return memoryCache[groupId]?.[uid] || 0
}

/**
 * 写入某个群某个玩家的积分～ 同时更新内存缓存
 */
export async function setScore(groupId, userId, score) {
  const uid = String(userId)
  const value = Number(score) || 0
  if (!memoryCache[groupId]) memoryCache[groupId] = {}
  memoryCache[groupId][uid] = value

  const r = getRedis()
  if (r) {
    try {
      await (r.hSet?.(redisKey(groupId), uid, String(value)) ?? r.hset?.(redisKey(groupId), uid, String(value)))
    } catch (err) {
      logger?.warn(`[海龟汤] 写入积分失败，仅存内存：${err?.message || err}`)
    }
  }
}

/**
 * 读取整个群的积分表～ 返回 { userId: score }
 * @returns {Promise<Record<string, number>>}
 */
export async function getGroupScores(groupId) {
  const r = getRedis()
  if (r) {
    try {
      const all = await (r.hGetAll?.(redisKey(groupId)) ?? r.hgetall?.(redisKey(groupId)))
      if (all && Object.keys(all).length) {
        const result = {}
        for (const [uid, val] of Object.entries(all)) result[uid] = Number(val) || 0
        memoryCache[groupId] = { ...result }
        return result
      }
    } catch (err) {
      logger?.warn(`[海龟汤] 读取群积分失败，降级内存：${err?.message || err}`)
    }
  }
  return { ...(memoryCache[groupId] || {}) }
}
