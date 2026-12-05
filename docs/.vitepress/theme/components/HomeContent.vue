<template>
  <div class="ghd-home">
    <div class="ghd-hero">
      <div class="ghd-hero__inner">
        <h1 class="ghd-hero__title">程序员面试手册</h1>
        <p class="ghd-hero__desc">
          不只背八股——覆盖后端、全栈、AI 工程与项目深挖的原理拆解、失败边界与追问指南
        </p>
        <div class="ghd-hero__actions">
          <a :href="withBase('/system-design/system-design-methodology')" class="ghd-btn ghd-btn--primary">
            后端与系统设计
          </a>
          <a :href="withBase('/ai-technology/')" class="ghd-btn">
            AI 应用与工程
          </a>
          <a :href="withBase('/web-and-frameworks/javascript-core')" class="ghd-btn">
            全栈与前端基础
          </a>
          <a :href="withBase('/engineering-practice/project-deep-dive-and-bq')" class="ghd-btn">
            项目深挖与复盘
          </a>
        </div>
      </div>
    </div>

    <div class="ghd-content">
      <h2 class="ghd-section-title">先做 3 道直击痛点的追问自测</h2>
      <div class="ghd-prompts">
        <a
          v-for="item in featuredQuestions"
          :key="item.link"
          :href="withBase(item.link)"
          class="ghd-prompt"
        >
          <span class="ghd-prompt__tag">{{ item.tag }}</span>
          <h3 class="ghd-prompt__title">{{ item.question }}</h3>
          <p class="ghd-prompt__desc">{{ item.hint }}</p>
        </a>
      </div>

      <h2 class="ghd-section-title">按备考节奏上手</h2>
      <div class="ghd-tracks">
        <div v-for="track in studyTracks" :key="track.title" class="ghd-track">
          <div class="ghd-track__head">
            <span class="ghd-track__badge">{{ track.badge }}</span>
            <h3 class="ghd-track__title">{{ track.title }}</h3>
          </div>
          <p class="ghd-track__desc">{{ track.desc }}</p>
          <ul class="ghd-track__links">
            <li v-for="entry in track.entries" :key="entry.link">
              <a :href="withBase(entry.link)">{{ entry.text }}</a>
            </li>
          </ul>
        </div>
      </div>

      <h2 class="ghd-section-title">全部分类（9 大领域）</h2>
      <div class="ghd-topics">
        <a
          v-for="topic in topics"
          :key="topic.link"
          :href="withBase(topic.link)"
          class="ghd-topic"
        >
          <div class="ghd-topic__icon-wrap" v-html="topic.svg"></div>
          <div class="ghd-topic__body">
            <h3 class="ghd-topic__title">{{ topic.title }}</h3>
            <p class="ghd-topic__desc">{{ topic.desc }}</p>
          </div>
          <svg class="ghd-topic__arrow" viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
            <path d="M6.22 3.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L9.94 8 6.22 4.28a.75.75 0 0 1 0-1.06Z"></path>
          </svg>
        </a>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { withBase } from 'vitepress'

const featuredQuestions = [
  {
    tag: '精选 · AI 评估',
    question: 'Agent 最终完成了任务，为什么评估仍可能判失败？',
    hint: '看懂最终状态、禁止动作尝试、工具预算与配对放量门禁。',
    link: '/ai-technology/ai-evaluation',
  },
  {
    tag: '精选 · 可信 RAG',
    question: '文档刚撤权、模型正在流式生成，怎么避免越权泄密？',
    hint: '拆解查询时权限过滤、索引版本切换与生成途中撤权时序。',
    link: '/system-design/ai-design/enterprise-rag',
  },
  {
    tag: '精选 · 高并发写',
    question: 'Redis Lua 预扣 + 异步 MQ 写库，为什么仍可能超卖或少卖？',
    hint: '从崩溃窗口出发，用 Outbox、幂等流水与权威库存事务兜底。',
    link: '/system-design/high-concurrency-write',
  },
]

