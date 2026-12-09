/**
 * 未读消息 / 通知（Pinia 全局单例）
 *
 * <p>唯一计数来源：GET /api/v1/stu/unread-summary
 * 后端一次返回 conversations（逐会话未读）、conversationUnread、notificationUnread、total。
 * 会话数按 conversation_member.last_read_time 自算；通知数按 notification.is_read=0 且未软删统计，
 * 与两条「标记已读」写接口同口径，避免分页截断或历史 unread_count 脏值造成的重复计数。
 *
 * <p>谁在用：
 * <ul>
 *   <li>layout/PcShell.vue —— 铃铛与侧栏「消息」角标，全局轮询</li>
 *   <li>views/student/Messages.vue —— 会话列表逐项红点，点开即清零</li>
 *   <li>views/student/Notice.vue —— 系统通知未读，点开/全部已读后立即回拉</li>
 * </ul>
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { unreadSummary } from '@/api/student/message'

export const useMessageStore = defineStore('message', () => {
  /** 逐会话未读：{ [conversationId]: count } */
  const byConv = ref({})
  /** 会话未读之和 */
  const total = ref(0)
  /** 系统通知未读（后端全量统计，不受列表分页影响） */
  const noticeUnread = ref(0)
  /** 铃铛/侧栏使用的总未读 */
  const allUnread = computed(() => total.value + noticeUnread.value)
  /** 上次成功拉取的时间戳，用于节流 */
  const lastAt = ref(0)

  let inflight = null

  function recount() {
    total.value = Object.values(byConv.value).reduce((s, n) => s + (Number(n) || 0), 0)
  }

  /** 全量覆盖会话未读（后端返回什么就是什么） */
  function setAll(rows) {
    const next = {}
    for (const r of rows || []) {
      const id = Number(r?.conversationId)
      if (!id) continue
      next[id] = Math.max(0, Number(r?.unreadCount) || 0)
    }
    byConv.value = next
    recount()
    lastAt.value = Date.now()
  }

  function setNoticeUnread(n) {
    noticeUnread.value = Math.max(0, Number(n) || 0)
  }

  /** 本地立即递减通知未读（用户点开通知时先减，随后强制回拉校准） */
  function clearNotice(n = 1) {
    noticeUnread.value = Math.max(0, noticeUnread.value - Math.max(0, Number(n) || 0))
  }

  function getOne(id) {
    return Math.max(0, Number(byConv.value[Number(id)] || 0))
  }

  /** 单会话置数（例如本地已知条数） */
  function setOne(id, n) {
    const key = Number(id)
    if (!key) return
    byConv.value = { ...byConv.value, [key]: Math.max(0, Number(n) || 0) }
    recount()
  }

  /**
   * 单会话清零。
   * 点开会话时立即调用：红点当场消失、总角标同步减少，
   * 不必等下一次轮询 —— 否则用户点了却还挂着红点，会以为没生效。
   */
  function clearOne(id) {
    const key = Number(id)
    if (!key) return
    if (!byConv.value[key]) return
    byConv.value = { ...byConv.value, [key]: 0 }
    recount()
  }

  /**
   * 拉取最新未读汇总。
   *
   * @param {number} minInterval 节流间隔（毫秒）。侧栏与消息页各有一个定时器，
   *   同时触发时靠这个间隔合并成一次请求；传 0 表示强制刷新（阅读后调用）。
   */
  async function refresh(minInterval = 6000) {
    if (inflight) return inflight
    if (minInterval > 0 && Date.now() - lastAt.value < minInterval) return

    inflight = (async () => {
      try {
        const d = await unreadSummary()
        if (Array.isArray(d)) {
          // 兼容旧接口返回数组的部署环境
          setAll(d)
          setNoticeUnread(0)
        } else if (d && typeof d === 'object') {
          setAll(d.conversations || d.list || [])
          setNoticeUnread(d.notificationUnread ?? d.noticeUnread ?? 0)
        }
      } catch {
        // 静默失败：网络抖动不应把已有角标清零，等下一轮
      } finally {
        inflight = null
      }
    })()
    return inflight
  }

  /** 退出登录 / 换账号时清空，避免残留上一个人的角标 */
  function reset() {
    byConv.value = {}
    total.value = 0
    noticeUnread.value = 0
    lastAt.value = 0
  }

  return {
    byConv, total, noticeUnread, allUnread, lastAt,
    refresh, setAll, setNoticeUnread, clearNotice,
    setOne, clearOne, getOne, recount, reset
  }
})
