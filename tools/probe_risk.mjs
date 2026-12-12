/**
 * 第二轮诊断：判断 20028 是「设备指纹维度」还是「账号维度」，并读取领取额度明细。
 * 只读 + 最多 2 次领奖请求，不改动 USERINFO。
 */
import crypto from 'node:crypto'
import { close_api, daysUntil, parseVipTime, send, startService, waitForApi } from '../utils/utils.js'
import { buildCookieHeader } from '../utils/dfid.js'
import { maskIdentifier, sanitizeForLog } from '../utils/safeLog.js'

const USERINFO = process.env.USERINFO
if (!USERINFO) { console.error('未配置 USERINFO'); process.exit(1) }
const user = JSON.parse(USERINFO)[0]
const tag = maskIdentifier(user?.userid || 'unknown')

const endMs = (s) => parseVipTime(s)?.getTime() || 0
const fmt = (ms) => (ms ? new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ') : '-')
const brief = (r) => `status=${r?.status} error_code=${r?.error_code ?? r?.code ?? '-'} msg=${String(r?.msg || r?.error_msg || '').slice(0, 30)}`

async function main() {
  const api = startService()
  let code = 0
  try {
    await waitForApi()
    const baseCookie = buildCookieHeader(user)
    console.log(`诊断账号：${tag}\n`)

    // 1) 当月领取记录：看今天到底领了几天、每天几天
    const rec = await send(`/youth/month/vip/record?timestrap=${Date.now()}`, 'GET', { cookie: baseCookie })
    console.log('[当月领取记录]', brief(rec))
    if (rec?.data) console.log('  data=', JSON.stringify(sanitizeForLog(rec.data)).slice(0, 400))

    // 2) 已领取状态/可领额度
    const uni = await send(`/youth/union/vip?timestrap=${Date.now()}`, 'GET', { cookie: baseCookie })
    console.log('[可领状态 union/vip]', brief(uni))
    if (uni?.data) console.log('  data=', JSON.stringify(sanitizeForLog(uni.data)).slice(0, 400))

    // 3) 当前到期
    const d0 = await send(`/user/vip/detail?timestrap=${Date.now()}`, 'GET', { cookie: baseCookie })
    const arr0 = Array.isArray(d0?.data?.busi_vip) ? d0.data.busi_vip : []
    const s0 = arr0.find(v => v?.product_type === 'svip' && v?.is_vip === 1)
    console.log(`[当前svip] ${s0?.vip_end_time || '-'}  剩=${s0 ? daysUntil(parseVipTime(s0.vip_end_time)) : '-'}天\n`)

    // 4) 用旧 dfid 再打一次，确认基线
    const oldAd = await send(`/youth/vip?timestrap=${Date.now()}`, 'GET', { cookie: baseCookie })
    console.log('[广告/旧dfid]', brief(oldAd))

    // 5) 注册一个全新设备指纹（随机 mid，模拟另一台手机）
    const newMid = crypto.randomBytes(16).toString('hex')
    const newUuid = crypto.randomBytes(16).toString('hex')
    const reg = await send(`/register/dev?mid=${newMid}&uuid=${newUuid}&timestrap=${Date.now()}`, 'GET', {
      cookie: `token=${user.token}; userid=${user.userid}`,
    })
    const newDfid = reg?.data?.dfid
    console.log('[注册新设备]', brief(reg), '新dfid=', newDfid ? `${String(newDfid).slice(0, 4)}***${String(newDfid).slice(-3)}` : '无')

    if (newDfid) {
      const newCookie = `token=${user.token}; userid=${user.userid}; dfid=${newDfid}`
      const newAd = await send(`/youth/vip?timestrap=${Date.now()}`, 'GET', { cookie: newCookie })
      console.log('[广告/新dfid]', brief(newAd))
      if (newAd?.data) console.log('  data=', JSON.stringify(sanitizeForLog(newAd.data)).slice(0, 300))

      // 新设备下，听歌领取是否也放行（判断是否纯设备维度）
      const newListen = await send(`/youth/listen/song?timestrap=${Date.now()}`, 'GET', { cookie: newCookie })
      console.log('[听歌/新dfid]', brief(newListen))
    }

    // 6) 收尾：看是否真的加了天数
    const d1 = await send(`/user/vip/detail?timestrap=${Date.now()}`, 'GET', { cookie: baseCookie })
    const arr1 = Array.isArray(d1?.data?.busi_vip) ? d1.data.busi_vip : []
    const s1 = arr1.find(v => v?.product_type === 'svip' && v?.is_vip === 1)
    console.log(`\n[结束时svip] ${s1?.vip_end_time || '-'}（本次净增 ${((endMs(s1?.vip_end_time) - endMs(s0?.vip_end_time)) / 86400000).toFixed(2)} 天）`)
  } catch (e) {
    console.error('诊断失败：', e?.message || e)
    code = 1
  } finally {
    close_api(api)
  }
  process.exit(code)
}

main()