const studyTracks = [
  {
    badge: '面试临近',
    title: '3 天高频演练与自测',
    desc: '快速校准现场沟通节奏、项目取舍表达与最易翻车的边界追问。',
    entries: [
      { text: '项目深挖、故障复盘与行为面试（STAR-L）', link: '/engineering-practice/project-deep-dive-and-bq' },
      { text: '系统设计 45 分钟限时对话演练与单体拆解', link: '/system-design/system-design-methodology' },
      { text: '算法 45 分钟现场模拟与手工 Dry-Run', link: '/data-structures-and-algorithms/foundations/problem-solving-workflow' },
    ],
  },
  {
    badge: '系统冲刺',
    title: '按岗位主线查漏补缺',
    desc: '按目标方向直达高区分度专题，把零散概念串成因果机制。',
    entries: [
      { text: 'AI 应用与 Agent 工程岗位路线', link: '/ai-technology/' },
      { text: '后端核心：事务锁、高并发写与微服务治理', link: '/system-design/' },
      { text: '全栈基础：JS 事件循环、浏览器缓存与 React 竞态', link: '/web-and-frameworks/javascript-core' },
    ],
  },
  {
    badge: '高级加分',
    title: '真实排障证据链闭环',
    desc: '不止背概念，现场看懂死锁日志、容器 OOM 指标与 tcpdump 报文。',
    entries: [
      { text: 'MySQL 死锁日志拆解与等待图分析', link: '/databases/transaction-lock' },
      { text: 'Linux P99 飙升与容器 OOM 排障闭环', link: '/operating-systems/memory-management' },
      { text: 'tcpdump SYN 重传与 ZeroWindow 实录推导', link: '/computer-networks/network-troubleshooting' },
    ],
  },
]

