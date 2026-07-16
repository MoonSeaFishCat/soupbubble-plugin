/**
 * 🍞 锅巴面板配置 schema～
 * 让机器人管理员在网页里点点按钮就能改配置，超方便的(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧
 */

import Config from './model/config.js'

export function supportGuoba() {
  return {
    pluginInfo: {
      name: 'soupbubble-plugin',
      title: '海龟汤',
      author: 'Cat-bl',
      authorLink: 'https://github.com/Cat-bl',
      link: 'https://github.com/Cat-bl/soupbubble-plugin',
      isV3: true,
      isV2: false,
      description: '基于 Trss-Yunzai 的海龟汤（情境猜谜）游戏插件，AI 生成谜题并担任裁判',
      icon: 'mdi:pot-steam',
      iconColor: '#2563eb'
    },
    configInfo: {
      schemas: [
        {
          label: '谜题来源',
          component: 'SOFT_GROUP_BEGIN'
        },
        {
          field: 'puzzleSource',
          label: '谜题来源',
          bottomHelpMessage: 'ai=纯AI出题，mix=AI优先失败降级本地',
          component: 'Select',
          componentProps: {
            options: [
              { label: 'AI 出题', value: 'ai' },
              { label: '混合（AI 优先）', value: 'mix' }
            ]
          }
        },

        {
          label: '大模型配置',
          component: 'SOFT_GROUP_BEGIN'
        },
        {
          field: 'ai.apiUrl',
          label: 'API 接口地址',
          bottomHelpMessage: 'OpenAI 兼容接口，完整到 /chat/completions',
          component: 'Input',
          componentProps: { placeholder: 'https://api.openai.com/v1/chat/completions' }
        },
        {
          field: 'ai.apiKey',
          label: 'API Key',
          bottomHelpMessage: '大模型接口密钥',
          component: 'InputPassword',
          componentProps: { placeholder: 'sk-...' }
        },
        {
          field: 'ai.model',
          label: '模型名',
          bottomHelpMessage: '如 gemini-2.5-flash、gpt-4o-mini 等',
          component: 'Input',
          componentProps: { placeholder: 'gemini-2.5-flash' }
        },
        {
          field: 'ai.timeout',
          label: '请求超时（秒）',
          bottomHelpMessage: '单次 AI 请求超时时间',
          component: 'InputNumber',
          componentProps: { min: 10, max: 600, step: 10, placeholder: '120' }
        },
        {
          field: 'ai.retryCount',
          label: '重试次数',
          bottomHelpMessage: '出题失败时最多重试次数',
          component: 'InputNumber',
          componentProps: { min: 0, max: 10, step: 1, placeholder: '3' }
        },
        {
          field: 'ai.temperature',
          label: '出题温度',
          bottomHelpMessage: '越高越随机，建议 0.9-1.2',
          component: 'InputNumber',
          componentProps: { min: 0, max: 2, step: 0.1, placeholder: '1.1' }
        },

        {
          label: 'AI 提示词',
          component: 'SOFT_GROUP_BEGIN'
        },
        {
          field: 'ai.puzzleSystemPrompt',
          label: '出题系统提示词',
          bottomHelpMessage: '控制 AI 出题行为的系统提示词',
          component: 'InputTextArea',
          componentProps: { rows: 8, placeholder: '你是海龟汤出题助手...' }
        },
        {
          field: 'ai.puzzleUserPrompt',
          label: '出题用户提示词',
          bottomHelpMessage: '发送给 AI 的用户消息',
          component: 'InputTextArea',
          componentProps: { rows: 3, placeholder: '请生成一个海龟汤谜题...' }
        },
        {
          field: 'ai.judgeSystemPrompt',
          label: '裁判系统提示词',
          bottomHelpMessage: 'AI 裁判回答玩家提问时的系统提示词',
          component: 'InputTextArea',
          componentProps: { rows: 8, placeholder: '你正在主持海龟汤游戏...' }
        },
        {
          field: 'ai.guessSystemPrompt',
          label: '猜底判断提示词',
          bottomHelpMessage: 'AI 判断玩家猜测是否正确的系统提示词（需包含 proximity 字段说明）',
          component: 'InputTextArea',
          componentProps: { rows: 8, placeholder: '你正在主持海龟汤游戏...' }
        },
        {
          field: 'ai.hintSystemPrompt',
          label: '求提示系统提示词',
          bottomHelpMessage: '玩家 #求提示 时 AI 生成引导性线索的系统提示词',
          component: 'InputTextArea',
          componentProps: { rows: 6, placeholder: '你正在主持海龟汤游戏...' }
        },

        {
          label: '游戏参数',
          component: 'SOFT_GROUP_BEGIN'
        },
        {
          field: 'game.minPlayers',
          label: '最少玩家数',
          bottomHelpMessage: '开始游戏所需的最低人数',
          component: 'InputNumber',
          componentProps: { min: 2, max: 50, step: 1, placeholder: '2' }
        },
        {
          field: 'game.maxPlayers',
          label: '最多玩家数',
          bottomHelpMessage: '单局游戏人数上限',
          component: 'InputNumber',
          componentProps: { min: 2, max: 100, step: 1, placeholder: '20' }
        },
        {
          field: 'game.waitTimeout',
          label: '等待阶段超时（秒）',
          bottomHelpMessage: '发起后超时未开始则自动结束',
          component: 'InputNumber',
          componentProps: { min: 30, max: 3600, step: 30, placeholder: '300' }
        },
        {
          field: 'game.gameTimeout',
          label: '游戏总超时（秒）',
          bottomHelpMessage: '开始后超时自动揭晓汤底',
          component: 'InputNumber',
          componentProps: { min: 60, max: 7200, step: 60, placeholder: '600' }
        },
        {
          field: 'game.warnBefore',
          label: '超时预警（秒）',
          bottomHelpMessage: '超时前多少秒 @ 提醒，设为 0 关闭',
          component: 'InputNumber',
          componentProps: { min: 0, max: 300, step: 10, placeholder: '30' }
        },
        {
          field: 'game.maxMessages',
          label: '渲染图最大消息数',
          bottomHelpMessage: '渲染图中最多保留的聊天消息条数',
          component: 'InputNumber',
          componentProps: { min: 10, max: 200, step: 5, placeholder: '40' }
        },
        {
          field: 'game.solveScore',
          label: '猜对得分',
          bottomHelpMessage: '正确猜出汤底的积分',
          component: 'InputNumber',
          componentProps: { min: 1, max: 100, step: 1, placeholder: '5' }
        },
        {
          field: 'game.maxQuestionsPerPlayer',
          label: '单人提问上限',
          bottomHelpMessage: '单个玩家最多提问次数，0=不限',
          component: 'InputNumber',
          componentProps: { min: 0, max: 100, step: 1, placeholder: '0' }
        },
        {
          field: 'game.askCooldown',
          label: '提问冷却（秒）',
          bottomHelpMessage: '同一玩家两次提问之间的最小间隔，0=不限',
          component: 'InputNumber',
          componentProps: { min: 0, max: 300, step: 5, placeholder: '10' }
        },
        {
          field: 'game.hintLimit',
          label: '每局提示次数上限',
          bottomHelpMessage: '#求提示 指令每局可用的最大次数',
          component: 'InputNumber',
          componentProps: { min: 1, max: 20, step: 1, placeholder: '3' }
        },
        {
          field: 'game.hintCooldown',
          label: '求提示冷却（秒）',
          bottomHelpMessage: '两次 #求提示 之间的最小冷却时间',
          component: 'InputNumber',
          componentProps: { min: 10, max: 600, step: 10, placeholder: '60' }
        },
        {
          field: 'game.revealVoteRatio',
          label: '投票公布通过比例',
          bottomHelpMessage: '#投票公布 需要多少比例的玩家投票才通过（0~1，如 0.6=60%）',
          component: 'InputNumber',
          componentProps: { min: 0.1, max: 1, step: 0.1, placeholder: '0.6' }
        },
        {
          field: 'game.skipVoteRatio',
          label: '投票换题通过比例',
          bottomHelpMessage: '#换题 需要多少比例的玩家投票才通过（0~1，如 0.6=60%）',
          component: 'InputNumber',
          componentProps: { min: 0.1, max: 1, step: 0.1, placeholder: '0.6' }
        }
      ],
      getConfigData() {
        return Config.get()
      },
      setConfigData(data, { Result }) {
        Config.setAll(data)
        return Result.ok({}, '保存成功')
      }
    }
  }
}
