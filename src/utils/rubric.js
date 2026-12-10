/**
 * 实验评分标准解析（学生 PC）。
 *
 * 兼容三种历史形态：旧「名称→权重」map、小程序 `item/maxScore/keyPoints`、
 * 规范 `name/weight/keywords`；统一输出 `{ total, items:[{ name, weight, keywords }] }`。
 */

const NAME_KEYS = ['name', 'item', 'title', 'point', 'label', 'dim', 'desc']
const WEIGHT_KEYS = ['weight', 'maxScore', 'score', 'points', 'percent']
const KEYWORD_KEYS = ['keywords', 'keyPoints', 'keypoints', 'keyword', 'criteria']

function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const text = value.trim().replace(/%$/, '')
    if (!text) return null
    const num = Number(text)
    return Number.isFinite(num) ? num : null
  }
  return null
}

function firstText(row, keys) {
  for (const key of keys) {
    const value = row[key]
    if (value !== null && value !== undefined && String(value).trim()) return String(value).trim()
  }
  return ''
}

function firstKeywords(row, keys) {
  for (const key of keys) {
    const value = row[key]
    if (Array.isArray(value)) {
      const list = value.map((k) => String(k).trim()).filter(Boolean)
      if (list.length) return list
    }
    if (typeof value === 'string' && value.trim()) {
      return value.split(/[,，;；、]/).map((k) => k.trim()).filter(Boolean)
    }
  }
  return []
}

function readRows(root) {
  if (Array.isArray(root)) return { rows: root, declaredTotal: null }
  if (root && typeof root === 'object') {
    if (Array.isArray(root.items)) {
      return {
        rows: root.items,
        declaredTotal: toNumber(root.total !== undefined && root.total !== null ? root.total : root.totalScore)
      }
    }
    const entries = Object.entries(root)
    if (entries.length && entries.every(([, value]) => toNumber(value) !== null)) {
      return { rows: entries.map(([name, weight]) => ({ name, weight })), declaredTotal: null }
    }
  }
  return { rows: [], declaredTotal: null }
}

/**
 * @param {string|object|array} raw 原始 JSON 字符串或已解析对象
 * @returns {{ total: number, items: Array<{name: string, weight: number, keywords: string[]}> }}
 */
export function parseRubric(raw) {
  let root = raw
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return { total: 0, items: [] }
    try {
      root = JSON.parse(text)
    } catch {
      return { total: 0, items: [] }
    }
  }
  const { rows, declaredTotal } = readRows(root)
  if (!rows.length) return { total: 0, items: [] }

  const items = []
  let sum = 0
  let percent = false
  rows.forEach((row) => {
    if (!row || typeof row !== 'object') return
    const name = firstText(row, NAME_KEYS)
    let weight = null
    for (const key of WEIGHT_KEYS) {
      weight = toNumber(row[key])
      if (weight !== null) {
        percent = percent || (typeof row[key] === 'string' && row[key].trim().endsWith('%'))
        break
      }
    }
    weight = Math.round(weight === null ? 0 : weight)
    if (weight < 1) return
    items.push({ name, weight, keywords: firstKeywords(row, KEYWORD_KEYS) })
    sum += weight
  })

  // 百分号形态按声明满分换算，其余保持原值
  if (percent && declaredTotal && declaredTotal !== sum && declaredTotal >= items.length) {
    let allocated = 0
    let maxIndex = 0
    items.forEach((item, i) => {
      item.weight = Math.max(1, Math.round((item.weight * declaredTotal) / 100))
      allocated += item.weight
      if (item.weight > items[maxIndex].weight) maxIndex = i
    })
    const diff = declaredTotal - allocated
    if (diff !== 0) items[maxIndex].weight = Math.max(1, items[maxIndex].weight + diff)
    sum = items.reduce((a, item) => a + item.weight, 0)
  }

  return { total: sum, items }
}