const topics = [
  {
    title: 'AI 技术',
    desc: '推理与多模态模型、RAG、Embedding、Agent Harness、MCP、评估与安全',
    link: '/ai-technology/',
    svg: '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor"><path d="M7.998 0a8 8 0 1 1 0 16 8 8 0 0 1 0-16ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Zm7.25-3.25v2.992l2.028.812a.75.75 0 0 1-.557 1.392l-2.5-1A.751.751 0 0 1 7.25 8.25v-3.5a.75.75 0 0 1 1.5 0Z"></path></svg>',
  },
  {
    title: '数据结构与算法',
    desc: '解题流程、通用模板、动态规划、图论与高频工程手撕题（Java/C++）',
    link: '/data-structures-and-algorithms/',
    svg: '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor"><path d="M4 4a2 2 0 1 1 4 0 2 2 0 0 1-4 0Zm2-3.5a3.5 3.5 0 0 0-2.834 5.54L.414 8.793A1.5 1.5 0 0 0 0 9.854V13.5A1.5 1.5 0 0 0 1.5 15h1A1.5 1.5 0 0 0 4 13.5v-1a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 .5.5v1a1.5 1.5 0 0 0 1.5 1.5h1a1.5 1.5 0 0 0 1.5-1.5V9.854a1.5 1.5 0 0 0-.414-1.06L12.834 6.04A3.5 3.5 0 0 0 6 .5ZM1.5 9.854 4.354 7H11.5l3 2.854V13.5h-1v-1A2 2 0 0 0 11.5 10.5h-7A2 2 0 0 0 2.5 12.5v1h-1V9.854Z"></path></svg>',
  },
  {
    title: '编程语言',
    desc: 'Java、C++、C#、Python、Go、Rust 的并发、内存管理与工程实战',
    link: '/programming-languages/',
    svg: '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor"><path d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v12.5A1.75 1.75 0 0 1 14.25 16H1.75A1.75 1.75 0 0 1 0 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h12.5a.25.25 0 0 0 .25-.25V1.75a.25.25 0 0 0-.25-.25Zm7.47 3.97a.75.75 0 0 1 1.06 0l2 2a.75.75 0 0 1 0 1.06l-2 2a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L10.94 8 9.22 6.28a.75.75 0 0 1 0-1.06ZM6.78 6.28 5.06 8l1.72 1.72a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018l-2-2a.75.75 0 0 1 0-1.06l2-2a.75.75 0 0 1 1.06 0Z"></path></svg>',
  },
  {
    title: '操作系统',
    desc: '进程线程、调度、同步锁、内存与 OOM 排障闭环、I/O 模型与容器隔离',
    link: '/operating-systems/',
    svg: '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor"><path d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v3.585a.746.746 0 0 1 0 .83v5.085A1.75 1.75 0 0 1 14.25 13H3.166l-2.573 2.12A.502.502 0 0 1 0 14.777V1.75ZM1.75 1.5a.25.25 0 0 0-.25.25v11.535l1.515-1.25h11.235a.25.25 0 0 0 .25-.25V6.5h-4.75A1.75 1.75 0 0 1 8 4.75V1.5ZM9.5 1.5V4.75c0 .138.112.25.25.25h3.15L9.5 1.5Z"></path></svg>',
  },
  {
    title: '计算机网络',
    desc: 'TCP/UDP、HTTP/HTTPS、HTTP/3 QUIC、DNS、安全边界与 tcpdump 抓包实战',
    link: '/computer-networks/',
    svg: '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor"><path d="M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM5.78 8.75a9.64 9.64 0 0 0 1.363 4.177c.255.426.542.832.857 1.215.245-.296.551-.705.857-1.215A9.64 9.64 0 0 0 10.22 8.75Zm4.44-1.5a9.64 9.64 0 0 0-1.363-4.177c-.307-.51-.612-.919-.857-1.215a9.927 9.927 0 0 0-.857 1.215A9.64 9.64 0 0 0 5.78 7.25Zm-5.944 1.5A11.151 11.151 0 0 0 5.58 13.4c.18.304.373.592.571.858a6.504 6.504 0 0 1-4.638-4.958Zm8.728 0a6.504 6.504 0 0 1-4.638 4.958c.198-.266.39-.554.571-.858a11.15 11.15 0 0 0 1.304-4.1Zm1.457-1.5a6.504 6.504 0 0 0-4.638-4.958c.198.266.39.554.571.858a11.15 11.15 0 0 0 1.304 4.1ZM4.276 7.25a11.15 11.15 0 0 1 1.304-4.1c.18-.304.373-.592.571-.858A6.504 6.504 0 0 0 1.513 7.25Z"></path></svg>',
  },
  {
    title: '数据库',
    desc: 'MySQL 锁与死锁实战、PostgreSQL、Redis、NewSQL、搜索、数仓与向量库',
    link: '/databases/',
    svg: '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor"><path d="M2.5 3.5c0-.133.058-.318.282-.55.227-.237.592-.476 1.063-.7C4.806 1.792 6.043 1.5 7.5 1.5s2.694.292 3.655.75c.471.224.836.463 1.063.7.224.232.282.417.282.55 0 .133-.058.318-.282.55-.227.237-.592.476-1.063.7C10.194 5.208 8.957 5.5 7.5 5.5s-2.694-.292-3.655-.75c-.471-.224-.836-.463-1.063-.7C2.558 3.818 2.5 3.633 2.5 3.5ZM1 3.5c0 1.036.882 1.845 1.904 2.396C4.004 6.447 5.672 6.997 7.5 7v4.5c-1.828-.003-3.496-.553-4.596-1.104C1.882 9.845 1 9.036 1 8V3.5Zm13 0c0 1.036-.882 1.845-1.904 2.396-.46.22-.978.398-1.535.532A7.42 7.42 0 0 1 9 6.808V11.5c1.195-.124 2.268-.498 3.096-.912C13.118 9.845 14 9.036 14 8V3.5ZM7.5 0C3.642 0 1 1.567 1 3.5v8.5c0 1.936 2.642 3.5 6.5 3.5s6.5-1.564 6.5-3.5v-8.5C14 1.567 11.358 0 7.5 0Z"></path></svg>',
  },
  {
    title: 'Web 与框架',
    desc: 'Spring、ASP.NET Core、JavaScript 核心、浏览器渲染安全、TypeScript、React 与 Angular',
    link: '/web-and-frameworks/',
    svg: '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor"><path d="M0 2.75C0 1.784.784 1 1.75 1h12.5c.966 0 1.75.784 1.75 1.75v10.5A1.75 1.75 0 0 1 14.25 15H1.75A1.75 1.75 0 0 1 0 13.25Zm1.75-.25a.25.25 0 0 0-.25.25v10.5c0 .138.112.25.25.25h12.5a.25.25 0 0 0 .25-.25V2.75a.25.25 0 0 0-.25-.25ZM3.5 6a.75.75 0 0 1 .75-.75h7.5a.75.75 0 0 1 0 1.5h-7.5A.75.75 0 0 1 3.5 6Zm.75 2.25a.75.75 0 0 0 0 1.5h4a.75.75 0 0 0 0-1.5Z"></path></svg>',
  },
  {
    title: '系统设计',
    desc: '方法论演练、分布式理论、高并发读写、业务/AI 系统设计案例与网盘同步',
    link: '/system-design/',
    svg: '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor"><path d="M2.5 1.75v11.5c0 .138.112.25.25.25h3.17a.75.75 0 0 1 0 1.5H2.75A1.75 1.75 0 0 1 1 13.25V1.75C1 .784 1.784 0 2.75 0h8.5C12.216 0 13 .784 13 1.75v5.5a.75.75 0 0 1-1.5 0V1.75a.25.25 0 0 0-.25-.25h-8.5a.25.25 0 0 0-.25.25ZM4.75 4h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM4 7.75A.75.75 0 0 1 4.75 7h2a.75.75 0 0 1 0 1.5h-2A.75.75 0 0 1 4 7.75Zm11.774 3.537a.75.75 0 0 0-1.048-1.074L11.19 13.6l-1.405-1.671a.75.75 0 0 0-1.15.962l1.9 2.262a.75.75 0 0 0 1.1.056l4.139-3.893Z"></path></svg>',
  },
  {
    title: '工程实践',
    desc: '项目深挖与行为面试、测试交付、Docker/K8s、GitOps、可观测性与线上排障',
    link: '/engineering-practice/',
    svg: '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor"><path d="M11.93 8.5a4.002 4.002 0 0 1-7.86 0H.75a.75.75 0 0 1 0-1.5h3.32a4.002 4.002 0 0 1 7.86 0h3.32a.75.75 0 0 1 0 1.5Zm-1.43-.75a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z"></path></svg>',
  },
]
</script>

