import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sections } from '../docs/.vitepress/sections.ts'

const rootDir = fileURLToPath(new URL('../', import.meta.url))
const docsDir = path.join(rootDir, 'docs')
const configPath = path.join(docsDir, '.vitepress', 'config.ts')
const outPath = path.join(docsDir, 'public', 'llms.txt')

const siteOrigin = 'https://liukun2634.github.io'
const siteBase = '/dev-interview-guide'

function walk(dir) {
  let res = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '.vitepress' || entry.name === 'public') continue
      res = res.concat(walk(full))
    } else if (entry.name.endsWith('.md')) {
      res.push(full)
    }
  }
  return res
}

function parseDoc(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8')
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  let fmTitle = ''
  let fmDesc = ''
  let searchFalse = false
  if (fmMatch) {
    const fm = fmMatch[1]
    const t = fm.match(/^title:\s*(.+)$/m)
    if (t) fmTitle = t[1].trim().replace(/^['"]|['"]$/g, '')
    const d = fm.match(/^description:\s*(.+)$/m)
    if (d) fmDesc = d[1].trim().replace(/^['"]|['"]$/g, '')
    if (/^search:\s*false\b/m.test(fm)) searchFalse = true
  }
  const body = fmMatch ? raw.slice(fmMatch[0].length) : raw
  const h1Match = body.match(/^#\s+(.+?)(?:\s*\{#[^}]+\})?\s*$/m)
  const h1 = h1Match ? h1Match[1].trim() : ''

  // Extract concise 1-sentence summary from tip block or first non-heading paragraph
  let summary = fmDesc
  if (!summary) {
    const tipMatch = body.match(/::: tip[^\n]*\r?\n([\s\S]*?)\r?\n:::/)
    if (tipMatch) {
      summary = tipMatch[1]
        .split(/\r?\n/)
        .map(l => l.replace(/^>\s*/, '').trim())
        .filter(l => l && !l.startsWith('**阅读分工'))
        .join(' ')
    }
  }
  if (!summary) {
    const lines = body.split(/\r?\n/)
    for (const l of lines) {
      const s = l.trim()
      if (!s || s.startsWith('#') || s.startsWith('<') || s.startsWith(':::') || s.startsWith('|') || s.startsWith('```') || s.startsWith('---') || s.startsWith('>') || s.startsWith('- ')) continue
      summary = s
      break
    }
  }

  summary = summary
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (summary.length > 110) {
    const cut = summary.slice(0, 110)
    const period = cut.lastIndexOf('。')
    if (period > 35) {
      summary = cut.slice(0, period + 1)
    } else {
      const punct = Math.max(cut.lastIndexOf('；'), cut.lastIndexOf('，'))
      summary = punct > 45 ? `${cut.slice(0, punct)}...` : `${cut}...`
    }
  }

  const title = (fmTitle || h1 || path.basename(filePath, '.md'))
    .replace(/^[🔥⭐🆕]+\s*/u, '')
    .trim()

  return { title, summary, searchFalse }
}

function toUrl(relPath) {
  const posix = relPath.split(path.sep).join('/')
  if (posix === 'index.md') return `${siteOrigin}${siteBase}/`
  if (posix.endsWith('/index.md')) return `${siteOrigin}${siteBase}/${posix.slice(0, -'index.md'.length)}`
  return `${siteOrigin}${siteBase}/${posix.replace(/\.md$/, '.html')}`
}

// Parse sidebar order from config.ts so llms.txt preserves reading order
const configText = fs.readFileSync(configPath, 'utf8')
const sidebarOrder = new Map()
let orderIdx = 0
for (const m of configText.matchAll(/link:\s*['"]([^'"]+)['"]/g)) {
  const key = m[1].replace(/^\//, '').replace(/\/$/, '')
  if (!sidebarOrder.has(key)) sidebarOrder.set(key, orderIdx++)
}

const allFiles = walk(docsDir)
const bySection = new Map(sections.map(s => [s.link.replace(/^\/|\/$/g, ''), { label: s.text, docs: [] }]))

let totalDocs = 0
for (const file of allFiles) {
  const rel = path.relative(docsDir, file)
  const posix = rel.split(path.sep).join('/')
  if (posix === 'index.md' || posix === '404.md') continue
  const secKey = posix.split('/')[0]
  if (!bySection.has(secKey)) continue
  const meta = parseDoc(file)
  if (meta.searchFalse) continue

  const orderKey = posix.replace(/\/index\.md$/, '').replace(/\.md$/, '')
  const rank = posix === `${secKey}/index.md`
    ? -1
    : (sidebarOrder.has(orderKey) ? sidebarOrder.get(orderKey) : 99999)

  bySection.get(secKey).docs.push({
    rel: posix,
    url: toUrl(rel),
    title: meta.title,
    summary: meta.summary,
    rank,
  })
  totalDocs++
}

const lines = [
  '# 程序员面试手册 (Dev Interview Guide)',
  '',
  '> 面向后端、全栈与 AI 工程师的开源中文技术学习与面试参考手册（CC BY-SA 4.0），基于 VitePress 构建，共 9 大板块、268 篇主文档与 260+ 张 Mermaid 架构/时序图。重点覆盖底层原理、方案取舍、线上故障边界，以及可离线校验的算法与 AI 评估示例。',
  '',
  `- 在线站点: ${siteOrigin}${siteBase}/`,
  `- 源码仓库: https://github.com/liukun2634/dev-interview-guide`,
  `- Sitemap: ${siteOrigin}${siteBase}/sitemap.xml`,
  `- 许可协议: CC BY-SA 4.0`,
  '',
]

// Update accurate doc count in blockquote
lines[2] = `> 面向后端、全栈与 AI 工程师的开源中文技术学习与面试参考手册（CC BY-SA 4.0），基于 VitePress 构建，共 9 大板块、${totalDocs} 篇可索引专题，包含 260 余张 Mermaid 架构与时序图。重点覆盖底层原理、方案取舍、线上故障边界，以及可离线校验的算法与 AI 评估示例。`

for (const [, sec] of bySection) {
  sec.docs.sort((a, b) => a.rank - b.rank || a.rel.localeCompare(b.rel))
  lines.push(`## ${sec.label}`)
  lines.push('')
  for (const d of sec.docs) {
    lines.push(d.summary ? `- [${d.title}](${d.url}): ${d.summary}` : `- [${d.title}](${d.url})`)
  }
  lines.push('')
}

fs.writeFileSync(outPath, `${lines.join('\n').trimEnd()}\n`, 'utf8')
console.log(`Generated ${path.relative(rootDir, outPath)} with ${totalDocs} indexed pages across ${bySection.size} sections.`)
