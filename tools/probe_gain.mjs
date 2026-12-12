/**
 * 领 VIP 渠道诊断脚本（只在 workflow_dispatch 手动触发时运行）
 *
 * 目的：逐条渠道各请求一次，对比请求前后 svip 到期时间，判断
 *   1) 哪条渠道真的会让「剩余天数 +1」
 *   2) 看广告接口 20028 是否与播放时长/广告位有关
 *
 * 安全：只输出接口状态码与到期时间，绝不打印 token / dfid / 昵称原文。
 */
import { close_api, daysUntil, parseVipTime, send, startService, waitForApi } from '../utils/utils.js'
import { buildCookieHeader, ensureDfid } from '../utils/dfid.js'
import { maskIdentifier, sanitizeForLog } from '../utils/safeLog.js'

const USERINFO = process.env.USERINFO
if (!USERINFO) {
  console.error('未配置 USERINFO')
  process.exit(1)
}
const user = JSON.parse(USERINFO)[0]
const tag = maskIdentifier(user?.userid || 'unknown')

const endMs = (s) => parseVipTime(s)?.getTime() || 0
const fmt = (ms) => (ms ? new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ') : '-')

async function main() {
  const api = startService()
  let code = 0
  try {
    await waitForApi()
    if (!user.dfid) await ensureDfid(user)
    const headers = { cookie: buildCookieHeader(user) }
    console.log(`诊断账号：${tag}  同日历日只跑一次，请勿重复触发\n`)

    const snap = async (label) => {
      const d = await send(`/user/vip/detail?timestrap=${Date.now()}`, 'GET', headers)
      const arr = Array.isArray(d?.data?.busi_vip) ? d.data.busi_vip : []
      const alive = arr.filter(v => v?.is_vip === 1 && endMs(v?.vip_end_time) > Date.now())
      const svip = alive.find(v => v?.product_type === 'svip') || alive[0]
      const ms = svip ? endMs(svip.vip_end_time) : 0
      console.log(`[快照] ${label.padEnd(16)} svip=${fmt(ms)}  剩=${svip ? daysUntil(parseVipTime(svip.vip_end_time)) : '-'}天`)
      return ms
    }

    // 北京时间当天日期
    const now = new Date()
    const bj = new Date(now.getTime() + 8 * 3600 * 1000)
    const date = bj.toISOString().slice(0, 10)

    const steps = [
      ['listen/song 听歌上报', `/youth/listen/song?timestrap=${Date.now()}`, 'GET'],
      ['ad/30s 原样', `/youth/vip?timestrap=${Date.now()}`, 'GET'],
      ['ad/120s 改时长', `/youth/vip?adStart=120000&timestrap=${Date.now()}`, 'GET'],
      ['dayVip 领一天', `/youth/day/vip?receive_day=${date}&timestrap=${Date.now()}`, 'GET'],
      ['upgrade 升超级', `/youth/day/vip/upgrade?timestrap=${Date.now()}`, 'GET'],
    ]

    let prev = await snap('基线')
    const rows = []

    for (const [name, path, method] of steps) {
      let r
      try {
        r = await send(path, method, headers)
      } catch (e) {
        console.log(`[步骤] ${name.padEnd(16)} 请求异常: ${e.message}`)
        rows.push([name, '异常', '-', '-', '+0'])
        continue
      }
      const errCode = r?.error_code ?? r?.status ?? '-'
      const dataStr = r?.data && typeof r.data === 'object' && Object.keys(r.data).length
        ? JSON.stringify(sanitizeForLog(r.data)).slice(0, 160)
        : ''
      console.log(`[步骤] ${name.padEnd(16)} status=${r?.status} error_code=${errCode}${dataStr ? ` data=${dataStr}` : ''}`)

      const cur = await snap(`↑${name.slice(0, 10)}`)
      const gain = ((cur - prev) / 86400000)
      rows.push([name, String(r?.status), String(errCode), fmt(cur), `+${gain.toFixed(2)}`])
      prev = cur
      await new Promise(r2 => setTimeout(r2, 3000))
    }

    console.log('\n──────── 汇总 ────────')
    console.log('渠道 | status | error_code | 到期时间 | 本次净增(天)')
    for (const r of rows) console.log(r.join(' | '))
    console.log('\n说明：净增 +1.00 表示该渠道真的加了一天；+0.00 表示无效。')
  } catch (e) {
    console.error('诊断失败：', e?.message || e)
    code = 1
  } finally {
    close_api(api)
  }
  process.exit(code)
}

main()