<style scoped>
/* ---- Hero ---- */
.ghd-home {
  margin: 0;
}

.ghd-hero {
  background: var(--vp-c-bg);
  padding: 52px 24px 36px;
  text-align: center;
}

.ghd-hero__inner {
  max-width: 720px;
  margin: 0 auto;
}

.ghd-hero__title {
  font-size: 40px;
  font-weight: 600;
  color: var(--gh-fg-default, #1f2328);
  margin: 0 0 12px;
  line-height: 1.2;
  letter-spacing: -0.02em;
  border: none !important;
}

.ghd-hero__desc {
  font-size: 16px;
  color: var(--gh-fg-muted, #59636e);
  margin: 0 0 24px;
  line-height: 1.6;
}

.ghd-hero__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}

.ghd-btn {
  display: inline-flex;
  align-items: center;
  padding: 8px 16px;
  font-size: 14px;
  font-weight: 500;
  border-radius: 6px;
  border: 1px solid var(--gh-border, #d8d8d4);
  background: var(--gh-bg-card, #fff);
  color: var(--gh-fg-default, #1f2328) !important;
  text-decoration: none !important;
  transition: background 0.15s, border-color 0.15s;
}

.ghd-btn:hover {
  background: var(--gh-bg-subtle, #f4f2ef);
  border-color: var(--gh-accent, #0969da);
}

.ghd-btn--primary {
  background: var(--gh-accent, #0969da);
  border-color: var(--gh-accent, #0969da);
  color: #fff !important;
}

.ghd-btn--primary:hover {
  background: var(--gh-accent-hover, #0550ae);
  border-color: var(--gh-accent-hover, #0550ae);
}

/* ---- Content ---- */
.ghd-content {
  max-width: 1012px;
  margin: 0 auto;
  padding: 20px 24px 56px;
}

/* ---- Section Title ---- */
.ghd-section-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--gh-fg-default, #1f2328);
  margin: 0 0 12px;
  padding-bottom: 6px;
}

/* ---- Featured Prompts ---- */
.ghd-prompts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 32px;
}

.ghd-prompt {
  display: flex;
  flex-direction: column;
  background: var(--gh-bg-card, #fff);
  border: 1px solid var(--gh-border, #d8d8d4);
  border-radius: var(--gh-radius, 6px);
  padding: 18px;
  text-decoration: none !important;
  color: inherit !important;
  transition: background 0.15s, border-color 0.15s;
}

.ghd-prompt:hover {
  background: var(--gh-bg-subtle, #f4f2ef);
  border-color: var(--gh-accent, #0969da);
}

.ghd-prompt__tag {
  align-self: flex-start;
  font-size: 12px;
  font-weight: 500;
  color: var(--gh-accent, #0969da);
  background: var(--gh-bg-subtle, #f4f2ef);
  padding: 2px 8px;
  border-radius: 2em;
  margin-bottom: 10px;
}

.ghd-prompt__title {
  font-size: 16px;
  font-weight: 600;
  color: var(--gh-fg-default, #1f2328);
  line-height: 1.45;
  margin: 0 0 8px;
  border: none !important;
}

.ghd-prompt:hover .ghd-prompt__title {
  color: var(--gh-accent, #0969da);
}

.ghd-prompt__desc {
  font-size: 13px;
  color: var(--gh-fg-muted, #656d76);
  line-height: 1.55;
  margin: 0;
}

/* ---- Study Tracks ---- */
.ghd-tracks {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 36px;
}

.ghd-track {
  background: var(--gh-bg-card, #fff);
  border: 1px solid var(--gh-border, #d8d8d4);
  border-radius: var(--gh-radius, 6px);
  padding: 18px;
}

.ghd-track__head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.ghd-track__badge {
  font-size: 12px;
  font-weight: 500;
  color: #fff;
  background: var(--gh-accent, #0969da);
  padding: 1px 8px;
  border-radius: 2em;
  white-space: nowrap;
}

.ghd-track__title {
  font-size: 15px;
  font-weight: 600;
  color: var(--gh-fg-default, #1f2328);
  margin: 0;
  border: none !important;
}

.ghd-track__desc {
  font-size: 13px;
  color: var(--gh-fg-muted, #656d76);
  line-height: 1.5;
  margin: 0 0 12px;
}

.ghd-track__links {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ghd-track__links a {
  font-size: 13px;
  color: var(--gh-accent, #0969da);
  text-decoration: none;
  line-height: 1.45;
}

.ghd-track__links a:hover {
  text-decoration: underline;
}

/* ---- Topics ---- */
.ghd-topics {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--gh-border, #d8d8d4);
  border-radius: var(--gh-radius, 6px);
  overflow: hidden;
  background: var(--gh-bg-card, #fff);
}

.ghd-topic {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px;
  text-decoration: none !important;
  color: inherit !important;
  border-bottom: 1px solid var(--gh-border, #d8d8d4);
  transition: background 0.1s;
}

.ghd-topic:last-child {
  border-bottom: none;
}

.ghd-topic:hover {
  background: var(--gh-bg-subtle, #f4f2ef);
  border-bottom-color: transparent;
}

.ghd-topic:hover + .ghd-topic {
  border-top-color: transparent;
}

.ghd-topic:hover .ghd-topic__title {
  color: var(--gh-accent-hover, #0550ae);
}

.ghd-topic__icon-wrap {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--gh-bg-subtle, #f4f2ef);
  border-radius: var(--gh-radius, 6px);
  color: var(--gh-fg-muted, #656d76);
}

.ghd-topic__body {
  flex-grow: 1;
  min-width: 0;
}

.ghd-topic__title {
  font-size: 16px;
  font-weight: 600;
  color: var(--gh-accent, #0969da);
  margin: 0 0 2px;
  border: none !important;
}

.ghd-topic__desc {
  font-size: 14px;
  color: var(--gh-fg-muted, #656d76);
  line-height: 1.5;
  margin: 0;
}

.ghd-topic__arrow {
  flex-shrink: 0;
  color: var(--gh-fg-subtle, #6e7781);
  transition: color 0.1s;
}

.ghd-topic:hover .ghd-topic__arrow {
  color: var(--gh-accent, #0969da);
}

/* ---- Responsive ---- */
@media (max-width: 820px) {
  .ghd-prompts,
  .ghd-tracks {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 544px) {
  .ghd-hero {
    padding: 36px 16px 24px;
  }

  .ghd-hero__title {
    font-size: 28px;
  }

  .ghd-content {
    padding: 16px 16px 40px;
  }

  .ghd-topic__desc {
    font-size: 13px;
  }
}

/* ---- Dark mode ---- */
:global(.dark) .ghd-hero {
  background: var(--vp-c-bg);
}

:global(.dark) .ghd-hero__title,
:global(.dark) .ghd-section-title,
:global(.dark) .ghd-prompt__title,
:global(.dark) .ghd-track__title {
  color: #e6edf3;
}

:global(.dark) .ghd-hero__desc,
:global(.dark) .ghd-prompt__desc,
:global(.dark) .ghd-track__desc,
:global(.dark) .ghd-topic__desc {
  color: #9198a1;
}

:global(.dark) .ghd-btn:not(.ghd-btn--primary) {
  color: #e6edf3 !important;
}
</style>
